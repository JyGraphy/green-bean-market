"""블레스빈 생두 스크래퍼 — 자체 플랫폼 /shop/list.php?ca_id=20
목록 페이지에 가격 없음 → 상품 코드만 수집 후 개별 페이지 방문
"""
import re, time, sys
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from common import *
from browser_session import browser_session
from naver_smartstore import normalize_price_1kg
from bs4 import BeautifulSoup

STORE    = '블레스빈'
BASE     = 'https://www.blessbean.co.kr'
LIST_URL = BASE + '/shop/list-20?page={page}'

def parse_list(html):
    """목록에서 (상품명, URL) 수집"""
    soup = BeautifulSoup(html, 'html.parser')
    seen_code, items = set(), []
    for a in soup.select('a[href*="ca_id"]'):
        href = a.get('href','')
        # /shop/XX-XXXXXX 패턴 상품 URL
        m = re.search(r'/shop/([A-Z]{2}-\w+)', href)
        if not m: continue
        code = m.group(1)
        name = a.get_text(strip=True)
        # 이름이 없거나 배지 텍스트면 skip
        if not name or len(name) < 3: continue
        if name in ['DC','SOLD','품절','준비중','간편주문','생두']: continue
        if code in seen_code: continue
        seen_code.add(code)
        url = BASE + f'/shop/{code}'
        items.append({'name': name, 'url': url})
    return items

def parse_detail(html, name=''):
    """상세페이지에서 (1kg 기준 가격, 품절 여부)를 읽는다. 가격을 못 찾으면 0.

    숨은 입력값 it_price 가 그 상품의 판매가다. 품절 상품은 '1kg + XX원' 옵션이 없어서,
    예전에는 본문 안내문의 '50,000원'을 가격으로 잘못 저장했다(2026-12-30, 42개).
    그래서 본문의 아무 금액이나 쓰는 폴백은 두지 않는다. '[500g]' 상품만 1kg 단가로 환산한다
    ('*20kg 지대만 판매' 상품은 it_price 가 이미 kg 당 가격이다).
    """
    m = (re.search(r'id="it_price"\s+value="(\d+)"', html)
         or re.search(r'1\s*kg\s*\+\s*([\d,]+)원', html))
    price = int(m.group(1).replace(',', '')) if m else 0
    soldout = 'id="sit_ov_soldout"' in html
    if re.search(r'\[\d+g\]', name):
        price = normalize_price_1kg(name, price)
    return price, soldout


def fetch_detail(item, session):
    try:
        return parse_detail(fetch(item['url'], session), item['name'])
    except Exception:
        return 0, False

def scrape():
    print(f"[{STORE}] 시작...")
    s = browser_session()   # 봇 확인에 막히면 그 페이지만 실제 브라우저로
    all_items, page, total = [], 1, 1
    while True:
        try:
            html = fetch(LIST_URL.format(page=page), s)
        except Exception as e:
            print(f"  ⚠️ p{page} 요청 실패({e}) — 목록 수집 중단")
            break
        if page == 1:
            # 블레스빈은 page=1&page=N 이중 파라미터 형태
            nums = re.findall(r'page=(\d+)', html)
            total = max((int(n) for n in nums), default=1)
        items = parse_list(html)
        all_items.extend(items)
        print(f"  p{page}/{total} → {len(items)}개 링크")
        if not items and page > 1: break
        if page >= total: break
        page += 1; time.sleep(0.8)

    # 중복 제거
    seen, unique = set(), []
    for i in all_items:
        if i['url'] not in seen: seen.add(i['url']); unique.append(i)

    # 개별 가격 수집
    result = []
    for i, item in enumerate(unique):
        price, soldout = fetch_detail(item, s)
        if price > 0:
            result.append({'name': item['name'], 'price': price, 'url': item['url'],
                           'is_soldout': soldout})
            print(f"  [{i+1}/{len(unique)}] {item['name'][:40]} → {price:,}원{' [품절]' if soldout else ''}")
        else:
            print(f"  [{i+1}/{len(unique)}] ⚠️ 가격없음: {item['name'][:40]}")
        time.sleep(0.5)

    print(f"[{STORE}] 총 {len(result)}개")
    return result

if __name__ == '__main__':
    items = scrape()
    import json, os
    root = os.path.join(os.path.dirname(__file__), '..')
    with open(os.path.join(root, 'data', 'products.json'), encoding='utf-8') as f:
        data = json.load(f)
    kept = [p for p in data['products'] if p['store'] != STORE]
    existing_ids = {p['id'] for p in kept}
    id_start = 401
    while id_start in existing_ids: id_start += 1
    update_json(STORE, to_products(items, STORE, id_start, existing_ids))
