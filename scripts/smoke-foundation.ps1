param(
    [int]$WebPort = 43120,
    [int]$AdminPort = 43121,
    [int]$PublicApiPort = 43122,
    [int]$AdminApiPort = 43123,
    [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$isWindowsPlatform = [System.Runtime.InteropServices.RuntimeInformation]::IsOSPlatform(
    [System.Runtime.InteropServices.OSPlatform]::Windows
)
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path $workspace 'docs/phase-evidence/phase-02/smoke'
}
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null

$processes = @()
$results = [ordered]@{}
$runtimeSecretDirectory = Join-Path $OutputDirectory 'runtime-config-secrets'
New-Item -ItemType Directory -Force -Path $runtimeSecretDirectory | Out-Null

function Set-BackendDataEnvironment {
    param(
        [Parameter(Mandatory = $true)][string]$Identity,
        [Parameter(Mandatory = $true)][string]$Role
    )

    $databasePath = Join-Path $runtimeSecretDirectory "$Identity-database-url"
    $redisPath = Join-Path $runtimeSecretDirectory "$Identity-redis-url"
    [System.IO.File]::WriteAllText(
        $databasePath,
        "postgresql://$Role`:synthetic-database-password@127.0.0.1:5432/orvynd`n",
        [System.Text.Encoding]::ASCII
    )
    [System.IO.File]::WriteAllText(
        $redisPath,
        "redis://$Role`:synthetic-redis-password@127.0.0.1:6379/0`n",
        [System.Text.Encoding]::ASCII
    )

    $env:ORVYND_RUNTIME_IDENTITY = $Identity
    $env:ORVYND_DATABASE_URL_FILE = $databasePath
    $env:ORVYND_REDIS_URL_FILE = $redisPath
    if ($Identity -eq 'api-admin') {
        $sessionPath = Join-Path $runtimeSecretDirectory 'admin-session-secret'
        $mfaPath = Join-Path $runtimeSecretDirectory 'admin-mfa-key'
        [System.IO.File]::WriteAllText(
            $sessionPath,
            "synthetic-admin-session-secret-32bytes-minimum`n",
            [System.Text.Encoding]::ASCII
        )
        [System.IO.File]::WriteAllText(
            $mfaPath,
            "synthetic-admin-mfa-key-32bytes-minimum`n",
            [System.Text.Encoding]::ASCII
        )
        $env:ORVYND_ADMIN_SESSION_FILE = $sessionPath
        $env:ORVYND_MFA_KEY_FILE = $mfaPath
    }
}

function Assert-PortFree {
    param([int]$Port)
    $listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    $inUse = @($listeners | Where-Object { $_.Port -eq $Port }).Count -gt 0
    if ($inUse) {
        throw "Smoke port $Port is already in use"
    }
}

function Start-LoggedProcess {
    param(
        [string]$Name,
        [string]$WorkingDirectory,
        [string[]]$Arguments
    )

    $stdout = Join-Path $OutputDirectory "$Name.stdout.log"
    $stderr = Join-Path $OutputDirectory "$Name.stderr.log"
    $startOptions = @{
        FilePath = 'node'
        ArgumentList = $Arguments
        WorkingDirectory = $WorkingDirectory
        PassThru = $true
        RedirectStandardOutput = $stdout
        RedirectStandardError = $stderr
    }
    if ($isWindowsPlatform) {
        $startOptions.WindowStyle = 'Hidden'
    }
    $process = Start-Process @startOptions
    $script:processes += $process
    return $process
}

function Wait-HttpStatus {
    param(
        [string]$Uri,
        [int]$ExpectedStatus,
        [int]$TimeoutSeconds = 45
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        try {
            $response = Invoke-WebRequest -Uri $Uri -UseBasicParsing -SkipHttpErrorCheck -TimeoutSec 3
            if ([int]$response.StatusCode -eq $ExpectedStatus) {
                return $response
            }
        } catch {
            # Process may still be starting.
        }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)

    throw "Timed out waiting for $Uri to return HTTP $ExpectedStatus"
}

function Wait-LogText {
    param(
        [string]$Path,
        [string]$Pattern,
        [int]$TimeoutSeconds = 30
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        if (Test-Path -LiteralPath $Path) {
            $text = Get-Content -LiteralPath $Path -Raw -ErrorAction SilentlyContinue
            if ($text -match $Pattern) {
                return $text
            }
        }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)

    throw "Timed out waiting for log pattern '$Pattern' in $Path"
}

function Wait-WorkerStartup {
    param(
        [Parameter(Mandatory = $true)]$Process,
        [Parameter(Mandatory = $true)][string]$StdoutPath,
        [Parameter(Mandatory = $true)][string]$StderrPath,
        [int]$TimeoutSeconds = 30
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        $stdout = if (Test-Path -LiteralPath $StdoutPath) {
            Get-Content -LiteralPath $StdoutPath -Raw -ErrorAction SilentlyContinue
        } else {
            ''
        }
        if ($stdout -match 'Worker runtime ready') {
            return [ordered]@{ mode = 'ready'; log = $stdout; error = '' }
        }
        $stderr = if (Test-Path -LiteralPath $StderrPath) {
            Get-Content -LiteralPath $StderrPath -Raw -ErrorAction SilentlyContinue
        } else {
            ''
        }
        if ($stderr -match 'Worker bootstrap failed') {
            if ($stderr -match 'synthetic-database-password|synthetic-redis-password') {
                throw 'Worker failure log exposed synthetic credentials'
            }
            $Process.Refresh()
            return [ordered]@{
                mode = 'data-services-unavailable'
                log = $stdout
                error = $stderr.Trim()
            }
        }
        $Process.Refresh()
        if ($Process.HasExited) {
            if ($Process.ExitCode -eq 0) {
                throw 'Worker exited successfully instead of remaining available'
            }
            throw "Worker exited without the reviewed bootstrap failure marker: $stderr"
        }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)

    throw "Timed out waiting for worker startup in $StdoutPath"
}

try {
    foreach ($port in @($WebPort, $AdminPort, $PublicApiPort, $AdminApiPort)) {
        Assert-PortFree $port
    }

    $web = Start-LoggedProcess -Name 'web' -WorkingDirectory (Join-Path $workspace 'apps/web') -Arguments @('node_modules/next/dist/bin/next', 'start', '-p', "$WebPort")
    $admin = Start-LoggedProcess -Name 'admin' -WorkingDirectory (Join-Path $workspace 'apps/admin') -Arguments @('node_modules/next/dist/bin/next', 'start', '-p', "$AdminPort")

    $env:ORVYND_API_HOST = '127.0.0.1'
    $env:ORVYND_PUBLIC_API_PORT = "$PublicApiPort"
    Set-BackendDataEnvironment -Identity 'api-public' -Role 'api_public'
    $publicApi = Start-LoggedProcess -Name 'api-public' -WorkingDirectory (Join-Path $workspace 'apps/api') -Arguments @('dist/public-main.js')

    $env:ORVYND_ADMIN_API_PORT = "$AdminApiPort"
    Set-BackendDataEnvironment -Identity 'api-admin' -Role 'api_admin'
    $adminApi = Start-LoggedProcess -Name 'api-admin' -WorkingDirectory (Join-Path $workspace 'apps/api') -Arguments @('dist/admin-main.js')

    Set-BackendDataEnvironment -Identity 'worker' -Role 'worker'
    $worker = Start-LoggedProcess -Name 'worker' -WorkingDirectory (Join-Path $workspace 'apps/worker') -Arguments @('dist/main.js')

    $webResponse = Wait-HttpStatus -Uri "http://127.0.0.1:$WebPort/" -ExpectedStatus 200
    $adminResponse = Wait-HttpStatus -Uri "http://127.0.0.1:$AdminPort/" -ExpectedStatus 200
    Wait-HttpStatus -Uri "http://127.0.0.1:$PublicApiPort/api/v1/foundation-smoke" -ExpectedStatus 404 | Out-Null
    Wait-HttpStatus -Uri "http://127.0.0.1:$AdminApiPort/api/v1/foundation-smoke" -ExpectedStatus 404 | Out-Null

    $publicLog = Wait-LogText -Path (Join-Path $OutputDirectory 'api-public.stdout.log') -Pattern 'Public API listening'
    $adminLog = Wait-LogText -Path (Join-Path $OutputDirectory 'api-admin.stdout.log') -Pattern 'Admin API listening'
    $workerStartup = Wait-WorkerStartup `
        -Process $worker `
        -StdoutPath (Join-Path $OutputDirectory 'worker.stdout.log') `
        -StderrPath (Join-Path $OutputDirectory 'worker.stderr.log')

    if ($webResponse.Content -notmatch 'Orvynd') {
        throw 'Public web smoke content did not contain Orvynd'
    }
    if ($adminResponse.Content -notmatch 'Orvynd Admin') {
        throw 'Admin smoke content did not contain Orvynd Admin'
    }
    if ($adminResponse.Content -notmatch 'noindex' -or $adminResponse.Content -notmatch 'nofollow') {
        throw 'Admin smoke response did not contain noindex/nofollow robots metadata'
    }
    $worker.Refresh()
    if ($worker.HasExited) {
        throw 'Worker exited instead of remaining available for runtime isolation checks'
    }

    $results.web = [ordered]@{ status = [int]$webResponse.StatusCode; url = "http://127.0.0.1:$WebPort/"; pid = $web.Id }
    $results.admin = [ordered]@{ status = [int]$adminResponse.StatusCode; url = "http://127.0.0.1:$AdminPort/"; robots = 'noindex,nofollow'; pid = $admin.Id }
    $results.publicApi = [ordered]@{ status = 404; expectedRoute = 'unimplemented smoke route'; log = $publicLog.Trim(); pid = $publicApi.Id }
    $results.adminApi = [ordered]@{ status = 404; expectedRoute = 'unimplemented smoke route'; log = $adminLog.Trim(); pid = $adminApi.Id }
    $results.worker = [ordered]@{
        running = -not $worker.HasExited
        mode = $workerStartup.mode
        log = $workerStartup.log.Trim()
        bootstrapError = $workerStartup.error
        pid = $worker.Id
    }
    $results.status = 'PASS'
} catch {
    $results.status = 'FAIL'
    $results.error = $_.Exception.Message
    throw
} finally {
    foreach ($process in $processes) {
        if ($process -and -not $process.HasExited) {
            Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
            try {
                $process.WaitForExit(5000) | Out-Null
            } catch {
                # Best-effort cleanup.
            }
        }
    }
    Remove-Item -LiteralPath $runtimeSecretDirectory -Recurse -Force -ErrorAction SilentlyContinue

    $results.processesStopped = @($processes | ForEach-Object { $_.HasExited }) -notcontains $false
    $results | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $OutputDirectory 'smoke-result.json') -Encoding utf8
}

if ($results.status -ne 'PASS') {
    exit 1
}

$results | ConvertTo-Json -Depth 6