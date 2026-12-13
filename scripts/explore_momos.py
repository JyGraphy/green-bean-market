#!/usr/bin/env python3
"""임시 점검 (머지 안 함): 커피리브레 새 생두 카테고리 구조."""
import os, sys, re
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scrapers'))
import browser_session as bs
s = bs.browser_session()
s._ensure_browser()
pg = s._page
for cat in (56, 48, 55):
    for page in (1, 2):
        u = f'https://coffeelibre.kr/product/list.html?cate_no={cat}&page={page}'
        r = s._browser_get(u, 30)
        html = r.text
        prods = re.findall(r'href="(/product/[^"]+/(\d+)/category/%s/[^"]*)"' % cat, html)
        ids = list(dict.fromkeys(i for _, i in prods))
        print(f'\n=== cate {cat} p{page}: status {r.status_code} len {len(html)} 상품ID {len(ids)} pagelinks={sorted(set(re.findall(r"page=(\\d+)", html)))}')
        if page == 1:
            # 상품 블록 하나 원문
            m = re.search(r'<li[^>]*id="anchorBoxId_%s"[\s\S]{0,3000}?</li>' % (ids[0] if ids else 'x'), html)
            if m: print('BLOCK:', re.sub(r'\s+', ' ', m.group(0))[:2500])
            names = pg.eval_on_selector_all('[id^=anchorBoxId_]', "els => els.map(e => (e.innerText||'').replace(/\\s+/g,' ').trim().slice(0,160))")
            for n in names[:60]: print('  ', n)
        if not ids: break
# 상세 하나
r = s._browser_get('https://coffeelibre.kr/product/list.html?cate_no=56', 30)
first = re.search(r'href="(/product/[^"]+/\d+/category/56/[^"]*)"', r.text)
if first:
    d = s._browser_get('https://coffeelibre.kr' + first.group(1), 30)
    print('\nDETAIL', first.group(1), d.status_code)
    for k in re.findall(r'<option[^>]*>([^<]{0,80})</option>', d.text)[:30]: print('  opt', k)
    for k in re.findall(r'(product_price[^<]{0,120}|판매가[^<]{0,80})', d.text)[:8]: print('  price', k)
    print('  meta', re.findall(r'<meta property="product:[^>]+>', d.text)[:6])
