param(
    [string]$Workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
    [string]$JsonPath
)

$ErrorActionPreference = 'Stop'
$workspacePath = [IO.Path]::GetFullPath($Workspace)
$evidence = Join-Path $workspacePath 'docs\phase-evidence\phase-07'
$runbookPath = Join-Path $workspacePath 'docs\runbooks\old-workload-decommission.md'
$inventoryPath = Join-Path $evidence 'pre-decommission-inventory.txt'
$postcheckPath = Join-Path $evidence 'post-decommission-check.txt'
$executionLogPath = Join-Path $evidence 'decommission-execution.txt'
$scriptPath = Join-Path $workspacePath 'infra\scripts\phase07-decommission.sh'
$postcheckScriptPath = Join-Path $workspacePath 'infra\scripts\phase07-postcheck.sh'
$testPath = Join-Path $workspacePath 'scripts\tests\old-workload-decommission.test.mjs'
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
$filesOk = (Require-File $inventoryPath 'fresh read-only inventory') -and $filesOk
$filesOk = (Require-File $postcheckPath 'post-decommission check') -and $filesOk
$filesOk = (Require-File $executionLogPath 'decommission execution log') -and $filesOk
$filesOk = (Require-File $runbookPath 'decommission runbook') -and $filesOk
$filesOk = (Require-File $scriptPath 'decommission execution script') -and $filesOk
$filesOk = (Require-File $postcheckScriptPath 'post-decommission check script') -and $filesOk
$filesOk = (Require-File $testPath 'decommission static tests') -and $filesOk
if (-not $filesOk) {
    [pscustomobject]@{ Status = 'FAIL'; Failures = $failures } | ConvertTo-Json -Depth 4
    exit 1
}

$inventory = Get-Content -LiteralPath $inventoryPath -Raw
$postcheck = Get-Content -LiteralPath $postcheckPath -Raw
$executionLog = Get-Content -LiteralPath $executionLogPath -Raw
$runbook = Get-Content -LiteralPath $runbookPath -Raw
$script = Get-Content -LiteralPath $scriptPath -Raw
$postcheckScript = Get-Content -LiteralPath $postcheckScriptPath -Raw

$expectedContainers = [ordered]@{
    'orvynd-staging-velocity-1' = 'fb7c8129c1be5829208406c02a30b60f97c19fbfc1345357fc8551e2e97a402b'
    'orvynd-staging-minestom-1' = '8c33a24e75d7d82a18327ba767286e8c4c26eb5545950e33f5d34be799a0334e'
    'orvynd-staging-web-1' = '2f77ca1ecc36eac43b8824b16f94b93e1a608e6512612b2e3e9ebec7d6bfe32f'
    'orvynd-staging-backend-1' = 'b1b8220a0d83367b0e6f6776ea0eb49f53e372532f837b1da9cd5952181c7d67'
    'orvynd-staging-postgres-1' = '29ac682372fd730aa1f6db29144ecdecef8ebeef6319029432590f2b7a395154'
}
$expectedNetworks = [ordered]@{
    'orvynd-staging_backend' = 'e9e62135dc19c1a0622e471d05d8fca689e350177ce92b0387b6169fa1b14a45'
    'orvynd-staging_data' = '4f0d32993c32c4e69866b814fa5f98160906005292c5db42859fcfa94e2bb4a0'
    'orvynd-staging_edge' = 'c795634f2c04c75a94d3668f499cc10be865a3de5238449feea82ad17f4be100'
    'orvynd-staging_runtime' = 'd92c89f9d48690d79c7022b96242039e0c3413548302be5f8f7b5e80c4963ea6'
}
$expectedImages = @(
    'dd364e6fd7d55c5486e8a3564783bdbe37130efc4912625ce6698698effe1d64',
    'b7b74cfd611aacbe2146afb0b688b1d59fc947eb73872d99b87321be07ca0d6f',
    'c8593c46588efc315b7a449b3bb5a3064d8f8eeed6bd13c9e79001e0dcbf9e2d',
    'ec8a7d8c8d3a81c10cee6dbd8dabb7a43426d57c821409ca898442e37a813707',
    '0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71'
)

Require-Match $inventory '## inventory-complete' 'fresh inventory completion marker'
Require-Match $inventory 'orvynd-staging_postgres-data\|bytes=65839104' 'unchanged old PostgreSQL volume size'
Require-Match $runbook 'Owner kararı: \*\*“Saklanacak veri yok\.”\*\*' 'owner no-data-retention decision'
Require-Match $runbook 'Çalıştırıldı \(2026-12-05\) — \*\*PASS\*\*' 'decommission executed status'
Require-Match $runbook 'docker system prune' 'explicit broad-prune prohibition'
Require-Match $runbook 'Faz 07 ön koşulları' 'decommission preconditions'
Require-Match $runbook 'Windows path' 'server-side compose path limitation'
Require-Match $runbook 'e516934e' 'web container image drift evidence'
Require-Match $runbook 'ec8a7d8c' 'current web image identity'
Require-Match $runbook 'PostgreSQL volume''ü silindikten sonra veri rollback''i yoktur' 'irreversible volume deletion boundary'

Require-Match $postcheck 'phase07-postcheck: PASS' 'post-decommission acceptance result'
Require-Match $postcheck 'old_loopback_listeners=closed' 'old loopback listener closure'
Require-Match $postcheck 'volume_absent=orvynd-staging_postgres-data' 'old volume absence'
Require-Match $postcheck 'default_network_present=bridge' 'default bridge network integrity'
Require-Match $postcheck 'default_network_present=host' 'default host network integrity'
Require-Match $postcheck 'default_network_present=none' 'default none network integrity'
Require-Match $postcheck 'infra=orvynd-infra-caddy-public-1\|state=running\|health=healthy' 'public Caddy health after decommission'
Require-Match $postcheck 'infra=orvynd-infra-caddy-admin-1\|state=running\|health=healthy' 'admin Caddy health after decommission'
Require-Match $postcheck 'infra=orvynd-infra-private-dns-1\|state=running\|health=healthy' 'private DNS health after decommission'
Require-Match $postcheck 'Build Cache\s+156\s+0\s+19\.83GB' 'build cache remains untouched'
Require-Match $executionLog 'owner confirmation and exact scope verified' 'owner execution gate evidence'
Require-Match $executionLog 'post-removal verification PASS' 'post-removal verification evidence'
Require-Match $executionLog 'decommission complete' 'decommission completion marker'
Require-Match $executionLog 'removed volume orvynd-staging_postgres-data' 'volume removal evidence'
if ($executionLog -match '(?i)\bprune\b|\bFAIL\b|error') {
    $failures += 'Execution log contains prune, failure or error output'
}
if ($postcheckScript -match 'docker\s+(rm|rmi|stop|kill|volume\s+rm|network\s+rm|image\s+rm|system\s+prune)') {
    $failures += 'Post-check script contains a destructive Docker command'
}

foreach ($name in $expectedContainers.Keys) {
    Require-Match $script ([regex]::Escape($name)) "script container scope $name"
    Require-Match $script ([regex]::Escape($expectedContainers[$name])) "script container ID $name"
    Require-Match $inventory ([regex]::Escape($expectedContainers[$name])) "fresh inventory container ID $name"
    Require-Match $runbook ([regex]::Escape($name)) "runbook container scope $name"
    Require-Match $postcheck "container_absent=$([regex]::Escape($name))" "post-check container absence $name"
    Require-Match $executionLog "removed container $([regex]::Escape($name))" "execution log container removal $name"
}
foreach ($name in $expectedNetworks.Keys) {
    Require-Match $script ([regex]::Escape($name)) "script network scope $name"
    Require-Match $script ([regex]::Escape($expectedNetworks[$name])) "script network ID $name"
    Require-Match $inventory ([regex]::Escape($expectedNetworks[$name])) "fresh inventory network ID $name"
    Require-Match $runbook ([regex]::Escape($name)) "runbook network scope $name"
    Require-Match $postcheck "network_absent=$([regex]::Escape($name))" "post-check network absence $name"
    Require-Match $executionLog "removed network $([regex]::Escape($name))" "execution log network removal $name"
}
foreach ($id in $expectedImages) {
    Require-Match $script ([regex]::Escape($id)) "script image scope $id"
    Require-Match $inventory ([regex]::Escape($id)) "fresh inventory image ID $id"
    Require-Match $postcheck "image_absent=sha256:$([regex]::Escape($id))" "post-check image absence $id"
    Require-Match $executionLog "removed image sha256:$([regex]::Escape($id))" "execution log image removal $id"
}
Require-Match $script 'orvynd-staging_postgres-data' 'script volume scope'
Require-Match $script "VOLUME_BYTES='65839104'" 'script exact volume byte guard'
Require-Match $script 'ORVYND_PHASE07_OWNER_CONFIRMED' 'owner execution gate'
Require-Match $script 'ORVYND_PHASE07_DATA_DECISION' 'owner data decision gate'
Require-Match $script 'ORVYND_PHASE07_SCOPE' 'owner exact scope gate'
Require-Match $script 'no-data-to-retain' 'owner data decision value'
Require-Match $script '5c-1v-4n-5i' 'owner exact scope value'

$pruneUsed = $script -match 'docker\s+(system|volume|image|builder|container)\s+prune'
if ($pruneUsed) { $failures += 'Decommission script contains a Docker prune operation' }
if ($script -match 'docker\s+compose\s+down') { $failures += 'Decommission script depends on docker compose down' }
$removalLines = @($script -split "`r?`n" | Where-Object { $_ -match '^\s*docker\s+(rm|rmi|stop|volume\s+rm|network\s+rm|image\s+rm)\b' })
if ($removalLines.Count -lt 5) { $failures += 'Explicit removal command set is incomplete' }
foreach ($line in $removalLines) {
    if ($line -match '[*`?]' -or $line -match '\$\(') {
        $failures += "Unsafe removal expansion: $($line.Trim())"
    }
    if ($line -notmatch '"\$\{(name|id|VOLUME_NAME)\}"|"\$\{CONTAINER_NAMES\[@\]\}"') {
        $failures += "Removal is not a single explicit allowlisted name: $($line.Trim())"
    }
}
$executeIndex = $script.IndexOf('execute_decommission()')
$gateIndex = $script.IndexOf('require_execution_confirmation', $executeIndex)
$stopIndex = $script.IndexOf('docker stop', $executeIndex)
if ($executeIndex -lt 0 -or $gateIndex -lt 0 -or $stopIndex -lt 0 -or $gateIndex -gt $stopIndex) {
    $failures += 'Owner gate does not precede destructive execution'
}

$volumeMountLines = [regex]::Matches($inventory, '(?m)^\S+\|id=[a-f0-9]+\|image=[^\r\n]*\|mounts=volume,')
if ($volumeMountLines.Count -ne 1) {
    $failures += "Expected exactly one old container volume mount, found $($volumeMountLines.Count)"
}

$secretPatterns = @(
    '-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----',
    '\bgh[pousr]_[A-Za-z0-9]{20,}\b',
    '\bgithub_pat_[A-Za-z0-9_]{20,}\b',
    '\bAKIA[0-9A-Z]{16}\b',
    '\bxox[baprs]-[A-Za-z0-9-]{10,}\b'
)
$secretHits = @()
foreach ($file in @($inventoryPath, $postcheckPath, $executionLogPath, (Join-Path $evidence 'pre-decommission-execution.txt'), (Join-Path $evidence 'phase-07.md'), $runbookPath, $scriptPath, $postcheckScriptPath, $testPath)) {
    $text = Get-Content -LiteralPath $file -Raw
    foreach ($pattern in $secretPatterns) {
        if ([regex]::IsMatch($text, $pattern)) {
            $secretHits += "$(Split-Path -Leaf $file): $pattern"
        }
    }
}
if ($secretHits.Count -gt 0) { $failures += "High-confidence secret patterns: $($secretHits -join '; ')" }

$result = [pscustomobject]@{
    Status = if ($failures.Count -eq 0) { 'PASS' } else { 'FAIL' }
    TimestampUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    Phase = '07'
    Mode = 'executed'
    DecommissionExecuted = $true
    OwnerDataDecision = 'No data retention required'
    BaselineInventory = 'docs/phase-evidence/phase-01/vds-inventory.txt'
    FreshInventory = 'docs/phase-evidence/phase-07/pre-decommission-inventory.txt'
    ExecutionLog = 'docs/phase-evidence/phase-07/decommission-execution.txt'
    PostDecommissionCheck = 'PASS'
    OldLoopbackListeners = 'closed'
    BuildCachePreserved = $true
    PublicIngress = 'Cloudflare-only; direct origin blocked; Tailscale admin reachable'
    ExpectedContainers = @($expectedContainers.Keys)
    ExpectedVolume = 'orvynd-staging_postgres-data'
    ExpectedVolumeBytes = 65839104
    ExpectedNetworks = @($expectedNetworks.Keys)
    ExpectedImageCount = $expectedImages.Count
    WebContainerImageDrift = 'e516934e... absent from image store; removal target remains ec8a7d8c...'
    PruneUsed = [bool]$pruneUsed
    HighConfidenceSecretPatterns = if ($secretHits.Count) { $secretHits } else { @('none') }
    Failures = if ($failures.Count) { $failures } else { @('none') }
}

$json = $result | ConvertTo-Json -Depth 6
if ($JsonPath) {
    $json | Set-Content -LiteralPath ([IO.Path]::GetFullPath($JsonPath)) -Encoding utf8
}
$json
if ($failures.Count -gt 0) { exit 1 }