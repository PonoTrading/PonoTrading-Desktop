# Development launch from source. Use a short extraction path such as C:\Pono.
param([switch]$Smoke, [switch]$BuildOnly)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Invoke-PonoStep {
    param([string]$Program, [string[]]$Parameters)
    & $Program @Parameters
    if ($LASTEXITCODE -ne 0) { throw "PonoTrading setup stopped at $Program ($LASTEXITCODE)" }
}
foreach ($program in @('uv','pnpm','node')) {
    if (-not (Get-Command $program -ErrorAction SilentlyContinue)) { throw "Install $program first. See the repository README.md" }
}
if ((pnpm --version) -ne '12.15.0') { throw 'Use pnpm 12.15.0' }
if ([int](node -p "process.versions.node.split('.')[0]") -lt 26) { throw 'Use Node 26 or later' }
$env:HERMES_DESKTOP_HERMES_ROOT = $PSScriptRoot
$env:HERMES_DESKTOP_PYTHON = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
$env:HERMES_DESKTOP_CDP_PORT = 'off'
Invoke-PonoStep uv @('sync','--frozen','--extra','web','--no-dev','--python','3.14')
Invoke-PonoStep pnpm @('install','--ignore-scripts','--frozen-lockfile','--filter','./apps/desktop...','--filter','./apps/bootstrap-installer...')
Set-Location apps\desktop
if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) {
    Invoke-PonoStep node @('node_modules/electron/install.js')
}
Invoke-PonoStep node @('scripts/dev-get-windows.mjs')
Invoke-PonoStep node @('scripts/stage-native-deps.mjs')
Invoke-PonoStep pnpm @('exec','vite','build')
Invoke-PonoStep node @('scripts/bundle-electron-main.mjs','--dev')
if ($BuildOnly) { return }
if ($Smoke) { Invoke-PonoStep node @('pono-smoke.cjs') }
else { Invoke-PonoStep pnpm @('exec','electron','.') }
