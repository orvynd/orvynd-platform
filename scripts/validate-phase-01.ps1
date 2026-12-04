param(
    [string]$Workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path,
    [string]$JsonPath
)

$ErrorActionPreference = 'Stop'
$workspacePath = [IO.Path]::GetFullPath($Workspace)
$evidence = Join-Path $workspacePath 'docs\phase-evidence\phase-01'
$runbookPath = Join-Path $workspacePath 'docs\runbooks\old-workload-decommission.md'
$vdsPath = Join-Path $evidence 'vds-inventory.txt'
$postcheckPath = Join-Path $evidence 'vds-postcheck.txt'
$keeneticPath = Join-Path $evidence 'keenetic-inventory.txt'
$sshOptionsPath = Join-Path $evidence 'keenetic-ssh-options.txt'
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
$filesOk = (Require-File $vdsPath 'VDS inventory') -and $filesOk
$filesOk = (Require-File $postcheckPath 'VDS postcheck') -and $filesOk
$filesOk = (Require-File $keeneticPath 'Keenetic inventory') -and $filesOk
$filesOk = (Require-File $sshOptionsPath 'Keenetic SSH option evidence') -and $filesOk
$filesOk = (Require-File $runbookPath 'decommission runbook') -and $filesOk
if (-not $filesOk) {
    [pscustomobject]@{ Status = 'FAIL'; Failures = $failures } | ConvertTo-Json -Depth 4
    exit 1
}

$vds = Get-Content -LiteralPath $vdsPath -Raw
$post = Get-Content -LiteralPath $postcheckPath -Raw
$keenetic = Get-Content -LiteralPath $keeneticPath -Raw
$sshOptions = Get-Content -LiteralPath $sshOptionsPath -Raw
$runbook = Get-Content -LiteralPath $runbookPath -Raw

Require-Match $vds 'Operating System: Ubuntu 24\.04 LTS' 'Ubuntu 24.04 LTS'
Require-Match $vds 'cpu_count=4' '4 vCPU'
Require-Match $vds 'server=29\.10\.1' 'Docker server version'
Require-Match $vds 'Docker Compose version v5\.8\.1' 'Docker Compose version'
Require-Match $vds 'tailscale_cli_not_found' 'VDS Tailscale absence baseline'
Require-Match $vds '(?m)^Status: inactive\s*$' 'inactive UFW baseline'
Require-Match $vds '(?m)^permitrootlogin yes\s*$' 'root SSH baseline'
Require-Match $vds '(?m)^passwordauthentication yes\s*$' 'password SSH baseline'
Require-Match $vds '(?m)^human_users=\s*$' 'no regular human user baseline'
Require-Match $vds 'inventory-complete' 'VDS inventory completion'
Require-Match $post 'postcheck-complete' 'VDS postcheck completion'

$expectedContainers = @(
    'orvynd-staging-velocity-1',
    'orvynd-staging-minestom-1',
    'orvynd-staging-web-1',
    'orvynd-staging-backend-1',
    'orvynd-staging-postgres-1'
)
foreach ($name in $expectedContainers) {
    Require-Match $vds ([regex]::Escape("/$name|")) "container $name"
}

$expectedNetworks = @(
    'orvynd-staging_backend',
    'orvynd-staging_data',
    'orvynd-staging_edge',
    'orvynd-staging_runtime'
)
foreach ($name in $expectedNetworks) {
    Require-Match $vds ([regex]::Escape("$name|id=")) "network $name"
}

$expectedImages = @(
    'dd364e6fd7d55c5486e8a3564783bdbe37130efc4912625ce6698698effe1d64',
    'b7b74cfd611aacbe2146afb0b688b1d59fc947eb73872d99b87321be07ca0d6f',
    'c8593c46588efc315b7a449b3bb5a3064d8f8eeed6bd13c9e79001e0dcbf9e2d',
    'ec8a7d8c8d3a81c10cee6dbd8dabb7a43426d57c821409ca898442e37a813707',
    '0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71'
)
foreach ($id in $expectedImages) {
    Require-Match $vds $id "image $id"
    Require-Match $post $id "postcheck image $id"
}

Require-Match $vds 'orvynd-staging_postgres-data\|driver=local' 'old PostgreSQL volume'
Require-Match $vds 'orvynd-staging_postgres-data\|bytes=65839104' 'old PostgreSQL volume baseline size'
Require-Match $vds '127\.0\.0\.1:25577' 'velocity loopback listener'
Require-Match $vds '127\.0\.0\.1:3000' 'web loopback listener'

$initialContainerState = @($vds -split "`r?`n" | Where-Object { $_ -match '^/orvynd-staging-[^|]+\|id=.*\|status=running\|' } | Sort-Object)
$postContainerState = @($post -split "`r?`n" | Where-Object { $_ -match '^/orvynd-staging-[^|]+\|id=.*\|status=running\|' } | Sort-Object)
$containerStateDiff = @(Compare-Object $initialContainerState $postContainerState)
if ($initialContainerState.Count -ne 5 -or $containerStateDiff.Count -gt 0) {
    $failures += 'VDS container state changed during read-only inventory'
}

$initialVolumeState = @($vds -split "`r?`n" | Where-Object { $_ -match '^orvynd-staging_postgres-data\|driver=.*\|mountpoint=.*\|labels=' } | Sort-Object)
$postVolumeState = @($post -split "`r?`n" | Where-Object { $_ -match '^orvynd-staging_postgres-data\|driver=.*\|mountpoint=.*\|labels=' } | Sort-Object)
if (@(Compare-Object $initialVolumeState $postVolumeState).Count -gt 0) {
    $failures += 'VDS volume state changed during read-only inventory'
}

$networkLinePattern = '^(bridge|host|none|orvynd-staging_[^|]+)\|id=.*\|driver=.*\|scope=.*\|internal=.*\|subnets=.*\|containers='
$initialNetworkState = @($vds -split "`r?`n" | Where-Object { $_ -match $networkLinePattern } | Sort-Object)
$postNetworkState = @($post -split "`r?`n" | Where-Object { $_ -match $networkLinePattern } | Sort-Object)
if (@(Compare-Object $initialNetworkState $postNetworkState).Count -gt 0) {
    $failures += 'VDS network state changed during read-only inventory'
}

Require-Match $keenetic 'manufacturer: Keenetic Ltd\.' 'Keenetic manufacturer'
Require-Match $keenetic 'model: Hopper \(KN-3811\)' 'Keenetic model'
Require-Match $keenetic 'release: 5\.01\.C\.9\.0-3' 'Keenetic firmware release'
Require-Match $keenetic 'title: 5\.1\.9' 'Keenetic firmware title'
Require-Match $keenetic 'arch: aarch64' 'Keenetic architecture'
Require-Match $keenetic '/dev/sda2 /opt ext4 rw' 'USB ext4 mount'
Require-Match $keenetic 'ssh=/opt/bin/ssh' 'SSH client'
Require-Match $keenetic 'scp=/opt/bin/scp' 'SCP client'
Require-Match $keenetic 'dbclient=/opt/bin/dbclient' 'Dropbear fallback client'
Require-Match $keenetic 'sha256sum=/opt/bin/sha256sum' 'SHA-256 tool'
Require-Match $keenetic 'tar=/opt/usr/bin/tar' 'tar tool'
Require-Match $keenetic 'gzip=/opt/usr/bin/gzip' 'gzip tool'
Require-Match $keenetic 'curl=/opt/bin/curl' 'HTTPS client'
Require-Match $keenetic 'tailscale_connected=yes' 'Tailscale connected state'
Require-Match $keenetic 'long version: 1\.104\.4' 'Tailscale version'
Require-Match $keenetic 'crond=/opt/sbin/crond' 'cron daemon binary'
Require-Match $keenetic 'crontab=/opt/bin/crontab' 'crontab binary'
Require-Match $keenetic '(?m)^\s*\d+\s+root\s+\d+\s+S\s+cron -s\s*$' 'running cron process'
Require-Match $keenetic '/opt/etc/ssl/certs/ca-certificates\.crt\|readable=yes' 'CA bundle'
Require-Match $keenetic 'curl_example_exit=0' 'HTTPS request success'
Require-Match $keenetic 'http_code=200 ssl_verify_result=0' 'HTTPS certificate verification'
Require-Match $keenetic 'capability-inventory-complete' 'Keenetic inventory completion'
Require-Match $sshOptions 'dropbear_batchmode_option=accepted' 'Dropbear BatchMode support'
Require-Match $sshOptions 'StrictHostKeyChecking' 'host key checking option support'

$usbLine = @($keenetic -split "`r?`n" | Where-Object { $_ -match '^/dev/sda2\s+\d+\s+\d+\s+\d+\s+\d+%\s+/opt\s*$' } | Select-Object -First 1)
$usbAvailableKiB = 0
if ($usbLine.Count -eq 1 -and $usbLine[0] -match '^/dev/sda2\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s+/opt\s*$') {
    $usbAvailableKiB = [int64]$Matches[3]
} else {
    $failures += 'Unable to parse Keenetic USB free space'
}
if ($usbAvailableKiB -le 0) { $failures += 'Keenetic USB free space is not positive' }

$transportGaps = @()
foreach ($tool in @('sftp', 'rsync', 'openssl', 'timeout')) {
    if ($keenetic -match "(?m)^$tool=not_found\s*$") { $transportGaps += $tool }
}

Require-Match $runbook 'Owner kararı: \*\*“Saklanacak veri yok\.”\*\*' 'owner no-data-retention decision'
Require-Match $runbook 'henüz çalıştırılmadı' 'decommission not executed marker'
Require-Match $runbook 'docker system prune' 'explicit broad-prune prohibition'
Require-Match $runbook 'Faz 07 ön koşulları' 'decommission preconditions'
Require-Match $runbook 'Windows path' 'server-side compose path limitation'
foreach ($name in $expectedContainers + $expectedNetworks) {
    Require-Match $runbook ([regex]::Escape($name)) "runbook scope $name"
}
Require-Match $runbook 'orvynd-staging_postgres-data' 'runbook volume scope'

$secretPatterns = @(
    '-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----',
    '\bgh[pousr]_[A-Za-z0-9]{20,}\b',
    '\bgithub_pat_[A-Za-z0-9_]{20,}\b',
    '\bAKIA[0-9A-Z]{16}\b',
    '\bxox[baprs]-[A-Za-z0-9-]{10,}\b'
)
$secretHits = @()
$scanFiles = @(Get-ChildItem -LiteralPath $evidence -File | Where-Object { $_.Extension -in '.txt', '.json', '.md' })
$scanFiles += Get-Item -LiteralPath $runbookPath
foreach ($file in $scanFiles) {
    $text = Get-Content -LiteralPath $file.FullName -Raw
    foreach ($pattern in $secretPatterns) {
        if ([regex]::IsMatch($text, $pattern)) {
            $secretHits += "$($file.Name): $pattern"
        }
    }
}
if ($secretHits.Count -gt 0) { $failures += "High-confidence secret patterns: $($secretHits -join '; ')" }

$result = [pscustomobject]@{
    Status = if ($failures.Count -eq 0) { 'PASS' } else { 'FAIL' }
    TimestampUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    VDS = [pscustomobject]@{
        OS = 'Ubuntu 24.04 LTS'
        CPU = 4
        MemoryBytes = 8326926336
        RootDiskBytes = 63289004032
        RootAvailableBytes = 35625037824
        OldContainers = $expectedContainers
        OldContainerStateUnchanged = ($containerStateDiff.Count -eq 0)
        OldVolume = 'orvynd-staging_postgres-data'
        OldVolumeBytes = 65839104
        OldNetworks = $expectedNetworks
        OldImageCount = $expectedImages.Count
        Docker = '29.10.1'
        Compose = '5.8.1'
        TailscaleInstalled = $false
        UFWActive = $false
        RootPasswordSshEnabled = $true
    }
    Keenetic = [pscustomobject]@{
        Model = 'Keenetic Hopper (KN-3811)'
        Firmware = '5.1.9 / 5.01.C.9.0-3'
        Architecture = 'aarch64'
        TailscaleVersion = '1.104.4'
        TailscaleConnected = $true
        USBFilesystem = 'ext4'
        USBAvailableKiB = $usbAvailableKiB
        SSHClient = 'Dropbear 2026.94'
        BatchModeSupported = $true
        Scheduler = 'cron running'
        HTTPSVerification = 'HTTP 200, ssl_verify_result=0'
        NonEssentialMissingTools = $transportGaps
    }
    OwnerDataDecision = 'No data retention required'
    DecommissionExecuted = $false
    ReadOnlyStateComparison = if ($containerStateDiff.Count -eq 0 -and @(Compare-Object $initialVolumeState $postVolumeState).Count -eq 0 -and @(Compare-Object $initialNetworkState $postNetworkState).Count -eq 0) { 'unchanged' } else { 'changed' }
    HighConfidenceSecretPatterns = if ($secretHits.Count) { $secretHits } else { @('none') }
    Failures = if ($failures.Count) { $failures } else { @('none') }
}

if ($JsonPath) {
    $result | ConvertTo-Json -Depth 7 | Set-Content -LiteralPath ([IO.Path]::GetFullPath($JsonPath)) -Encoding utf8
}
$result | ConvertTo-Json -Depth 7
if ($failures.Count -gt 0) { exit 1 }