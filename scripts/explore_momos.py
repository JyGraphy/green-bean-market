#!/usr/bin/env python3
"""임시 진단(머지 안 함): 커피리브레 새 상품 링크 구조, 오월의숲 페이지 수."""
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scrapers'))
subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'playwright'], check=True)
subprocess.run([sys.executable, '-m', 'playwright', 'install', '--with-deps', 'chromium'],
               check=True, stdout=subprocess.DEVNULL)
from bs4 import BeautifulSoup  # noqa: E402
from browser_session import BrowserFallbackSession  # noqa: E402

bs = BrowserFallbackSession()
assert bs._ensure_browser()

print('\n===== 커피리브레 cate_no=57')
h = bs._browser_get('https://coffeelibre.kr/product/list.html?cate_no=57&page=1', 30).text
soup = BeautifulSoup(h, 'html.parser')
for sel in ['.xans-product-listnormal ul.prdList > li', 'ul.prdList > li', 'li[id^="anchorBoxId_"]']:
    print(f'  {sel}: {len(soup.select(sel))}개')
lis = soup.select('li[id^="anchorBoxId_"]') or soup.select('ul.prdList > li')
for li in lis[:6]:
    a = li.select_one('a[href*="/product/"]')
    nm = li.select_one('.name')
    print('   li:', (a.get('href') if a else None) and a.get('href')[:90], '|',
          (nm.get_text(" ", strip=True) if nm else li.get_text(" ", strip=True))[:60], '|',
          re.findall(r'[\d,]{4,}\s*원', li.get_text(' ', strip=True))[:2],
          '| 품절이미지' if li.select_one('img[alt*="품절"], img[src*="soldout"]') else '')
print('  "[소분]" 포함 li:', sum(1 for li in lis if '[소분]' in li.get_text()))
print('  페이지 링크:', sorted(set(re.findall(r'[?&]page=(\d+)', h))), '| 총 개수 문구:', re.findall(r'(?:총|Total)[^<]{0,15}\d+[^<]{0,5}', h)[:3])
h2 = bs._browser_get('https://coffeelibre.kr/product/list.html?cate_no=57&page=2', 30).text
print('  page2 li:', len(BeautifulSoup(h2, 'html.parser').select('li[id^="anchorBoxId_"]')))

print('\n===== 오월의숲 cate_no=50 페이지별 상품 수')
for pg in (1, 2, 3, 4):
    hh = bs._browser_get(f'https://mayforest.kr/product/list.html?cate_no=50&page={pg}', 30).text
    sp = BeautifulSoup(hh, 'html.parser')
    names = [li.select_one('.name').get_text(' ', strip=True)[:25] for li in sp.select('.xans-product-listnormal ul.prdList > li') if li.select_one('.name')]
    print(f'  page{pg}: {len(names)}개 {names[:3]}')
print('  총 개수 문구:', re.findall(r'(?:총|Total|TOTAL)[^<]{0,15}\d+[^<]{0,5}', hh)[:3])
