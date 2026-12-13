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
- 응답이 봇 확인처럼 보이면 그 URL 만 헤드리스 크로미움으로 받고, 브라우저가 확인을 통과하며
  받은 쿠키를 단순 요청 쪽에 넘긴다. 다음 요청은 다시 단순 요청으로 시도한다.
- playwright 가 설치돼 있지 않으면 기존과 똑같이 단순 요청 결과를 그대로 돌려준다.
"""
import atexit

import requests

from common import HEADERS

CHALLENGE_HOSTS = ('veritas-hub.cafe24.com',)
MIN_HTML = 1000          # 이보다 짧은 HTML 은 차단 응답으로 본다(블레스빈 29바이트 실측)
CHALLENGE_WAIT_SEC = 20  # 봇 확인이 풀릴 때까지 기다리는 최대 시간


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
        self._pw = self._browser = self._ctx = self._page = None
        self._browser_ok = None                 # None=아직 안 띄움, False=쓸 수 없음
        self._last_status = None
        self.browser_fetches = 0

    def get(self, url, timeout=30, **kwargs):
        r = self._http.get(url, timeout=timeout, **kwargs)
        if not looks_blocked(r) or not self._ensure_browser():
            return r
        if self.browser_fetches == 0:
            print('  🛡️ 봇 확인에 막혀 실제 브라우저로 받습니다')
        return self._browser_get(url, timeout)

    def _ensure_browser(self):
        if self._browser_ok is not None:
            return self._browser_ok
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            print('  ⚠️ 봇 확인에 막혔지만 playwright 가 없어 우회하지 못합니다 '
                  '(pip install playwright && python -m playwright install chromium)')
            self._browser_ok = False
            return False
        try:
            self._pw = sync_playwright().start()
            self._browser = self._pw.chromium.launch(
                headless=True, args=['--disable-blink-features=AutomationControlled'])
            self._ctx = self._browser.new_context(locale='ko-KR',
                                                  user_agent=HEADERS['User-Agent'])
            self._ctx.add_init_script(
                "Object.defineProperty(navigator,'webdriver',{get:()=>undefined})")
            self._page = self._ctx.new_page()
            self._page.on('response', self._on_response)
            atexit.register(self.close)
            self._browser_ok = True
        except Exception as e:
            print(f'  ⚠️ 브라우저를 띄우지 못했습니다({type(e).__name__}: {e}) — 단순 요청 결과 사용')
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
        for obj, meth in ((self._browser, 'close'), (self._pw, 'stop')):
            try:
                if obj is not None:
                    getattr(obj, meth)()
            except Exception:
                pass
        self._browser = self._pw = self._ctx = self._page = None


def browser_session():
    """수집기에서 requests.Session() / new_session() 대신 쓴다."""
    return BrowserFallbackSession()
