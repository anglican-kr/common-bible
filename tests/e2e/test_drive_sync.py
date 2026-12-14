"""Drive sync e2e tests.

Phase 2h 단계 4 이후 — 인증은 PKCE Authorization Code 단일 경로로 통일.
GIS Token Client / Implicit Flow 의존이 사라졌으므로 GIS_STUB도 제거됐다.

Uses an in-memory fake Drive server (page.route) and a fake OAuth endpoint
that:
  • intercepts navigation to `accounts.google.com/o/oauth2/v2/auth` and
    redirects back with `?code=...&state=...`,
  • answers POSTs to the same-origin `/oauth/token` BFF (ADR-017) — in
    production nginx forwards this to oauth2.googleapis.com/token after
    injecting client_secret, but for tests we intercept directly.

Two independent BrowserContext instances simulate two devices.

Run with the dev server active:
    python3 scripts/serve.py 8080
    pytest tests/e2e/test_drive_sync.py -v
"""

import hashlib
import json
import re
import threading
import urllib.parse
import pytest
from playwright.sync_api import Page, BrowserContext, Route

from .conftest import FULL_STORAGE, RECORD_ANNOUNCEMENTS, fill_storage


BASE_URL = "http://localhost:8080"


# ── Fake accounts ─────────────────────────────────────────────────────────────
#
# Every token the fakes hand out carries its account: `mock-access-token.<sub>`, `mock-refresh-token.<sub>`, and the
# auth code `mock-auth-code.<sub>`. The fake userinfo and `FakeDrive` read the sub back from the bearer token, so each
# account has its own Drive files. A token without that suffix (a `token_response` override) counts as the default
# account. `sub` values are digit strings like Google's.

DEFAULT_SUB = "100000000000000000001"
DEFAULT_EMAIL = "test@example.com"


def access_token_for(sub: str) -> str:
    return f"mock-access-token.{sub}"


def refresh_token_for(sub: str) -> str:
    return f"mock-refresh-token.{sub}"


def _sub_of_token(token: str) -> str | None:
    """The account a fake token belongs to; `None` for a missing token (`null` after sign-out)."""
    if token in ("", "null", "undefined"):
        return None
    for prefix in ("mock-access-token.", "mock-refresh-token.", "mock-auth-code."):
        if token.startswith(prefix) and token[len(prefix):]:
            return token[len(prefix):]
    return DEFAULT_SUB


def _sub_of_request(req) -> str | None:
    auth = req.headers.get("authorization", "")
    return _sub_of_token(auth[len("Bearer "):] if auth.startswith("Bearer ") else auth)


# ── Fake Drive server ─────────────────────────────────────────────────────────

class _AccountFiles:
    """One account's appDataFolder: at most one sync file and its ETag counter."""

    def __init__(self, file_id: str):
        self.file_id = file_id
        self.file: dict | None = None
        self.etag = "etag-0"
        self.etag_n = 0


class FakeDrive:
    """Thread-safe in-memory Drive appDataFolder with ETag support, one per account.

    The request's bearer token picks the account (`_sub_of_request`). The default account's file id is `sync-file-id`,
    another account's `sync-file-<sub>`; a file id of another account answers 404 like the real API. `_file`, `_etag`
    and `_etag_n` are the default account's (older tests read and write them under `_lock`); `file(sub)`,
    `set_file(doc, sub)`, `bump_etag(sub)` and `file_names(sub)` take an account.

    Like the real API it answers 401 to a request without a token (`Bearer null` — what the app
    sends once sign-out has cleared it). `requests` logs every (method, url) it receives, and `account_requests` the same
    with the token's sub first (`None` without a token). `hold_list = True` / `hold_create = True` keep the next
    files.list / multipart create pending until `release_held()` serves them — a sync cycle parked on that await.
    `fail_list = <status>` answers every files.list with that status.
    """

    def __init__(self):
        self._lock = threading.Lock()
        self._accounts: dict[str, _AccountFiles] = {}
        self.requests: list[tuple[str, str]] = []
        self.account_requests: list[tuple[str | None, str, str]] = []
        self.hold_list = False
        self.hold_create = False
        self.fail_list: int | None = None
        self.held: list[Route] = []

    def reset(self):
        with self._lock:
            self._accounts = {}
        self.requests = []
        self.account_requests = []
        self.hold_list = False
        self.hold_create = False
        self.fail_list = None
        self.held = []

    # Per-account state. Call with `_lock` held, or through the public helpers below.
    def _acct(self, sub: str | None = None) -> _AccountFiles:
        sub = sub or DEFAULT_SUB
        if sub not in self._accounts:
            self._accounts[sub] = _AccountFiles("sync-file-id" if sub == DEFAULT_SUB else f"sync-file-{sub}")
        return self._accounts[sub]

    # The default account's state, as the tests written before accounts use it.
    @property
    def _file(self) -> dict | None:
        return self._acct().file

    @_file.setter
    def _file(self, value):
        self._acct().file = value

    @property
    def _etag(self) -> str:
        return self._acct().etag

    @_etag.setter
    def _etag(self, value):
        self._acct().etag = value

    @property
    def _etag_n(self) -> int:
        return self._acct().etag_n

    @_etag_n.setter
    def _etag_n(self, value):
        self._acct().etag_n = value

    def file(self, sub: str | None = None) -> dict | None:
        """The account's sync file as stored (the dict itself; copy it to keep a snapshot)."""
        with self._lock:
            return self._acct(sub).file

    def set_file(self, doc: dict | None, sub: str | None = None):
        """Seed or replace the account's sync file, as another device's upload would (new ETag)."""
        with self._lock:
            a = self._acct(sub)
            a.file = doc
            a.etag_n += 1
            a.etag = f"etag-{a.etag_n}"

    def bump_etag(self, sub: str | None = None):
        """Change the account's ETag without changing the file — the next conditional upload gets 412."""
        with self._lock:
            a = self._acct(sub)
            a.etag_n += 1
            a.etag = f"etag-{a.etag_n}"

    def file_names(self, sub: str | None = None) -> list[str]:
        """Sorted names of the bookmarks in the account's sync file."""
        with self._lock:
            items = (self._acct(sub).file or {}).get("bookmarks", {}).get("items", {})
            return sorted(v.get("name") for v in items.values())

    def release_held(self):
        """Serve the held requests now — the list answers with the file list as it is at this point."""
        held, self.held = self.held, []
        for route in held:
            self._serve(route)

    def handle(self, route: Route):
        req = route.request
        url = req.url
        sub = _sub_of_request(req)
        self.requests.append((req.method, url))
        self.account_requests.append((sub, req.method, url))

        if sub is None:
            route.fulfill(status=401)
            return
        is_list = "spaces=appDataFolder" in url and "fields=files" in url
        if (is_list and self.hold_list) or ("uploadType=multipart" in url and self.hold_create):
            if is_list:
                self.hold_list = False
            else:
                self.hold_create = False
            self.held.append(route)
            return
        self._serve(route)

    def _serve(self, route: Route):
        req = route.request
        url = req.url
        sub = _sub_of_request(req)
        m = re.search(r"/files/([^/?]+)", urllib.parse.urlparse(url).path + "?")
        file_id = m.group(1) if m else None

        # List files
        if "spaces=appDataFolder" in url and "fields=files" in url:
            if self.fail_list is not None:
                route.fulfill(status=self.fail_list)
                return
            with self._lock:
                a = self._acct(sub)
                files = [{"id": a.file_id}] if a.file is not None else []
            route.fulfill(status=200, content_type="application/json",
                          body=json.dumps({"files": files}))
            return

        # Create (POST multipart) has no file id in the path.
        if "uploadType=multipart" in url:
            # Multipart body — extract JSON part (second part after boundary)
            raw = req.post_data_buffer
            parts = raw.split(b"\r\n\r\n")
            doc_part = parts[-1].split(b"\r\n--")[0] if len(parts) > 1 else parts[-1]
            with self._lock:
                a = self._acct(sub)
                try:
                    a.file = json.loads(doc_part)
                except Exception:
                    a.file = {}
                a.etag_n += 1
                a.etag = f"etag-{a.etag_n}"
                # Like the API, the create answers with the new file's metadata (its id).
                route.fulfill(status=200, headers={"ETag": a.etag}, content_type="application/json",
                              body=json.dumps({"kind": "drive#file", "id": a.file_id, "name": "sync.json"}))
            return

        if file_id is None:
            route.continue_()
            return
        with self._lock:
            a = self._acct(sub)
            if file_id != a.file_id or a.file is None:
                # Another account's file id, or a deleted file: the real API answers 404 to both.
                route.fulfill(status=404)
                return

            # Download file
            if "alt=media" in url and req.method == "GET":
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    headers={"ETag": a.etag},
                    body=json.dumps(a.file),
                )
                return

            # Upload (PATCH — update)
            if "uploadType=media" in url:
                if_match = req.headers.get("if-match")
                if if_match and if_match != a.etag:
                    route.fulfill(status=412)
                    return
                a.etag_n += 1
                a.etag = f"etag-{a.etag_n}"
                a.file = json.loads(req.post_data)
                route.fulfill(status=200, headers={"ETag": a.etag})
                return

            # Delete file
            if req.method == "DELETE":
                a.file = None
                a.etag = "etag-0"
                a.etag_n = 0
                route.fulfill(status=204)
                return

        route.continue_()


# ── Fake OAuth endpoint (PKCE) ────────────────────────────────────────────────

class FakeOAuth:
    """Intercepts `accounts.google.com/o/oauth2/v2/auth`, same-origin `/oauth/token` and the userinfo endpoint.

    Default behavior:
      • /auth: 302 to `redirect_uri?code=mock-auth-code.<sub>&state={state}` for the account `sign_in_as`
      • /token: 200 with access_token + refresh_token of the code's (or refresh token's) account
      • userinfo: 200 `{"sub", "email"}` of the bearer token's account; 401 without a token

    Accounts: `accounts` maps sub → email and starts with the default account (`DEFAULT_SUB`, `DEFAULT_EMAIL`).
    `add_account(sub, email)` adds one; `sign_in_as = <sub>` picks the account the next sign-in (the Google account
    chooser) yields. A refresh yields its refresh token's account, unless `refresh_as = <sub>` overrides it.

    Configurable via attributes:
      • mode = "ok" | "error" | "tampered_state"
      • token_response: dict to override /token response body
      • token_status: HTTP status for /token (default 200)
      • userinfo_status: HTTP status for userinfo (default 200; e.g. 401, 503)
      • userinfo_no_sub: answer 200 without `sub`
      • hold_userinfo: keep userinfo requests pending (in `held_userinfo`) until `release_userinfo()` — a slow userinfo
    `calls_userinfo` counts userinfo requests and `userinfo_subs` logs each one's token account.
    """

    def __init__(self):
        self.accounts: dict[str, str] = {DEFAULT_SUB: DEFAULT_EMAIL}
        self.reset()

    def reset(self):
        self.accounts = {DEFAULT_SUB: DEFAULT_EMAIL}
        self.sign_in_as = DEFAULT_SUB
        self.refresh_as: str | None = None
        self.mode = "ok"
        self.error_code = "access_denied"
        self.calls_auth = 0
        self.calls_token = 0
        self.token_response = None  # None → defaults
        self.token_status = 200
        self.userinfo_status = 200
        self.userinfo_no_sub = False
        self.hold_userinfo = False
        self.held_userinfo: list[Route] = []
        self.calls_userinfo = 0
        self.userinfo_subs: list[str | None] = []

    def add_account(self, sub: str, email: str) -> str:
        self.accounts[sub] = email
        return sub

    @property
    def code_value(self) -> str:
        return f"mock-auth-code.{self.sign_in_as}"

    def handle_auth(self, route: Route):
        self.calls_auth += 1
        url = route.request.url
        parsed = urllib.parse.urlparse(url)
        qs = urllib.parse.parse_qs(parsed.query)
        state = qs.get("state", [""])[0]
        redirect_uri = qs.get("redirect_uri", [BASE_URL + "/"])[0]

        if self.mode == "error":
            callback = f"{redirect_uri}?error={self.error_code}&state={state}"
        elif self.mode == "tampered_state":
            callback = f"{redirect_uri}?code={self.code_value}&state=TAMPERED"
        else:
            callback = f"{redirect_uri}?code={self.code_value}&state={state}"

        route.fulfill(status=302, headers={"Location": callback})

    def handle_token(self, route: Route):
        self.calls_token += 1
        if self.token_status != 200:
            route.fulfill(
                status=self.token_status,
                content_type="application/json",
                body=json.dumps({"error": "invalid_grant"}),
            )
            return
        form = urllib.parse.parse_qs(route.request.post_data or "")
        if form.get("grant_type", [""])[0] == "refresh_token":
            sub = self.refresh_as or _sub_of_token(form.get("refresh_token", [""])[0]) or DEFAULT_SUB
        else:
            sub = _sub_of_token(form.get("code", [""])[0]) or DEFAULT_SUB
        body = self.token_response or {
            "access_token": access_token_for(sub),
            "refresh_token": refresh_token_for(sub),
            "expires_in": 3600,
            "scope": "https://www.googleapis.com/auth/drive.appdata email",
            "token_type": "Bearer",
        }
        route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps(body),
        )

    def handle_userinfo(self, route: Route):
        self.calls_userinfo += 1
        self.userinfo_subs.append(_sub_of_request(route.request))
        if self.hold_userinfo:
            self.held_userinfo.append(route)
            return
        self._serve_userinfo(route)

    def release_userinfo(self):
        """Answer the held userinfo requests now, with the settings as they are at this point."""
        held, self.held_userinfo = self.held_userinfo, []
        for route in held:
            self._serve_userinfo(route)

    def _serve_userinfo(self, route: Route):
        sub = _sub_of_request(route.request)
        if sub is None:
            route.fulfill(status=401)
            return
        if self.userinfo_status != 200:
            route.fulfill(status=self.userinfo_status, content_type="application/json",
                          body=json.dumps({"error": "fake_failure"}))
            return
        body = {"email": self.accounts.get(sub, f"{sub}@example.com")}
        if not self.userinfo_no_sub:
            body = {"sub": sub, **body}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(body))


# ── Fixtures ──────────────────────────────────────────────────────────────────

@pytest.fixture
def fake_drive():
    drive = FakeDrive()
    yield drive
    drive.reset()


@pytest.fixture
def fake_oauth():
    oauth = FakeOAuth()
    yield oauth
    oauth.reset()


def _wire(page: Page, fake_drive, fake_oauth) -> Page:
    """Route a page's Drive · OAuth requests to the fakes."""
    page.route("**/*googleapis.com/drive/**", fake_drive.handle)
    page.route("**/*googleapis.com/upload/**", fake_drive.handle)
    page.route("**/*googleapis.com/oauth2/v3/userinfo", fake_oauth.handle_userinfo)
    # SPA POSTs to same-origin /oauth/token (BFF, ADR-017). In production nginx
    # forwards to oauth2.googleapis.com/token with server-side client_secret;
    # in tests we intercept the same-origin request directly.
    page.route("**/oauth/token", fake_oauth.handle_token)
    page.route("**/accounts.google.com/o/oauth2/**", fake_oauth.handle_auth)
    return page


def _make_page(browser, fake_drive, fake_oauth, **context_opts) -> Page:
    """Create a fresh BrowserContext + Page wired to fakes (context_opts — e.g. a viewport)."""
    ctx: BrowserContext = browser.new_context(**context_opts)
    return _wire(ctx.new_page(), fake_drive, fake_oauth)


def _load(page: Page):
    page.goto(BASE_URL)
    page.wait_for_function(
        "() => window.driveSync && window.syncTransport", timeout=10_000,
    )


def _enable_sync(page: Page):
    """Trigger PKCE sign-in: signIn() → redirect → callback → token exchange → IDLE.

    The redirect is a real page navigation (302 chain through our fake OAuth)
    so we can't just await isAuthenticated synchronously — we wait for the
    re-loaded page to resolve auth.
    """
    page.evaluate("window.driveSync.signIn()")
    page.wait_for_function(
        "() => window.driveSync?.isAuthenticated() === true",
        timeout=15_000,
    )


def _add_bookmark(page: Page, name: str) -> str:
    """Add a bookmark via the store and return its id."""
    return page.evaluate(f"""
        (() => {{
            const id = 'bm-' + Math.random().toString(36).slice(2);
            const store = window.syncStoreV2.loadBookmarks();
            store.push({{ id, type: 'bookmark', name: {json.dumps(name)},
                          bookId: 'gen', chapter: 1, vref: 'gen 1:1',
                          verseSpec: '1' }});
            window.syncStoreV2.saveBookmarks(store);
            return id;
        }})()
    """)


def _bookmark_names(page: Page) -> list[str]:
    return page.evaluate("""
        (() => {
            const bms = window.syncStoreV2.loadBookmarks();
            const names = [];
            function walk(items) {
                for (const it of items) {
                    if (it.type === 'bookmark') names.push(it.name);
                    if (it.children) walk(it.children);
                }
            }
            walk(bms);
            return names;
        })()
    """)


def _wait_idle(page: Page, timeout=5_000):
    page.wait_for_function(
        "() => window.driveSync?.getStatus() === 'IDLE'",
        timeout=timeout,
    )


def _sync_now(page: Page, timeout=10_000):
    """Trigger a sync upload and wait for the cycle to complete.

    scheduleUpload() has a 300ms debounce, so we add a short pause before
    waiting for IDLE to avoid racing past the debounce window.
    """
    page.evaluate("window.driveSync.scheduleUpload()")
    page.wait_for_timeout(350)  # debounce fires at ~300ms
    _wait_idle(page, timeout=timeout)


# ── Tests ─────────────────────────────────────────────────────────────────────

def test_pkce_round_trip_reaches_idle(browser, fake_drive, fake_oauth):
    """signIn() → /auth redirect → callback → /token exchange → IDLE."""
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        assert fake_oauth.calls_auth == 1, "OAuth /auth should be hit once"
        assert fake_oauth.calls_token >= 1, "OAuth /token should be hit at least once"
        assert page.evaluate("window.driveSync.getStatus()") == "IDLE"
        # Callback URL stripped — no ?code= residue.
        assert "code=" not in page.evaluate("location.search")
    finally:
        page.context.close()


def test_upload_then_download(browser, fake_drive, fake_oauth):
    """Device A uploads a bookmark; Device B downloads it."""
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page_a)
        _enable_sync(page_a)
        _add_bookmark(page_a, "Genesis 1")
        _sync_now(page_a)

        _load(page_b)
        _enable_sync(page_b)
        _wait_idle(page_b)

        names = _bookmark_names(page_b)
        assert "Genesis 1" in names, f"Expected bookmark on device B, got: {names}"
    finally:
        page_a.context.close()
        page_b.context.close()


def test_synced_setting_redraws_only_the_view_it_changes(browser, fake_drive, fake_oauth):
    """다른 기기에서 바꾼 대체 독서 표시, 소속교회, 외경이 열린 화면에 바로 보인다. 그 값을 쓰지 않는 변경과 화면은 다시 그리지 않는다(ADR-041 §8)."""
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth)

    def go(path: str, ready: str):
        page_b.evaluate("(path) => window.navigate(path)", path)
        page_b.wait_for_selector(ready, timeout=20_000)
        # 화면을 다시 그리면 이 표시가 사라진다
        page_b.evaluate("(ready) => { document.querySelector(ready).dataset.keep = '1'; }", ready)

    def from_a(change: str):
        page_a.evaluate(change)
        _sync_now(page_a)
        _sync_now(page_b)

    try:
        for page in (page_a, page_b):
            _load(page)
            _enable_sync(page)
            _wait_idle(page)

        # 전례독서 — 북마크만 바뀌면 그대로이고, 대체 독서 표시가 바뀌면 줄이 생긴다
        go("/lectionary/2026-06-29", ".lectionary")
        assert page_b.locator(".lect-choice:has-text('연중 13주 월요일')").count() == 0
        _add_bookmark(page_a, "Genesis 1")
        _sync_now(page_a)
        _sync_now(page_b)
        assert "Genesis 1" in _bookmark_names(page_b)
        assert page_b.locator(".lectionary[data-keep='1']").count() == 1
        # 다른 기기의 변경을 불러와 다시 그려도 불러왔다고 알리지 않는다(ADR-079 §2)
        page_b.evaluate(RECORD_ANNOUNCEMENTS)
        from_a("window.appStorage.saveLectionaryAltShow(true)")
        page_b.wait_for_selector(".lect-choice:has-text('연중 13주 월요일')")
        page_b.wait_for_timeout(300)
        assert "다른 기기에서 변경된 데이터를 불러왔습니다." not in page_b.evaluate("() => window.__said")

        # 소속교회가 바뀌면 그날이 그 교회의 축성일일 때 축성일이 먼저 열린다(ADR-041 §6)
        go("/lectionary/2025-01-31", ".lectionary")
        assert page_b.inner_text(".lect-day") == "연중 3주 금요일"
        yongin = page_b.evaluate("""async () => (await (await fetch('/data/lectionary/local-observances.json')).json())
          .parishes.find((p) => p.name === '용인성당').church_id""")
        page_a.evaluate("(id) => window.appStorage.saveParish(id)", yongin)
        _sync_now(page_a)
        _sync_now(page_b)
        page_b.wait_for_function("() => document.querySelector('.lect-day')?.textContent === '용인성당 축성일'")

        # 데스크톱의 설정 주소는 성서 목록 위에 설정을 연다. 목록이 보이니 같게 다시 그린다
        tab = "a[href='/deuterocanon']"
        go("/settings", ".book-list")
        assert page_b.locator(tab).count() == 1
        from_a("window.appStorage.saveBookOrder('vulgate')")
        page_b.wait_for_selector(tab, state="detached")
        page_b.wait_for_selector(".settings-popover:not([hidden])")
        from_a("window.appStorage.saveBookOrder('canonical')")
        page_b.wait_for_selector(tab)

        # 성서 목록 — 외경이 구약에 들어가면 외경 탭이 없어지고 그 주소는 구약으로 옮긴다
        go("/deuterocanon", ".book-list")
        from_a("window.appStorage.saveBookOrder('vulgate')")
        page_b.wait_for_function("() => location.pathname === '/old_testament'")

        # 장 화면은 외경 값을 쓰지 않아 다시 그리지 않는다
        go("/john/3", ".chapter-text")
        from_a("window.appStorage.saveBookOrder('canonical')")
        assert page_b.evaluate("() => localStorage.getItem('bible-book-order')") == "canonical"
        assert page_b.locator(".chapter-text[data-keep='1']").count() == 1
    finally:
        page_a.context.close()
        page_b.context.close()


def test_drive_copy_with_equal_time_redraws_open_view(browser, fake_drive, fake_oauth):
    """수정 시각이 같은 사본은 「다른 기기의 변경」으로 세지 않지만 병합은 드라이브의 값을 남긴다. 열린 화면도 저장된 그 값을 따른다(ADR-041 §8)."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    row = ".lect-choice:has-text('연중 13주 월요일')"
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        page.evaluate("window.appStorage.saveLectionaryAltShow(false)")
        _sync_now(page)
        page.evaluate("(path) => window.navigate(path)", "/lectionary/2026-06-29")
        page.wait_for_selector(".lectionary", timeout=20_000)
        assert page.locator(row).count() == 0
        with fake_drive._lock:
            fake_drive._file["settings"]["lectionaryAltShow"]["v"] = True   # 시각은 그대로 두고 값만 다른 사본
            fake_drive._etag_n += 1
            fake_drive._etag = f"etag-{fake_drive._etag_n}"
        _sync_now(page)
        assert page.evaluate("() => localStorage.getItem('bible-lectionary-alt-show')") == "true"
        page.wait_for_selector(row)
    finally:
        page.context.close()


def test_concurrent_adds_both_preserved(browser, fake_drive, fake_oauth):
    """Devices A and B each add a different bookmark; both survive after sync."""
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page_a)
        _enable_sync(page_a)
        _add_bookmark(page_a, "Bookmark-A")
        _sync_now(page_a)

        _load(page_b)
        _enable_sync(page_b)
        _wait_idle(page_b)
        _add_bookmark(page_b, "Bookmark-B")
        _sync_now(page_b)

        _sync_now(page_a)

        names_a = _bookmark_names(page_a)
        names_b = _bookmark_names(page_b)
        assert "Bookmark-A" in names_a and "Bookmark-B" in names_a, \
            f"Device A missing bookmarks: {names_a}"
        assert "Bookmark-A" in names_b and "Bookmark-B" in names_b, \
            f"Device B missing bookmarks: {names_b}"
    finally:
        page_a.context.close()
        page_b.context.close()


def test_412_triggers_remerge(browser, fake_drive, fake_oauth):
    """A 412 response causes the machine to re-download, re-merge, and retry."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)

        with fake_drive._lock:
            fake_drive._etag_n += 1
            fake_drive._etag = f"etag-{fake_drive._etag_n}"

        _add_bookmark(page, "After-412")
        _sync_now(page, timeout=8_000)

        status = page.evaluate("window.driveSync.getStatus()")
        assert status == "IDLE", f"Expected IDLE after 412 recovery, got {status}"
    finally:
        page.context.close()


def test_sign_out_clears_sync(browser, fake_drive, fake_oauth):
    """Signing out disables sync; a later edit + scheduleUpload sends nothing to Drive.

    Settles the first sync before signing out — a cycle still in flight at sign-out is
    test_sign_out_mid_cycle_sends_nothing_after. Checks the request log, not only the stored file:
    the fake Drive answers a tokenless request with 401 and stores nothing, so a file-content check
    alone would pass even if a request went out (code review 14).
    """
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        sent_before = len(fake_drive.requests)
        page.evaluate("window.driveSync.signOut()")

        status = page.evaluate("window.driveSync.getStatus()")
        assert status == "DISABLED", f"Expected DISABLED after sign-out, got {status}"

        _add_bookmark(page, "After-Sign-Out")
        page.evaluate("window.driveSync.scheduleUpload()")
        page.wait_for_timeout(500)

        assert fake_drive.requests[sent_before:] == [], f"Drive requests after sign-out: {fake_drive.requests[sent_before:]}"
        with fake_drive._lock:
            file = fake_drive._file
        if file:
            items = list(file.get("bookmarks", {}).get("items", {}).values())
            names = [it.get("name") for it in items]
            assert "After-Sign-Out" not in names, "Bookmark uploaded after sign-out"
    finally:
        page.context.close()


def test_sign_out_mid_cycle_sends_nothing_after(browser, fake_drive, fake_oauth):
    """A cycle already waiting on Drive when the user signs out stops there (known-issues §11).

    The first cycle after sign-in is parked on files.list; sign-out and a new bookmark land
    while it waits, then the list answers "no file yet" — the branch that used to build the
    upload after the await (so it carried the new bookmark) and send it with the cleared token.
    Nothing may reach Drive after sign-out.
    """
    fake_drive.reset()
    fake_drive.hold_list = True
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        for _ in range(100):
            if fake_drive.held:
                break
            page.wait_for_timeout(50)
        assert fake_drive.held, "first sync cycle never asked for the file list"
        assert page.evaluate("window.driveSync.getStatus()") == "SYNCING"

        # Counted before sign-out: nothing from the sign-out call on (the call itself, the new
        # bookmark, the released cycle) may reach Drive.
        sent_before = len(fake_drive.requests)
        page.evaluate("window.driveSync.signOut()")
        assert page.evaluate("window.driveSync.getStatus()") == "DISABLED"
        _add_bookmark(page, "After-Sign-Out")
        fake_drive.release_held()
        page.wait_for_timeout(500)

        after = fake_drive.requests[sent_before:]
        assert after == [], f"Drive requests after sign-out: {after}"
        assert page.evaluate("window.driveSync.getStatus()") == "DISABLED"
    finally:
        page.context.close()


def test_v0_migration_syncs_correctly(browser, fake_drive, fake_oauth):
    """Legacy v0 (bare array) localStorage is migrated and synced to Drive."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        page.add_init_script("""
            const bms = [{ id: 'legacy-1', type: 'bookmark', name: 'Legacy BM',
                           bookId: 'gen', chapter: 1, vref: 'gen 1:1', verseSpec: '1' }];
            localStorage.setItem('bible-bookmarks', JSON.stringify(bms));
        """)
        _load(page)
        _enable_sync(page)
        _wait_idle(page)

        names = _bookmark_names(page)
        assert "Legacy BM" in names, f"Legacy bookmark missing after migration: {names}"

        with fake_drive._lock:
            assert fake_drive._file is not None, "Nothing uploaded to Drive"
            items = fake_drive._file.get("bookmarks", {}).get("items", {})
            drive_names = [v.get("name") for v in items.values()]
        assert "Legacy BM" in drive_names, f"Legacy bookmark not on Drive: {drive_names}"
    finally:
        page.context.close()


def _drive_names(fake_drive, sub: str | None = None) -> list[str]:
    """Sorted bookmark names in the account's sync file (the default account without `sub`)."""
    return fake_drive.file_names(sub)


def test_merge_refused_by_full_storage_keeps_drive_as_it_was(browser, fake_drive, fake_oauth):
    """저장 공간이 차 다른 기기의 변경을 저장하지 못하면 알리고, 드라이브의 파일을 기기에 남은 옛 문서로 덮어쓰지 않는다.

    known-issues §15.4: 올릴 자료는 기기에 저장된 문서에서 만든다. 병합 결과를 저장하지 못했는데 올리면, 다른 기기가
    올린 북마크가 드라이브에서 사라진다. 저장 공간이 다시 생기면 다음 동기화가 병합해 올린다.
    """
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth)
    page_b.context.add_init_script(FULL_STORAGE)
    try:
        _load(page_b)
        _enable_sync(page_b)
        _add_bookmark(page_b, "Bookmark-B")
        _sync_now(page_b)

        _load(page_a)
        _enable_sync(page_a)
        _wait_idle(page_a)
        _add_bookmark(page_a, "Bookmark-A")
        _sync_now(page_a)
        assert _drive_names(fake_drive) == ["Bookmark-A", "Bookmark-B"]

        _add_bookmark(page_b, "Bookmark-B2")            # saved on B, not uploaded yet
        fill_storage(page_b, ["bible-bookmarks-v2"], grow_only=True)
        _sync_now(page_b)

        page_b.locator(
            "#notice-stack > .snackbar",
            has_text="저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다.",
        ).wait_for(state="visible")
        _wait_idle(page_b)                               # the cycle has ended — an upload would have landed by now
        assert _drive_names(fake_drive) == ["Bookmark-A", "Bookmark-B"], "B's old doc must not overwrite Drive"
        assert sorted(_bookmark_names(page_b)) == ["Bookmark-B", "Bookmark-B2"]
        assert page_b.evaluate("window.driveSync.getStatus()") == "IDLE"

        fill_storage(page_b, [])                         # room again
        _sync_now(page_b)
        assert sorted(_bookmark_names(page_b)) == ["Bookmark-A", "Bookmark-B", "Bookmark-B2"]
        assert _drive_names(fake_drive) == ["Bookmark-A", "Bookmark-B", "Bookmark-B2"]
    finally:
        page_a.context.close()
        page_b.context.close()


def _bm(id_: str, name: str) -> dict:
    """A bookmark node the drawer shows by its label (`_bookmark_names` reads the name)."""
    return {"id": id_, "type": "bookmark", "name": name, "label": name,
            "bookId": "gen", "chapter": 1, "vref": "gen 1:1", "verseSpec": "1"}


def test_bookmark_put_in_folder_deleted_elsewhere_stays(browser, fake_drive, fake_oauth):
    """한 기기가 지운 폴더에 다른 기기가 넣은 북마크는 목록의 맨 위 항목 뒤에 보이고, 다음 저장에서 지워지지 않는다.

    known-issues §32: 병합 결과에서 그 북마크는 지워진 폴더를 부모로 둔다. 전에는 목록에 나오지 않았고, 어느 기기든
    다음 저장이 삭제 기록으로 바꿔 모든 기기에서 지웠다. 이제 맨 위 항목 뒤에 보이고, 다음 저장에서 맨 위 항목으로
    저장된다(사용자 결정 2026-11-07).
    """
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth)
    save_tree = "(tree) => window.syncStoreV2.saveBookmarks(tree)"
    try:
        _load(page_a)
        _enable_sync(page_a)
        page_a.evaluate(save_tree, [_bm("bm-top", "Top"),
                                    {"id": "folder-x", "type": "folder", "name": "Folder",
                                     "children": [_bm("bm-in", "In-Folder")]}])
        _sync_now(page_a)

        _load(page_b)
        _enable_sync(page_b)
        _wait_idle(page_b)
        assert _bookmark_names(page_b) == ["Top", "In-Folder"]

        page_a.evaluate(save_tree, [_bm("bm-top", "Top")])     # A가 폴더를 지운다
        _sync_now(page_a)

        page_b.evaluate("""(bm) => {
            const tree = window.syncStoreV2.loadBookmarks();
            tree.find((n) => n.id === 'folder-x').children.push(bm);
            window.syncStoreV2.saveBookmarks(tree);
        }""", _bm("bm-put", "Put-In-Folder"))                   # 그사이 B가 그 폴더에 넣는다
        page_b.evaluate("window.openBookmarkDrawer(null, null)")
        page_b.wait_for_selector("#bookmark-drawer:not([hidden])")
        _sync_now(page_b)
        page_b.locator("#bookmark-drawer li.bm-bookmark[data-id='bm-put']").wait_for(state="visible", timeout=5_000)
        assert page_b.locator("#bookmark-drawer li.bm-folder").count() == 0
        assert _bookmark_names(page_b) == ["Top", "Put-In-Folder"]

        _sync_now(page_a)
        assert _bookmark_names(page_a) == ["Top", "Put-In-Folder"]
        _add_bookmark(page_a, "After")                          # A에서 무엇이든 저장한다
        _sync_now(page_a)
        assert _drive_names(fake_drive) == ["After", "Put-In-Folder", "Top"], "삭제 기록이 되지 않는다"
        with fake_drive._lock:
            assert fake_drive._file["bookmarks"]["items"]["bm-put"]["parentId"] is None, "맨 위 항목으로 올라갔다"

        _sync_now(page_b)
        assert _bookmark_names(page_b) == ["Top", "Put-In-Folder", "After"]
    finally:
        page_a.context.close()
        page_b.context.close()


# ── v1.3.0: Drive 연결 해제 모달 ─────────────────────────────────────────────

def test_drive_disconnect_keep_file(browser, fake_drive, fake_oauth):
    """'파일 유지' 경로: 동기화만 해제하고 Drive 파일은 보존된다."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _add_bookmark(page, "Keep-me")
        _sync_now(page)

        page.evaluate("openDriveDisconnectModal()")
        page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        page.click("#drive-disconnect-keep")
        page.wait_for_timeout(400)

        assert page.evaluate("window.driveSync.getStatus()") == "DISABLED", \
            "Sync should be DISABLED after disconnect"
        with fake_drive._lock:
            assert fake_drive._file is not None, "Drive file should be preserved"
    finally:
        page.context.close()


def test_drive_disconnect_delete_file(browser, fake_drive, fake_oauth):
    """'파일도 삭제' 경로: 동기화 해제 후 Drive 파일도 삭제된다."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _add_bookmark(page, "Delete-me")
        _sync_now(page)

        page.evaluate("openDriveDisconnectModal()")
        page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        page.click("#drive-disconnect-delete")
        page.wait_for_timeout(800)  # deleteRemoteFile is async

        assert page.evaluate("window.driveSync.getStatus()") == "DISABLED", \
            "Sync should be DISABLED after disconnect"
        with fake_drive._lock:
            assert fake_drive._file is None, "Drive file should have been deleted"
    finally:
        page.context.close()


def _wait_held(page: Page, fake_drive: "FakeDrive"):
    for _ in range(100):
        if fake_drive.held:
            return
        page.wait_for_timeout(50)
    raise AssertionError("no request was held — the sync cycle never got that far")


def test_drive_disconnect_delete_waits_for_inflight_create(browser, fake_drive, fake_oauth):
    """'파일도 삭제' while the first cycle's create is still in flight — the file must not come back.

    The create is parked; the delete path stops sync, then waits for that cycle before it looks the
    file up. It used to look up at once (no file yet), delete nothing, and let the create land after.
    """
    fake_drive.reset()
    fake_drive.hold_create = True
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _wait_held(page, fake_drive)

        page.evaluate("openDriveDisconnectModal()")
        page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        page.click("#drive-disconnect-delete")
        page.wait_for_timeout(300)
        assert page.evaluate("window.driveSync.getStatus()") == "DISABLED", "sync stops before the delete"
        fake_drive.release_held()   # the create lands
        page.wait_for_timeout(800)

        with fake_drive._lock:
            assert fake_drive._file is None, "the in-flight create re-made the deleted file"
        assert page.evaluate("window.driveSync.getStatus()") == "DISABLED"
    finally:
        page.context.close()


def test_drive_disconnect_delete_failure_says_so(browser, fake_drive, fake_oauth):
    """'파일도 삭제' when the file can't be looked up: the disconnect still happens, and a snackbar says
    the file stayed on Drive (it used to say nothing)."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _add_bookmark(page, "Stays-on-Drive")
        _sync_now(page)
        fake_drive.fail_list = 503

        page.evaluate("openDriveDisconnectModal()")
        page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        page.click("#drive-disconnect-delete")
        # The snackbar for sighted users, and the same text in the live region for screen
        # readers (Copilot review 1 — the snackbar alone was never announced).
        page.wait_for_function(
            "() => [...document.querySelectorAll('#notice-stack > .snackbar')]"
            ".some((n) => n.textContent.includes('동기화 파일은 삭제하지 못했습니다'))",
            timeout=5_000,
        )
        page.wait_for_function(
            "() => document.getElementById('a11y-announce').textContent.includes('동기화 파일은 삭제하지 못했습니다')",
            timeout=5_000,
        )
        assert page.evaluate("window.driveSync.getStatus()") == "DISABLED", "the disconnect still happens"
        with fake_drive._lock:
            assert fake_drive._file is not None, "the file is still on Drive"

        # The snackbar is gone in seconds — settings keeps saying so, also after a reload (WCAG 2.2.1).
        note = ".settings-popover .settings-drive-note"
        page.locator("#settings-anchor .settings-btn").click()
        page.wait_for_selector(note, state="visible", timeout=5_000)
        assert "남아 있을 수 있습니다" in page.inner_text(note)
        page.reload()
        page.wait_for_function("() => window.driveSync", timeout=10_000)
        page.locator("#settings-anchor .settings-btn").click()
        page.wait_for_selector(note, state="visible", timeout=5_000)
    finally:
        page.context.close()


def test_drive_sign_out_in_one_tab_stops_the_other(browser, fake_drive, fake_oauth):
    """Two tabs of the same browser, both connected: '파일도 삭제' in one stops the other too (the sign-in
    flag is shared, the machine is per tab) — the other tab's next edit used to find no cached file and
    re-create sync.json with every bookmark (code review 10)."""
    fake_drive.reset()
    ctx: BrowserContext = browser.new_context()
    try:
        tab_a = _wire(ctx.new_page(), fake_drive, fake_oauth)
        _load(tab_a)
        _enable_sync(tab_a)
        _add_bookmark(tab_a, "From-A")
        _sync_now(tab_a)
        tab_b = _wire(ctx.new_page(), fake_drive, fake_oauth)
        _load(tab_b)   # the shared refresh token signs this tab in silently
        tab_b.wait_for_function("() => window.driveSync.getStatus() === 'IDLE'", timeout=10_000)

        tab_a.evaluate("openDriveDisconnectModal()")
        tab_a.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        tab_a.click("#drive-disconnect-delete")
        for _ in range(100):   # until the fake Drive has seen the delete
            with fake_drive._lock:
                if fake_drive._file is None:
                    break
            tab_a.wait_for_timeout(50)
        with fake_drive._lock:
            assert fake_drive._file is None, "deleted from tab A"

        tab_b.wait_for_function("() => window.driveSync.getStatus() === 'DISABLED'", timeout=5_000)
        _add_bookmark(tab_b, "From-B-after-A-signed-out")
        tab_b.evaluate("window.driveSync.scheduleUpload()")
        tab_b.wait_for_timeout(800)
        with fake_drive._lock:
            assert fake_drive._file is None, "tab B re-created the deleted file"
    finally:
        ctx.close()


def test_drive_mobile_settings_view_redraws_after_delete(browser, fake_drive, fake_oauth):
    """Mobile full-screen settings (/settings at 390px): after '파일도 삭제' the view redraws to '연결'. It
    used to keep '해제' (only the desktop popover was redrawn), and a second '파일도 삭제' then claimed the
    already-deleted file could not be deleted (code review 4)."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth, viewport={"width": 390, "height": 844})
    try:
        _load(page)
        _enable_sync(page)
        _add_bookmark(page, "Mobile")
        _sync_now(page)
        page.goto(BASE_URL + "/settings")
        page.wait_for_function("() => window.driveSync?.getStatus() === 'IDLE'", timeout=10_000)
        page.click('.settings-view [aria-label="Google Drive 연결 해제"]')
        page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        page.click("#drive-disconnect-delete")
        page.wait_for_selector('.settings-view [aria-label="Google Drive 연결"]', timeout=5_000)
        assert page.locator('.settings-view [aria-label="Google Drive 연결 해제"]').count() == 0
        with fake_drive._lock:
            assert fake_drive._file is None
        assert not page.evaluate(
            "() => [...document.body.children].some((n) => n.textContent.includes('삭제하지 못했습니다'))"
        ), "no failure notice after a delete that worked"
    finally:
        page.context.close()


def test_drive_settings_reopened_during_delete_updates_after_sign_out(browser, fake_drive, fake_oauth):
    """Settings reopened while '파일도 삭제' is still deleting shows '연결' at once — the delete takes the
    token out of the machine before it waits (it used to hold it, so settings drew '해제' and, after the
    sign-out, kept showing it: Copilot review 1). It stays '연결' after the delete lands."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _add_bookmark(page, "Delete-me")
        _sync_now(page)
        fake_drive.hold_list = True   # the delete path's lookup waits (cycles use the cached fileId)

        page.evaluate("openDriveDisconnectModal()")
        page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        page.click("#drive-disconnect-delete")
        _wait_held(page, fake_drive)

        page.locator("#settings-anchor .settings-btn").click()
        page.wait_for_selector(".settings-popover", state="visible")
        page.wait_for_selector('.settings-popover [aria-label="Google Drive 연결"]', timeout=5_000)
        assert page.locator('.settings-popover [aria-label="Google Drive 연결 해제"]').count() == 0, \
            "'해제' while the delete is still running"
        fake_drive.release_held()
        page.wait_for_function("() => window.driveSync.isDeletePending() === false", timeout=5_000)
        assert page.locator('.settings-popover [aria-label="Google Drive 연결"]').count() == 1
        with fake_drive._lock:
            assert fake_drive._file is None, "the file was deleted"
    finally:
        page.context.close()


# ── 읽는 동안 동기화하는 때(ADR-079 §1) ─────────────────────────────────────

# 스크롤이 충분히 긴 장. 한 화면에 다 보이는 장에는 맨 아래 동기화가 없다
_LONG_CHAPTER = "/gen/24"


def _open_chapter(page: Page, path: str):
    page.evaluate("(path) => window.navigate(path)", path)
    page.wait_for_selector(".chapter-text", timeout=20_000)


def _drive_writes(fake_drive) -> int:
    """Uploads the fake Drive received: the create (POST) and update (PATCH) requests to /upload/."""
    return sum(1 for method, url in fake_drive.requests if "/upload/" in url and method in ("POST", "PATCH"))


def _scroll_to(page: Page, fraction: float):
    """Scroll to `fraction` of the scrollable height, then wait past the 500 ms scroll-stop timer. Instant: the page's
    smooth scrolling would still be moving when the wait ends."""
    page.evaluate("""(f) => window.scrollTo({
        top: (document.documentElement.scrollHeight - window.innerHeight) * f, behavior: "instant" })""", fraction)
    page.wait_for_timeout(700)


def _wait_writes(page: Page, fake_drive, n: int, timeout_ms=5_000):
    """Wait until the fake Drive has received at least `n` uploads, then for the cycle to finish."""
    waited = 0
    while _drive_writes(fake_drive) < n and waited < timeout_ms:
        page.wait_for_timeout(100)
        waited += 100
    assert _drive_writes(fake_drive) >= n, f"uploads: {_drive_writes(fake_drive)} < {n}"
    _wait_idle(page)


def _last_read_verse(page: Page):
    return page.evaluate("() => JSON.parse(localStorage.getItem('bible-last-read'))?.verse ?? null")


def _connected_on_chapter(browser, fake_drive, fake_oauth) -> Page:
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    _load(page)
    _enable_sync(page)
    _wait_idle(page)
    _open_chapter(page, _LONG_CHAPTER)
    page.wait_for_timeout(500)
    _wait_idle(page)
    return page


def test_scroll_stops_do_not_sync(browser, fake_drive, fake_oauth):
    """읽는 동안 스크롤이 멈출 때는 읽던 위치를 저장만 하고 동기화하지 않는다."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        before = len(fake_drive.requests)
        verses = []
        for f in (0.3, 0.5, 0.6):
            _scroll_to(page, f)
            verses.append(_last_read_verse(page))
        assert len(set(verses)) > 1, f"읽던 절이 바뀌어야 한다: {verses}"
        page.wait_for_timeout(1_500)
        assert len(fake_drive.requests) == before, fake_drive.requests[before:]
    finally:
        page.context.close()


def test_reaching_the_bottom_syncs_once_per_visit(browser, fake_drive, fake_oauth):
    """장의 맨 아래에 이르면 한 번 동기화한다. 올렸다가 다시 내려와도 다시 하지 않는다."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        writes = _drive_writes(fake_drive)
        _scroll_to(page, 1.0)
        _wait_writes(page, fake_drive, writes + 1)
        assert fake_drive._file["lastRead"]["v"] == {"bookId": "gen", "chapter": 24, "verse": _last_read_verse(page)}
        writes = _drive_writes(fake_drive)
        _scroll_to(page, 0.5)
        _scroll_to(page, 1.0)
        page.wait_for_timeout(1_500)
        assert _drive_writes(fake_drive) == writes
    finally:
        page.context.close()


def test_leaving_reading_syncs_the_position(browser, fake_drive, fake_oauth):
    """장 화면에서 다른 화면으로 옮기면 읽던 위치를 동기화한다."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        writes = _drive_writes(fake_drive)
        _scroll_to(page, 0.5)
        page.wait_for_timeout(500)
        assert _drive_writes(fake_drive) == writes, "스크롤이 멈춘 것만으로는 올리지 않는다"
        page.evaluate("window.navigate('/bookmarks')")
        _wait_writes(page, fake_drive, writes + 1)
        assert fake_drive._file["lastRead"]["v"]["verse"] == _last_read_verse(page)
    finally:
        page.context.close()


def _scroll_now(page: Page, fraction: float):
    """Scroll to `fraction` of the scrollable height without waiting for the 500 ms scroll-stop timer."""
    page.evaluate("""(f) => window.scrollTo({
        top: (document.documentElement.scrollHeight - window.innerHeight) * f, behavior: "instant" })""", fraction)
    page.wait_for_timeout(50)   # the scroll event is dispatched on the next frame


def test_leaving_right_after_a_scroll_uploads_the_new_position(browser, fake_drive, fake_oauth):
    """스크롤이 멈춘 지 0.5초가 되기 전에 다른 화면으로 옮겨도, 떠날 때의 동기화는 그 스크롤의 위치를 올린다."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        _scroll_to(page, 0.2)
        first = _last_read_verse(page)
        writes = _drive_writes(fake_drive)
        _scroll_now(page, 0.7)
        page.evaluate("window.navigate('/bookmarks')")
        _wait_writes(page, fake_drive, writes + 1)
        saved = _last_read_verse(page)
        assert saved != first, f"떠나기 직전의 스크롤 위치가 저장되어야 한다: {first} → {saved}"
        assert fake_drive._file["lastRead"]["v"] == {"bookId": "gen", "chapter": 24, "verse": saved}
    finally:
        page.context.close()


def test_next_chapter_right_after_the_bottom_still_syncs(browser, fake_drive, fake_oauth):
    """맨 아래에 이른 뒤 0.5초가 되기 전에 다음 장으로 넘어가도 맨 아래 동기화를 한다."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        writes = _drive_writes(fake_drive)
        _scroll_now(page, 1.0)
        _open_chapter(page, "/gen/25")
        _wait_writes(page, fake_drive, writes + 1)
    finally:
        page.context.close()


def test_audio_heard_to_the_end_syncs_the_count(browser, fake_drive, fake_oauth):
    """오디오로 장을 끝까지 들어 그 장을 세면 바로 동기화한다(ADR-079 §1). 화면을 잠그고 듣는 동안에도 센 횟수가 다른 기기에 간다."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        writes = _drive_writes(fake_drive)
        assert page.evaluate("() => window.readingProgress.chapterHeard('gen', 24, 95)") is True
        _wait_writes(page, fake_drive, writes + 1)
        device = page.evaluate("() => window.syncStoreV2.getDeviceId()")
        assert fake_drive._file["reading"]["counts"][device]["gen"][23] == 1
    finally:
        page.context.close()


def test_reading_a_chapter_to_the_end_syncs_the_count(browser, fake_drive, fake_oauth):
    """화면으로 장을 끝까지 읽어 그 장을 세면 바로 동기화한다. 맨 아래 동기화는 맨 아래에 이르고 0.5초 뒤에 실행되지만, 장은 마지막
    화면의 절이 10초 보인 뒤에야 센다. 그래서 맨 아래 동기화만으로는 센 횟수가 다른 기기에 가지 않는다."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        # 마지막 요소 하나만 남기고 읽은 멈춘 기록을 둔다. 장을 다시 열면 그 앞부분은 다시 재지 않는다(ADR-069 §2)
        device = page.evaluate("""() => {
            const items = [...document.querySelectorAll('#app .verse[data-vkey]')].filter((e) => e.getClientRects().length > 0);
            const n = items.length - 1;
            const s = window.syncStoreV2, r = s.loadReading();
            window.readingProgress.setPartial(r, 'gen', 24, n, parseInt(items[n - 1].getAttribute('data-vref'), 10));
            s.saveReading(r);
            return s.getDeviceId();
        }""")
        _open_chapter(page, "/gen/25")
        _open_chapter(page, _LONG_CHAPTER)
        page.wait_for_timeout(500)
        writes = _drive_writes(fake_drive)
        _scroll_to(page, 1.0)
        _wait_writes(page, fake_drive, writes + 1)
        assert not fake_drive._file["reading"].get("counts", {}).get(device, {}).get("gen"), "맨 아래 동기화 때는 아직 세지 않았다"
        page.wait_for_function("""(d) => window.syncStoreV2.loadReading().counts?.[d]?.gen?.[23] === 1""",
                               arg=device, timeout=15_000)
        _wait_writes(page, fake_drive, writes + 2)
        assert fake_drive._file["reading"]["counts"][device]["gen"][23] == 1
    finally:
        page.context.close()


def test_opening_the_bookmark_drawer_right_after_the_bottom_still_syncs(browser, fake_drive, fake_oauth):
    """맨 아래에 이르자마자 북마크 패널을 열어도 맨 아래 동기화를 한다. 패널은 본문을 고정해 스크롤 위치를 0으로 만드므로,
    고정하기 전에 기다리던 판단을 먼저 한다."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        writes = _drive_writes(fake_drive)
        _scroll_now(page, 1.0)
        page.locator(".title-bookmark-btn").click()
        page.wait_for_selector("#bookmark-drawer:not([hidden])")
        _wait_writes(page, fake_drive, writes + 1)
    finally:
        page.context.close()


def test_raising_the_cheer_count_syncs_right_away(browser, fake_drive, fake_oauth):
    """통독 축하 횟수가 오르면 바로 동기화한다. 다른 기기의 기록을 합쳐 통독을 마친 기기가 올린 횟수를 다른 기기가 늦게 받으면
    그 기기에서 같은 축하가 다시 뜬다(PR #929 Copilot 리뷰)."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        page.evaluate("""() => {
            const s = window.syncStoreV2, r = s.loadReading(), counts = {};
            for (const b of window.getBooksCache()) if (b.division !== "liturgical") counts[b.id] = Array(b.chapter_count).fill(1);
            r.counts = { ...(r.counts || {}), [s.getDeviceId()]: counts };
            r.cheered = 0;
            s.saveReading(r);
        }""")
        writes = _drive_writes(fake_drive)
        page.evaluate("() => window.readingProgress.cheerIfDue()")
        _wait_writes(page, fake_drive, writes + 1)
        assert fake_drive._file["reading"]["cheered"] == 1
    finally:
        page.context.close()


def test_visible_app_receives_other_devices_edits_every_30s_without_uploading(browser, fake_drive, fake_oauth):
    """앱이 보이는 동안 30초쯤마다 다른 기기의 변경을 받아 온다. 받기만 하므로, 이 기기가 저장만 해 둔 읽던 위치는 그때 올라가지
    않고 정한 때의 동기화가 올린다(ADR-079 §1). B의 시계를 40초 앞당겨 기다리지 않는다."""
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth)
    page_b.clock.install()
    try:
        for page in (page_a, page_b):
            _load(page)
            _enable_sync(page)
            _wait_idle(page)
        position = {"bookId": "mrk", "chapter": 2, "verse": 5}
        page_b.evaluate("(v) => window.syncStoreV2.saveLastRead(v)", position)
        b_writes = []
        page_b.on("request", lambda r: b_writes.append(r.url) if r.method in ("POST", "PATCH") and "/upload/" in r.url else None)

        _add_bookmark(page_a, "Exodus 3")
        _sync_now(page_a)
        assert "Exodus 3" not in _bookmark_names(page_b)

        page_b.clock.fast_forward(41_000)
        page_b.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'Exodus 3')",
                                 timeout=10_000)
        _wait_idle(page_b)
        assert b_writes == [], "받기만 한다"
        assert (fake_drive._file.get("lastRead") or {}).get("v") != position
        assert "PULL" in page_b.evaluate("() => window.syncDebugLog.dump()")

        # 정한 때의 동기화(여기서는 바로 요청한 동기화)가 B의 위치를 올린다
        _sync_now(page_b)
        assert len(b_writes) == 1
        assert fake_drive._file["lastRead"]["v"] == position
        assert "Exodus 3" in [it.get("name") for it in fake_drive._file["bookmarks"]["items"].values()]
    finally:
        page_a.context.close()
        page_b.context.close()


def test_next_chapter_does_not_sync(browser, fake_drive, fake_oauth):
    """장에서 다음 장으로 옮기는 것은 읽던 화면을 떠나는 것이 아니다."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        _scroll_to(page, 0.5)
        before = len(fake_drive.requests)
        _open_chapter(page, "/gen/25")
        page.wait_for_timeout(1_500)
        assert len(fake_drive.requests) == before, fake_drive.requests[before:]
    finally:
        page.context.close()


def test_leaving_reading_uploads_the_reading_record(browser, fake_drive, fake_oauth):
    """장을 읽는 동안 저장한 읽기 기록은 저장할 때 올라가지 않고, 화면을 떠날 때의 동기화가 함께 올린다."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        before = len(fake_drive.requests)
        device = page.evaluate("""() => {
            const store = window.syncStoreV2;
            const device = store.getDeviceId();
            const reading = store.loadReading();
            reading.counts ??= {};
            reading.counts[device] ??= {};
            const gen = reading.counts[device].gen ?? [];
            while (gen.length < 24) gen.push(0);
            gen[23] = 1;
            reading.counts[device].gen = gen;
            store.saveReading(reading);
            return device;
        }""")
        page.wait_for_timeout(1_500)
        assert len(fake_drive.requests) == before, fake_drive.requests[before:]
        writes = _drive_writes(fake_drive)
        page.evaluate("window.navigate('/bookmarks')")
        _wait_writes(page, fake_drive, writes + 1)
        assert fake_drive._file["reading"]["counts"][device]["gen"][23] == 1
    finally:
        page.context.close()


def test_signed_out_reading_sends_nothing(browser, fake_drive, fake_oauth):
    """연결하지 않은 기기에서는 맨 아래까지 읽고 다른 화면으로 옮겨도 드라이브에 요청하지 않고 오류도 없다."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    try:
        _load(page)
        _open_chapter(page, _LONG_CHAPTER)
        _scroll_to(page, 1.0)
        page.evaluate("window.navigate('/bookmarks')")
        page.wait_for_timeout(1_000)
        assert fake_drive.requests == []
        assert errors == []
    finally:
        page.context.close()


# ── 동기화 기록은 설정 「디버깅」의 「보내기」가 보낸다(ADR-077 §2, §5) ─────────────

def test_drive_sync_log_leaves_out_the_account(browser, fake_drive, fake_oauth):
    """The 「백업 & 동기화」 description keeps the account line only: the sync log goes with 「디버깅」's 「보내기」. Its text
    says the address came, not what it is, and holds no token or Drive file id."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        page.wait_for_function("() => window.syncDebugLog.dump().includes('EMAIL_FETCHED')", timeout=5_000)

        page.locator("#settings-anchor .settings-btn").click()
        page.wait_for_selector(".settings-popover", state="visible")
        info_btn = page.get_by_role("button", name="백업 및 동기화 안내", exact=True)   # 소속교회에도 ⓘ 단추가 있고, 닫기 단추는 「…안내 닫기」다(ADR-041 §7)
        info_btn.click()
        info_row = page.locator(f"#{info_btn.get_attribute('aria-controls')}")
        info_row.wait_for()
        assert "test@example.com" in info_row.text_content()
        assert info_row.locator("button").count() == 1, "닫기 단추만 있다"

        dump = page.evaluate("() => window.syncDebugLog.dump()")
        assert "EMAIL_FETCHED ok:true" in dump
        assert "TOKEN_STORED" in dump
        for leaked in ("@", "example.com", "token:", "ya29", DEFAULT_SUB):
            assert leaked not in dump, leaked
    finally:
        page.context.close()


# ── 드라이브 확인 (dev 호스트, 설정 「디버깅」) ─────────────────────────────

class CheckDrive:
    """The test file 「드라이브 확인」 makes, lists, updates and deletes (js/app/drive-check.js). Registered after `_wire`, it
    answers the check's requests first and passes the sync's own to `FakeDrive` (`route.fallback`). Lists show changes at
    once; the lag is unit-tested."""

    def __init__(self):
        self.file: dict | None = None
        self.requests: list[tuple[str, str]] = []

    def handle(self, route: Route):
        req = route.request
        url = req.url
        ours = "md5Checksum" in url or "fields=version" in url or "dev-check-" in urllib.parse.unquote(url) \
            or "check-file-id" in url
        if not ours:
            route.fallback()
            return
        self.requests.append((req.method, url))
        now = "2026-12-14T12:00:00.000Z"
        if req.method == "GET" and "q=" in url:
            files = [self.file] if self.file else []
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"files": files}))
        elif req.method == "GET":
            sync = {"id": "sync-file-id", "name": "dev-sync.json", "md5Checksum": "abc", "version": "5", "size": "100",
                    "modifiedTime": now}
            route.fulfill(status=200, content_type="application/json",
                          body=json.dumps({"files": [sync] + ([self.file] if self.file else [])}))
        elif req.method == "POST":
            self.file = {"id": "check-file-id", "name": "dev-check-x.json", "md5Checksum": "m1", "version": "1",
                         "size": "1024", "modifiedTime": now}
            route.fulfill(status=200, content_type="application/json", body=json.dumps(self.file))
        elif req.method == "PATCH":
            n = int(self.file["version"]) + 1
            self.file = {**self.file, "version": str(n), "md5Checksum": f"m{n}"}
            route.fulfill(status=200, content_type="application/json", body=json.dumps(self.file))
        elif req.method == "DELETE":
            self.file = None
            route.fulfill(status=204)
        else:
            route.fallback()


def test_drive_check_result_goes_with_the_diagnostics(browser, fake_drive, fake_oauth):
    """On a dev host (localhost is one) 「디버깅」 shows 「드라이브 확인 [시작]」. It runs with the signed-in token, makes,
    updates and deletes its own test file without touching the sync file, says where it is under the row, and its result
    is the last part of what 「보내기」 sends."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    check = CheckDrive()
    page.route("**/*googleapis.com/drive/**", check.handle)
    page.route("**/*googleapis.com/upload/**", check.handle)
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        synced = json.dumps(fake_drive._file, sort_keys=True)

        page.locator("#settings-anchor .settings-btn").click()
        page.wait_for_selector(".settings-popover", state="visible")
        start = page.get_by_role("button", name="드라이브 확인 시작", exact=True)
        start.click()
        page.wait_for_selector(".drive-check-caption:text-is('마쳤어요. ‘보내기’를 누르면 결과가 함께 가요.')", timeout=15_000)
        assert start.text_content() == "시작" and start.is_enabled()
        page.wait_for_selector("#notice-stack .snackbar:text-is('드라이브 확인을 마쳤어요. ‘보내기’로 결과를 보내 주세요.')")

        methods = [m for m, _ in check.requests]
        assert methods.count("POST") == 1 and methods.count("DELETE") == 1 and methods.count("PATCH") == 7, methods
        assert check.file is None, "the test file is gone"
        assert json.dumps(fake_drive._file, sort_keys=True) == synced, "the sync file is untouched"
        assert not any(m != "GET" and "sync-file-id" in u for m, u in check.requests + fake_drive.requests[-20:])

        page.get_by_role("button", name="진단 정보 보내기", exact=True).click()
        page.wait_for_selector("#diag-modal:not([hidden])")
        page.get_by_role("button", name="보낼 내용 보기", exact=True).click()
        lines = page.get_by_role("textbox", name="보낼 내용").input_value().splitlines()
        part = lines[lines.index("== 드라이브 확인 ==") + 1:]
        assert part[0].startswith("시작 "), part
        assert part[1].startswith("계정 정보 http:200 ") and f" sub:있음(숫자 {len(DEFAULT_SUB)}자) " in part[1], part[1]
        assert "- dev-sync.json 100B md5:있음 version:5 modifiedTime:2026-12-14T12:00:00.000Z" in part
        assert any(line.startswith("만든 파일이 목록에 보이기까지 ") for line in part), part
        assert any(line.startswith("지운 파일이 목록에서 사라지기까지 ") for line in part), part
        assert part[-1].startswith("끝 "), part
        for leaked in (DEFAULT_EMAIL, DEFAULT_SUB, "mock-access-token", "check-file-id", "sync-file-id"):
            assert leaked not in "\n".join(lines), leaked
    finally:
        page.context.close()


# ── Phase 2h 단계 4: PKCE 콜백 보안 회귀 ────────────────────────────────────

def test_pkce_callback_state_mismatch_rejected(browser, fake_drive, fake_oauth):
    """Tampered state in callback → token rejected, error logged, no auth."""
    fake_oauth.mode = "tampered_state"
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        page.evaluate("window.driveSync.signIn()")
        # Wait for the post-redirect load to settle (callback consumed by IIFE).
        page.wait_for_function(
            "() => location.search === '' || location.search === undefined",
            timeout=15_000,
        )
        # initDriveSync → _machine.enable() fires _attemptSilentRefresh
        # asynchronously; it returns false (no refresh token) and the machine
        # parks in NEEDS_CONSENT. Poll for that terminal state rather than
        # sampling immediately, which races with the async transition.
        page.wait_for_function(
            "() => window.driveSync.getStatus() === 'NEEDS_CONSENT'",
            timeout=5_000,
        )
        assert page.evaluate("window.driveSync.isAuthenticated()") is False
    finally:
        page.context.close()


def test_pkce_callback_error_param_rejected(browser, fake_drive, fake_oauth):
    """error=access_denied in callback → token rejected, no auth."""
    fake_oauth.mode = "error"
    fake_oauth.error_code = "access_denied"
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        page.evaluate("window.driveSync.signIn()")
        page.wait_for_function(
            "() => location.search === '' || location.search === undefined",
            timeout=15_000,
        )
        page.wait_for_function(
            "() => window.driveSync.getStatus() === 'NEEDS_CONSENT'",
            timeout=5_000,
        )
        assert page.evaluate("window.driveSync.isAuthenticated()") is False
    finally:
        page.context.close()


def test_pkce_signin_clears_attempt_counter(browser, fake_drive, fake_oauth):
    """signIn() resets the attempt counter so user-initiated reconnects always
    have a full cap window. Successful round-trip leaves it at 0 (SYNC_DONE)."""
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        # 같은 계정의 이메일을 함께 둔다. 앞 버전에서 로그인한 채 업데이트한 기기로 보여도 같은 계정이라 묻지 않는다(ADR-082 §2)
        page.evaluate(
            "(email) => { localStorage.setItem('bible-drive-redirect-attempts', '99');"
            " localStorage.setItem('bible-drive-sync-email', email); }",
            DEFAULT_EMAIL,
        )
        _enable_sync(page)
        _wait_idle(page)
        assert page.evaluate(
            "localStorage.getItem('bible-drive-redirect-attempts')"
        ) == "0"
    finally:
        page.context.close()


def test_pkce_returnto_preserved_through_redirect(browser, fake_drive, fake_oauth):
    """Original pathname is restored after the redirect round-trip."""
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        page.evaluate("history.pushState(null, '', '/gen/1')")
        _enable_sync(page)
        path = page.evaluate("location.pathname")
        assert path == "/gen/1", f"Expected /gen/1 after callback, got {path}"
        assert page.evaluate("location.search") == ""
    finally:
        page.context.close()


# ── 한 기기 한 계정(ADR-082) ─────────────────────────────────────────────────

OTHER_SUB = "100000000000000000002"
OTHER_EMAIL = "other@example.com"
SWITCH_MODAL = "#account-switch-modal"
CANCELLED_NOTICE = "로그인을 취소했습니다. 이 기기의 데이터는 그대로입니다."


def _switched_notice(email: str) -> str:
    return f"{email} 계정의 데이터로 바꿨습니다."


def _seed_before_first_load(js: str) -> str:
    """An init script that runs `js` on the first page load only. Init scripts run on every navigation (the sign-in
    redirect, a reload); the app reads what an old version left once, at its first start (ADR-082 §1)."""
    return f"""(() => {{
  if (localStorage.getItem('__e2e-seeded')) return;
  localStorage.setItem('__e2e-seeded', '1');
  {js}
}})();"""


# 앞 버전에서 로그아웃한 기기의 흔적: 로그인 시도 횟수 키만 남고 이메일은 지워졌다.
OLD_DEVICE_SIGNED_OUT = _seed_before_first_load("localStorage.setItem('bible-drive-redirect-attempts', '0');")

# 앞 버전에서 기본 계정으로 로그인한 채 업데이트한 기기: 동기화가 켜져 있고 이메일이 남아 있다. 갱신 토큰은 없다(새 컨텍스트).
OLD_DEVICE_SIGNED_IN = _seed_before_first_load(
    "localStorage.setItem('bible-drive-sync', '1');"
    f"localStorage.setItem('bible-drive-sync-email', {json.dumps(DEFAULT_EMAIL)});")

# 다시 불러와도 이어지는 알림 기록: 뜬 스낵바의 글을 sessionStorage `__e2e-notices`에 모은다. 동기화 기록은 메모리에만 있다.
RECORD_NOTICES = """(() => {
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1 || !n.classList.contains('snackbar')) continue;
      const list = JSON.parse(sessionStorage.getItem('__e2e-notices') || '[]');
      list.push(n.textContent);
      sessionStorage.setItem('__e2e-notices', JSON.stringify(list));
    }
  }).observe(document, { childList: true, subtree: true });
})();"""


def _account_hash(sub: str) -> str:
    """ADR-082 §1: the first 32 hex characters of the sub's SHA-256."""
    return hashlib.sha256(sub.encode()).hexdigest()[:32]


def _remembered(page: Page) -> dict | None:
    return page.evaluate("() => JSON.parse(localStorage.getItem('bible-sync-account'))")


def _sign_in_without_waiting(page: Page):
    """Start sign-in (the redirect reloads the page); the caller waits for what follows (the dialog, a reload)."""
    page.evaluate("window.driveSync.signIn()")


def _wait_switch_dialog(page: Page):
    page.locator(SWITCH_MODAL).wait_for(state="visible", timeout=20_000)


def _wait_notice(page: Page, text: str):
    """A snackbar — after a reload it shows once sync has started on the reloaded page."""
    page.locator("#notice-stack > .snackbar", has_text=text).wait_for(state="visible", timeout=20_000)


def _notices(page: Page) -> list[str]:
    return page.evaluate("() => JSON.parse(sessionStorage.getItem('__e2e-notices') || '[]')")


def _wait_drive_file(page: Page, fake_drive, sub: str, timeout_ms=10_000):
    waited = 0
    while fake_drive.file(sub) is None and waited < timeout_ms:
        page.wait_for_timeout(100)
        waited += 100
    assert fake_drive.file(sub) is not None, f"no sync file for {sub}"


def _drive_requests_of(fake_drive, sub: str) -> list[tuple[str, str]]:
    return [(m, u) for s, m, u in fake_drive.account_requests if s == sub]


def _upload_from_another_device(browser, fake_drive, fake_oauth, name: str, sub: str = DEFAULT_SUB):
    """Another device signed in with `sub` puts a bookmark on that account's Drive."""
    before = fake_oauth.sign_in_as
    fake_oauth.sign_in_as = sub
    other = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(other)
        _enable_sync(other)
        _add_bookmark(other, name)
        _sync_now(other)
    finally:
        other.context.close()
        fake_oauth.sign_in_as = before


def _remember_default_account(page: Page, bookmark: str):
    """This device syncs with the default account, makes a bookmark, uploads it and signs out: the account is remembered."""
    _load(page)
    _enable_sync(page)
    _wait_idle(page)
    _add_bookmark(page, bookmark)
    _sync_now(page)
    page.evaluate("window.driveSync.signOut()")


def test_first_sign_in_on_a_fresh_device_does_not_ask(browser, fake_drive, fake_oauth):
    """로그인한 적 없는 기기에서 북마크를 만들고 로그인하면 묻지 않고 그 계정에 합친다. 북마크가 그 계정의 드라이브에 올라가고, 기기는
    그 계정을 기억한다(ADR-082 §1, §2)."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        assert _remembered(page) == {"hash": None, "email": ""}
        _add_bookmark(page, "Before-Sign-In")
        _enable_sync(page)
        _wait_idle(page, timeout=15_000)
        _wait_drive_file(page, fake_drive, DEFAULT_SUB)
        assert page.locator(SWITCH_MODAL).is_hidden()
        assert _drive_names(fake_drive) == ["Before-Sign-In"]
        assert _remembered(page) == {"hash": _account_hash(DEFAULT_SUB), "email": DEFAULT_EMAIL}
        dump = page.evaluate("() => window.syncDebugLog.dump()")
        assert "ACCOUNT_ADOPT" in dump and "ACCOUNT_ASK" not in dump
        # 기록에는 판단의 결과만 있고 계정의 값은 없다(ADR-077 §5)
        for leaked in ("@", "example.com", DEFAULT_SUB, _account_hash(DEFAULT_SUB)):
            assert leaked not in dump, leaked
    finally:
        page.context.close()


def test_old_device_signed_out_with_traces_merges_without_asking(browser, fake_drive, fake_oauth):
    """앞 버전에서 로그아웃한 기기(시도 횟수 키만 남았다)는 이메일이 없어 처음 로그인한 계정에 묻지 않고 합친다(ADR-082 §2)."""
    fake_drive.reset()
    _upload_from_another_device(browser, fake_drive, fake_oauth, "From-Drive")
    page = _make_page(browser, fake_drive, fake_oauth)
    page.context.add_init_script(OLD_DEVICE_SIGNED_OUT)
    try:
        _load(page)
        assert _remembered(page) == {"hash": None, "email": ""}
        _add_bookmark(page, "On-This-Device")
        _enable_sync(page)
        _wait_idle(page, timeout=15_000)
        page.wait_for_function("() => window.syncStoreV2.loadBookmarks().length === 2", timeout=10_000)
        assert page.locator(SWITCH_MODAL).is_hidden()
        assert sorted(_bookmark_names(page)) == ["From-Drive", "On-This-Device"]
        assert _drive_names(fake_drive) == ["From-Drive", "On-This-Device"]
        assert "ACCOUNT_ADOPT" in page.evaluate("() => window.syncDebugLog.dump()")
    finally:
        page.context.close()


def test_old_device_signed_in_signing_in_again_with_that_account_does_not_ask(browser, fake_drive, fake_oauth):
    """앞 버전에서 로그인한 채 업데이트한 기기는 남은 이메일을 마지막 계정으로 둔다. 같은 이메일의 계정으로 로그인하면 묻지 않고
    합친다(ADR-082 §1, §2)."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    page.context.add_init_script(OLD_DEVICE_SIGNED_IN)
    try:
        _load(page)
        assert _remembered(page) == {"hash": None, "email": DEFAULT_EMAIL}
        _add_bookmark(page, "On-This-Device")
        _enable_sync(page)
        _wait_idle(page, timeout=15_000)
        _wait_drive_file(page, fake_drive, DEFAULT_SUB)
        assert page.locator(SWITCH_MODAL).is_hidden()
        assert _drive_names(fake_drive) == ["On-This-Device"]
        assert _remembered(page)["hash"] == _account_hash(DEFAULT_SUB)
    finally:
        page.context.close()


def test_old_device_signed_in_signing_in_with_another_account_asks(browser, fake_drive, fake_oauth):
    """앞 버전에서 기본 계정으로 로그인한 채 업데이트한 기기가 다른 이메일의 계정으로 로그인하면 바꿀지 묻는다. 묻는 동안에는 드라이브에
    요청하지 않는다(ADR-082 §2, §3, §4)."""
    fake_drive.reset()
    fake_oauth.add_account(OTHER_SUB, OTHER_EMAIL)
    fake_oauth.sign_in_as = OTHER_SUB
    page = _make_page(browser, fake_drive, fake_oauth)
    page.context.add_init_script(OLD_DEVICE_SIGNED_IN)
    try:
        _load(page)
        _add_bookmark(page, "On-This-Device")
        _sign_in_without_waiting(page)
        _wait_switch_dialog(page)
        body = page.inner_text("#account-switch-body")
        assert f"{DEFAULT_EMAIL} 계정의 것입니다" in body and f"{OTHER_EMAIL} 계정의 데이터를 받습니다" in body, body
        page.wait_for_timeout(500)
        assert fake_drive.requests == [], "묻는 동안 드라이브에 요청하지 않는다"
        assert _bookmark_names(page) == ["On-This-Device"]
    finally:
        page.context.close()


def test_switching_to_another_account_replaces_this_devices_data(browser, fake_drive, fake_oauth):
    """A를 기억한 기기가 B로 로그인하면 두 이메일을 보이며 묻는다. 「바꾸기」를 누르면 다시 불러온 뒤 A의 북마크와 글자 크기가 없고 B의
    드라이브의 북마크가 보이며 알림이 한 번 뜬다. A의 드라이브는 그대로이고, 비운 기기의 첫 동기화가 B의 파일을 비우지 않는다(ADR-082 §3)."""
    fake_drive.reset()
    fake_oauth.add_account(OTHER_SUB, OTHER_EMAIL)
    _upload_from_another_device(browser, fake_drive, fake_oauth, "B-Mark", OTHER_SUB)
    page = _make_page(browser, fake_drive, fake_oauth)
    page.context.add_init_script(RECORD_NOTICES)
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        _add_bookmark(page, "A-Mark")
        page.evaluate("window.appStorage.saveFontSize(24)")
        _sync_now(page)
        page.evaluate("window.driveSync.signOut()")
        device_a = page.evaluate("() => window.syncStoreV2.getDeviceId()")
        b_requests = len(_drive_requests_of(fake_drive, OTHER_SUB))

        fake_oauth.sign_in_as = OTHER_SUB
        _sign_in_without_waiting(page)
        _wait_switch_dialog(page)
        body = page.inner_text("#account-switch-body")
        assert f"{DEFAULT_EMAIL} 계정의 것입니다" in body and f"{OTHER_EMAIL} 계정의 데이터를 받습니다" in body, body
        page.wait_for_timeout(500)
        assert len(_drive_requests_of(fake_drive, OTHER_SUB)) == b_requests, "창이 떠 있는 동안 드라이브에 요청하지 않는다"

        page.click("#account-switch-yes")
        _wait_notice(page, _switched_notice(OTHER_EMAIL))
        page.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'B-Mark')",
                               timeout=15_000)
        _wait_idle(page, timeout=15_000)
        assert _bookmark_names(page) == ["B-Mark"]
        assert page.evaluate("localStorage.getItem('bible-font-size')") is None
        assert page.evaluate("() => window.syncStoreV2.getDeviceId()") != device_a, "새 기기 식별자"
        assert _remembered(page) == {"hash": _account_hash(OTHER_SUB), "email": OTHER_EMAIL}

        _sync_now(page)
        assert _drive_names(fake_drive, OTHER_SUB) == ["B-Mark"], "비운 기기가 B의 파일을 비우지 않는다"
        assert _drive_names(fake_drive) == ["A-Mark"], "A의 드라이브는 그대로다"

        page.reload()
        page.wait_for_function("() => window.driveSync?.getStatus() === 'IDLE'", timeout=15_000)
        page.wait_for_timeout(500)
        assert _notices(page).count(_switched_notice(OTHER_EMAIL)) == 1, _notices(page)
    finally:
        page.context.close()


def test_cancelling_the_switch_signs_out_and_keeps_the_data(browser, fake_drive, fake_oauth):
    """A를 기억한 기기가 B로 로그인하고 「취소」를 누르면 그 로그인을 버린다. 로그아웃되고, 이 기기의 데이터와 기억한 계정은 그대로이며,
    B의 드라이브에는 요청하지 않는다. 그 뒤 A로 로그인하면 묻지 않는다(ADR-082 §3)."""
    fake_drive.reset()
    fake_oauth.add_account(OTHER_SUB, OTHER_EMAIL)
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _remember_default_account(page, "A-Mark")
        page.evaluate("window.appStorage.saveFontSize(24)")
        remembered = _remembered(page)

        fake_oauth.sign_in_as = OTHER_SUB
        _sign_in_without_waiting(page)
        _wait_switch_dialog(page)
        assert page.evaluate("() => document.activeElement?.id") == "account-switch-cancel", "첫 포커스는 취소"
        page.click("#account-switch-cancel")
        _wait_notice(page, CANCELLED_NOTICE)
        page.wait_for_function("() => window.driveSync.getStatus() === 'DISABLED'", timeout=5_000)
        assert page.evaluate("window.driveSync.isAuthenticated()") is False
        assert page.evaluate("localStorage.getItem('bible-drive-sync')") == "0"
        assert page.evaluate("localStorage.getItem('bible-drive-sync-email')") is None
        assert _remembered(page) == remembered
        assert _bookmark_names(page) == ["A-Mark"]
        assert page.evaluate("localStorage.getItem('bible-font-size')") == "24"
        assert _drive_requests_of(fake_drive, OTHER_SUB) == [], "B의 드라이브에 요청하지 않는다"
        assert "ACCOUNT_ASK" in page.evaluate("() => window.syncDebugLog.dump()")

        fake_oauth.sign_in_as = DEFAULT_SUB
        _enable_sync(page)
        _wait_idle(page, timeout=15_000)
        page.wait_for_function("() => window.syncDebugLog.dump().includes('ACCOUNT_SAME')", timeout=10_000)
        assert page.locator(SWITCH_MODAL).is_hidden()
        assert _bookmark_names(page) == ["A-Mark"]
        assert _drive_requests_of(fake_drive, OTHER_SUB) == []
    finally:
        page.context.close()


def test_signing_in_again_with_the_same_account_keeps_everything(browser, fake_drive, fake_oauth):
    """로그아웃한 뒤 같은 계정으로 다시 로그인하면 묻지도 바꾸지도 않는다. 로그아웃한 동안 만든 것까지 북마크와 설정이 그대로이고
    알림도 없다(ADR-082 §1)."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    page.context.add_init_script(RECORD_NOTICES)
    try:
        _remember_default_account(page, "Kept")
        page.evaluate("window.appStorage.saveFontSize(24)")
        _add_bookmark(page, "Kept-While-Signed-Out")

        _enable_sync(page)
        _wait_idle(page, timeout=15_000)
        page.wait_for_function("() => window.syncDebugLog.dump().includes('ACCOUNT_SAME')", timeout=10_000)
        _sync_now(page)
        assert page.locator(SWITCH_MODAL).is_hidden()
        assert sorted(_bookmark_names(page)) == ["Kept", "Kept-While-Signed-Out"]
        assert page.evaluate("localStorage.getItem('bible-font-size')") == "24"
        assert _drive_names(fake_drive) == ["Kept", "Kept-While-Signed-Out"]
        dump = page.evaluate("() => window.syncDebugLog.dump()")
        assert "ACCOUNT_ASK" not in dump
        assert not any("바꿨습니다" in n or "취소했습니다" in n for n in _notices(page)), _notices(page)
    finally:
        page.context.close()


def test_switch_in_one_tab_reloads_the_other_and_its_edit_stays_out(browser, fake_drive, fake_oauth):
    """두 탭에서 한 탭이 B로 바꾸면 다른 탭이 다시 불러와 A의 북마크를 보이지 않는다. 다시 불러오기 직전에 그 탭이 저장한 북마크는 B의
    데이터와 B의 드라이브에 없다(ADR-082 §3).

    다른 탭의 다시 불러오기 요청을 붙잡아 두어, 바꾸기를 마친 뒤(계정 데이터를 지우고 B를 기억한 뒤)에도 그 탭의 옛 페이지가 살아 있게
    한다. 그 페이지의 메모리는 A의 것이고, 그때 저장하는 것을 계정 확인이 막아야 한다. 다시 불러오기가 붙잡혀 있는 동안 Playwright의
    evaluate는 기다리기만 하므로, 저장은 그 페이지 안의 `storage` 듣기가 하고 결과를 sessionStorage에 남긴다."""
    fake_drive.reset()
    fake_oauth.add_account(OTHER_SUB, OTHER_EMAIL)
    ctx: BrowserContext = browser.new_context()
    held_docs: list[Route] = []
    holding = [True]
    try:
        tab_a = _wire(ctx.new_page(), fake_drive, fake_oauth)
        _load(tab_a)
        _enable_sync(tab_a)
        _add_bookmark(tab_a, "A-Mark")
        _sync_now(tab_a)
        tab_b = _wire(ctx.new_page(), fake_drive, fake_oauth)
        _load(tab_b)   # the shared refresh token signs this tab in silently
        tab_b.wait_for_function("() => window.driveSync.getStatus() === 'IDLE'", timeout=15_000)
        assert _bookmark_names(tab_b) == ["A-Mark"]

        def hold_document(route: Route):
            if holding[0] and route.request.resource_type == "document":
                held_docs.append(route)
            else:
                route.fallback()
        tab_b.route(BASE_URL + "/**", hold_document)
        tab_b.evaluate("""() => window.addEventListener('storage', (e) => {
            if (e.key !== 'bible-sync-account') return;
            const hash = (v) => { try { return JSON.parse(v)?.hash ?? null; } catch { return null; } };
            if (hash(e.oldValue) === hash(e.newValue)) return;
            const tree = window.syncStoreV2.loadBookmarks();
            tree.push({ id: 'bm-b-tab-edit', type: 'bookmark', name: 'B-Tab-Edit', bookId: 'gen', chapter: 1,
                        vref: 'gen 1:1', verseSpec: '1' });
            let result;
            try { result = String(window.syncStoreV2.saveBookmarks(tree)); } catch (err) { result = 'threw'; }
            sessionStorage.setItem('__e2e-edit', result);
            window.driveSync.scheduleUpload();
        })""")

        tab_a.evaluate("window.driveSync.signOut()")
        fake_oauth.sign_in_as = OTHER_SUB
        _sign_in_without_waiting(tab_a)
        _wait_switch_dialog(tab_a)
        tab_a.click("#account-switch-yes")
        _wait_notice(tab_a, _switched_notice(OTHER_EMAIL))
        for _ in range(100):
            if held_docs:
                break
            tab_a.wait_for_timeout(50)
        assert held_docs, "the other tab never reloaded"
        tab_a.wait_for_timeout(500)   # the old page's upload timer (300 ms) would fire by now

        holding[0] = False
        for route in held_docs:
            route.continue_()
        tab_b.wait_for_function("() => window.driveSync?.getStatus() === 'IDLE'", timeout=15_000)
        edit = tab_b.evaluate("() => sessionStorage.getItem('__e2e-edit')")
        assert edit is not None, "the old page never saw the switch"
        assert edit == "failed", f"the old page's save must be refused: {edit}"
        _wait_drive_file(tab_a, fake_drive, OTHER_SUB)
        _wait_idle(tab_a, timeout=15_000)
        _sync_now(tab_b)

        assert _bookmark_names(tab_b) == []
        assert _bookmark_names(tab_a) == []
        assert _drive_names(fake_drive, OTHER_SUB) == [], "B의 드라이브에 A의 북마크도, 다른 탭의 저장도 없다"
        assert _drive_names(fake_drive) == ["A-Mark"]
    finally:
        ctx.close()
