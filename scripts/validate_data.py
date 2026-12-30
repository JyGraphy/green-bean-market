"""
데이터 무결성 검증 게이트 (커밋 직전 최종 방어선)

스크래핑 결과(워킹트리 data/products.json)를 직전 커밋(git HEAD)과 비교해
다음을 검사한다. 하나라도 실패하면 종료코드 1 → 워크플로가 커밋을 차단한다.

  1. 스키마: 필수 필드 존재 / 타입 / price > 0
  2. 중복 ID 없음
  3. HEAD에 있던 store가 통째로 사라지지 않음
  4. store별 상품 수가 0 또는 기존 대비 50% 미만으로 급감하지 않음
  5. 전체 상품 수가 기존 대비 70% 미만으로 급감하지 않음
  6. 파생 파일(products_web.json) 개수가 products.json과 일치
  7. 한 store 안에서 같은 상품명·가격이 비정상적으로 반복되지 않음 (파싱 오류)

의도적인 대량 변경(상점 정리 등) 시에는 환경변수 FORCE_DATA_UPDATE=1 로 4·5번
급감 검사만 건너뛸 수 있다. (스키마·중복·파일 일치 검사는 항상 수행)

이 스크립트는 run_all.py의 개별 스크래퍼 가드와 독립적으로 동작하므로,
미래에 새 스크래퍼가 가드를 우회하더라도 망가진 데이터의 커밋을 막는다.
"""
import json, os, re, sys, subprocess
from collections import Counter

ROOT      = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JSON_FILE = os.path.join(ROOT, 'data', 'products.json')
WEB_FILE  = os.path.join(ROOT, 'data', 'products_web.json')

sys.path.insert(0, os.path.join(ROOT, 'scrapers'))
from common import find_repeated_values  # noqa: E402

STORE_DROP_RATIO = 0.5   # store별: 기존 대비 이 비율 미만이면 실패
TOTAL_DROP_RATIO = 0.7   # 전체: 기존 대비 이 비율 미만이면 실패
REQUIRED_FIELDS  = ['id', 'store', 'name', 'price', 'origin', 'region', 'url']

FORCE = os.environ.get('FORCE_DATA_UPDATE') == '1'

errors = []   # 치명적 — 커밋 차단
warns  = []   # 경고 — 통과시키되 로그 기록


def load_current():
    with open(JSON_FILE, encoding='utf-8') as f:
        return json.load(f)['products']


def load_head():
    """직전 커밋의 products.json. 비교 불가(최초 커밋 등) 시 None."""
    try:
        out = subprocess.run(
            ['git', 'show', 'HEAD:data/products.json'],
            cwd=ROOT, capture_output=True, text=True, check=True,
        )
        return json.loads(out.stdout)['products']
    except Exception as e:
        print(f"ℹ️  HEAD 비교 생략 (이전 데이터 없음/조회 실패: {e})")
        return None


def check_schema(products):
    ids = []
    url_errs = []
    for i, p in enumerate(products):
        for field in REQUIRED_FIELDS:
            if field not in p or p[field] in (None, ''):
                errors.append(f"스키마: {i}번째 상품에 '{field}' 누락/빈값 (store={p.get('store')}, name={p.get('name')})")
        price = p.get('price')
        if not isinstance(price, int) or isinstance(price, bool) or price <= 0:
            errors.append(f"가격 이상: id={p.get('id')} store={p.get('store')} name={p.get('name')} price={price!r}")
        # url은 반드시 절대경로(http/https). 상대경로면 우리 도메인으로 새서 403 발생 → 차단.
        url = p.get('url', '')
        if not re.match(r'^https?://', str(url)):
            url_errs.append(f"상대/잘못된 url: id={p.get('id')} store={p.get('store')} url={url!r}")
        if 'id' in p:
            ids.append(p['id'])

    if url_errs:
        # store별로 묶어 요약(개별 나열은 과다)
        by_store = Counter(e.split('store=')[1].split(' ')[0] for e in url_errs)
        errors.append(f"절대경로 아닌 url {len(url_errs)}건: " +
                      ", ".join(f"{s}×{c}" for s, c in by_store.items()))

    dupes = [pid for pid, c in Counter(ids).items() if c > 1]
    if dupes:
        errors.append(f"중복 ID {len(dupes)}건: {sorted(dupes)[:20]}{' …' if len(dupes) > 20 else ''}")


def check_against_head(current, head):
    cur_by_store = Counter(p['store'] for p in current)
    head_by_store = Counter(p['store'] for p in head)

    # 3) store 통째 소멸
    for store, old_n in head_by_store.items():
        new_n = cur_by_store.get(store, 0)
        if new_n == 0 and old_n > 0:
            msg = f"store 소멸: '{store}' {old_n}개 → 0개"
            (warns if FORCE else errors).append(msg)

    # 4) store별 급감
    for store, old_n in head_by_store.items():
        new_n = cur_by_store.get(store, 0)
        if old_n >= 10 and 0 < new_n < old_n * STORE_DROP_RATIO:
            msg = f"store 급감: '{store}' {old_n}개 → {new_n}개 (기준 {STORE_DROP_RATIO:.0%} 미만)"
            (warns if FORCE else errors).append(msg)

    # 5) 전체 급감
    old_total, new_total = sum(head_by_store.values()), sum(cur_by_store.values())
    if old_total > 0 and new_total < old_total * TOTAL_DROP_RATIO:
        msg = f"전체 급감: {old_total}개 → {new_total}개 (기준 {TOTAL_DROP_RATIO:.0%} 미만)"
        (warns if FORCE else errors).append(msg)

    # 참고용 증감 리포트
    print("📊 store별 증감 (HEAD → 현재):")
    for store in sorted(set(head_by_store) | set(cur_by_store)):
        o, n = head_by_store.get(store, 0), cur_by_store.get(store, 0)
        flag = '' if o == n else ('  ⬆' if n > o else '  ⬇')
        print(f"   {o:4d} → {n:4d}  {store}{flag}")
    print(f"   {'─'*22}\n   {old_total:4d} → {new_total:4d}  합계")


def check_repeated_values(products):
    by_store = {}
    for p in products:
        by_store.setdefault(p.get('store'), []).append(p)
    for store, items in by_store.items():
        for problem in find_repeated_values(items):
            errors.append(f"파싱 오류 의심: '{store}' {problem}")


def check_web_consistency(current):
    if not os.path.exists(WEB_FILE):
        errors.append("products_web.json 없음 — generate_sql.py 미실행?")
        return
    try:
        with open(WEB_FILE, encoding='utf-8') as f:
            web = json.load(f)
    except Exception as e:
        errors.append(f"products_web.json 파싱 실패: {e}")
        return
    if len(web) != len(current):
        errors.append(f"파생 파일 불일치: products.json {len(current)}개 vs products_web.json {len(web)}개")


def check_flag_coverage(products):
    """원산지가 data.js 의 FLAG 에 다 있는지. 없으면 국기 없이 표시된다.

    2026-10-29 실측: 라오스 15·동티모르 8·태국 8, 총 31개 상품이 FLAG 에 없어
    라이브 사이트에서 국기 없이 나가고 있었다. 에러가 안 나서 아무도 몰랐다.
    새 산지가 들어오는 건 정상이므로 커밋은 막지 않고 **경고**만 띄운다.
    """
    js = os.path.join(ROOT, 'data.js')
    if not os.path.exists(js):
        return
    with open(js, encoding='utf-8') as f:
        m = re.search(r'const FLAG\s*=\s*\{(.*?)\n\};', f.read(), re.S)
    if not m:
        warns.append('data.js 에서 FLAG 블록을 찾지 못했습니다 — 국기 검사를 건너뜁니다')
        return
    have = set(re.findall(r"'([^']+)'\s*:", m.group(1)))
    miss = Counter(p.get('origin') for p in products
                   if p.get('origin') and p['origin'] not in have
                   and p['origin'] != '알수없음')
    if miss:
        warns.append('FLAG 에 없는 원산지(국기 없이 표시됨): '
                     + ', '.join(f'{k}×{v}' for k, v in miss.most_common()))


def main():
    print("=" * 55)
    print("🔍 데이터 무결성 검증" + ("  (FORCE 모드: 급감 검사 경고로 강등)" if FORCE else ""))
    print("=" * 55)

    current = load_current()
    check_schema(current)
    check_repeated_values(current)

    head = load_head()
    if head is not None:
        check_against_head(current, head)

    check_web_consistency(current)
    check_flag_coverage(current)

    if warns:
        print("\n⚠️  경고:")
        for w in warns:
            print(f"   - {w}")

    if errors:
        print("\n❌ 검증 실패 — 커밋 차단:")
        for e in errors:
            print(f"   - {e}")
        print("\n의도적 대량 변경이면 FORCE_DATA_UPDATE=1 로 재실행하세요.")
        sys.exit(1)

    print(f"\n✅ 검증 통과 — 상품 {len(current)}개, 무결성 이상 없음")
    sys.exit(0)


if __name__ == '__main__':
    main()
