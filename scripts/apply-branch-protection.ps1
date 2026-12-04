param(
    [Parameter(Mandatory = $true)]
    [string]$Repository,

    [string]$Branch = 'main'
)

$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$configPath = Join-Path $workspace '.github\branch-protection.json'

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

$expectedChecks = @(
    'CI / Lockfile and pnpm store',
    'CI / Quality gates',
    'CI / Dependency review',
    'CodeQL / CodeQL SAST'
)

Get-Content -LiteralPath $configPath -Raw | gh api --method PUT "repos/$Repository/branches/$Branch/protection" --input -
if ($LASTEXITCODE -ne 0) {
    throw "Failed to apply branch protection to $Repository ($Branch)"
}

$protection = gh api "repos/$Repository/branches/$Branch/protection" | ConvertFrom-Json
$actualChecks = @($protection.required_status_checks.contexts)
$missingChecks = @($expectedChecks | Where-Object { $_ -notin $actualChecks })
$failures = @()
if ($missingChecks.Count -gt 0) {
    $failures += "Missing required checks: $($missingChecks -join ', ')"
}
if ($protection.enforce_admins.enabled -ne $true) {
    $failures += 'Administrator bypass is still enabled'
}
if ($protection.allow_force_pushes.enabled -ne $false) {
    $failures += 'Force pushes are still allowed'
}
if ($protection.allow_deletions.enabled -ne $false) {
    $failures += 'Branch deletion is still allowed'
}
if ($protection.required_status_checks.strict -ne $true) {
    $failures += 'Branches are not required to be up to date before merge'
}
if ($failures.Count -gt 0) {
    throw ($failures -join [Environment]::NewLine)
}

[pscustomobject]@{
    status = 'PASS'
    repository = $Repository
    branch = $Branch
    requiredChecks = $actualChecks
    enforceAdmins = $protection.enforce_admins.enabled
    forcePushesAllowed = $protection.allow_force_pushes.enabled
    deletionsAllowed = $protection.allow_deletions.enabled
    upToDateRequired = $protection.required_status_checks.strict
} | ConvertTo-Json -Depth 5