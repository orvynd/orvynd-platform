param(
    [string]$Workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
    [string]$JsonPath
)

$ErrorActionPreference = 'Stop'
$workspacePath = [IO.Path]::GetFullPath($Workspace)
$docsPlan = Join-Path $workspacePath 'docs\plan'
$docsReviews = Join-Path $workspacePath 'docs\reviews'
$evidence = Join-Path $workspacePath 'docs\phase-evidence'
$failures = @()

function Read-HashManifest {
    param([string]$Path)
    $result = @{}
    foreach ($line in Get-Content -LiteralPath $Path) {
        if ($line -match '^([0-9a-fA-F]{64})\s+(.+)$') {
            $result[$Matches[2]] = $Matches[1].ToLowerInvariant()
        }
    }
    return $result
}

$requiredPlanFiles = @(
    'README.md',
    '01-product-scope.md',
    '02-system-architecture.md',
    '03-data-and-integrations.md',
    '04-security-privacy.md',
    '05-infrastructure-operations.md',
    '06-seo-i18n-analytics.md',
    '07-test-strategy.md',
    '08-roadmap.md',
    '09-launch-checklist.md',
    '10-review-decisions.md'
)

$missingPlanFiles = @($requiredPlanFiles | Where-Object {
    -not (Test-Path -LiteralPath (Join-Path $docsPlan $_))
})
if ($missingPlanFiles.Count -gt 0) {
    $failures += "Missing plan files: $($missingPlanFiles -join ', ')"
}

$planManifestPath = Join-Path $evidence 'phase-00-plan-sha256.txt'
$planHashMismatches = @()
if (Test-Path -LiteralPath $planManifestPath) {
    $planManifest = Read-HashManifest $planManifestPath
    foreach ($name in $requiredPlanFiles) {
        $path = Join-Path $docsPlan $name
        if ((Test-Path -LiteralPath $path) -and $planManifest.ContainsKey($name)) {
            $actual = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($actual -ne $planManifest[$name]) { $planHashMismatches += $name }
        }
    }
} else {
    $failures += 'Missing plan hash manifest'
}
if ($planHashMismatches.Count -gt 0) {
    $failures += "Plan baseline hash mismatches: $($planHashMismatches -join ', ')"
}

$reviewManifestPath = Join-Path $evidence 'phase-00-review-sha256.txt'
$reviewCopies = @('gemini-2026-12-05.txt', 'opus-2026-12-05.txt')
$reviewHashMismatches = @()
if (Test-Path -LiteralPath $reviewManifestPath) {
    $reviewManifest = Read-HashManifest $reviewManifestPath
    foreach ($name in $reviewCopies) {
        $path = Join-Path $docsReviews $name
        if (-not (Test-Path -LiteralPath $path)) {
            $reviewHashMismatches += "$name (missing)"
        } elseif ($reviewManifest.ContainsKey($name)) {
            $actual = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($actual -ne $reviewManifest[$name]) { $reviewHashMismatches += $name }
        }
    }
} else {
    $failures += 'Missing review hash manifest'
}
if ($reviewHashMismatches.Count -gt 0) {
    $failures += "Review baseline hash mismatches: $($reviewHashMismatches -join ', ')"
}

$originalReviewPairs = @(
    @{ Original = 'gemini.txt'; Copy = 'gemini-2026-12-05.txt' },
    @{ Original = 'opus.txt'; Copy = 'opus-2026-12-05.txt' }
)
$originalReviewMismatches = @()
foreach ($pair in $originalReviewPairs) {
    $originalPath = Join-Path $workspacePath $pair.Original
    $copyPath = Join-Path $docsReviews $pair.Copy
    if (-not (Test-Path -LiteralPath $originalPath) -or -not (Test-Path -LiteralPath $copyPath)) {
        $originalReviewMismatches += $pair.Original
        continue
    }
    $originalHash = (Get-FileHash -LiteralPath $originalPath -Algorithm SHA256).Hash
    $copyHash = (Get-FileHash -LiteralPath $copyPath -Algorithm SHA256).Hash
    if ($originalHash -ne $copyHash) { $originalReviewMismatches += $pair.Original }
}
if ($originalReviewMismatches.Count -gt 0) {
    $failures += "Original review copies differ: $($originalReviewMismatches -join ', ')"
}

$excludedDirectories = '\\node_modules\\|\\.git\\|\\.next\\|\\.turbo\\|\\dist\\|\\coverage\\'
$markdownFiles = @(Get-ChildItem -LiteralPath $workspacePath -Recurse -Filter '*.md' -File | Where-Object {
    $_.FullName -notmatch $excludedDirectories
})
$brokenLinks = @()
$fenceErrors = @()
foreach ($file in $markdownFiles) {
    $text = Get-Content -LiteralPath $file.FullName -Raw
    if ($null -eq $text) { $text = '' }
    $relativeName = $file.FullName.Substring($workspacePath.Length).TrimStart('\')
    $fenceCount = ([regex]::Matches($text, '(?m)^```')).Count
    if ($fenceCount % 2 -ne 0) { $fenceErrors += $relativeName }
    foreach ($match in [regex]::Matches($text, '\]\((\./[^)#]+|(?<!\.)\.\./[^)#]+)(?:#[^)]+)?\)')) {
        $target = [IO.Path]::GetFullPath((Join-Path $file.DirectoryName $match.Groups[1].Value))
        if (-not (Test-Path -LiteralPath $target)) {
            $brokenLinks += "$relativeName -> $($match.Groups[1].Value)"
        }
    }
}
if ($brokenLinks.Count -gt 0) { $failures += "Broken internal links: $($brokenLinks -join '; ')" }
if ($fenceErrors.Count -gt 0) { $failures += "Odd code fences: $($fenceErrors -join ', ')" }

$roadmapPath = Join-Path $docsPlan '08-roadmap.md'
$roadmap = Get-Content -LiteralPath $roadmapPath -Raw
$phases = @([regex]::Matches($roadmap, '(?m)^\| (\d{2}) \|') | ForEach-Object { [int]$_.Groups[1].Value })
$expectedPhases = 0..78
$missingPhases = @($expectedPhases | Where-Object { $_ -notin $phases })
$duplicatePhases = @($phases | Group-Object | Where-Object Count -gt 1 | Select-Object -ExpandProperty Name)
if ($missingPhases.Count -gt 0) { $failures += "Missing phases: $($missingPhases -join ',')" }
if ($duplicatePhases.Count -gt 0) { $failures += "Duplicate phases: $($duplicatePhases -join ',')" }
$classRows = [regex]::Matches($roadmap, '(?m)^\| \d{2} \|[^\n]+\| (Launch|Stage 2|Optional) \|\s*$')
$classCounts = @($classRows | ForEach-Object { $_.Groups[1].Value } | Group-Object | Sort-Object Name)
$classSummary = ($classCounts | ForEach-Object { "$($_.Name)=$($_.Count)" }) -join ', '

$requiredDispositions = @(
    'Recovery locator',
    'Escrow transport',
    '26 saat semantics',
    'Private Caddy portu',
    'Provider guarantee scope',
    'ACL/SSH dili',
    'Proje arşivi'
)
$dispositionText = Get-Content -LiteralPath (Join-Path $docsPlan '10-review-decisions.md') -Raw
$missingDispositions = @($requiredDispositions | Where-Object { $dispositionText -notmatch [regex]::Escape($_) })
if ($missingDispositions.Count -gt 0) {
    $failures += "Missing review dispositions: $($missingDispositions -join ', ')"
}

$secretPatterns = @(
    '-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----',
    '\bgh[pousr]_[A-Za-z0-9]{20,}\b',
    '\bgithub_pat_[A-Za-z0-9_]{20,}\b',
    '\bAKIA[0-9A-Z]{16}\b',
    '\bxox[baprs]-[A-Za-z0-9-]{10,}\b'
)
$secretHits = @()
$scanFiles = @(Get-ChildItem -LiteralPath $workspacePath -Recurse -File | Where-Object {
    $_.Extension -in '.md', '.txt' -and $_.FullName -notmatch $excludedDirectories
})
foreach ($file in $scanFiles) {
    $text = Get-Content -LiteralPath $file.FullName -Raw
    if ($null -eq $text) { continue }
    foreach ($pattern in $secretPatterns) {
        if ([regex]::IsMatch($text, $pattern)) {
            $secretHits += "$($file.FullName.Substring($workspacePath.Length).TrimStart('\')): $pattern"
        }
    }
}
if ($secretHits.Count -gt 0) { $failures += "High-confidence secret patterns: $($secretHits -join '; ')" }

$result = [pscustomobject]@{
    Status = if ($failures.Count -eq 0) { 'PASS' } else { 'FAIL' }
    TimestampUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    Workspace = $workspacePath
    PlanFiles = $requiredPlanFiles.Count
    PlanHashMismatches = if ($planHashMismatches.Count) { $planHashMismatches } else { @('none') }
    ReviewHashMismatches = if ($reviewHashMismatches.Count) { $reviewHashMismatches } else { @('none') }
    OriginalReviewMismatches = if ($originalReviewMismatches.Count) { $originalReviewMismatches } else { @('none') }
    MarkdownFilesChecked = $markdownFiles.Count
    BrokenInternalLinks = if ($brokenLinks.Count) { $brokenLinks } else { @('none') }
    OddCodeFences = if ($fenceErrors.Count) { $fenceErrors } else { @('none') }
    PhaseRows = $phases.Count
    MissingPhases = if ($missingPhases.Count) { $missingPhases } else { @('none') }
    DuplicatePhases = if ($duplicatePhases.Count) { $duplicatePhases } else { @('none') }
    PhaseClasses = $classSummary
    MissingReviewDispositions = if ($missingDispositions.Count) { $missingDispositions } else { @('none') }
    HighConfidenceSecretPatterns = if ($secretHits.Count) { $secretHits } else { @('none') }
    Failures = if ($failures.Count) { $failures } else { @('none') }
}

if ($JsonPath) {
    $jsonPathFull = [IO.Path]::GetFullPath($JsonPath)
    $result | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $jsonPathFull -Encoding utf8
}

$result | ConvertTo-Json -Depth 5
if ($failures.Count -gt 0) { exit 1 }