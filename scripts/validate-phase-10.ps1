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

function Get-ServiceBlock {
    param([string]$Compose, [string]$Service)
    $match = [regex]::Match(
        $Compose,
        "(?ms)^  $([regex]::Escape($Service)):\r?\n(.*?)(?=^  [a-z0-9-]+:\r?\n|\z)"
    )
    if (-not $match.Success) { return '' }
    return $match.Groups[1].Value
}

$paths = [ordered]@{
    phase = Join-Path $workspacePath 'docs\phase-evidence\phase-10\phase-10.md'
    integrationEvidence = Join-Path $workspacePath 'docs\phase-evidence\phase-10\local-integration.txt'
    staticEvidence = Join-Path $workspacePath 'docs\phase-evidence\phase-10\local-static.txt'
    runbook = Join-Path $workspacePath 'docs\runbooks\database-config-migrations.md'
    configSource = Join-Path $workspacePath 'packages\config\src\index.ts'
    configTest = Join-Path $workspacePath 'packages\config\src\index.test.ts'
    databasePackage = Join-Path $workspacePath 'packages\database\package.json'
    schema = Join-Path $workspacePath 'packages\database\src\schema.ts'
    roles = Join-Path $workspacePath 'packages\database\src\roles.ts'
    provision = Join-Path $workspacePath 'packages\database\src\provision.ts'
    redisAcl = Join-Path $workspacePath 'packages\database\src\redis-acl.ts'
    migrate = Join-Path $workspacePath 'packages\database\src\migrate.ts'
    baseline = Join-Path $workspacePath 'packages\database\drizzle\0000_baseline.sql'
    audit = Join-Path $workspacePath 'packages\database\drizzle\0001_audit_foundation.sql'
    migrationCompose = Join-Path $workspacePath 'infra\database\compose.migration.yaml'
    migrationDockerfile = Join-Path $workspacePath 'infra\database\Dockerfile'
    runtimeCompose = Join-Path $workspacePath 'infra\runtime\compose.yaml'
    dataTestCompose = Join-Path $workspacePath 'infra\data\compose.phase10-test.yaml'
    staticTest = Join-Path $workspacePath 'scripts\tests\phase10-runtime.test.mjs'
    integrationTest = Join-Path $workspacePath 'scripts\tests\phase10-integration.test.mjs'
    smoke = Join-Path $workspacePath 'scripts\smoke-foundation.ps1'
    packageJson = Join-Path $workspacePath 'package.json'
    ciWorkflow = Join-Path $workspacePath '.github\workflows\ci.yml'
    ciVerifier = Join-Path $workspacePath 'scripts\verify-ci-config.mjs'
}

$filesOk = $true
foreach ($entry in $paths.GetEnumerator()) {
    $filesOk = (Require-File $entry.Value $entry.Key) -and $filesOk
}
if (-not $filesOk) {
    $result = [pscustomobject]@{ Status = 'FAIL'; Phase = '10'; Failures = $failures }
    $json = $result | ConvertTo-Json -Depth 4
    if ($JsonPath) { Set-Content -LiteralPath $JsonPath -Value $json -Encoding utf8 }
    Write-Output $json
    exit 1
}

$text = @{}
foreach ($entry in $paths.GetEnumerator()) {
    $text[$entry.Key] = Get-Content -LiteralPath $entry.Value -Raw
}

$nodeImage = 'node:24\.18\.0-alpine3\.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436'
foreach ($token in @(
    'ORVYND_DATABASE_URL_FILE',
    'ORVYND_REDIS_URL_FILE',
    'ORVYND_RUNTIME_IDENTITY',
    'must use file-based credentials',
    'isSymbolicLink',
    'RuntimeDataConfigError'
)) {
    Require-Match $text.configSource ([regex]::Escape($token)) "config $token"
}
Require-Match $text.configSource 'cannot read' 'unreadable file fail-fast'
Require-Match $text.configTest 'does not include a DSN or password' 'non-disclosure test'

foreach ($service in @('web', 'api-public', 'admin', 'api-admin', 'worker')) {
    $block = Get-ServiceBlock $text.runtimeCompose $service
    if (-not $block) {
        $failures += "Missing runtime service block $service"
        continue
    }
    if ($service -in @('api-public', 'api-admin', 'worker')) {
        Require-Match $block '(?m)^\s+(?:-\s+data|data:)\s*$' "$service data network"
        Require-Match $block 'target: database_url' "$service database secret"
        Require-Match $block 'target: redis_url' "$service Redis secret"
    } else {
        if ($block -match '(?m)^\s+data:\s*$|database_url|redis_url') {
            $failures += "$service must not receive data network or DSN"
        }
    }
}
Require-Match $text.runtimeCompose 'name: orvynd-data-data' 'external data network name'

Require-Match $text.roles 'orvynd_migration' 'migration role'
Require-Match $text.roles 'api_public' 'public role'
Require-Match $text.roles 'api_admin' 'admin role'
Require-Match $text.roles 'worker' 'worker role'
Require-Match $text.roles 'orvynd_backup' 'backup role'
foreach ($token in @(
    'NOSUPERUSER',
    'NOCREATEDB',
    'NOCREATEROLE',
    'NOREPLICATION',
    'NOBYPASSRLS',
    'NOLOGIN',
    'pg_advisory_xact_lock',
    'GRANT CREATE ON DATABASE',
    'public, pg_catalog',
    'pg_catalog, public',
    "isMigration ? '15min' : '20s'"
)) {
    Require-Match $text.provision ([regex]::Escape($token)) "role provisioning $token"
}
Require-Match $text.migrate 'pg_advisory_lock' 'migration advisory lock'
Require-Match $text.migrate 'pg_advisory_unlock' 'migration advisory unlock'
Require-Match $text.redisAcl 'user default off' 'default-deny Redis ACL'
Require-Match $text.redisAcl '-@dangerous' 'dangerous Redis command denial'
Require-Match $text.redisAcl 'orvynd:public:\*' 'public Redis key boundary'
Require-Match $text.redisAcl 'orvynd:queue:\*' 'worker/admin Redis queue boundary'
Require-Match $text.baseline 'GRANT SELECT ON TABLE "schema_metadata" TO "api_public", "api_admin", "worker"' 'schema metadata grants'
Require-Match $text.audit 'GRANT SELECT, INSERT ON TABLE "audit_logs" TO "api_admin", "worker"' 'audit grants'
Require-Match $text.audit 'BEFORE UPDATE OR DELETE ON "audit_logs"' 'audit row mutation trigger'
Require-Match $text.audit 'BEFORE TRUNCATE ON "audit_logs"' 'audit truncate trigger'
if ($text.audit -match '(?i)GRANT[^\r\n]*audit_logs[^\r\n]*api_public') {
    $failures += 'api_public has an audit_logs grant'
}

Require-Match $text.migrationDockerfile $nodeImage 'migration image digest pin'
Require-Match $text.migrationDockerfile '(?m)^USER node$' 'migration non-root runtime'
if ($text.migrationDockerfile -match 'COPY .*\.env|PASSWORD|PRIVATE|TOKEN|HMAC') {
    $failures += 'Migration Dockerfile embeds env or secret-like material'
}
Require-Match $text.migrationCompose '(?m)^\s+migrate:\s*$' 'migration service'
Require-Match $text.migrationCompose '(?m)^\s+provision-roles:\s*$' 'role provisioning service'
if ($text.migrationCompose -match '(?m)^\s+ports:|network_mode:|privileged:\s*true|docker\.sock') {
    $failures += 'Migration Compose exposes a host/network/socket surface'
}
Require-Match $text.dataTestCompose 'name: orvynd-phase10-data-data' 'isolated data test network'

Require-Match $text.packageJson '"test:phase10": "node --test scripts/tests/phase10-runtime\.test\.mjs"' 'Phase 10 static command'
Require-Match $text.packageJson '"test:phase10:integration"' 'Phase 10 integration command'
Require-Match $text.ciWorkflow 'pnpm test:phase10' 'CI Phase 10 static gate'
Require-Match $text.ciWorkflow 'pnpm test:phase10:integration' 'CI Phase 10 integration gate'
Require-Match $text.ciVerifier "'pnpm test:phase10'" 'CI verifier Phase 10 static command'
Require-Match $text.ciVerifier "'pnpm test:phase10:integration'" 'CI verifier Phase 10 integration command'
Require-Match $text.smoke 'Set-BackendDataEnvironment' 'smoke file-backed DSN setup'
Require-Match $text.smoke 'ORVYND_DATABASE_URL_FILE' 'smoke database file env'
Require-Match $text.smoke 'ORVYND_REDIS_URL_FILE' 'smoke Redis file env'

Require-Match $text.integrationTest 'fresh' 'fresh migration test'
Require-Match $text.integrationTest 'upgrade' 'upgrade migration test'
Require-Match $text.integrationTest 'renderRedisAcl' 'rendered Redis ACL test'
Require-Match $text.integrationTest 'NOPERM' 'Redis denied access test'
Require-Match $text.integrationTest 'audit_logs is append-only' 'audit trigger test'
Require-Match $text.integrationTest 'phase10-integration: PASS' 'integration completion marker'
Require-Match $text.integrationEvidence 'phase10-integration: PASS' 'integration evidence PASS'
Require-Match $text.integrationEvidence 'fresh:' 'fresh evidence'
Require-Match $text.integrationEvidence 'upgrade:' 'upgrade evidence'
Require-Match $text.integrationEvidence 'audit:' 'audit evidence'
Require-Match $text.integrationEvidence 'redis:' 'Redis evidence'
Require-Match $text.staticEvidence 'fail 0' 'static evidence failure count'
Require-Match $text.phase '(?i)\*\*Durum:\*\*\s*\*\*PASS\*\*' 'Phase 10 PASS status'
Require-Match $text.phase '(?i)VDS.*(yok|deploy edilmedi)|production.*(yok|deploy edilmedi)' 'no production deployment'
Require-Match $text.runbook '(?i)Faz 10' 'runbook phase scope'
Require-Match $text.runbook '(?i)rollback|geri dönüş' 'rollback runbook'
Require-Match $text.runbook '1000:1000.*0400|0400.*1000:1000' 'runtime secret ownership and mode'

if ($text.integrationTest -match '/etc/orvynd/data') {
    $failures += 'Integration test references production data secrets'
}
if ($text.integrationTest -match 'docker\s+(system|volume|image|builder|container)\s+prune') {
    $failures += 'Integration test contains a prune path'
}
if ($text.integrationTest -match 'docker\s+compose[^\r\n]*\bdown\b') {
    $failures += 'Integration test contains a compose down path'
}

$secretPatterns = @(
    '-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----',
    '\bgh[pousr]_[A-Za-z0-9]{20,}\b',
    '\bgithub_pat_[A-Za-z0-9_]{20,}\b',
    '\b(?:AKIA|ASIA)[0-9A-Z]{16}\b',
    '\bAGE-SECRET-KEY-1[A-Z0-9]+\b',
    '\bxox[baprs]-[A-Za-z0-9-]{10,}\b'
)
$scanFiles = @($paths.Values) + @($PSCommandPath)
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
    Phase = '10'
    Scope = 'local/CI ephemeral config, migrations and DB/Redis role foundation; no production deployment'
    Runtimes = @('api-public', 'api-admin', 'worker')
    StaticTests = 8
    IntegrationDataContainers = 2
    DatabaseRoles = @('orvynd_migration', 'api_public', 'api_admin', 'worker', 'orvynd_backup')
    Migrations = @('0000_baseline', '0001_audit_foundation')
    HostPorts = 0
    ProductionDeployment = $false
    Failures = $failures
}
$json = $result | ConvertTo-Json -Depth 5
if ($JsonPath) {
    Set-Content -LiteralPath $JsonPath -Value $json -Encoding utf8
}
Write-Output $json
if ($failures.Count -gt 0) { exit 1 }