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
    phase = Join-Path $workspacePath 'docs\phase-evidence\phase-12\phase-12.md'
    staticEvidence = Join-Path $workspacePath 'docs\phase-evidence\phase-12\local-static.txt'
    integrationEvidence = Join-Path $workspacePath 'docs\phase-evidence\phase-12\local-integration.txt'
    runtimeEvidence = Join-Path $workspacePath 'docs\phase-evidence\phase-12\local-runtime-regression.txt'
    packageJson = Join-Path $workspacePath 'package.json'
    webPackage = Join-Path $workspacePath 'apps\web\package.json'
    webDockerfile = Join-Path $workspacePath 'apps\web\Dockerfile'
    webLayout = Join-Path $workspacePath 'apps\web\app\layout.tsx'
    siteLayout = Join-Path $workspacePath 'apps\web\app\(site)\layout.tsx'
    siteShell = Join-Path $workspacePath 'apps\web\app\site-shell.tsx'
    siteStyles = Join-Path $workspacePath 'apps\web\app\site.css'
    home = Join-Path $workspacePath 'apps\web\app\(site)\page.tsx'
    notFound = Join-Path $workspacePath 'apps\web\app\not-found.tsx'
    notFoundContent = Join-Path $workspacePath 'apps\web\app\not-found-content.tsx'
    siteNotFound = Join-Path $workspacePath 'apps\web\app\(site)\not-found.tsx'
    diagnostics = Join-Path $workspacePath 'apps\web\app\diagnostics\client-ip\route.ts'
    coreClientIp = Join-Path $workspacePath 'packages\core\src\client-ip.ts'
    coreClientIpTest = Join-Path $workspacePath 'packages\core\src\client-ip.test.ts'
    caddyProduction = Join-Path $workspacePath 'infra\caddy-public\Caddyfile.production'
    caddySnippet = Join-Path $workspacePath 'infra\caddy-public\orvynd-client-ip.caddy'
    browserTests = Join-Path $workspacePath 'tests\ui\phase12.spec.mjs'
    proxyTests = Join-Path $workspacePath 'tests\ui\phase12-proxy.spec.mjs'
    staticTest = Join-Path $workspacePath 'scripts\tests\phase12-runtime.test.mjs'
    integrationTest = Join-Path $workspacePath 'scripts\tests\phase12-integration.test.mjs'
    ciWorkflow = Join-Path $workspacePath '.github\workflows\ci.yml'
    ciVerifier = Join-Path $workspacePath 'scripts\verify-ci-config.mjs'
}

$filesOk = $true
foreach ($entry in $paths.GetEnumerator()) {
    $filesOk = (Require-File $entry.Value $entry.Key) -and $filesOk
}
if (-not $filesOk) {
    $result = [pscustomobject]@{ Status = 'FAIL'; Phase = '12'; Failures = $failures }
    $json = $result | ConvertTo-Json -Depth 4
    if ($JsonPath) { Set-Content -LiteralPath $JsonPath -Value $json -Encoding utf8 }
    Write-Output $json
    exit 1
}

$text = @{}
foreach ($entry in $paths.GetEnumerator()) {
    $text[$entry.Key] = Get-Content -LiteralPath $entry.Value -Raw
}

foreach ($token in @(
    'Primary navigation',
    'Mobile navigation',
    'Footer navigation',
    'Skip to main content',
    '<details className="orvynd-mobile-nav">',
    '<summary className="orvynd-mobile-nav__summary">',
    '<ThemeToggle />'
)) {
    Require-Match $text.siteShell ([regex]::Escape($token)) "site shell $token"
}
foreach ($token in @('@media (max-width: 52rem)', '@media (max-width: 30rem)', '.orvynd-mobile-nav', 'min-height: 2.75rem')) {
    Require-Match $text.siteStyles ([regex]::Escape($token)) "responsive style $token"
}
foreach ($section in @('projects', 'documentation', 'changelog')) {
    Require-Match $text.siteShell ([regex]::Escape("/#$section")) "navigation $section"
    Require-Match $text.home ([regex]::Escape("id=`"$section`"")) "home section $section"
}
Require-Match $text.home 'Build better\. Play with confidence\.' 'landing headline'
Require-Match $text.notFound 'Page not found \| Orvynd' '404 title'
Require-Match $text.notFound 'robots: \{ index: false, follow: false, nocache: true \}' '404 robots'
Require-Match $text.notFound '<SiteFrame>' '404 site frame'
Require-Match $text.notFoundContent 'id="main-content"' '404 main landmark'
Require-Match $text.notFoundContent 'Return home' '404 home action'
Require-Match $text.siteNotFound '<NotFoundContent />' 'nested 404 content'

foreach ($token in @(
    "CANONICAL_CLIENT_IP_HEADER = 'x-orvynd-client-ip'",
    'parseCanonicalClientIp',
    'resolveCanonicalClientIp',
    'isIpv4',
    'isIpv6'
)) {
    Require-Match $text.coreClientIp ([regex]::Escape($token)) "client IP contract $token"
}
Require-Match $text.coreClientIp "candidate\.includes\('%'\)" 'zone-index rejection'
Require-Match $text.coreClientIpTest '1::2::3' 'IPv6 negative case'
Require-Match $text.coreClientIpTest '::ffff:192\.0\.2\.1' 'IPv4-embedded IPv6 case'
Require-Match $text.webPackage '"@orvynd/core": "workspace:\*"' 'web core dependency'
Require-Match $text.webDockerfile 'pnpm --filter @orvynd/core build' 'web image core build'

foreach ($token in @(
    'trusted_proxies_strict',
    'client_ip_headers CF-Connecting-IP X-Forwarded-For',
    'import /etc/caddy/cloudflare-trusted-proxies.caddy',
    'bind 172.22.0.10'
)) {
    Require-Match $text.caddyProduction ([regex]::Escape($token)) "Caddy production $token"
}
foreach ($token in @(
    'header_up X-Orvynd-Client-IP {client_ip}',
    'header_up X-Forwarded-For {client_ip}',
    'header_up -CF-Connecting-IP'
)) {
    Require-Match $text.caddySnippet ([regex]::Escape($token)) "Caddy snippet $token"
}
Require-Match $text.diagnostics "process\.env\.ORVYND_CLIENT_IP_DIAGNOSTICS !== '1'" 'diagnostics gate'
Require-Match $text.diagnostics 'resolveCanonicalClientIp\(request\.headers\)' 'canonical header consumer'
Require-Match $text.diagnostics 'no-store' 'diagnostics no-store'
Require-Match $text.diagnostics 'noindex, nofollow, noarchive' 'diagnostics noindex'

foreach ($token in @('AxeBuilder', 'wcag22aa', 'toHaveScreenshot', 'mobile-menu-open-dark', 'toBeFocused')) {
    Require-Match $text.browserTests ([regex]::Escape($token)) "browser test $token"
}
foreach ($token in @('CF-Connecting-IP', 'X-Forwarded-For', 'X-Orvynd-Client-IP', 'direct untrusted proxy')) {
    Require-Match $text.proxyTests ([regex]::Escape($token)) "proxy test $token"
}

Require-Match $text.packageJson '"test:phase12": "node --test scripts/tests/phase12-runtime\.test\.mjs"' 'static command'
Require-Match $text.packageJson '"test:phase12:integration".*phase12-integration\.test\.mjs' 'integration command'
Require-Match $text.ciWorkflow 'pnpm test:phase12' 'CI static gate'
Require-Match $text.ciWorkflow 'pnpm test:phase12:integration' 'CI integration gate'
Require-Match $text.ciVerifier "'pnpm test:phase12'" 'CI verifier static command'
Require-Match $text.ciVerifier "'pnpm test:phase12:integration'" 'CI verifier integration command'

Require-Match $text.staticEvidence 'fail 0' 'static evidence failure count'
Require-Match $text.integrationEvidence 'visual snapshots=6' 'visual snapshot count'
Require-Match $text.integrationEvidence 'axe violations=0' 'axe evidence'
Require-Match $text.integrationEvidence 'trusted proxy and direct-header spoof tests=2' 'proxy evidence'
Require-Match $text.integrationEvidence 'Playwright tests=9' 'browser test count'
Require-Match $text.integrationEvidence 'phase12-integration: PASS' 'integration PASS'
Require-Match $text.runtimeEvidence 'phase09-integration: PASS' 'runtime regression PASS'
Require-Match $text.phase '(?i)\*\*Durum:\*\*\s*\*\*PASS\*\*' 'Phase 12 PASS'
Require-Match $text.phase '(?i)Production deployment:\**\s*(Yok|None)' 'no production deployment'
Require-Match $text.phase '(?i)rollback|forward-fix' 'rollback note'

$screenshotRoot = Join-Path $workspacePath 'tests\ui\__screenshots__\phase12.spec.mjs'
$expectedScreenshots = @()
foreach ($platform in @('win32', 'linux')) {
    foreach ($name in @(
        'shell-dark-desktop',
        'shell-light-desktop',
        'shell-dark-mobile',
        'shell-light-mobile',
        'mobile-menu-open-dark',
        'not-found-dark-desktop'
    )) {
        $expectedScreenshots += "$name-public-chromium-$platform.png"
    }
}
foreach ($screenshot in $expectedScreenshots) {
    $null = Require-File (Join-Path $screenshotRoot $screenshot) "visual baseline $screenshot"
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
    Phase = '12'
    Scope = 'local/CI public web shell, branded 404, visual/axe/keyboard and trusted proxy verification'
    HeaderFooterNavigation = $true
    MobileDisclosure = $true
    BrandedNoindex404 = $true
    TrustedProxySpoofTests = 2
    StaticTests = 9
    BrowserTests = 9
    VisualSnapshots = 12
    AxeViolations = 0
    ProductionDeployment = $false
    Failures = $failures
}
$json = $result | ConvertTo-Json -Depth 5
if ($JsonPath) {
    Set-Content -LiteralPath $JsonPath -Value $json -Encoding utf8
}
Write-Output $json
if ($failures.Count -gt 0) { exit 1 }
