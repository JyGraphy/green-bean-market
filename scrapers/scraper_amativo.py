"""아마티보 생두 스크래퍼 — 네이버 스마트스토어 (smartstore.naver.com/amativo)

매일 자동 갱신(run_all.py)에 포함되어 있다. 단 네이버는 데이터센터 IP를
차단하는 경우가 많아, CI에서 차단(429/로그인 월) 감지 시 기존 데이터를
보존하고 스킵(정상 종료)한다 — 잡을 실패로 만들지 않는다.

초기 수집이나 차단 시 보강은 가정용 IP의 로컬 PC에서:

    pip install requests
    python scrapers/scraper_amativo.py
    python scripts/generate_sql.py   # 파생 파일 재생성
"""
import sys

sys.path.insert(0, __file__.rsplit('/', 1)[0])
import naver_openapi
from naver_smartstore import NaverBlocked, fetch_products, normalize_price_1kg, save

STORE = '아마티보'
STORE_ID = 'amativo'
MALL_NAME = '아마티보'  # 네이버쇼핑 판매처 표기 (공백 무시 비교)
ID_START = 900

def skip(msg):
    print(f'⏭️  {STORE}: {msg} → 기존 데이터 보존, 스킵')
    sys.exit(0)


if __name__ == '__main__':
    print(f'[{STORE}] 시작...')
    try:
        # 네이버는 차단 방식이 자주 바뀐다(429 → 로그인 월 → 2026-12 내부 API 404).
        # 어떤 이유로든 직접 수집이 안 되면 폴백/스킵으로 보낸다(클라우드에서 손쓸 수 없음).
        items = fetch_products(STORE_ID)  # 전체 상품 (생두 전문몰)
        if not items:
            raise NaverBlocked('직접 수집 0개')
    except Exception as e:
        print(f'⚠️  {STORE}: 직접 접근 불가 — {e}')
        if not naver_openapi.have_keys():
            skip('NAVER_CLIENT_ID/SECRET 미설정')
        print(f'[{STORE}] 공식 오픈API로 폴백...')
        try:
            items = naver_openapi.fetch_store_products(MALL_NAME)
        except Exception as e2:
            skip(f'오픈API 오류 ({e2})')
        if not items:
            skip('오픈API에서 0개')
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
