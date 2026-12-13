#!/usr/bin/env python3
"""임시 드라이런(머지 안 함): 브라우저 폴백 세션으로 네 수집기를 저장 없이 돌려 현재 데이터와 비교."""
import json
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scrapers'))
subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'playwright'], check=True)
subprocess.run([sys.executable, '-m', 'playwright', 'install', '--with-deps', 'chromium'],
               check=True, stdout=subprocess.DEVNULL)

data = json.load(open(os.path.join(ROOT, 'data', 'products.json'), encoding='utf-8'))['products']
summary = []
for mod, store in [('scraper_kapkawa', '캅카와'), ('scraper_mayforest', '오월의숲'),
                   ('scraper_coffeelibre', '커피리브레'), ('scraper_blessbean', '블레스빈')]:
    print('\n' + '=' * 70 + f'\n▶ {store}')
    t0 = time.time()
    try:
        m = __import__(mod)
        items = m.scrape(dry=True) if mod == 'scraper_kapkawa' else m.scrape()
    except Exception as e:
        print(f'  ❌ {type(e).__name__}: {e}')
        items = []
    sec = time.time() - t0
    cur = [p for p in data if p['store'] == store]
    cur_urls = {p['url'] for p in cur}
    new_urls = {i['url'] for i in items}
    sold = sum(1 for i in items if i.get('is_soldout'))
    print(f'  → {len(items)}개 수집 (품절 {sold}) | 현재 데이터 {len(cur)}개 | {sec:.0f}초')
    print('  예시:', [(i['name'][:28], i.get('price')) for i in items[:3]])
    print(f'  URL 겹침 {len(cur_urls & new_urls)} / 새로 생김 {len(new_urls - cur_urls)} / 빠짐 {len(cur_urls - new_urls)}')
    summary.append((store, len(items), len(cur), round(sec)))
print('\n' + '=' * 70)
for s in summary:
    print('요약', s)
