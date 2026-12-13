#!/usr/bin/env python3
"""임시 진단(머지 안 함): 브라우저로 받은 페이지를 각 수집기 파싱 규칙이 왜 못 읽는가."""
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scrapers'))
subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'playwright'], check=True)
subprocess.run([sys.executable, '-m', 'playwright', 'install', '--with-deps', 'chromium'],
               check=True, stdout=subprocess.DEVNULL)
import requests  # noqa: E402
from bs4 import BeautifulSoup  # noqa: E402
from browser_session import BrowserFallbackSession  # noqa: E402
from common import HEADERS, get_total_pages  # noqa: E402

data = json.load(open(os.path.join(ROOT, 'data', 'products.json'), encoding='utf-8'))['products']
bs = BrowserFallbackSession()
assert bs._ensure_browser()


def B(url):
    r = bs._browser_get(url, 30)
    return r.text, r.url, r.status_code


print('\n===== 블레스빈: 단순 요청 표시값별 응답 크기')
for label, ua in [('Mac', HEADERS['User-Agent']), ('Linux', bs._http.headers['User-Agent']),
                  ('Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36')]:
    sizes = []
    for _ in range(3):
        try:
            sizes.append(len(requests.get('https://www.blessbean.co.kr/shop/list-20?page=1',
                                          headers={'User-Agent': ua}, timeout=20).text))
        except Exception as e:
            sizes.append(type(e).__name__)
    print(f'  {label}: {sizes}')
h, u, st = B('https://www.blessbean.co.kr/shop/list-20?page=1')
soup = BeautifulSoup(h, 'html.parser')
print(f'  브라우저: {st} {u[:60]} {len(h):,}B 제목={soup.title.get_text(strip=True)[:30] if soup.title else "-"!r}')
print('  a[href*=ca_id]:', len(soup.select('a[href*="ca_id"]')), '| a[href*=/shop/]:', len(soup.select('a[href*="/shop/"]')))
print('  /shop/ 링크 예:', [a.get('href')[:70] for a in soup.select('a[href*="/shop/"]')[:6]])

print('\n===== 커피리브레 cate_no=57')
h, u, st = B('https://coffeelibre.kr/product/list.html?cate_no=57&page=1')
soup = BeautifulSoup(h, 'html.parser')
anc = soup.select('a[href*="product_no"]')
print(f'  {st} {len(h):,}B  a[href*=product_no] {len(anc)}개, 총페이지 {get_total_pages(h)}')
print('  앵커 텍스트 예:', [a.get_text(" ", strip=True)[:40] for a in anc[:12]])
print('  저장된 이름 예:', [p['name'][:30] for p in data if p['store'] == '커피리브레'][:5])

print('\n===== 오월의숲 cate_no=50')
for pg in (1, 2):
    h, u, st = B(f'https://mayforest.kr/product/list.html?cate_no=50&page={pg}')
    soup = BeautifulSoup(h, 'html.parser')
    lis = soup.select('.xans-product-listnormal ul.prdList > li')
    pages = sorted(set(re.findall(r'[?&]page=(\d+)', h)))
    print(f'  page{pg}: {st} {u[:70]} li {len(lis)}개, get_total_pages={get_total_pages(h)}, page= 값들 {pages[:10]}')
print('  저장 URL 예:', [p['url'][:80] for p in data if p['store'] == '오월의숲'][:2])

print('\n===== 캅카와 URL 형식')
import scraper_kapkawa as K  # noqa: E402
h, u, st = B('https://kapkawa.com/product/list.html?cate_no=25&page=1')
got = K.parse_list(h)
print('  새 URL 예:', [g['url'][:90] for g in got[:3]])
print('  저장 URL 예:', [p['url'][:90] for p in data if p['store'] == '캅카와'][:3])
