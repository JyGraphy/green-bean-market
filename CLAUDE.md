# 생두 가격 비교 사이트 (Korean Green Bean Marketplace)

한국 주요 생두 쇼핑몰의 상품을 한 페이지에서 가격·원산지·가공방식으로 비교하는 정적 웹사이트.

## 파일 구조

```
coffeebeanweb/
├── index.html    # HTML 구조 (146줄) — <link>/<script src> 참조만 포함
├── styles.css    # 전체 CSS (358줄) — CSS 변수, 레이아웃, 배지, 반응형
├── data.js       # 상품 데이터 + 상수 (574줄) — PRODUCTS 배열, FLAG, STORE_CLS 등
└── app.js        # 앱 로직 (235줄) — 필터링, 렌더링, 정렬, 페이지네이션
```

## 상품 데이터 스키마

```js
{
  id: Number,           // 고유 ID (1~845 범위, 연속하지 않아도 됨)
  store: String,        // 공급사 이름 (STORE_CLS 키와 일치해야 함)
  name: String,         // 상품명
  price: Number,        // 1kg 기준 가격 (원)
  origin: String,       // 원산지 (FLAG 키와 일치)
  region: String,       // '아프리카' | '중남미' | '아시아' 등
  notes: String,        // 컵노트 (없으면 '' 또는 생략)
  url: String,          // 구매 링크
  isNew: Boolean,       // 2026 수확 신상품 여부
  isDecaf: Boolean,     // 디카페인 여부
  isSpecial: Boolean,   // 스페셜티 여부 (게이샤, 파카마라, 고가 희귀 품종 등)
  // process 필드는 extractProcess()가 자동 주입 — 직접 지정도 가능
}
```

### isNew 판별 기준
- 상품명에 "2026" 포함 (예: 커피리브레 케냐 2026 수확)
- 상품명에 "-26CROP-" 포함 (블레스빈 명명 규칙)
- 기타 쇼핑몰은 "2025/26", "2025/2026" 등 명시 시 `true`

### isSpecial 판별 기준
- 품종명: 게이샤, 파카마라, 자바, SL28, SL34 등 희귀 품종
- 가격이 50,000원/kg 이상인 고가 상품
- 상품명이나 노트에 "게이샤", "파카마라", "에스메랄다" 등 포함

## 공급사 현황 (18곳 등록)

> **상품 수는 매일 바뀐다.** 아래 숫자는 2026-08-20 기준 스냅샷이며, 정확한 현재값은
> `data/products.json` 이 유일한 진실이다. 이 표는 **공급사·CSS 클래스·도메인 대응표**로 쓴다.
> ```bash
> python3 -c "import json,collections;print(collections.Counter(p['store'] for p in json.load(open('data/products.json'))['products']).most_common())"
> ```

| 공급사 | CSS 클래스 | 색상 | 상품 수 | 도메인 |
|--------|-----------|------|---------|--------|
| 커만사 | sp-comansa | #166534 | 375 | comansa.kr |
| 지에스씨(GSC) | sp-gsc | #0d9488 | 115 | gsc.coffee |
| 엠아이커피 | sp-mi | #1d4ed8 | 100 | micoffee.co.kr |
| 코빈즈커피 | sp-cobeans | #0284c7 | 100 | cobeans.com |
| 블레스빈 | sp-bb | #0e7490 | 92 | blessbean.co.kr |
| 커피리브레 | sp-cl | #d97706 | 70 | coffeelibre.kr |
| 커피플랜트 | sp-cp | #dc2626 | 70 | coffeeplant.co.kr |
| 콤파스커피 | sp-compass | #be185d | 49 | compasscoffee.kr |
| 더블유빈 | sp-wbean | #7c2d12 | 42 | wbeans.com |
| 오월의숲 | sp-mayforest | #15803d | 37 | mayforest.kr |
| 팔콘커피 | sp-falcon | #ea580c | 32 | korea.falcon-micro.com |
| 모모스커피 | sp-momos | #c2410c | 27 | momos.co.kr |
| 아마티보 | sp-amativo | #a21caf | 21 | smartstore.naver.com |
| 아얀투 | sp-ayantu | #7c3aed | 19 | ayantu.co.kr |
| 커피창고 | sp-cg | #16a34a | 16 | coffeecg.com |
| 오로미아코리아 | sp-oromia | #b45309 | 7 | oromia.kr |
| 루베르로스터리 | sp-ruber | #881337 | 0 | smartstore.naver.com |
| 캅카와 | sp-kapkawa | #65a30d | 16 | kapkawa.com |

**총 1,172개 상품, ID 범위 1~1375** (2026-08-20)

- **루베르로스터리는 상품 0개다.** 네이버 스마트스토어가 데이터센터 IP를 차단해 CI에서
  수집이 안 된다(아래 '스크래핑 플랫폼 메모' 참고). 등록만 돼 있고 필터에도 뜬다.
- **모모스커피 27개**는 아임웹 이전 후 실제로 취급 품목이 줄어든 결과다(115 → 27,
  2026-08-19 실측 확인). 스크래퍼 문제가 아니다.

## 가공방식 자동 추출

`scrapers/common.py`의 `guess_process(text)`가 가공방식을 분류한다(상품명 + 상세페이지 텍스트
공용). 모든 스크래퍼가 이 함수를 사용한다(momos/coffeelibre 포함). 프론트 `data.js`의
`PROC_CLS`/`PROC_COLORS`와 리턴값이 일치해야 한다.

| 리턴값 | CSS 클래스 | 키워드 예시 |
|--------|-----------|------------|
| 펄프드내추럴 | proc-pulped | 펄프드내추럴, pulped natural (natural 포함 → 먼저 검사) |
| 무산소발효 | proc-anaerobic | 무산소, anaerobic, 카보닉, 인퓨즈드, 공동발효, maceration, lactic, yeast |
| 허니 | proc-honey | 허니, honey, 레드/옐로우/화이트/블랙허니 |
| 웻훌드 | proc-wethulled | 웻훌, 웻-헐, wet hul, 세미워시, semi washed, wet polished (워시 포함 → 워시드보다 먼저) |
| 내추럴 | proc-natural | 내추럴, 내츄럴, natural, 레포사도 |
| 워시드 | proc-washed | 워시드, 워시, washed, fully washed, 수세식 |
| 디카페인 | proc-decaf | 디카페인, decaf, 마운틴워터, 슈가케인, swiss water (베이스 가공 미명시 시 맨 뒤에서 검사) |
| 알수없음 | proc-unknown | 위 패턴 미매칭 |

**상세페이지 보강** — 상품명으로 못 잡아 '알수없음'인 상품은 `scripts/enrich_process.py`가
상세페이지를 받아 '가공/프로세스/process' 라벨 주변(우선) 또는 본문에서 추출한다.
`run_all.py`에서 링크검증 직후·generate_sql 직전에 실행(네트워크 필요 → CI에서 동작).

## 원산지 국기 (FLAG)

에티오피아 🇪🇹, 케냐 🇰🇪, 탄자니아 🇹🇿, 르완다 🇷🇼, 세인트헬레나 🌍, 브라질 🇧🇷, 콜롬비아 🇨🇴, 과테말라 🇬🇹, 코스타리카 🇨🇷, 파나마 🇵🇦, 엘살바도르 🇸🇻, 온두라스 🇭🇳, 멕시코 🇲🇽, 자메이카 🇯🇲, 페루 🇵🇪, 인도네시아 🇮🇩, 인도 🇮🇳, 베트남 🇻🇳, 하와이 🌺, 볼리비아 🇧🇴, 에콰도르 🇪🇨, 예멘 🇾🇪, 중국 🇨🇳, 파푸아뉴기니 🇵🇬, 니카라과 🇳🇮, 우간다 🇺🇬, 콩고민주공화국 🇨🇩

## 새 공급사 추가 방법

1. **`styles.css`**: `:root` 블록에 `--store-XXX: #색상;` 추가, `.sp-XXX` 배지 CSS 추가
2. **`index.html`**: 공급사 필터 버튼, 사이드바 범례 색상 도트 추가, 헤더 쇼핑몰 수 업데이트
3. **`data.js`**: `STORE_CLS`에 `'공급사명':'sp-XXX'` 추가, PRODUCTS 배열에 상품 추가

## 데이터 안전장치 (스크래핑 사고 방지)

매일 자동 갱신 시 데이터가 사라지거나 깨지는 것을 막는 다층 방어 구조.
**새 스크래퍼를 추가할 때 아래 규칙을 반드시 따를 것.**

1. **빈/부분 결과 보존** — 저장 직전 `common.guard_store_replacement(store, old_count, new_count)`를
   호출한다. 수집 0개거나 기존 대비 50% 미만 급감이면 `SystemExit(1)`로 기존 데이터를 보존한다.
   `common.update_json()`은 이미 내장. 자체 저장 로직을 쓰면 직접 호출해야 한다.
2. **ID 충돌 방지** — ID는 반드시 `common.alloc_ids(count, id_start, taken=existing_ids)` 또는
   `to_products(items, store, id_start, existing_ids)`로 발급한다. `id_start + i` 순차 부여는
   다른 store 구간과 겹쳐 중복 ID를 만든다(금지).
3. **상품 url은 절대경로** — 상품 링크는 반드시 `common.abs_url(base, href)`로 절대 URL을
   만든다. `../goods/...` 같은 상대경로를 그대로 저장하면 우리 사이트 도메인으로 해석되어
   (예: `green-bean-market.vercel.app/goods/...`) 클릭 시 403이 난다. 검증 게이트가
   `http(s)://`로 시작하지 않는 url을 발견하면 커밋을 차단한다.
4. **비생두 품목 차단** — `to_products()`는 `common.is_non_bean(name)`으로 장비·서적·굿즈·
   결제·깨진 이름(예: 'SOLD OUT') 등을 자동 제외한다. 패턴은 `_NON_BEAN_PATTERNS`에 있으며,
   정상 생두명과 충돌 0건이 검증된 정밀 키워드만 추가할 것('컵','잔','세트','스틱' 등 금지).
5. **검증 게이트** — `scripts/validate_data.py`가 커밋 직전 워킹트리를 직전 커밋(HEAD)과 비교해
   스키마·중복ID·상대경로url·store 소멸·급감을 검사한다. 실패 시 워크플로가 커밋을 차단한다.
   의도적 대량 변경은 `FORCE_DATA_UPDATE=1`로 급감 검사만 우회(스키마·중복·url 검사는 유지).
6. **상품 링크 검증** — `scripts/check_links.py`가 각 상품 url에 HTTP 요청을 보내 연결성을
   확인한다. **404/410(페이지 없음)만 제거**하고 403/429/타임아웃 등 모호한 응답은 보존한다
   (쇼핑몰 봇차단 오탐 방지). 한 store의 dead 비율이 30% 초과면 URL 스킴 변경 의심으로
   제거를 보류한다. `run_all.py`에서 스크래퍼 직후·generate_sql 직전에 실행.
7. **배포 후 자동 헬스체크 (재발 방지의 핵심)** — `scripts/healthcheck.py`가 매일 갱신·배포
   이후(`sitecheck.yml`, KST 07:15 스케줄) **실제 라이브 사이트**를 점검한다: 사이트 루트 200,
   상품 수 임계치, **상대경로/우리도메인 가리키는 url 0건**, store 소멸 여부. 실패 시 잡이 빨간
   X → 소유자에게 알림 메일 → 사용자가 발견하기 전에 잡는다. 커밋 차단(commit-time)이 못 잡는
   배포·서빙 단계 문제(캐시·인증게이트 등)를 잡는 최후 그물.
8. **클라이언트 캐시 무력화** — 프론트는 `data/*.json`을 `?v=날짜` + `cache:'no-cache'`로
   받고, `vercel.json`이 `/data/*`에 `max-age=0, must-revalidate`를 준다. 데이터가 갱신돼도
   브라우저가 옛 데이터(상대경로 등)를 계속 쓰는 일을 막는다.
9. **반복 값 검사** — 한 업체의 상품명·가격이 30% 이상 같은 값이면 파싱 오류로 보고 저장·커밋을
   막는다(`common.find_repeated_values`, `update_json`·`validate_data.py` 에서 사용).
10. **워크플로 동작** — 개별 스크래퍼 실패는 격리(`continue-on-error`)되어 정상 store는 커밋되고,
   실패/검증불가 시 잡이 빨간 X로 표시된다.

## 스크래핑 플랫폼 메모

| 플랫폼 | 스크래핑 방법 |
|--------|-------------|
| cafe24 / godomall | 서버 렌더링 → `web_fetch` 또는 curl로 직접 스크래핑 가능 |
| Sixshop | 클라이언트 렌더링 → Chrome MCP `javascript_tool` 필요 |
| aram (블레스빈) | 서버 렌더링 → `web_fetch` 가능 |
| 아임웹 imweb (모모스) | 서버 렌더링. 목록 더보기는 `/ajax/get_shop_list_view.cm` (JSON `{msg,html}`). 호출 파라미터(`category`·`widget_code`·`pagesize`)는 **목록 페이지 인라인 스크립트에서 매번 추출**한다 — 위젯을 다시 만들면 값이 바뀌어, 박아두면 그날부터 조용히 0개가 된다. **품절 배지 `.prod_icon.sold_out` 은 전 상품에 렌더되는 숨은 템플릿이라 신뢰 불가** |
| 네이버 스마트스토어 (아마티보, 루베르로스터리) | **데이터센터 IP 차단 잦음** — requests는 429, 실브라우저(Playwright)도 로그인 월로 리다이렉트 (GH Actions에서 실측 확인). CI 자동화는 3단 구조: ① 직접 접근 시도 → ② 차단 시 **공식 오픈API 폴백**(`scrapers/naver_openapi.py`, 리포 시크릿 `NAVER_CLIENT_ID`/`NAVER_CLIENT_SECRET` 필요) → ③ 키 미설정이면 스킵(기존 데이터 보존, 잡은 초록 유지). 가정용 IP에서는 직접 접근이 되므로 로컬 수동 실행(`scripts/update_smartstore_local.py`)으로 정밀 수집 가능. **네이버 로그인은 절대 쓰지 않는다** — 자동화 브라우저 로그인으로 계정이 보호조치에 걸렸다(2026-12-30). 스토어 첫 화면은 로그인으로 보내지만 공개 목록 `/<스토어>/category/ALL` 은 로그인 없이 열린다(`scrapers/naver_smartstore_browser.py`). 단, 짧은 시간에 여러 번 열면 429·490 으로 막히므로 하루 1회만 돌리고 재시도하지 않는다. 내부 API 문서는 `scrapers/naver_smartstore.py` 참고 |

- 콤파스커피 Sixshop store ID: `224244`
- **캅카와(kapkawa.com)는 같은 생두를 1kg/5kg/10kg 세 상품으로 따로 올린다.** 그대로 넣으면
  같은 콩이 3번 뜨고 가격 비교가 깨진다. `scraper_kapkawa.py` 가 같은 콩을 묶어 **kg당 단가**로
  환산한다(우리 `price` 는 1kg 기준). 1kg 상품이 있으면 그 가격을 그대로 쓴다.
  상품명에 `생두커피` 와 `커피생두` **어순이 섞여** 쓰이므로 위치 무관하게 제거해야 병합된다.
- 모모스커피는 2026년 cafe24 → 아임웹으로 이전했다. 옛 URL
  `/product/<슬러그>/<id>/category/64/...` 는 전부 404이고, 현재는
  목록 `/Product_GreenBean`, 상품 `/Product_GreenBean/?idx=<숫자>` 다.

**쇼핑몰이 플랫폼을 갈아탔을 때** — 안전장치가 데이터를 지켜주지만(스크래퍼가 0개를
수집하면 가드가 덮어쓰기를 막고, check_links 는 dead 비율 30% 초과 시 제거를 보류한다)
그 상태로 두면 죽은 링크가 사용자에게 계속 노출된다. `공급사 링크 진단`
워크플로(`store-diagnose.yml`)로 조사·재수집한다. 취급 품목이 실제로 줄어
급감 가드에 걸리면, **감소가 사실임을 확인한 뒤에만** `force=true` 로 우회한다.

## 로스팅 AI 누적 학습 (roasting.html)

- **학습 자료는 공개 저장소가 아니라 Supabase 비공개 버킷 `roast-learning`** 에 쌓는다. 공개 저장소에는 집계만 커밋한다.
  - `seed/` 초기 자료(Firescope 곡선·메모 맛 평가, Boost 기록, 판독 검증 사례) · `readings/` 사이트 판독 기록
  - `cupping/<user_id>.json` 사이트 커핑 결과(정해진 형식) + 그 프로파일 곡선 — `roast-learn` 함수가 저장
    (DB 컬럼을 추가할 권한이 없어 Storage 에 둔다. 프로파일 삭제 시 함께 지운다)
  - `private/<user_id>/` 사용자가 사이트에서 올린 자기 로스터리 자료(Cropster 내보내기: `brain.json` + 프로파일).
    **그 사용자에게만** 돌려주고 로스팅기 이름이 맞으면 그 기계·시기 기준선으로 판정한다. 주간 공개 집계·공개 저장소에 쓰지 않는다.
- 매주 `roast-learning.yml`: Boost 동기화 → 기준선(`data/roast-baselines.json`) → 판독 벤치마크 →
  **판단 두뇌**(`scripts/roast_brain.py` → `data/roast-brain.json`) → 기기 규칙 → 프롬프트 주입.
- 판단 두뇌의 예측 모델은 학습에 안 쓴 기록 기준 **AUC 0.70 이상인 것만** 사이트에 내보낸다(현재 없음 — 메모 평가로는 0.52~0.60).
  지금 사이트에 쓰는 것은 "같은 생두를 같은 날 볶아 결과가 갈린 배치" 규칙과 사용자 본인의 같은 생두 이전 배치 비교다.
- 곡선 특징값 정의는 `roast-brain.js` · `scripts/roast_brain.py` · Firescope `features30` 이 같다 (1초 보간, RoR 30초 창). 하나를 바꾸면 셋 다 바꾼다.

## 향후 추가 가능 공급사

조사가 필요한 생두 전문 쇼핑몰 목록 (아직 미추가):
- ~~wbeans.com~~ → **더블유빈으로 추가 완료** (42개)
- ~~kapkawa.com~~ → **캅카와로 추가 완료** (16종, 2026-10-30)
- 커피시스 cgbeans.com — 조사 완료(47개, 1kg/20kg, 7,400~38,000원/kg, cafe24).
  **사장님 컨펌 대기 중.** 승인 전까지 추가하지 않는다.
- 추가 조사 필요 업체들은 별도 확인 후 추가
