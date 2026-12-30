"""네이버 스마트스토어 — 진짜 브라우저(Playwright) 기반 수집 (가정용 IP 전용).

네이버 차단 양상(2026-10-31 실측):
  · requests 호출 → 429 (쿠키 워밍업·재시도로도 불가)
  · 페이지 내 fetch → "Failed to fetch"
  · 내부 API(/i/v1·/i/v2) 로 직접 이동 → **로그인 창(nid.naver.com)으로 리다이렉트**
    즉 내부 API 는 이제 로그인 세션을 요구한다.
그런데 **카테고리 페이지 자체는 사람에게 로그인 없이 상품이 보인다.** 그래서 계정 없이
빈 브라우저로 공개 카테고리 페이지(/category/...)를 열어 상품 카드(이름·가격·품절)를 읽는다.
스토어 첫 화면(/amativo)과 내부 API 는 로그인으로 보내므로 열지 않는다.

**네이버 로그인은 절대 쓰지 않는다.** 자동화 브라우저 로그인으로 계정이 보호조치에 걸렸다
(2026-12-30). 로그인 화면이나 접속 제한(429)이 나오면 포기하고 기존 데이터를 보존한다.

CI(데이터센터 IP)는 브라우저로도 막히므로 로컬 전용.
준비(1회):  python3 -m pip install playwright && python3 -m playwright install chromium
"""
import re
import sys
from urllib.parse import urljoin

from naver_smartstore import normalize_price_1kg  # noqa: E402

BASE = 'https://smartstore.naver.com'
UA = ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36')
_LABELS = ('적립', '리뷰', '구매', '배송', '광고', '쿠폰', '할인', '찜', '관심',
           '브랜드', '스토어찜', '톡톡', 'BEST', 'NEW', '단독', '기획')
# 카드에 상품명보다 먼저 나오는 화면 문구 — 상품명으로 읽으면 안 된다(2026-12-30 실측)
_UI_TEXT = ('상품 상세보기', '품절', '일시품절', '장바구니 담기', '찜하기')
# '(100g당 23,000원)' 같은 단위가격 — 판매가가 아니다
_UNIT_PRICE = re.compile(r'\(?\s*[\d,.]*\s*(?:kg|g|개|ml|l)\s*당\s*[\d,]+\s*원\s*\)?', re.I)


def _parse_card(text):
    """카드 문구 → (상품명, 판매가, 품절).

    실제 순서: 상품 상세보기 / [품절] / 상품명 / 찜하기 / 설명 / 정가 / 할인가 / 배송비 / 4,500원.
    '찜하기' 바로 윗줄이 상품명이다. 배송비 금액과 단위가격은 판매가에서 뺀다.
    """
    lines = [x.strip() for x in text.split('\n') if x.strip()]
    prices = []
    for i, x in enumerate(lines):
        if '배송' in x or (i and lines[i - 1].startswith('배송비')):
            continue
        m = re.fullmatch(r'(?:정가|할인가|판매가)?\s*([\d,]{3,})\s*원', _UNIT_PRICE.sub('', x).strip())
        if m and int(m.group(1).replace(',', '')) >= 1000:
            prices.append(int(m.group(1).replace(',', '')))
    price = min(prices) if prices else 0          # 할인가(보통 더 낮음) 채택
    soldout = any(x in ('품절', '일시품절') for x in lines)
    if '찜하기' in lines:
        i = lines.index('찜하기')
        if i and lines[i - 1] not in _UI_TEXT:
            return lines[i - 1], price, soldout
    name = ''
    for x in lines:
        if x in _UI_TEXT:
            continue
        if re.search(r'\d\s*원', x) or '%' in x:
            continue
        if re.fullmatch(r'[\d,.\s]+', x):
            continue
        if any(k in x for k in _LABELS):
            continue
        if len(x) >= 3:
            name = x
            break
    return name, price, soldout


def _set_cp(url, cp):
    if 'cp=' in url:
        return re.sub(r'cp=\d+', f'cp={cp}', url)
    return url + ('&' if '?' in url else '?') + f'cp={cp}'


def _count_products(page):
    """상품 링크 개수 — 로케이터 사용(eval 안 씀 → CSP 안전)."""
    try:
        return page.locator('a[href*="/products/"]').count()
    except Exception:
        return 0


def _scroll(page):
    prev = -1
    for _ in range(25):
        n = _count_products(page)
        if n == prev:
            break
        prev = n
        page.mouse.wheel(0, 24000)
        page.wait_for_timeout(600)


def _collect_cards(page):
    """상품 카드를 로케이터로 수집 → [{id, href, text}]. page.evaluate(eval) 미사용.

    네이버 일부 페이지는 CSP 로 unsafe-eval 을 막아 page.evaluate/wait_for_function 이
    터진다. 그래서 selector 엔진·inner_text(프로토콜 기반, CSP 무관)만 쓴다.
    """
    anchors = page.locator('a[href*="/products/"]')
    out, seen = [], set()
    for i in range(anchors.count()):
        a = anchors.nth(i)
        href = a.get_attribute('href') or ''
        m = re.search(r'/products/(\d+)', href)
        if not m or m.group(1) in seen:
            continue
        pid = m.group(1)
        seen.add(pid)
        text = ''
        for sel in ('xpath=ancestor::li[1]', 'xpath=ancestor::div[2]'):
            try:
                t = a.locator(sel).first.inner_text(timeout=800)
                if t and t.strip():
                    text = t.strip()
                    break
            except Exception:
                pass
        if not text:
            try:
                text = (a.inner_text(timeout=800) or '').strip()
            except Exception:
                text = ''
        # href 가 상대경로(/store/products/..)면 절대경로로 — 검증 게이트가 상대경로 url 을
        # 차단한다(클릭 시 우리 도메인으로 해석돼 403). urljoin 으로 BASE 를 붙인다.
        abs_href = urljoin(BASE + '/', href).split('?')[0]
        out.append({'id': pid, 'href': abs_href, 'text': text})
    return out


def _open(page, url):
    """공개 페이지를 연다. 로그인 화면·접속 제한이면 바로 포기한다(호출측이 기존 데이터 보존)."""
    resp = page.goto(url, wait_until='domcontentloaded', timeout=60000)
    page.wait_for_timeout(1500)
    if 'nid.naver.com' in page.url:
        raise RuntimeError('네이버가 로그인 화면으로 보냄 — 로그인하지 않고 건너뜁니다')
    if resp is not None and resp.status >= 400:
        raise RuntimeError(f'네이버 접속 제한(HTTP {resp.status}) — 나중에 다시 시도하세요')


def fetch_products_browser(store_id, category='ALL', landing_url=None, headless=True):
    """실제 브라우저로 카테고리 페이지 DOM 을 긁어 상품 수집.

    → [{'name','price','url','is_soldout'}]
    """
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        raise RuntimeError(
            'playwright 미설치. 먼저:\n    python3 -m pip install playwright\n'
            '    python3 -m playwright install chromium')

    # 스토어 첫 화면은 로그인으로 보내지만 상품 목록은 로그인 없이 열린다(2026-12-30 실측)
    landing = landing_url or f'{BASE}/{store_id}/category/{category}?cp=1'
    all_cards = {}
    with sync_playwright() as p:
        # 매번 빈 브라우저로 연다 — 네이버 계정 쿠키를 쓰지 않는다(계정 보호조치 방지).
        launch_kwargs = dict(headless=headless,
                             args=['--disable-blink-features=AutomationControlled',
                                   '--no-sandbox', '--disable-dev-shm-usage'])
        try:
            browser = p.chromium.launch(channel='chrome', **launch_kwargs)
        except Exception as e:
            print(f'  (실제 Chrome 사용 불가 → 번들 Chromium 으로 진행: {type(e).__name__})')
            browser = p.chromium.launch(**launch_kwargs)
        ctx = browser.new_context(locale='ko-KR', user_agent=UA, timezone_id='Asia/Seoul',
                                  viewport={'width': 1280, 'height': 900})
        # 자동화 탐지 회피 2: navigator.webdriver 등 봇 지문 제거(스텔스).
        # 네이버가 이 지문으로 자동 브라우저를 로그인 창으로 튕긴다 — 사람처럼 위장한다.
        ctx.add_init_script("""
            Object.defineProperty(navigator, 'webdriver', {get: () => undefined});
            Object.defineProperty(navigator, 'languages', {get: () => ['ko-KR','ko']});
            Object.defineProperty(navigator, 'plugins', {get: () => [1,2,3,4,5]});
            window.chrome = window.chrome || {runtime: {}};
            const _q = window.navigator.permissions && window.navigator.permissions.query;
            if (_q) window.navigator.permissions.query = (p) =>
                p && p.name === 'notifications'
                    ? Promise.resolve({state: Notification.permission})
                    : _q(p);
        """)
        page = ctx.new_page()
        for cp in range(1, 11):
            _open(page, _set_cp(landing, cp))
            try:
                page.wait_for_selector('a[href*="/products/"]', timeout=12000)
            except Exception:
                break
            _scroll(page)
            cards = _collect_cards(page)
            new = 0
            for c in cards:
                if c['id'] not in all_cards:
                    all_cards[c['id']] = c
                    new += 1
            print(f'  cp={cp}: 카드 {len(cards)}개 (신규 {new}, 누적 {len(all_cards)})')
            if new == 0:
                break
        browser.close()

    items, seen = [], set()
    for c in all_cards.values():
        name, price, soldout = _parse_card(c.get('text', ''))
        if not name or not price:
            continue
        # 링크 표기가 페이지마다 달라(/main/products/.. 등) 스토어 주소로 통일한다
        url = f'{BASE}/{store_id}/products/{c["id"]}'
        if url in seen:
            continue
        seen.add(url)
        items.append({'name': name, 'price': normalize_price_1kg(name, price),
                      'url': url, 'is_soldout': soldout})
    print(f'  DOM 수집: 상품 {len(items)}개 (카드 {len(all_cards)}개)')
    return items


if __name__ == '__main__':
    sid = sys.argv[1] if len(sys.argv) > 1 else 'ruberroastery'
    land = sys.argv[2] if len(sys.argv) > 2 else None
    for it in fetch_products_browser(sid, landing_url=land, headless=False):
        print(f"  {it['price']}원 {'[품절]' if it['is_soldout'] else ''} {it['name'][:55]}  {it['url']}")
