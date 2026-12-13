"""루베르 로스터리 생두 스크래퍼 — 네이버 스마트스토어 (smartstore.naver.com/ruberroastery)

'생두' 진열 카테고리만 수집한다 (원두·드립백 등 다른 카테고리 제외).

매일 자동 갱신(run_all.py)에 포함되어 있다. 단 네이버는 데이터센터 IP를
차단하는 경우가 많아, CI에서 차단(429/로그인 월) 감지 시 기존 데이터를
보존하고 스킵(정상 종료)한다 — 잡을 실패로 만들지 않는다.

초기 수집이나 차단 시 보강은 가정용 IP의 로컬 PC에서:

    pip install requests
    python scrapers/scraper_ruber.py
    python scripts/generate_sql.py   # 파생 파일 재생성
"""
import sys

sys.path.insert(0, __file__.rsplit('/', 1)[0])
import naver_openapi
from naver_smartstore import NaverBlocked, fetch_products, normalize_price_1kg, save

STORE = '루베르로스터리'
STORE_ID = 'ruberroastery'
ID_START = 950

# 네이버쇼핑 판매처 표기 후보 (공백 무시 비교 — 첫 매칭 사용)
# 실측: 네이버쇼핑 표기는 '루베르 로스터리 하우스'
MALL_NAMES = ['루베르 로스터리 하우스', '루베르로스터리', '루베르 로스터리']

# 생두 진열 카테고리 후보 (사용자 제공 링크에서 확보한 두 ID — 첫 번째부터 시도)
CATEGORY_CANDIDATES = [
    '8ae390149e7b4d428507d79d4c1818c8',
    '60dc93d44b0e477c91b84a18aaefc200',
]

def collect_direct():
    """직접 접근으로 생두 카테고리를 수집한다. 못 받으면 NaverBlocked.

    네이버는 차단 방식이 자주 바뀐다(429 → 로그인 월 → 2026-12 내부 API 404).
    어떤 이유로든 직접 수집이 안 되면 '차단'으로 묶어 폴백/스킵으로 보낸다 —
    그래야 클라우드에서 손쓸 수 없는 실패가 매일 빨간 X 를 만들지 않는다.
    """
    errs = []
    for cat in CATEGORY_CANDIDATES:
        print(f'  카테고리 {cat} 시도...')
        try:
            items = fetch_products(STORE_ID, category=cat)
        except NaverBlocked:
            raise
        except Exception as e:
            print(f'  실패: {e}')
            errs.append(e)
            continue
        if items:
            return items
    raise NaverBlocked(f'직접 수집 0개 ({errs[-1] if errs else "빈 목록"})')


def skip(msg):
    print(f'⏭️  {STORE}: {msg} → 기존 데이터 보존, 스킵')
    sys.exit(0)


if __name__ == '__main__':
    print(f'[{STORE}] 시작...')
    try:
        items = collect_direct()
    except NaverBlocked as e:
        print(f'⚠️  {STORE}: 직접 접근 불가 — {e}')
        if not naver_openapi.have_keys():
            skip('NAVER_CLIENT_ID/SECRET 미설정')
        # 원두·드립백 등 로스팅 제품 판매몰이므로 상품명에 '생두'가 있는 것만 수집.
        # 실측(2026-07): 생두 카테고리 상품이 네이버쇼핑 검색에 미노출 → 0개면 스킵.
        # 이 store의 정밀 수집은 가정용 IP에서 scripts/update_smartstore_local.py 사용.
        print(f'[{STORE}] 공식 오픈API로 폴백 (생두 상품만)...')
        try:
            items = naver_openapi.fetch_store_products(MALL_NAMES, require_keyword='생두')
        except Exception as e2:
            skip(f'오픈API 오류 ({e2})')
        if not items:
            skip('오픈API에서 생두 상품 0개 (검색 미노출)')
        for it in items:
            it['price'] = normalize_price_1kg(it['name'], it['price'])
    print(f'[{STORE}] 총 {len(items)}개')
    try:
        save(STORE, items, ID_START)
    except SystemExit as e:
        # 가드(0개·50% 미만 급감)가 막았으면 기존 데이터가 그대로 남는다.
        # 네이버 결과는 클라우드에서 불완전하게 오는 일이 잦아 실패가 아닌 스킵으로 둔다.
        if e.code:
            skip('수집 결과가 기존보다 크게 적어 저장 가드가 덮어쓰기를 막음')
        raise
