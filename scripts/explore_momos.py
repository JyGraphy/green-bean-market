#!/usr/bin/env python3
"""임시 점검 (머지 안 함): 커피리브레·오월의숲 링크 실태 + 커피리브레 새 구조 + 오월의숲 감소 확인."""
import json, os, sys, re
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scrapers'))
import requests
from common import HEADERS
import browser_session as bs

P = json.load(open('data/products.json'))['products']
def urls(store): return [p['url'] for p in P if p['store'] == store]

print('=== 1. 일반 요청으로 저장 링크 열기 ===')
for store in ('커피리브레', '오월의숲', '캅카와'):
    for u in urls(store)[:2]:
        for m in ('head', 'get'):
            try:
                r = requests.request(m, u, headers=HEADERS, timeout=20, allow_redirects=True)
                print(f'{store} {m.upper()} {r.status_code} hist={[h.status_code for h in r.history]} final={r.url[:110]} len={len(r.content)}')
            except Exception as e:
                print(f'{store} {m.upper()} ERR {type(e).__name__}')

print('\n=== 2. 브라우저로 저장 링크 열기 ===')
s = bs.browser_session()
for store in ('커피리브레', '오월의숲'):
    for u in urls(store)[:3]:
        try:
            r = s._browser_get(u, 30) if s._ensure_browser() else None
            t = re.search(r'<title>(.*?)</title>', r.text, re.S)
            print(f'{store} {r.status_code} final={r.url[:100]} title={(t.group(1).strip() if t else "")[:60]} len={len(r.text)} 가격={"원" in r.text}')
        except Exception as e:
            print(f'{store} ERR {e}')

print('\n=== 3. 커피리브레 구조 ===')
home = s._browser_get('https://coffeelibre.kr/', 30)
links = sorted(set(re.findall(r'href="([^"]*(?:cate_no=\d+|/category/[^"]+))"', home.text)))
for l in links[:80]: print('  cat', l)
for txt in set(re.findall(r'>([^<>]{0,20}생두[^<>]{0,20})<', home.text)): print('  생두텍스트', txt.strip())
for u in ('https://coffeelibre.kr/product/list.html?cate_no=57', 'https://coffeelibre.kr/category/생두소분/57/'):
    r = s._browser_get(u, 30)
    pa = re.findall(r'href="([^"]*/product/[^"]+)"', r.text)
    print(f'  LIST {u} → {r.status_code} final={r.url} len={len(r.text)} product링크={len(pa)}')
    for x in sorted(set(pa))[:15]: print('     ', x[:140])
    for txt in re.findall(r'\[소분\][^<]{0,60}', r.text)[:10]: print('     소분:', txt)
    if 'list' in u:
        # 목록을 그리는 스크립트/AJAX 흔적
        for k in re.findall(r'(/exec/front/[^"\']+|/api/[^"\']+|xans-product-listnormal[^"\']*)', r.text)[:15]: print('     js:', k)
# 렌더된 DOM + 네트워크 요청
pg = s._page
reqs = []
pg.on('request', lambda rq: reqs.append(rq.url) if rq.resource_type in ('xhr', 'fetch', 'document') else None)
pg.goto('https://coffeelibre.kr/product/list.html?cate_no=57', wait_until='networkidle', timeout=60000)
pg.wait_for_timeout(4000)
pg.mouse.wheel(0, 20000); pg.wait_for_timeout(3000)
an = pg.eval_on_selector_all('a', "els => els.map(e => [e.href, (e.innerText||'').trim().slice(0,60)])")
prod = [a for a in an if 'product' in a[0] and a[1]]
print(f'  DOM a={len(an)} product+text={len(prod)} url={pg.url}')
for a in prod[:40]: print('     ', a[1], '|', a[0][:120])
print('  menu:', [a for a in an if '생두' in a[1]][:20])
for u in reqs[:40]: print('   req', u[:150])

print('\n=== 4. 오월의숲 감소 확인 ===')
import scraper_mayforest as mf
cur = mf.scrape()
cur_keys = {i['url'].split('?')[0] for i in cur}
print(f'  현재 수집 {len(cur)}개')
old = [p for p in P if p['store'] == '오월의숲']
gone = [p for p in old if p['url'].split('?')[0] not in cur_keys]
print(f'  저장 {len(old)}개 중 현재 목록에 없는 것 {len(gone)}개')
for p in gone:
    try:
        r = s._browser_get(p['url'], 30)
        t = re.search(r'<title>(.*?)</title>', r.text, re.S)
        sold = bool(re.search(r'품절|SOLD ?OUT', r.text, re.I))
        print(f'   {r.status_code} 품절문구={sold} len={len(r.text)} {p["name"][:40]} | {(t.group(1).strip() if t else "")[:40]} | final={r.url[:80]}')
    except Exception as e:
        print('   ERR', p['name'][:40], e)
