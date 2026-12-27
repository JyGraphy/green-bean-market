# 생두 사이트 매일 갱신 — 윈도우 PowerShell 버전
#
# GitHub Actions 의 scrape.yml 과 같은 순서로 이 PC 에서 돈다:
#   최신 받기 → 수집(run_all: 스크래퍼·링크검증·가공보강·SQL) → 자가점검 → 데이터 검증
#   → 품절·신상 이상 감지 → (검증 통과 + 변경 있음) 커밋·푸시 → 라이브 점검 → 요약 알림
#
# 집 PC(가정용 IP)에서 돌리면 클라우드에서 막히는 쇼핑몰(블레스빈 등)도 대부분 열린다.
#
# ── 1회 준비 ───────────────────────────────────────────────
#   1) Python 3.11+ 설치 (python.org, 설치 화면에서 "Add python.exe to PATH" 체크)
#   2) Git for Windows 설치 (git-scm.com) 후 저장소 받기:
#        git clone https://github.com/JyGraphy/green-bean-market.git
#      처음 push 할 때 GitHub 로그인 창이 뜨면 로그인한다(이후 자동).
#   3) 휴대폰 알림 주제 저장 (한 번만):
#        setx NTFY_TOPIC greenbean-e5acc50e52f902d0
#      (새 터미널부터 적용)
#
# ── 실행 ───────────────────────────────────────────────────
#   powershell -NoProfile -ExecutionPolicy Bypass -File C:\경로\green-bean-market\scripts\run_local_update.ps1
#
# ── 매일 06:00 자동 실행 (PC 가 켜져 있어야 함) ─────────────
#   schtasks /Create /TN "GreenBeanDaily" /SC DAILY /ST 06:00 /TR "powershell -NoProfile -ExecutionPolicy Bypass -File C:\경로\green-bean-market\scripts\run_local_update.ps1"
#   지우기: schtasks /Delete /TN "GreenBeanDaily" /F

$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

# 한글 출력이 깨지지 않게
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONUTF8 = '1'

function Step($msg) { Write-Host ""; Write-Host "==== $msg ====" -ForegroundColor Cyan }

# ── 0. 파이썬 가상환경 (처음 한 번만 오래 걸림) ──────────────
$Py = Join-Path $Root '.venv\Scripts\python.exe'
if (-not (Test-Path $Py)) {
    Step '가상환경 만들기 (처음 한 번)'
    python -m venv .venv
    & $Py -m pip install --upgrade pip
}
Step '의존성 확인'
& $Py -m pip install -q requests beautifulsoup4 lxml playwright
& $Py -m playwright install chromium | Out-Null

# ── 1. 최신 받기 ───────────────────────────────────────────
Step '최신 코드·데이터 받기'
git pull --rebase origin main
if ($LASTEXITCODE -ne 0) { Write-Host '❌ git pull 실패 — 로컬에 수정한 파일이 있는지 확인하세요 (git status)' -ForegroundColor Red; exit 1 }

# ── 2. 수집 ────────────────────────────────────────────────
Step '수집 (run_all)'
& $Py scrapers/run_all.py 2>&1 | Tee-Object -FilePath run_all.log
$OUT_SCRAPE = if ($LASTEXITCODE -eq 0) { 'success' } else { 'failure' }

Step '사이트 자가 점검'
& $Py scripts/site_selfcheck.py
$OUT_SELFCHECK = if ($LASTEXITCODE -eq 0) { 'success' } else { 'failure' }

Step '데이터 무결성 검증'
& $Py scripts/validate_data.py
$OUT_VALIDATE = if ($LASTEXITCODE -eq 0) { 'success' } else { 'failure' }

Step '품절·신상 이상 감지'
& $Py scripts/anomaly_check.py
$OUT_ANOMALY = if ($LASTEXITCODE -eq 0) { 'success' } else { 'failure' }

# ── 3. 커밋·푸시 (검증 통과 + 변경 있음) ─────────────────────
$DataFiles = @('data/products.json','database.sql','data/product_dates.json','data/update_log.json',
               'data/products_web.json','data/link_check.json','data/process_enrich.json','data/soldout_history.json')
git add -A vault/raw/qa/ 2>$null
git diff --quiet -- $DataFiles; $changed = ($LASTEXITCODE -ne 0)
git diff --cached --quiet -- vault/raw/qa/; if ($LASTEXITCODE -ne 0) { $changed = $true }

$OUT_COMMIT = 'skipped'
if ($OUT_VALIDATE -eq 'success' -and $changed) {
    Step '커밋·푸시'
    git add $DataFiles vault/raw/qa/ 2>$null
    $today = Get-Date -Format 'yyyy-MM-dd'
    git commit -m "로컬 갱신: $today 생두 데이터 업데이트"
    $OUT_COMMIT = 'failure'
    foreach ($i in 1..3) {
        git pull --rebase origin main
        if ($LASTEXITCODE -eq 0) { git push origin HEAD:main }
        if ($LASTEXITCODE -eq 0) { $OUT_COMMIT = 'success'; Write-Host "✅ 푸시 완료 (시도 $i회)"; break }
        Write-Host "⚠️ 푸시 실패 — 재시도 ($i/3)"; Start-Sleep -Seconds ($i * 5)
    }
} elseif ($OUT_VALIDATE -ne 'success') {
    Write-Host '❌ 검증 실패 — 커밋하지 않습니다. 데이터 파일을 원래대로 되돌립니다.' -ForegroundColor Red
    git checkout -- $DataFiles
} else {
    Write-Host '📦 데이터 변경 없음 — 커밋 생략'
}

# ── 4. 라이브 점검 (배포 반영 2분 대기) ─────────────────────
$OUT_HEALTH = 'skipped'
if ($OUT_VALIDATE -eq 'success') {
    if ($OUT_COMMIT -eq 'success') { Step '배포 반영 대기 (2분)'; Start-Sleep -Seconds 120 }
    Step '라이브 헬스체크'
    & $Py scripts/healthcheck.py https://green-bean-market.vercel.app 2>&1 | Tee-Object -FilePath healthcheck.log
    $OUT_HEALTH = if ($LASTEXITCODE -eq 0) { 'success' } else { 'failure' }
}

# ── 5. 요약 알림 ───────────────────────────────────────────
Step '결과 요약'
if (-not $env:NTFY_TOPIC) { $env:NTFY_TOPIC = [Environment]::GetEnvironmentVariable('NTFY_TOPIC', 'User') }
$env:RUN_URL = 'https://green-bean-market.vercel.app'
$env:OUT_SCRAPE = $OUT_SCRAPE; $env:OUT_SELFCHECK = $OUT_SELFCHECK; $env:OUT_VALIDATE = $OUT_VALIDATE
$env:OUT_ANOMALY = $OUT_ANOMALY; $env:OUT_COMMIT = $OUT_COMMIT; $env:OUT_HEALTH = $OUT_HEALTH
& $Py scripts/run_summary.py

Remove-Item -ErrorAction SilentlyContinue run_all.log, healthcheck.log
