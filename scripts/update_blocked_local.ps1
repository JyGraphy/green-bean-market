# 클라우드에서 막히는 업체(블레스빈·루베르로스터리·아마티보)를 윈도우 집 PC 에서 수집·반영
#
# ── 1회 준비 ───────────────────────────────────────────────
#   1) Python 3.11+ (python.org, 설치 화면에서 "Add python.exe to PATH" 체크)
#   2) Git for Windows (git-scm.com), 그리고 PowerShell 에서:
#        cd $HOME
#        git clone https://github.com/JyGraphy/green-bean-market.git
#        setx NTFY_TOPIC greenbean-e5acc50e52f902d0      (휴대폰 알림, 새 창부터 적용)
#   3) 첫 실행은 창 모드로 — 네이버 로그인 창이 뜨면 로그인(이후 저장됨)
#
# ── 실행 ───────────────────────────────────────────────────
#   powershell -NoProfile -ExecutionPolicy Bypass -File $HOME\green-bean-market\scripts\update_blocked_local.ps1
#   뒤에 옵션: -Headless (창 없이) / -NoPush (반영 없이 확인만) / -Only 블레스빈
#
# ── 매일 자동 (예: 07:30, PC 켜져 있어야 함 — 로그인 저장 후) ─
#   schtasks /Create /TN "GreenBeanBlocked" /SC DAILY /ST 07:30 /TR "powershell -NoProfile -ExecutionPolicy Bypass -File %USERPROFILE%\green-bean-market\scripts\update_blocked_local.ps1 -Headless"
#   지우기: schtasks /Delete /TN "GreenBeanBlocked" /F
param([switch]$Headless, [switch]$NoPush, [string[]]$Only)

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONUTF8 = '1'
if (-not $env:NTFY_TOPIC) { $env:NTFY_TOPIC = [Environment]::GetEnvironmentVariable('NTFY_TOPIC', 'User') }

$Py = Join-Path $Root '.venv\Scripts\python.exe'
if (-not (Test-Path $Py)) {
    Write-Host '== 가상환경 만들기 (처음 한 번, 몇 분 걸림) ==' -ForegroundColor Cyan
    python -m venv .venv
    if (-not (Test-Path $Py)) { Write-Host '❌ python 을 찾지 못했습니다 — Python 설치 시 "Add python.exe to PATH" 를 체크했는지 확인' -ForegroundColor Red; exit 1 }
    & $Py -m pip install --upgrade pip
}
& $Py -m pip install -q requests beautifulsoup4 lxml playwright
& $Py -m playwright install chromium | Out-Null

$argsList = @()
if ($Headless) { $argsList += '--headless' }
if ($NoPush)   { $argsList += '--no-push' }
if ($Only)     { $argsList += '--only'; $argsList += $Only }
& $Py scripts/update_blocked_local.py @argsList
exit $LASTEXITCODE
