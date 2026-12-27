"""클라우드(GitHub Actions)에서 막히는 업체만 집 PC 에서 수집해 반영한다.

대상 (2026-12 GitHub 실행 기록 기준, 매일 실패·건너뜀):
  · 블레스빈        — 데이터센터 IP 차단 → 0개 수집 → 기존 데이터만 보존 중
  · 루베르로스터리  — 네이버 스마트스토어, 데이터센터 IP 차단
  · 아마티보        — 네이버 스마트스토어, 데이터센터 IP 차단

가정용 IP 에서는 열리므로 여기서 수집 → 가공방식 보강 → SQL·웹데이터 생성 → 자가점검 →
무결성 검증 → 커밋·푸시 → 휴대폰 알림(ntfy)까지 한다. 수집 0개·급감이면 기존 데이터를
보존한다(guard). 검증 실패면 커밋하지 않고 파일을 되돌린다.

윈도우에서는 scripts/update_blocked_local.ps1 로 실행한다(가상환경·의존성 자동 준비).
직접 실행:
    python scripts/update_blocked_local.py              # 네이버는 크롬 창이 뜸 (처음엔 로그인)
    python scripts/update_blocked_local.py --headless   # 로그인 저장 후 창 없이
    python scripts/update_blocked_local.py --only 블레스빈
"""
import argparse
import json
import os
import subprocess
import sys
import urllib.request
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scrapers'))
os.chdir(ROOT)

NAVER_TARGETS = [  # (store, store_id, category, id_start, landing_url) — update_smartstore_browser_local.py 와 동일
    ('루베르로스터리', 'ruberroastery', '8ae390149e7b4d428507d79d4c1818c8', 950,
     'https://smartstore.naver.com/ruberroastery/category/8ae390149e7b4d428507d79d4c1818c8?cp=1'),
    ('아마티보', 'amativo', 'ALL', 900, None),
]
ALL_STORES = ['블레스빈'] + [t[0] for t in NAVER_TARGETS]

COMMIT_FILES = [
    'data/products.json', 'database.sql', 'data/product_dates.json', 'data/update_log.json',
    'data/products_web.json', 'data/process_enrich.json', 'data/soldout_history.json',
]


def run(cmd, timeout=None):
    print('$', ' '.join(cmd), flush=True)
    try:
        return subprocess.run(cmd, cwd=ROOT, timeout=timeout).returncode
    except subprocess.TimeoutExpired:
        print(f'  ⏱️ 시간 초과 ({timeout}초)')
        return 124


def py(script, *args, timeout=None):
    return run([sys.executable, os.path.join(ROOT, *script.split('/')), *args], timeout=timeout)


def count(store):
    with open(os.path.join(ROOT, 'data', 'products.json'), encoding='utf-8') as f:
        return sum(1 for p in json.load(f)['products'] if p.get('store') == store)


def notify(title, lines, priority=3):
    topic = os.environ.get('NTFY_TOPIC', '').strip()
    print('\n' + title + '\n' + '\n'.join(lines))
    if not topic:
        print('(NTFY_TOPIC 없음 — 휴대폰 알림 생략)')
        return
    body = json.dumps({'topic': topic, 'title': title, 'message': '\n'.join(lines),
                       'tags': ['coffee', 'house'], 'priority': priority,
                       'click': 'https://green-bean-market.vercel.app'}).encode('utf-8')
    try:
        req = urllib.request.Request('https://ntfy.sh/', data=body,
                                     headers={'Content-Type': 'application/json'})
        urllib.request.urlopen(req, timeout=20).read()
        print('📱 알림 보냄')
    except Exception as e:
        print(f'⚠️ 알림 실패: {e}')


def collect_blessbean(results):
    before = count('블레스빈')
    rc = py('scrapers/scraper_blessbean.py', timeout=900)
    after = count('블레스빈')
    if rc == 0 and after > 0:
        results['블레스빈'] = f'✅ {before}→{after}개'
    else:
        results['블레스빈'] = f'⚠️ 수집 실패 — 기존 {before}개 보존'


def collect_naver(targets, headless, results):
    from naver_smartstore import save
    from naver_smartstore_browser import fetch_products_browser
    for store, sid, cat, id_start, landing in targets:
        before = count(store)
        print(f'\n▶ {store} 브라우저 수집 (창 {"없음" if headless else "표시"})', flush=True)
        try:
            items = fetch_products_browser(sid, category=cat, landing_url=landing, headless=headless)
        except Exception as e:
            print(f'❌ {store}: {type(e).__name__}: {e}')
            results[store] = f'⚠️ 수집 실패({type(e).__name__}) — 기존 {before}개 보존'
            continue
        print(f'[{store}] 총 {len(items)}개')
        if not items:
            results[store] = f'⚠️ 0개 — 기존 {before}개 보존'
            continue
        try:
            save(store, items, id_start)  # guard·ID 충돌 방지·비생두 필터 내장
            results[store] = f'✅ {before}→{count(store)}개'
        except SystemExit:
            results[store] = f'⚠️ 급감 가드가 막음 — 기존 {before}개 보존'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--headless', action='store_true', help='네이버 수집을 창 없이 (로그인 저장 후)')
    ap.add_argument('--only', nargs='+', choices=ALL_STORES, help='일부 업체만')
    ap.add_argument('--no-push', action='store_true', help='커밋·푸시하지 않고 결과만 확인')
    a = ap.parse_args()
    stores = a.only or ALL_STORES
    stamp = datetime.now().strftime('%m/%d %H:%M')

    if run(['git', 'pull', '--rebase', 'origin', 'main']) != 0:
        notify(f'❌ 집PC 수집 {stamp}', ['git pull 실패 — 로컬에 고친 파일이 있는지 git status 로 확인'], 4)
        return 1

    results = {}
    if '블레스빈' in stores:
        collect_blessbean(results)
    naver = [t for t in NAVER_TARGETS if t[0] in stores]
    if naver:
        collect_naver(naver, a.headless or os.environ.get('HEADLESS') == '1', results)
    lines = [f'{s}: {results[s]}' for s in stores]

    if run(['git', 'diff', '--quiet', '--', 'data/products.json']) == 0:
        ok = any(v.startswith('✅') for v in results.values())
        notify(f'{"✅" if ok else "⚠️"} 집PC 수집 {stamp} · 변경 없음', lines, 3 if ok else 4)
        return 0 if ok else 1

    py('scripts/enrich_process.py', timeout=900)        # 새 상품 가공방식 보강 (실패해도 진행)
    steps = [('SQL·웹데이터 생성', 'scripts/generate_sql.py'),
             ('사이트 자가점검', 'scripts/site_selfcheck.py'),
             ('데이터 무결성 검증', 'scripts/validate_data.py')]
    for label, script in steps:
        if py(script, timeout=600) != 0:
            run(['git', 'checkout', '--'] + [f for f in COMMIT_FILES if os.path.exists(f)])
            run(['git', 'checkout', '--', 'vault/raw/qa'])  # 자가점검 보고서
            notify(f'❌ 집PC 수집 {stamp} · {label} 실패', lines + ['데이터를 되돌리고 반영하지 않음'], 4)
            return 1

    if a.no_push:
        run(['git', 'checkout', '--'] + [f for f in COMMIT_FILES if os.path.exists(f)])
        run(['git', 'checkout', '--', 'vault/raw/qa'])
        notify(f'🧪 집PC 수집 {stamp} · 확인만(되돌림)', lines)
        return 0

    run(['git', 'add', '--'] + [f for f in COMMIT_FILES if os.path.exists(f)])
    run(['git', 'add', '-A', '--', 'vault/raw/qa'])  # 자가점검 보고서 (안 넣으면 pull --rebase 가 막힘)
    names = '·'.join(s for s in stores if results[s].startswith('✅'))
    run(['git', 'commit', '-m', f'집PC 수집: {datetime.now():%Y-%m-%d} {names}'])
    for i in range(3):
        if run(['git', 'pull', '--rebase', 'origin', 'main']) == 0 and \
           run(['git', 'push', 'origin', 'HEAD:main']) == 0:
            notify(f'✅ 집PC 수집 {stamp} · 사이트 반영', lines + ['약 1~2분 뒤 사이트에 보입니다'])
            return 0
    notify(f'⚠️ 집PC 수집 {stamp} · 푸시 실패', lines + ['커밋은 PC에 있음 — git push origin HEAD:main 재시도'], 4)
    return 1


if __name__ == '__main__':
    sys.exit(main())
