param(
    [string]$Workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
    [string]$JsonPath,
    [ValidateSet('Prepare', 'Executed')]
    [string]$Mode = 'Prepare'
)

$ErrorActionPreference = 'Stop'
$workspacePath = [IO.Path]::GetFullPath($Workspace)
$evidence = Join-Path $workspacePath 'docs\phase-evidence\phase-08'
$runbookPath = Join-Path $workspacePath 'docs\runbooks\isolated-postgresql-redis.md'
$composePath = Join-Path $workspacePath 'infra\data\compose.yaml'
$redisPath = Join-Path $workspacePath 'infra\data\redis.conf'
$testComposePath = Join-Path $workspacePath 'infra\data\compose.test.yaml'
$testRedisPath = Join-Path $workspacePath 'infra\data\redis.test.conf'
$dataScriptPath = Join-Path $workspacePath 'infra\scripts\phase08-data.sh'
$postcheckScriptPath = Join-Path $workspacePath 'infra\scripts\phase08-postcheck.sh'
$provisionScriptPath = Join-Path $workspacePath 'infra\scripts\phase08-provision-secrets.sh'
$testPath = Join-Path $workspacePath 'scripts\tests\phase08-data.test.mjs'
$integrationTestPath = Join-Path $workspacePath 'scripts\tests\phase08-integration.test.mjs'
$externalScriptPath = Join-Path $workspacePath 'scripts\phase08-external-negative.ps1'
$inventoryPath = Join-Path $evidence 'pre-phase-inventory.txt'
$phaseDocPath = Join-Path $evidence 'phase-08.md'
$executionPath = Join-Path $evidence 'execution.txt'
$postcheckPath = Join-Path $evidence 'postcheck.txt'
$persistencePath = Join-Path $evidence 'persistence-reboot.txt'
$externalPath = Join-Path $evidence 'external-negative.json'
$prepareExternalPath = Join-Path $evidence 'external-negative-prepare.json'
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
    if ($Text -notmatch $Pattern) { $script:failures += "Missing/invalid $Label" }
}

$filesOk = $true
foreach ($file in @(
    @{ Path = $inventoryPath; Label = 'pre-phase inventory' },
    @{ Path = $phaseDocPath; Label = 'phase evidence summary' },
    @{ Path = $runbookPath; Label = 'data isolation runbook' },
    @{ Path = $composePath; Label = 'data Compose configuration' },
    @{ Path = $redisPath; Label = 'Redis configuration' },
    @{ Path = $testComposePath; Label = 'test Compose overlay' },
    @{ Path = $testRedisPath; Label = 'test Redis configuration' },
    @{ Path = $dataScriptPath; Label = 'data execution script' },
    @{ Path = $postcheckScriptPath; Label = 'data postcheck script' },
    @{ Path = $provisionScriptPath; Label = 'secret provisioning script' },
    @{ Path = $testPath; Label = 'static isolation tests' },
    @{ Path = $integrationTestPath; Label = 'ephemeral Docker integration tests' },
    @{ Path = $externalScriptPath; Label = 'external negative-test script' },
    @{ Path = $prepareExternalPath; Label = 'preparation external negative evidence' }
)) {
    $filesOk = (Require-File $file.Path $file.Label) -and $filesOk
}
if (-not $filesOk) {
    [pscustomobject]@{ Status = 'FAIL'; Phase = '08'; Mode = $Mode; Failures = $failures } | ConvertTo-Json -Depth 4
    exit 1
}

$inventory = Get-Content -LiteralPath $inventoryPath -Raw
$phaseDoc = Get-Content -LiteralPath $phaseDocPath -Raw
$runbook = Get-Content -LiteralPath $runbookPath -Raw
$compose = Get-Content -LiteralPath $composePath -Raw
$redis = Get-Content -LiteralPath $redisPath -Raw
$testCompose = Get-Content -LiteralPath $testComposePath -Raw
$testRedis = Get-Content -LiteralPath $testRedisPath -Raw
$dataScript = Get-Content -LiteralPath $dataScriptPath -Raw
$postcheckScript = Get-Content -LiteralPath $postcheckScriptPath -Raw
$provisionScript = Get-Content -LiteralPath $provisionScriptPath -Raw
$externalScript = Get-Content -LiteralPath $externalScriptPath -Raw

$postgresImage = 'postgres:18\.7-alpine3\.23@sha256:339a86bf416979bb4d3d2e30a1f9e096e7302564faff4151b804cf53463059d5'
$redisImage = 'redis:8\.8\.5-alpine3\.23@sha256:83d8462d991ddfb50e6d9602c6b04392599574d3a7c29285b8e39736b1c59d75'

Require-Match $inventory '## baseline-complete' 'baseline completion marker'
Require-Match $inventory 'orvynd-infra-caddy-public-1' 'baseline public Caddy'
Require-Match $inventory 'orvynd-infra-caddy-admin-1' 'baseline admin Caddy'
Require-Match $inventory 'orvynd-infra-private-dns-1' 'baseline private DNS'
if ($inventory -match 'orvynd-data-(postgres|redis)|:5432\s|:6379\s') {
    $failures += 'Baseline unexpectedly contains data resources or listeners'
}

Require-Match $compose '(?m)^name: orvynd-data$' 'isolated Compose project'
Require-Match $compose $postgresImage 'PostgreSQL exact image/digest'
Require-Match $compose $redisImage 'Redis exact image/digest'
Require-Match $compose '(?m)^\s+internal: true$' 'internal data network'
Require-Match $compose 'subnet: 172\.24\.0\.0/24' 'data subnet'
Require-Match $compose 'ipv4_address: 172\.24\.0\.10' 'PostgreSQL static address'
Require-Match $compose 'ipv4_address: 172\.24\.0\.20' 'Redis static address'
Require-Match $compose 'name: orvynd-data-postgres' 'PostgreSQL explicit volume'
Require-Match $compose 'name: orvynd-data-redis' 'Redis explicit volume'
Require-Match $compose 'PGDATA: /var/lib/postgresql/18/docker' 'PG18 data path'
Require-Match $compose '--auth-host=scram-sha-256 --auth-local=scram-sha-256' 'SCRAM-only PostgreSQL authentication'
Require-Match $compose "entrypoint: \['/usr/local/bin/redis-server'\]" 'module-free Redis entrypoint'
Require-Match $compose 'mem_limit: 1g' 'PostgreSQL memory limit'
Require-Match $compose 'mem_limit: 256m' 'Redis memory limit'
Require-Match $compose "max-size: '10m'" 'bounded log size'
Require-Match $compose "max-file: '3'" 'bounded log files'
if ($compose -match '(?m)^\s+ports:|0\.0\.0\.0|\[::\]|docker\.sock') {
    $failures += 'Data Compose contains a host port, wildcard listener or Docker socket'
}

Require-Match $redis '(?m)^bind 127\.0\.0\.1 172\.24\.0\.20$' 'Redis explicit listener'
Require-Match $redis '(?m)^aclfile /etc/redis/users\.acl$' 'Redis ACL file'
Require-Match $redis '(?m)^hide-user-data-from-log yes$' 'Redis user-data log redaction'
Require-Match $redis '(?m)^appendonly yes$' 'Redis AOF'
Require-Match $redis '(?m)^appendfsync everysec$' 'Redis AOF sync policy'
Require-Match $redis '(?m)^save 900 1$' 'Redis RDB snapshot'
Require-Match $redis '(?m)^maxmemory 192mb$' 'Redis maxmemory'
Require-Match $redis '(?m)^maxmemory-policy noeviction$' 'Redis no-eviction policy'
Require-Match $testRedis '(?m)^save ""$' 'test RDB disable'
Require-Match $testRedis '(?m)^maxmemory 8mb$' 'test Redis maxmemory'
Require-Match $testCompose 'name: orvynd-data-test' 'separate test project'
Require-Match $testCompose 'name: orvynd-data-test-postgres' 'separate test PostgreSQL volume'
Require-Match $testCompose 'name: orvynd-data-test-redis' 'separate test Redis volume'

foreach ($gate in @(
    'ORVYND_PHASE08_OWNER_CONFIRMED',
    'ORVYND_PHASE08_SCOPE',
    'ORVYND_PHASE08_CONFIGURATION',
    'ORVYND_PHASE08_WINDOW_CONFIRMED',
    'ORVYND_PHASE08_REBOOT_ACCEPTED',
    '2c-2v-1n-0hostports',
    'pg18\.7-redis8\.8\.5-aof-192mb'
)) {
    Require-Match $dataScript $gate "owner gate $gate"
}
if ($dataScript -match 'docker\s+(system|volume|image|builder|container)\s+prune|docker\s+compose\s+down|docker\s+(rm|rmi|stop|kill|volume\s+rm|network\s+rm|image\s+rm)\b') {
    $failures += 'Data execution script contains a destructive/removal operation'
}
$executeIndex = $dataScript.IndexOf('execute_baseline()')
$gateIndex = $dataScript.IndexOf('require_execution_confirmation', $executeIndex)
$preflightIndex = $dataScript.IndexOf('verify_preconditions', $executeIndex)
$upIndex = $dataScript.IndexOf('compose up', $executeIndex)
if ($executeIndex -lt 0 -or $gateIndex -lt 0 -or $preflightIndex -lt 0 -or $upIndex -lt 0 -or $gateIndex -gt $upIndex -or $preflightIndex -gt $upIndex) {
    $failures += 'Execution gates do not precede resource creation'
}
if ($postcheckScript -match 'docker\s+(rm|rmi|stop|kill|start|restart|volume\s+rm|network\s+rm|image\s+rm|system\s+prune|compose\s+up|compose\s+down)\b') {
    $failures += 'Postcheck script contains a mutating Docker operation'
}
if ($postcheckScript -cmatch '\b(SAVE|BGSAVE|BGREWRITEAOF|SET|DEL|DROP|CREATE|INSERT)\b') {
    $failures += 'Postcheck script contains a data mutation command'
}
Require-Match $provisionScript 'openssl rand -hex 48' 'random secret generation'
Require-Match $provisionScript 'openssl dgst -sha256' 'Redis ACL verifier hash'
Require-Match $provisionScript 'user default off' 'Redis default user disabled'
Require-Match $provisionScript 'root -g 70 -m 0440' 'PostgreSQL secret permissions'
Require-Match $provisionScript 'root -g 1000 -m 0440' 'Redis secret permissions'
Require-Match $externalScript 'phase08-external-negative/v1' 'external negative evidence schema'
Require-Match $externalScript '31\.57\.187\.104' 'external public target'
Require-Match $externalScript '100\.77\.39\.120' 'external Tailscale target'
Require-Match $externalScript '5432' 'PostgreSQL external negative port'
Require-Match $externalScript '6379' 'Redis external negative port'

Require-Match $runbook '18\.7-alpine3\.23' 'runbook PostgreSQL version'
Require-Match $runbook '8\.8\.5-alpine3\.23' 'runbook Redis version'
Require-Match $runbook '172\.24\.0\.0/24' 'runbook data subnet'
Require-Match $runbook '192mb|192 MB' 'runbook Redis maxmemory'
Require-Match $runbook 'Faz 24' 'backup/restore gate'
Require-Match $runbook 'synthetic-write' 'synthetic persistence procedure'
Require-Match $runbook '(?i)kontrollü reboot|controlled reboot' 'controlled reboot procedure'
Require-Match $runbook '(?i)prune' 'prune prohibition'
Require-Match $runbook 'external-negative-prepare\.json' 'preparation external evidence boundary'
Require-Match $phaseDoc 'PENDING_OWNER_GATES|Durum:\**\s*\**PASS' 'honest phase state'

$executionState = 'not-started'
$productionAcceptance = 'PENDING_OWNER_GATES'
if ($Mode -eq 'Prepare') {
    if ($phaseDoc -match 'Durum:\s*PASS') {
        $executionState = 'executed-evidence-present'
    }
    $prepareExternal = Get-Content -LiteralPath $prepareExternalPath -Raw | ConvertFrom-Json
    if ($prepareExternal.schema -ne 'phase08-external-negative/v1' -or $prepareExternal.status -ne 'PASS' -or @($prepareExternal.results).Count -ne 4) {
        $failures += 'Preparation external negative evidence is invalid or not a pre-execution PASS'
    }
    foreach ($result in @($prepareExternal.results)) {
        if ($result.tcpTestSucceeded -ne $false) {
            $failures += "Preparation external port unexpectedly open: $($result.target):$($result.port)"
        }
    }
} else {
    $executionState = 'executed'
    $productionAcceptance = 'PASS'
    foreach ($file in @(
        @{ Path = $executionPath; Label = 'execution evidence' },
        @{ Path = $postcheckPath; Label = 'postcheck evidence' },
        @{ Path = $persistencePath; Label = 'persistence/reboot evidence' },
        @{ Path = $externalPath; Label = 'external negative evidence' }
    )) {
        $filesOk = (Require-File $file.Path $file.Label) -and $filesOk
    }
    if ($filesOk) {
        $execution = Get-Content -LiteralPath $executionPath -Raw
        $postcheck = Get-Content -LiteralPath $postcheckPath -Raw
        $persistence = Get-Content -LiteralPath $persistencePath -Raw
        $external = Get-Content -LiteralPath $externalPath -Raw | ConvertFrom-Json
        Require-Match $execution 'owner gates verified' 'owner gate evidence'
        Require-Match $execution 'pinned image digest verification PASS' 'image digest evidence'
        Require-Match $execution 'isolated data baseline execution complete' 'execution completion'
        Require-Match $postcheck 'phase08-postcheck: PASS' 'postcheck acceptance'
        Require-Match $postcheck 'host_data_listeners=none' 'no host data listener'
        Require-Match $postcheck 'data_network:internal=true' 'internal data network evidence'
        Require-Match $postcheck 'redis:maxmemory_policy=noeviction' 'Redis no-eviction evidence'
        Require-Match $postcheck 'redis:unauthenticated_ping=denied' 'Redis auth negative test'
        Require-Match $postcheck 'redis:invalid_password=denied' 'Redis invalid-password negative test'
        Require-Match $postcheck 'postgres:invalid_password=denied' 'PostgreSQL invalid-password negative test'
        Require-Match $postcheck 'postgres:trust_rules=0' 'PostgreSQL no-trust-auth evidence'
        Require-Match $postcheck ([regex]::Escape('redis:loaded_modules=[{"name":"vectorset","ver":1,"path":"","args":[]}]')) 'Redis built-in-only module inventory evidence'
        Require-Match $postcheck 'data_path:postgres_to_redis=reachable' 'data network PostgreSQL to Redis path'
        Require-Match $postcheck 'data_path:redis_to_postgres=reachable' 'data network Redis to PostgreSQL path'
        if ($postcheck -match 'phase08-postcheck: FAIL|FAIL:') {
            $failures += 'Postcheck evidence contains a failure'
        }
        Require-Match $persistence 'synthetic persistence verification PASS' 'post-reboot persistence proof'
        Require-Match $persistence 'synthetic persistence markers removed' 'synthetic cleanup proof'
        Require-Match $phaseDoc 'Durum:\**\s*\**PASS' 'executed phase status'
        if ($external.schema -ne 'phase08-external-negative/v1' -or $external.status -ne 'PASS' -or -not $external.results -or @($external.results).Count -ne 4) {
            $failures += 'External negative evidence schema/status/result set is invalid'
        } else {
            $expectedEndpoints = @(
                '31.57.187.104:5432',
                '31.57.187.104:6379',
                '100.77.39.120:5432',
                '100.77.39.120:6379'
            ) | Sort-Object
            $actualEndpoints = @($external.results | ForEach-Object { "$($_.target):$($_.port)" } | Sort-Object)
            if (Compare-Object $expectedEndpoints $actualEndpoints) {
                $failures += 'External negative evidence target/port set is invalid'
            }
            foreach ($result in @($external.results)) {
                if ($result.tcpTestSucceeded -ne $false) {
                    $failures += "External port unexpectedly open: $($result.target):$($result.port)"
                }
            }
        }
    }
}

$secretPatterns = @(
    '-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----',
    '\bgh[pousr]_[A-Za-z0-9]{20,}\b',
    '\bgithub_pat_[A-Za-z0-9_]{20,}\b',
    '\b(?:AKIA|ASIA)[0-9A-Z]{16}\b',
    '\bAGE-SECRET-KEY-1[0-9A-Z]+\b',
    '\bxox[baprs]-[A-Za-z0-9-]{10,}\b'
)
$secretHits = @()
foreach ($file in @($inventoryPath, $phaseDocPath, $runbookPath, $composePath, $redisPath, $testComposePath, $testRedisPath, $dataScriptPath, $postcheckScriptPath, $provisionScriptPath, $testPath, $integrationTestPath, $externalScriptPath, $prepareExternalPath, $PSCommandPath)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { continue }
    $text = Get-Content -LiteralPath $file -Raw
    foreach ($pattern in $secretPatterns) {
        if ([regex]::IsMatch($text, $pattern)) {
            $secretHits += "$(Split-Path -Leaf $file): $pattern"
        }
    }
}
if ($Mode -eq 'Executed') {
    foreach ($file in @($executionPath, $postcheckPath, $persistencePath, $externalPath)) {
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { continue }
        $text = Get-Content -LiteralPath $file -Raw
        foreach ($pattern in $secretPatterns) {
            if ([regex]::IsMatch($text, $pattern)) {
                $secretHits += "$(Split-Path -Leaf $file): $pattern"
            }
        }
    }
}
if ($secretHits.Count -gt 0) { $failures += "High-confidence secret patterns: $($secretHits -join '; ')" }

$result = [pscustomobject]@{
    Status = if ($failures.Count -eq 0) { 'PASS' } else { 'FAIL' }
    TimestampUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    Phase = '08'
    Mode = $Mode
    ExecutionState = $executionState
    ProductionAcceptance = $productionAcceptance
    Project = 'orvynd-data'
    Network = 'orvynd-data-data (internal, 172.24.0.0/24)'
    PostgreSQL = '18.7-alpine3.23; 1 GB; SCRAM-SHA-256'
    Redis = '8.8.5-alpine3.23; 256 MB limit; 192 MB maxmemory; noeviction; AOF+RDB'
    HostPorts = 'none'
    Secrets = 'root-provisioned; container-group read; no evidence values'
    PrePhaseInventory = 'docs/phase-evidence/phase-08/pre-phase-inventory.txt'
    HighConfidenceSecretPatterns = if ($secretHits.Count) { $secretHits } else { @('none') }
    Failures = if ($failures.Count) { $failures } else { @('none') }
}

$json = $result | ConvertTo-Json -Depth 6
if ($JsonPath) {
    $json | Set-Content -LiteralPath ([IO.Path]::GetFullPath($JsonPath)) -Encoding utf8
}
$json
if ($failures.Count -gt 0) { exit 1 }