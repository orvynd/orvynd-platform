param(
    [string]$Workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
    [string]$JsonPath
)

$ErrorActionPreference = 'Stop'
$workspacePath = [IO.Path]::GetFullPath($Workspace)
$failures = @()

function Require-File {
    param([string]$Path, [string]$Label)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        $script:failures += "Missing $Label`: $Path"
        return $false
    }
    return $true
}

function Require-Match {
    param([string]$Text, [string]$Pattern, [string]$Label)
    if (-not $Label) { $Label = $Pattern }
    if ($Text -notmatch $Pattern) { $script:failures += "Missing/invalid $Label" }
}

$paths = [ordered]@{
    phase = Join-Path $workspacePath 'docs\phase-evidence\phase-09\phase-09.md'
    integrationEvidence = Join-Path $workspacePath 'docs\phase-evidence\phase-09\local-integration.txt'
    staticEvidence = Join-Path $workspacePath 'docs\phase-evidence\phase-09\local-static.txt'
    runbook = Join-Path $workspacePath 'docs\runbooks\runtime-isolation.md'
    compose = Join-Path $workspacePath 'infra\runtime\compose.yaml'
    testCompose = Join-Path $workspacePath 'infra\runtime\compose.test.yaml'
    apiDockerfile = Join-Path $workspacePath 'apps\api\Dockerfile'
    webDockerfile = Join-Path $workspacePath 'apps\web\Dockerfile'
    adminDockerfile = Join-Path $workspacePath 'apps\admin\Dockerfile'
    workerDockerfile = Join-Path $workspacePath 'apps\worker\Dockerfile'
    publicBuild = Join-Path $workspacePath 'apps\api\tsconfig.public.build.json'
    adminBuild = Join-Path $workspacePath 'apps\api\tsconfig.admin.build.json'
    staticTest = Join-Path $workspacePath 'scripts\tests\phase09-runtime.test.mjs'
    integrationTest = Join-Path $workspacePath 'scripts\tests\phase09-integration.test.mjs'
    packageJson = Join-Path $workspacePath 'package.json'
    ciWorkflow = Join-Path $workspacePath '.github\workflows\ci.yml'
    ciVerifier = Join-Path $workspacePath 'scripts\verify-ci-config.mjs'
}

$filesOk = $true
foreach ($entry in $paths.GetEnumerator()) {
    $filesOk = (Require-File $entry.Value $entry.Key) -and $filesOk
}
$envFiles = @('web', 'api-public', 'admin', 'api-admin', 'worker') | ForEach-Object {
    Join-Path $workspacePath "infra\runtime\env\$_.env"
}
foreach ($file in $envFiles) {
    $filesOk = (Require-File $file "runtime env $file") -and $filesOk
}
if (-not $filesOk) {
    $result = [pscustomobject]@{ Status = 'FAIL'; Phase = '09'; Failures = $failures }
    $json = $result | ConvertTo-Json -Depth 4
    if ($JsonPath) { Set-Content -LiteralPath $JsonPath -Value $json -Encoding utf8 }
    Write-Output $json
    exit 1
}

$text = @{}
foreach ($entry in $paths.GetEnumerator()) {
    $text[$entry.Key] = Get-Content -LiteralPath $entry.Value -Raw
}
$envText = ($envFiles | ForEach-Object { Get-Content -LiteralPath $_ -Raw }) -join "`n"

$nodeImage = 'node:24\.18\.0-alpine3\.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436'
Require-Match $text.compose '(?m)^name: orvynd-runtime$'
Require-Match $text.testCompose '(?m)^name: orvynd-runtime-test$'
foreach ($service in @('web', 'api-public', 'admin', 'api-admin', 'worker')) {
    Require-Match $text.compose "(?m)^  $([regex]::Escape($service)):$"
}
Require-Match $text.compose '(?m)^\s+internal: true$'
Require-Match $text.compose 'name: orvynd-runtime-public-app'
Require-Match $text.compose 'name: orvynd-runtime-admin-app'
Require-Match $text.compose 'name: orvynd-runtime-worker-egress'
Require-Match $text.compose 'api_public_github_webhook_hmac'
Require-Match $text.compose 'api_admin_mfa_master_key'
Require-Match $text.compose 'worker_github_app_private_key'
Require-Match $text.compose 'worker_mail_provider_key'
if ($text.compose -match '(?m)^\s+ports:|(?m)^\s+network_mode:|(?m)^\s+privileged:\s*true|docker\.sock') {
    $failures += 'Runtime Compose exposes a host/network/socket surface'
}

foreach ($dockerfile in @('apiDockerfile', 'webDockerfile', 'adminDockerfile', 'workerDockerfile')) {
    Require-Match $text[$dockerfile] $nodeImage "$dockerfile digest-pinned Node base"
    Require-Match $text[$dockerfile] '(?m)^USER node$' "$dockerfile non-root runtime"
}
Require-Match $text.apiDockerfile '(?m)^FROM .+ AS public$'
Require-Match $text.apiDockerfile '(?m)^FROM .+ AS admin$'
Require-Match $text.apiDockerfile 'dist/public-runtime'
Require-Match $text.apiDockerfile 'dist/admin-runtime'
Require-Match $text.webDockerfile 'apps/web/\.next/standalone'
Require-Match $text.adminDockerfile 'apps/admin/\.next/standalone'
Require-Match $text.workerDockerfile 'CMD \["node", "dist/main\.js"\]'
Require-Match $text.publicBuild '"outDir": "dist/public-runtime"'
Require-Match $text.adminBuild '"outDir": "dist/admin-runtime"'
if ($text.publicBuild -match 'src/admin' -or $text.adminBuild -match 'src/public') {
    $failures += 'Per-entry TypeScript build includes the other runtime composition'
}
$envSecretCheck = ($envText -split "`r?`n" | Where-Object {
    $_ -notmatch '^ORVYND_(?:DATABASE|REDIS)_URL_FILE=/run/secrets/(?:database_url|redis_url)$'
}) -join "`n"
if ($envSecretCheck -match '(?i)PASSWORD|SECRET|TOKEN|PRIVATE|MFA|HMAC|DATABASE_URL|REDIS_URL|BEGIN .*PRIVATE KEY') {
    $failures += 'Runtime env file contains a secret-like setting outside approved file references'
}

Require-Match $text.packageJson '"test:phase09": "node --test scripts/tests/phase09-runtime\.test\.mjs"'
Require-Match $text.packageJson '"test:phase09:integration": "node --test scripts/tests/phase09-integration\.test\.mjs"'
Require-Match $text.ciWorkflow '(?m)^\s*run: pnpm test:phase09$' 'CI static Phase 09 gate'
Require-Match $text.ciWorkflow 'pnpm test:phase09:integration' 'CI runtime integration gate'
Require-Match $text.ciVerifier "'pnpm test:phase09'" 'CI verifier static Phase 09 command'
Require-Match $text.ciVerifier "'pnpm test:phase09:integration'" 'CI verifier runtime integration command'
Require-Match $text.integrationTest 'refusing to run alongside existing container'
Require-Match $text.integrationTest 'phase09-integration: PASS'
Require-Match $text.integrationEvidence 'phase09-integration: PASS'
Require-Match $text.integrationEvidence 'runtime-composition:'
Require-Match $text.integrationEvidence 'secrets:'
Require-Match $text.integrationEvidence 'network:'
Require-Match $text.integrationEvidence 'worker:'
Require-Match $text.staticEvidence 'ℹ fail 0'
Require-Match $text.phase '(?i)\*\*Durum:\*\*\s*\*\*PASS\*\*'
Require-Match $text.phase '(?i)VDS.*(yok|deploy edilmedi)|production.*(yok|deploy edilmedi)'
Require-Match $text.runbook '(?i)Tailscale'
Require-Match $text.runbook '(?i)Faz 10'
Require-Match $text.runbook '(?i)rollback|geri alma'
Require-Match $text.runbook '1000:1000.*0400|0400.*1000:1000' 'file-backed secret ownership and mode'

$secretPatterns = @(
    '-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----',
    '\bgh[pousr]_[A-Za-z0-9]{20,}\b',
    '\bgithub_pat_[A-Za-z0-9_]{20,}\b',
    '\b(?:AKIA|ASIA)[0-9A-Z]{16}\b',
    '\bAGE-SECRET-KEY-1[0-9A-Z]+\b',
    '\bxox[baprs]-[A-Za-z0-9-]{10,}\b'
)
$scanFiles = @($paths.Values) + $envFiles + @($PSCommandPath)
foreach ($file in $scanFiles) {
    $content = Get-Content -LiteralPath $file -Raw
    foreach ($pattern in $secretPatterns) {
        if ($content -match $pattern) {
            $failures += "High-confidence secret pattern in $file"
        }
    }
}

$result = [pscustomobject]@{
    Status = if ($failures.Count -eq 0) { 'PASS' } else { 'FAIL' }
    Phase = '09'
    Scope = 'local/CI ephemeral runtime isolation; Faz 10 backend data-network extension'
    Runtimes = @('web', 'api-public', 'admin', 'api-admin', 'worker')
    StaticTests = 10
    IntegrationContainers = 5
    IntegrationNetworks = 3
    HostPorts = 0
    RuntimeSecrets = 5
    TotalRuntimeSecretMounts = 11
    Failures = $failures
}
$json = $result | ConvertTo-Json -Depth 5
if ($JsonPath) {
    Set-Content -LiteralPath $JsonPath -Value $json -Encoding utf8
}
Write-Output $json
if ($failures.Count -gt 0) { exit 1 }
