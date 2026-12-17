"""
커피리브레 생두 스크래퍼
URL: https://coffeelibre.kr/product/list.html?cate_no=56  ('생두' 카테고리)
플랫폼: Cafe24 (서버렌더링, 봇 확인 → browser_session)

**2026-12-17 구조 변경 대응**
예전에는 1kg 단위 상품이 '생두소분'(cate_no=57)에 `[소분]` 태그로 따로 올라왔다. 이 카테고리가
없어지고(목록 0개, 저장 링크 35개 전부 실제 브라우저에서 404 확인) 전 생두가 '생두'(cate_no=56)
한 카테고리에 `[New Crop / 생두]`·`[생두]` 태그로 올라온다(한 페이지 148개).

**가격은 상세의 1kg 옵션가를 쓴다.** 목록 가격은 대용량 단가다(예: 목록 19,000원 =
'20kg 지대포장 (19,000원/kg)', 1kg 은 '1kg 진공포장 (21,000원/kg)'). 우리 price 는 1kg 기준이라
상세 옵션에서 1kg 가격을 읽는다. 1kg 옵션이 없는 상품(대용량 전용)은 1kg 으로 살 수 없으므로 뺀다.
상세를 못 읽은 상품은 기존에 저장된 같은 링크의 가격을 쓰고, 그것도 없으면 이번에는 뺀다.
"""
import re, json, time, os, sys
from bs4 import BeautifulSoup
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import abs_url
from browser_session import browser_session

STORE   = '커피리브레'
BASE    = 'https://coffeelibre.kr'
CATE    = 56   # '생두'
CAT_URL = BASE + '/product/list.html?cate_no=%d&page={page}' % CATE
MAX_PAGES = 10

ORIGIN_MAP = {
    '에티오피아':'에티오피아','케냐':'케냐','탄자니아':'탄자니아','르완다':'르완다',
    '우간다':'우간다','콩고':'콩고민주공화국','브라질':'브라질','콜롬비아':'콜롬비아',
    '과테말라':'과테말라','코스타리카':'코스타리카','파나마':'파나마',
    '엘살바도르':'엘살바도르','온두라스':'온두라스','멕시코':'멕시코',
    '자메이카':'자메이카','페루':'페루','볼리비아':'볼리비아','에콰도르':'에콰도르',
    '니카라과':'니카라과','인도네시아':'인도네시아','인도':'인도',
    '베트남':'베트남','예멘':'예멘','중국':'중국','파푸아뉴기니':'파푸아뉴기니','하와이':'하와이',
}
REGION_MAP = {
    '에티오피아':'아프리카','케냐':'아프리카','탄자니아':'아프리카','르완다':'아프리카',
    '우간다':'아프리카','콩고민주공화국':'아프리카',
    '브라질':'중남미','콜롬비아':'중남미','과테말라':'중남미','코스타리카':'중남미',
    '파나마':'중남미','엘살바도르':'중남미','온두라스':'중남미','멕시코':'중남미',
    '자메이카':'중남미','페루':'중남미','볼리비아':'중남미','에콰도르':'중남미','니카라과':'중남미',
    '인도네시아':'아시아/태평양','인도':'아시아/태평양','베트남':'아시아/태평양',
    '예멘':'아시아/태평양','중국':'아시아/태평양','파푸아뉴기니':'아시아/태평양','하와이':'아시아/태평양',
}

def guess_origin(name):
    for k, v in ORIGIN_MAP.items():
        if k in name:
            return v, REGION_MAP.get(v, '기타')
    return '알수없음', '기타'

def guess_process(name):
    n = name.lower()
    if any(x in n for x in ['무산소', 'anaerobic', '카보닉', 'carbonic', 'infused', '인퓨즈드']): return '무산소발효'
    if any(x in n for x in ['허니', 'honey', '레드허니', '화이트허니', '옐로우허니']): return '허니'
    if any(x in n for x in ['펄프드내추럴', 'pulped natural', 'pulped']): return '펄프드내추럴'
    if any(x in n for x in ['내추럴', 'natural', '레포사도']): return '내추럴'
    if any(x in n for x in ['워시드', 'washed', 'fully washed']): return '워시드'
    if any(x in n for x in ['웻훌', 'wet hul']): return '웻훌드'
    return '알수없음'

def fetch(url, session):
    r = session.get(url, timeout=20)
    r.raise_for_status()
    return r.text

TAG_RE = re.compile(r'^\s*\[([^\]]*)\]\s*')
ONE_KG_RE = re.compile(r'^\s*1\s*kg\b[^(]*\(\s*([\d,‚.]+)\s*원', re.I)

def parse_list(html):
    """목록 → [{name, list_price, url, notes, is_soldout, tag}]"""
    soup = BeautifulSoup(html, 'html.parser')
    items = []
    for li in soup.select('li[id^=anchorBoxId_]'):
        a = li.select_one('p.name a')
        if a is None:
            continue
        raw = re.sub(r'\s+', ' ', a.get_text(' ', strip=True))
        m = TAG_RE.match(raw)
        tag = m.group(1) if m else ''
        if '생두' not in tag:
            continue
        name = TAG_RE.sub('', raw).strip()
        href = re.sub(r'/display/\d+/?.*$', '/', a.get('href', ''))
        so = li.select_one('a.soldOut')
        sold = so is not None and 'displaynone' not in (so.get('class') or [])
        pr = li.select_one('li.price b')
        price = int(re.sub(r'\D', '', pr.get_text())) if pr and re.search(r'\d', pr.get_text()) else 0
        notes_el = li.select_one('li.desc.ellipsis2')
        items.append({
            'name': name, 'list_price': price, 'url': abs_url(BASE, href),
            'notes': notes_el.get_text(' ', strip=True) if notes_el else '',
            'is_soldout': sold, 'tag': tag,
        })
    return items

def one_kg_price(html):
    """상세 HTML → (1kg 가격 또는 None, 1kg 옵션 품절 여부)"""
    for opt in re.findall(r'<option[^>]*>([^<]{1,120})</option>', html):
        m = ONE_KG_RE.match(opt)
        if m:
            return int(re.sub(r'\D', '', m.group(1))), '품절' in opt
    return None, False

def scrape(old_prices=None):
    old_prices = old_prices or {}
    print(f"[{STORE}] 생두 스크래핑 시작 (cate_no={CATE})...")
    session = browser_session()   # 봇 확인에 막히면 실제 브라우저로

    items, seen = [], set()
    for page in range(1, MAX_PAGES + 1):
        html = fetch(CAT_URL.format(page=page), session)
        fresh = [i for i in parse_list(html) if i['url'] not in seen]
        if not fresh:
            break
        seen.update(i['url'] for i in fresh)
        items.extend(fresh)
        print(f"  p{page} → {len(fresh)}개")
        time.sleep(0.5)
    print(f"  목록 {len(items)}개 — 상세에서 1kg 가격 확인")

    out, no1kg, failed, reused = [], 0, 0, 0
    t0 = time.monotonic()
    for it in items:
        try:
            price, opt_sold = one_kg_price(fetch(it['url'], session))
        except Exception:
            price, opt_sold = None, False
            failed += 1
            if it['url'] in old_prices:
                price = old_prices[it['url']]
                reused += 1
            else:
                continue
        if price is None:
            no1kg += 1
            continue
        it['price'] = price
        it['is_soldout'] = it['is_soldout'] or opt_sold
        out.append(it)
        time.sleep(0.2)
    print(f"  상세 {len(items)}건 {time.monotonic() - t0:.0f}초 — 1kg 옵션 없음 {no1kg}개 제외, "
          f"상세 실패 {failed}개(기존 가격 재사용 {reused}개)")
    print(f"[{STORE}] 총 {len(out)}개 수집")
    return out

def to_products(items, id_start, taken=None):
    import sys as _sys, os as _os
    _sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
    from common import alloc_ids, is_non_bean, guess_process as _cgp
    items = [it for it in items if not is_non_bean(it['name'])]  # 비생두 제외
    ids = alloc_ids(len(items), id_start, taken)
    results = []
    for i, item in enumerate(items):
        origin, region = guess_origin(item['name'])
        name = item['name']
        results.append({
            "id":         ids[i],
            "store":      STORE,
            "name":       name,
            "price":      item['price'],
            "origin":     origin,
            "region":     region,
            "process":    _cgp(name),  # 공용 가공방식 추출(보강판)
            "notes":      item.get('notes', ''),
            "url":        item['url'],
            "is_new":     any(x in name for x in ['2026', '25/26', '2025/26', '2025/2026']),
            "is_decaf":   '디카페인' in name,
            "is_special": any(x in name for x in ['게이샤','파카마라','에스메랄다']) or item['price'] >= 50000,
            "is_soldout": item.get('is_soldout', False),
        })
    return results

if __name__ == '__main__':
    root = os.path.join(os.path.dirname(__file__), '..')
    json_path = os.path.join(root, 'data', 'products.json')
    with open(json_path, encoding='utf-8') as f:
        data = json.load(f)

    old_prices = {p['url']: p['price'] for p in data['products'] if p['store'] == STORE}
    items = scrape(old_prices)
    if '--dry-run' in sys.argv:
        for it in items[:15]:
            print(f"   {it['price']:>8,}원 (목록 {it['list_price']:,}) {'품절 ' if it['is_soldout'] else ''}{it['name']}")
        sys.exit(0)

    kept = [p for p in data['products'] if p['store'] != STORE]
    existing_ids = {p['id'] for p in kept}

    # 커피리브레 기존 ID 범위: 637~713
    id_start = 637
    while id_start in existing_ids:
        id_start += 1

    new_products = to_products(items, id_start, existing_ids)

    # 안전장치: 공용 가드로 빈/부분 결과 시 기존 데이터 보존 (단일 진실 공급원)
    import sys as _sys
    _sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from common import guard_store_replacement
    old_count = sum(1 for p in data['products'] if p['store'] == STORE)
    guard_store_replacement(STORE, old_count, len(new_products))

    data['products'] = kept + new_products

    with open(json_path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    print(f"✅ products.json 업데이트: {STORE} {len(new_products)}개 (이전 {old_count}개)")
