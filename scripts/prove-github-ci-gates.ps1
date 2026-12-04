param(
    [Parameter(Mandatory = $true)]
    [string]$Repository,

    [string]$BaseBranch = 'main',

    [int]$TimeoutMinutes = 20
)

$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$evidencePath = Join-Path $workspace 'docs\phase-evidence\phase-03\remote-pr-negative.json'

if ($Repository -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') {
    throw 'Repository must use owner/name format'
}
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    throw 'GitHub CLI (gh) is required. Install it and run gh auth login first.'
}

gh auth status
if ($LASTEXITCODE -ne 0) {
    throw 'GitHub CLI is not authenticated. Run gh auth login first.'
}

function Invoke-Git {
    param([string[]]$Arguments)
    & git @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "git $($Arguments -join ' ') failed"
    }
}

function Wait-CiRun {
    param(
        [string]$Branch,
        [string]$HeadSha
    )

    $deadline = (Get-Date).AddMinutes($TimeoutMinutes)
    do {
        $runs = gh run list --repo $Repository --branch $Branch --workflow ci.yml --limit 20 --json databaseId,headSha,status,conclusion,createdAt | ConvertFrom-Json
        $run = @($runs | Where-Object { $_.headSha -eq $HeadSha } | Sort-Object createdAt -Descending | Select-Object -First 1)
        if ($run.Count -gt 0 -and $run[0].status -eq 'completed') {
            return $run[0]
        }
        Start-Sleep -Seconds 15
    } while ((Get-Date) -lt $deadline)

    throw "Timed out waiting for CI run for $Branch at $HeadSha"
}

function Wait-MergeBlocked {
    param([string]$Branch)

    $deadline = (Get-Date).AddMinutes(3)
    do {
        $pr = gh pr view $Branch --repo $Repository --json mergeStateStatus,mergeable,state | ConvertFrom-Json
        if ($pr.mergeStateStatus -eq 'BLOCKED') {
            return $pr
        }
        Start-Sleep -Seconds 5
    } while ((Get-Date) -lt $deadline)

    throw "PR mergeStateStatus did not become BLOCKED for $Branch (last: $($pr.mergeStateStatus))"
}

$cases = @(
    [ordered]@{
        name = 'lint'
        path = 'scripts/ci-negative-static-lint.mjs'
        content = "const unusedValue = 1;`n"
        expectedStep = 'Lint'
    },
    [ordered]@{
        name = 'type'
        path = 'packages/core/src/ci-negative-static-type.ts'
        content = "export const deliberatelyWrong: string = 123;`n"
        expectedStep = 'Typecheck'
    },
    [ordered]@{
        name = 'test'
        path = 'packages/core/src/ci-negative-static.test.ts'
        content = "import { expect, test } from 'vitest';`n`ntest('deliberate remote CI failure', () => {`n  expect('actual').toBe('expected');`n});`n"
        expectedStep = 'Unit and boundary tests'
    }
)

$results = @()
$failures = @()
$runId = Get-Date -Format 'yyyyMMddHHmmss'

Push-Location $workspace
try {
    $status = git status --porcelain
    if ($LASTEXITCODE -ne 0) { throw 'git status failed' }
    if ($status) {
        throw 'Working tree must be clean before the remote negative proof'
    }

    Invoke-Git @('switch', $BaseBranch)

    foreach ($case in $cases) {
        $branch = "ci-negative-$($case.name)-$runId"
        $branchCreated = $false
        try {
            Invoke-Git @('switch', '-c', $branch)
            $branchCreated = $true
            $fixturePath = Join-Path $workspace $case.path
            Set-Content -LiteralPath $fixturePath -Value $case.content -Encoding utf8 -NoNewline
            Invoke-Git @('add', '--', $case.path)
            Invoke-Git @('commit', '-m', "test(ci): prove $($case.name) gate blocks merge")
            $headSha = (git rev-parse HEAD).Trim()
            Invoke-Git @('push', '-u', 'origin', $branch)

            gh pr create --repo $Repository --base $BaseBranch --head $branch --title "CI negative proof: $($case.name)" --body 'Automated disposable proof. This PR must not be merged.'
            if ($LASTEXITCODE -ne 0) { throw "Failed to create PR for $branch" }

            $run = Wait-CiRun -Branch $branch -HeadSha $headSha
            $detail = gh run view $run.databaseId --repo $Repository --json jobs,conclusion,url,headSha | ConvertFrom-Json
            $quality = @($detail.jobs | Where-Object { $_.name -eq 'Quality gates' } | Select-Object -First 1)
            if ($quality.Count -eq 0) {
                throw "Quality gates job missing for $branch"
            }

            $expectedFailure = @($quality[0].steps | Where-Object {
                $_.name -eq $case.expectedStep -and $_.conclusion -eq 'failure'
            })
            if ($quality[0].conclusion -ne 'failure' -or $expectedFailure.Count -eq 0) {
                $stepSummary = ($quality[0].steps | ForEach-Object { "$($_.name)=$($_.conclusion)" }) -join ', '
                throw "Expected $($case.expectedStep) to fail for $branch. Steps: $stepSummary"
            }

            $cacheGate = @($quality[0].steps | Where-Object { $_.name -eq 'Require an exact lockfile cache hit' } | Select-Object -First 1)
            $offlineInstall = @($quality[0].steps | Where-Object { $_.name -eq 'Install offline from the verified cache' } | Select-Object -First 1)
            if ($cacheGate.Count -eq 0 -or $cacheGate[0].conclusion -ne 'skipped') {
                throw "Exact cache hit was not observed for $branch"
            }
            if ($offlineInstall.Count -eq 0 -or $offlineInstall[0].conclusion -ne 'success') {
                throw "Offline cache install did not pass for $branch"
            }

            $merge = Wait-MergeBlocked -Branch $branch
            $results += [ordered]@{
                defect = $case.name
                branch = $branch
                pullRequestState = $merge.state
                mergeStateStatus = $merge.mergeStateStatus
                qualityConclusion = $quality[0].conclusion
                expectedFailedStep = $case.expectedStep
                exactCacheHit = $true
                offlineCacheInstall = $offlineInstall[0].conclusion
                runUrl = $detail.url
                status = 'PASS'
            }
        } catch {
            $failures += "$($case.name): $($_.Exception.Message)"
            $results += [ordered]@{
                defect = $case.name
                branch = $branch
                status = 'FAIL'
                error = $_.Exception.Message
            }
        } finally {
            try {
                Invoke-Git @('switch', $BaseBranch)
            } catch {
                # Preserve the original failure.
            }
            if ($branchCreated) {
                gh pr close $branch --repo $Repository --delete-branch 2>$null | Out-Null
                git branch -D $branch 2>$null | Out-Null
            }
        }
    }
} finally {
    Pop-Location
}

$result = [ordered]@{
    status = if ($failures.Count -eq 0) { 'PASS' } else { 'FAIL' }
    timestampUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    repository = $Repository
    baseBranch = $BaseBranch
    cases = $results
    failures = $failures
}
$result | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $evidencePath -Encoding utf8
$result | ConvertTo-Json -Depth 8

if ($failures.Count -gt 0) {
    exit 1
}