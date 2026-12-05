param(
    [string]$JsonPath,
    [string]$PublicIPv4 = '31.57.187.104',
    [string]$TailscaleIPv4 = '100.77.39.120'
)

$ErrorActionPreference = 'Stop'
$results = @()
foreach ($target in @($PublicIPv4, $TailscaleIPv4)) {
    foreach ($port in @(5432, 6379)) {
        $probe = @{
            ComputerName = $target
            Port = $port
            InformationLevel = 'Quiet'
            WarningAction = 'SilentlyContinue'
        }
        $reachable = [bool](Test-NetConnection @probe)
        $results += [pscustomobject]@{
            target = $target
            port = $port
            tcpTestSucceeded = $reachable
            expected = $false
        }
    }
}

$failed = @($results | Where-Object { $_.tcpTestSucceeded -ne $false })
$report = [pscustomobject]@{
    schema = 'phase08-external-negative/v1'
    timestampUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    results = $results
    status = if ($failed.Count -eq 0) { 'PASS' } else { 'FAIL' }
}
$json = $report | ConvertTo-Json -Depth 5
if ($JsonPath) {
    $json | Set-Content -LiteralPath ([IO.Path]::GetFullPath($JsonPath)) -Encoding utf8
}
$json
if ($failed.Count -gt 0) { exit 1 }