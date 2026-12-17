"""봇 확인에 막히면 그 페이지만 실제 브라우저로 받는 세션.

**왜 필요한가 (2026-12-13 실측)**
카페24 쇼핑몰 일부(캅카와·오월의숲·커피리브레)가 봇 확인(veritas-hub.cafe24.com/challenge)을
켜서, 자바스크립트를 실행하지 못하는 단순 요청(requests)은 상품 페이지 대신 확인 페이지를 받는다.
블레스빈은 목록이 29바이트짜리 빈 응답으로 온다. 그래서 수집이 0개가 되고 기존 데이터가
보존된 채 갱신이 멈췄다(블레스빈 11월 중순~, 오월의숲·커피리브레 12/2~, 캅카와 12/7~).
같은 날 GitHub Actions(클라우드)에서 실제 브라우저로 열면 네 곳 모두 정상으로 열렸다.
즉 막히는 건 클라우드 IP 가 아니라 '브라우저가 아닌 요청'이다.

**동작**
requests.Session 과 같은 모양(get/headers)이라 수집기는 세션 생성 한 줄만 바꾼다.
- 평소에는 단순 요청으로 받는다(빠름).
- 응답이 봇 확인처럼 보이면 헤드리스 크로미움으로 받고, 그 쇼핑몰(호스트)은 이번 실행이
  끝날 때까지 계속 브라우저로 받는다. (확인 통과 뒤 단순 요청으로 되돌아가면 카페24가 응답을
  주지 않아 시간 초과가 났다 — 2026-12-13 운영 실행.)
- 브라우저가 그 쇼핑몰의 확인을 한 번 통과하면, 다음 페이지부터는 화면을 그리지 않고 브라우저의
  쿠키로 HTML 만 받는다(브라우저 요청 컨텍스트). 탭 이동보다 몇 배 빠르다(2026-12-17 실측:
  커피리브레 상세 40개 20초). 이 빠른 경로가 확인 페이지를 받으면 그 페이지만 탭으로 다시 연다.
- playwright 가 설치돼 있지 않으면 기존과 똑같이 단순 요청 결과를 그대로 돌려준다.
- `BROWSER_EXECUTABLE` 환경변수로 크로미움 실행 파일을 지정할 수 있다(로컬 점검용).
"""
import atexit
import os
from urllib.parse import urlparse

import requests

from common import HEADERS

CHALLENGE_HOSTS = ('veritas-hub.cafe24.com',)
MIN_HTML = 1000          # 이보다 짧은 HTML 은 차단 응답으로 본다(블레스빈 29바이트 실측)
CHALLENGE_WAIT_SEC = 30  # 봇 확인이 풀릴 때까지 기다리는 최대 시간(실측 통과 3~7초)

# 브라우저는 프로세스당 하나만 띄워 세션들이 함께 쓴다. Playwright 동기 API 는 한
# 프로세스에서 두 번 start 하면 실패한다.
_SHARED = {'pw': None, 'browser': None, 'ua': None, 'failed': False}


def _shared_browser():
    """공용 브라우저와 그 브라우저에 맞는 User-Agent 를 돌려준다. 실패 시 (None, None).

    **표시값(User-Agent)을 실제 브라우저와 일치시키는 게 핵심이다.** 2026-12-13 GitHub
    Actions 실측(카페24 3곳 × 2회): 리눅스 브라우저가 '맥 크롬'이라고 밝히면 42초를 기다려도
    전부 막혔고, 실제 버전에 맞춘 리눅스 표시값 + 새 헤드리스 모드는 전부 3~4초에 통과했다.
    """
    if _SHARED['failed']:
        return None, None
    if _SHARED['browser'] is not None:
        return _SHARED['browser'], _SHARED['ua']
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print('  ⚠️ 봇 확인에 막혔지만 playwright 가 없어 우회하지 못합니다 '
              '(pip install playwright && python -m playwright install chromium)')
        _SHARED['failed'] = True
        return None, None
    try:
        pw = sync_playwright().start()
        args = ['--disable-blink-features=AutomationControlled']
        exe = os.environ.get('BROWSER_EXECUTABLE')
        if exe:
            browser = pw.chromium.launch(executable_path=exe, headless=True,
                                         args=args + ['--no-sandbox'])
        else:
            try:
                # 새 헤드리스 모드(실제 크로미움). 구형 headless shell 보다 봇 판정이 덜하다.
                browser = pw.chromium.launch(channel='chromium', headless=True, args=args)
            except Exception:
                browser = pw.chromium.launch(headless=True, args=args)
        ua = ('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) '
              f'Chrome/{browser.version} Safari/537.36')
        _SHARED.update(pw=pw, browser=browser, ua=ua)
        atexit.register(_close_shared)
        return browser, ua
    except Exception as e:
        print(f'  ⚠️ 브라우저를 띄우지 못했습니다({type(e).__name__}: {e}) — 단순 요청 결과 사용')
        _SHARED['failed'] = True
        _close_shared()
        return None, None


def _close_shared():
    for key, meth in (('browser', 'close'), ('pw', 'stop')):
        try:
            if _SHARED[key] is not None:
                getattr(_SHARED[key], meth)()
        except Exception:
            pass
        _SHARED[key] = None


def _is_challenge_url(url):
    return any(h in (url or '') for h in CHALLENGE_HOSTS)


def looks_blocked(resp):
    """단순 요청 응답이 봇 확인/차단 페이지로 보이는가."""
    if _is_challenge_url(resp.url):
        return True
    ctype = resp.headers.get('Content-Type', '')
    return resp.status_code < 400 and 'html' in ctype and len(resp.text) < MIN_HTML


class _BrowserResponse:
    """requests.Response 에서 수집기가 쓰는 부분만 흉내낸다."""

    def __init__(self, url, status_code, text):
        self.url = url
        self.status_code = status_code
        self.text = text
        self.headers = {'Content-Type': 'text/html; charset=utf-8'}

    @property
    def ok(self):
        return self.status_code < 400

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(f'{self.status_code} for url: {self.url}', response=self)


class BrowserFallbackSession:
    def __init__(self):
        self._http = requests.Session()
        self._http.headers.update(HEADERS)
        self.headers = self._http.headers      # 수집기의 session.headers.update(...) 호환
        self._ctx = self._page = None
        self._browser_ok = None                 # None=아직 안 띄움, False=쓸 수 없음
        self._last_status = None
        self.browser_fetches = 0
        self._browser_hosts = set()             # 봇 확인에 막힌 호스트 → 이후 브라우저로만
        self._passed_hosts = set()              # 브라우저가 확인을 통과한 호스트 → 빠른 경로

    def get(self, url, timeout=30, **kwargs):
        host = urlparse(url).netloc
        # 한 번 막힌 쇼핑몰은 이 실행이 끝날 때까지 계속 브라우저로 받는다.
        # 브라우저가 확인을 통과한 뒤 단순 요청으로 되돌아가면 카페24가 응답을 주지 않아
        # 시간 초과로 수집기가 죽었다(2026-12-13 오월의숲 운영 실행).
        if host in self._browser_hosts:
            return self._browser_get(url, timeout)
        r = self._http.get(url, timeout=timeout, **kwargs)
        if not looks_blocked(r) or not self._ensure_browser():
            return r
        print(f'  🛡️ 봇 확인에 막혀 {host} 는 이번 실행 동안 실제 브라우저로 받습니다')
        self._browser_hosts.add(host)
        return self._browser_get(url, timeout)

    def _ensure_browser(self):
        if self._browser_ok is not None:
            return self._browser_ok
        browser, ua = _shared_browser()
        if browser is None:
            self._browser_ok = False
            return False
        try:
            self._ctx = browser.new_context(locale='ko-KR', user_agent=ua)
            self._ctx.add_init_script(
                "Object.defineProperty(navigator,'webdriver',{get:()=>undefined})")
            self._page = self._ctx.new_page()
            self._page.on('response', self._on_response)
            # 봇 확인 쿠키는 표시값에 묶일 수 있어, 단순 요청도 같은 표시값으로 맞춘다.
            # 그래야 넘겨받은 쿠키로 다음 요청을 다시 빠른 단순 요청으로 받을 수 있다.
            self._http.headers['User-Agent'] = ua
            self._browser_ok = True
        except Exception as e:
            print(f'  ⚠️ 브라우저 탭을 열지 못했습니다({type(e).__name__}: {e}) — 단순 요청 결과 사용')
            self.close()
            self._browser_ok = False
        return self._browser_ok

    def _on_response(self, resp):
        # 메인 문서 응답의 상태코드만 기록한다(리다이렉트·확인 페이지 다음의 최종 문서가 마지막).
        try:
            if resp.request.resource_type == 'document' and resp.frame == self._page.main_frame:
                self._last_status = resp.status
        except Exception:
            pass

    def _browser_get(self, url, timeout):
        if urlparse(url).netloc in self._passed_hosts:
            r = self._fast_get(url, timeout)
            if r is not None:
                return r
        return self._page_get(url, timeout)

    def _fast_get(self, url, timeout):
        """확인을 통과한 쿠키로 HTML 만 받는다. 확인 페이지·짧은 응답·오류면 None."""
        try:
            resp = self._ctx.request.get(url, timeout=max(timeout, 30) * 1000)
            text = resp.text()
        except Exception:
            return None
        if _is_challenge_url(resp.url) or len(text) < MIN_HTML:
            return None
        self.browser_fetches += 1
        return _BrowserResponse(resp.url, resp.status, text)

    def _page_get(self, url, timeout):
        self._last_status = None
        try:
            self._page.goto(url, wait_until='domcontentloaded', timeout=max(timeout, 30) * 1000)
            for _ in range(CHALLENGE_WAIT_SEC):
                if not _is_challenge_url(self._page.url):
                    break
                self._page.wait_for_timeout(1000)
            try:
                self._page.wait_for_load_state('domcontentloaded', timeout=10000)
            except Exception:
                pass
            self._page.wait_for_timeout(500)
            html = self._page.content()
            final_url = self._page.url
        except Exception as e:
            raise requests.ConnectionError(f'브라우저 요청 실패: {type(e).__name__}: {e}')
        self.browser_fetches += 1
        self._share_cookies()
        status = 403 if _is_challenge_url(final_url) else (self._last_status or 200)
        if status < 400:
            self._passed_hosts.add(urlparse(final_url).netloc)
        return _BrowserResponse(final_url, status, html)

    def _share_cookies(self):
        """브라우저가 봇 확인을 통과하며 받은 쿠키를 단순 요청에도 넘긴다."""
        try:
            for c in self._ctx.cookies():
                self._http.cookies.set(c['name'], c['value'],
                                       domain=c.get('domain'), path=c.get('path', '/'))
        except Exception:
            pass

    def close(self):
        """이 세션의 탭만 닫는다. 공용 브라우저는 프로세스 종료 시 닫힌다."""
        try:
            if self._ctx is not None:
                self._ctx.close()
        except Exception:
            pass
        self._ctx = self._page = None


def browser_session():
    """수집기에서 requests.Session() / new_session() 대신 쓴다."""
    return BrowserFallbackSession()
