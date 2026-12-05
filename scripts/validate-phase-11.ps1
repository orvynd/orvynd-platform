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
    phase = Join-Path $workspacePath 'docs\phase-evidence\phase-11\phase-11.md'
    integrationEvidence = Join-Path $workspacePath 'docs\phase-evidence\phase-11\local-integration.txt'
    staticEvidence = Join-Path $workspacePath 'docs\phase-evidence\phase-11\local-static.txt'
    runtimeRegressionEvidence = Join-Path $workspacePath 'docs\phase-evidence\phase-11\local-runtime-regression.txt'
    packageJson = Join-Path $workspacePath 'package.json'
    uiPackage = Join-Path $workspacePath 'packages\ui\package.json'
    uiEntry = Join-Path $workspacePath 'packages\ui\src\index.ts'
    tokens = Join-Path $workspacePath 'packages\ui\src\tokens.ts'
    tokenTest = Join-Path $workspacePath 'packages\ui\src\index.test.ts'
    themeTest = Join-Path $workspacePath 'packages\ui\src\theme.test.ts'
    theme = Join-Path $workspacePath 'packages\ui\src\theme.tsx'
    form = Join-Path $workspacePath 'packages\ui\src\form.tsx'
    dialog = Join-Path $workspacePath 'packages\ui\src\dialog.tsx'
    styles = Join-Path $workspacePath 'packages\ui\styles.css'
    fontLicense = Join-Path $workspacePath 'packages\ui\fonts\OFL.txt'
    webPackage = Join-Path $workspacePath 'apps\web\package.json'
    adminPackage = Join-Path $workspacePath 'apps\admin\package.json'
    webLayout = Join-Path $workspacePath 'apps\web\app\layout.tsx'
    adminLayout = Join-Path $workspacePath 'apps\admin\app\layout.tsx'
    webDockerfile = Join-Path $workspacePath 'apps\web\Dockerfile'
    adminDockerfile = Join-Path $workspacePath 'apps\admin\Dockerfile'
    webPreview = Join-Path $workspacePath 'apps\web\app\ui-preview\page.tsx'
    adminPreview = Join-Path $workspacePath 'apps\admin\app\ui-preview\page.tsx'
    bootstrap = Join-Path $workspacePath 'apps\web\public\theme-bootstrap.js'
    playwright = Join-Path $workspacePath 'playwright.config.mjs'
    browserTests = Join-Path $workspacePath 'tests\ui\phase11.spec.mjs'
    staticTest = Join-Path $workspacePath 'scripts\tests\phase11-runtime.test.mjs'
    integrationTest = Join-Path $workspacePath 'scripts\tests\phase11-integration.test.mjs'
    ciWorkflow = Join-Path $workspacePath '.github\workflows\ci.yml'
    ciVerifier = Join-Path $workspacePath 'scripts\verify-ci-config.mjs'
}

$filesOk = $true
foreach ($entry in $paths.GetEnumerator()) {
    $filesOk = (Require-File $entry.Value $entry.Key) -and $filesOk
}
if (-not $filesOk) {
    $result = [pscustomobject]@{ Status = 'FAIL'; Phase = '11'; Failures = $failures }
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
    'Button',
    'TextField',
    'Dialog',
    'ThemeToggle',
    'contrastRatio',
    'themeColors',
    'designTokens'
)) {
    Require-Match $text.uiEntry ([regex]::Escape($token)) "UI export $token"
}
foreach ($token in @('dark', 'light', 'typography', 'spacing', 'radius', 'shadow', 'motion', 'zIndex')) {
    Require-Match $text.tokens ([regex]::Escape($token)) "token $token"
}
foreach ($token in @(
    ':focus-visible',
    'outline: 3px solid',
    'prefers-reduced-motion: reduce',
    "[data-theme='light']",
    '@font-face',
    'font-display: swap'
)) {
    Require-Match $text.styles ([regex]::Escape($token)) "stylesheet $token"
}
Require-Match $text.tokenTest 'toBeGreaterThanOrEqual\(4\.5\)' 'text contrast test'
Require-Match $text.tokenTest 'toBeGreaterThanOrEqual\(3\)' 'non-text contrast test'
Require-Match $text.themeTest 'storage denied' 'storage failure handling test'

foreach ($token in @('htmlFor={inputId}', 'aria-describedby', 'aria-invalid', 'aria-errormessage', 'role="alert"')) {
    Require-Match $text.form ([regex]::Escape($token)) "form $token"
}
foreach ($token in @('showModal()', 'aria-labelledby', 'onKeyDown', "event.key !== 'Tab'", 'onCancel')) {
    Require-Match $text.dialog ([regex]::Escape($token)) "dialog $token"
}

foreach ($entry in @(
    @{ manifest = $text.webPackage; layout = $text.webLayout; label = 'public' },
    @{ manifest = $text.adminPackage; layout = $text.adminLayout; label = 'admin' }
)) {
    Require-Match $entry.manifest '"@orvynd/ui": "workspace:\*"' "$($entry.label) UI dependency"
    Require-Match $entry.layout "import '@orvynd/ui/styles.css'" "$($entry.label) UI stylesheet"
    Require-Match $entry.layout '<html lang="en" data-theme="dark"' "$($entry.label) dark default"
    Require-Match $entry.layout 'theme-bootstrap.js' "$($entry.label) external theme bootstrap"
}
Require-Match $text.adminLayout 'index: false' 'admin noindex'
Require-Match $text.adminLayout 'follow: false' 'admin nofollow'
Require-Match $text.webDockerfile 'apps/web/public ./apps/web/public' 'web runtime public assets'
Require-Match $text.adminDockerfile 'apps/admin/public ./apps/admin/public' 'admin runtime public assets'
Require-Match $text.bootstrap "localStorage.getItem\('orvynd-color-scheme'\)" 'theme key'
Require-Match $text.bootstrap "theme === 'dark' \|\| theme === 'light'" 'strict theme bootstrap'

foreach ($preview in @($text.webPreview, $text.adminPreview)) {
    Require-Match $preview "export const dynamic = 'force-dynamic'" 'dynamic UI preview'
    Require-Match $preview "process.env.ORVYND_UI_PREVIEW !== '1'" 'UI preview gate'
    Require-Match $preview 'notFound\(\)' 'UI preview notFound gate'
    Require-Match $preview 'index: false, follow: false, nocache: true' 'UI preview noindex'
}

foreach ($token in @(
    'toHaveScreenshot',
    'AxeBuilder',
    'wcag22aa',
    'reducedMotion',
    'toHaveAccessibleErrorMessage',
    'toBeFocused',
    "page.keyboard.press('Escape')",
    'desktop',
    'mobile'
)) {
    Require-Match $text.browserTests ([regex]::Escape($token)) "browser test $token"
}
Require-Match $text.playwright '127\.0\.0\.1:3000' 'public browser target'
Require-Match $text.playwright '127\.0\.0\.1:3010' 'admin browser target'
Require-Match $text.playwright 'snapshotPathTemplate' 'platform-aware snapshot paths'
if ($text.playwright -match 'updateSnapshots\s*:|ignoreSnapshots\s*:\s*true') {
    $failures += 'Playwright configuration allows silent snapshot changes'
}

Require-Match $text.packageJson '"test:phase11": "node --test scripts/tests/phase11-runtime\.test\.mjs"' 'Phase 11 static command'
Require-Match $text.packageJson '"test:phase11:integration"' 'Phase 11 integration command'
Require-Match $text.packageJson '"@playwright/test": "1\.65\.2"' 'pinned Playwright'
Require-Match $text.packageJson '"@axe-core/playwright": "4\.14\.1"' 'pinned axe Playwright'
Require-Match $text.packageJson '"axe-core": "4\.14\.1"' 'pinned axe core'
Require-Match $text.ciWorkflow 'playwright install --with-deps chromium' 'CI browser install'
Require-Match $text.ciWorkflow 'pnpm test:phase11' 'CI Phase 11 static gate'
Require-Match $text.ciWorkflow 'pnpm test:phase11:integration' 'CI Phase 11 integration gate'
Require-Match $text.ciVerifier "'pnpm test:phase11'" 'CI verifier Phase 11 static command'
Require-Match $text.ciVerifier "'pnpm test:phase11:integration'" 'CI verifier Phase 11 integration command'

Require-Match $text.integrationEvidence 'phase11-integration: PASS' 'integration evidence PASS'
Require-Match $text.integrationEvidence 'visual snapshots=10' 'visual snapshot evidence'
Require-Match $text.integrationEvidence 'axe violations=0' 'axe evidence'
Require-Match $text.integrationEvidence 'Playwright tests=14' 'browser test count'
Require-Match $text.staticEvidence 'fail 0' 'static evidence failure count'
Require-Match $text.runtimeRegressionEvidence 'phase09-integration: PASS' 'runtime isolation regression PASS'
Require-Match $text.runtimeRegressionEvidence 'standalone public theme bootstrap' 'standalone public asset runtime check'
Require-Match $text.phase '(?i)\*\*Durum:\*\*\s*\*\*PASS\*\*' 'Phase 11 PASS status'
Require-Match $text.phase '(?i)Production deployment:\**\s*(Yok|None)' 'no production deployment'
Require-Match $text.phase '(?i)axe|WCAG' 'accessibility evidence'
Require-Match $text.phase '(?i)rollback|ileri fix|forward-fix' 'rollback/forward-fix note'
Require-Match $text.integrationTest 'phase11-integration: PASS' 'integration completion marker'
Require-Match $text.integrationTest 'ORVYND_REQUIRE_PHASE11_BROWSER' 'explicit browser gate marker'

$screenshotRoot = Join-Path $workspacePath 'tests\ui\__screenshots__\phase11.spec.mjs'
$expectedScreenshots = @()
foreach ($project in @('public-chromium', 'admin-chromium')) {
    foreach ($name in @('primitives-dark-desktop', 'primitives-light-desktop', 'primitives-dark-mobile', 'primitives-light-mobile', 'dialog-open-dark')) {
        $expectedScreenshots += "$name-$project-linux.png"
    }
}
foreach ($screenshot in $expectedScreenshots) {
    $null = Require-File (Join-Path $screenshotRoot $screenshot) "Linux visual baseline $screenshot"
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
    Phase = '11'
    Scope = 'local/CI design tokens, accessible UI primitives, theme persistence, axe and visual regression'
    Themes = @('dark', 'light')
    Primitives = @('Button', 'TextField', 'ThemeToggle', 'Dialog')
    Browser = 'Chromium'
    StaticTests = 10
    BrowserTests = 14
    VisualSnapshots = 10
    AxeViolations = 0
    KeyboardFocusChecks = 2
    ProductionDeployment = $false
    Failures = $failures
}
$json = $result | ConvertTo-Json -Depth 5
if ($JsonPath) {
    Set-Content -LiteralPath $JsonPath -Value $json -Encoding utf8
}
Write-Output $json
if ($failures.Count -gt 0) { exit 1 }