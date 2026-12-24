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

import datetime
import hashlib
import json
import re
import threading
import time
import urllib.parse
import pytest
from playwright.sync_api import Page, BrowserContext, Route

from .conftest import FULL_STORAGE, RECORD_ANNOUNCEMENTS, fill_storage, open_settings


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

# localhost is not the production host: every file the app reads and writes there starts with "dev-" (drive-files.js).
PREFIX = "dev-"
SYNC_JSON = PREFIX + "sync.json"
_BOOKMARKS_FILE = re.compile(r"^dev-bookmarks-[0-9a-f-]{36}(-[a-z0-9]+)*\.json$")


class _DriveFile:
    """One file in an account's appDataFolder. `body` is the text as stored; `md5` follows it."""

    def __init__(self, file_id: str, name: str, body: str, now: str):
        self.id = file_id
        self.name = name
        self.created = now
        self.version = 0
        self.write(body, now)

    def write(self, body: str, now: str):
        self.body = body
        self.md5 = hashlib.md5(body.encode()).hexdigest()
        self.version += 1
        self.modified = now

    def meta(self, fields: list[str] | None = None) -> dict:
        full = {"kind": "drive#file", "id": self.id, "name": self.name, "md5Checksum": self.md5,
                "version": str(self.version), "createdTime": self.created, "modifiedTime": self.modified,
                "size": str(len(self.body.encode()))}
        return {k: full[k] for k in (fields or ["kind", "id", "name"]) if k in full}


def _fields_of(query: dict, part: str | None = None) -> list[str] | None:
    """The fields a request asks for: of `files(...)` when `part` is "files", else the top-level ones. None without any."""
    fields = query.get("fields", [""])[0]
    if not fields:
        return None
    if part == "files":
        m = re.search(r"files\(([^)]*)\)", fields)
        return m.group(1).split(",") if m else None
    return [f for f in re.sub(r"\([^)]*\)", "", fields).split(",") if f]


def _multipart(req) -> tuple[dict, str]:
    """The metadata and the content of a multipart create (FormData: the parts "metadata" and "file")."""
    ctype = req.headers.get("content-type", "")
    m = re.search(r"boundary=([^;]+)", ctype)
    meta: dict = {}
    content = ""
    if not m:
        return meta, content
    for part in req.post_data_buffer.split(b"--" + m.group(1).strip('"').encode()):
        head, sep, body = part.partition(b"\r\n\r\n")
        if not sep:
            continue
        if body.endswith(b"\r\n"):
            body = body[:-2]
        if b'name="metadata"' in head:
            try:
                meta = json.loads(body)
            except Exception:
                meta = {}
        elif b'name="file"' in head:
            content = body.decode("utf-8", "replace")
    return meta, content


class FakeDrive:
    """Thread-safe in-memory Drive appDataFolder holding many files, one folder per account (API v3 as the app uses it).

    The request's bearer token picks the account (`_sub_of_request`); a file id of another account answers 404 like the
    real API. Every file has an id, a name, its text, the md5 of that text, a `version` that grows on every write, and
    `createdTime` / `modifiedTime` from the fake's clock (one second on per write; `advance(seconds)` moves it on).

    Handled: the listing (`spaces=appDataFolder`, with the `fields` asked for, `q` as `name='…'` or `name contains '…'`,
    pages of `pageSize` files or of `page_size` when a test sets it, `pageToken`), a download (`alt=media`), a multipart
    create (the name from its metadata part), a media upload (PATCH), metadata (GET) and DELETE.

    The change list (ADR-081 §2): every create, write (`put` too) and delete adds one change to the account's list.
    `changes/startPageToken` answers the count so far as the start page token; `changes?pageToken=<n>` answers the
    changes after n, `pageSize` at most, with `nextPageToken` while more follow and `newStartPageToken` on the last page;
    any other page token answers 400. `fail_changes = <status>` answers every change-list request with that status.

    Helpers take an account (`sub`; the default account without one): `names`, `body_named` (the parsed body of the
    earliest file of that name), `file_named` (its metadata), `put` (seed a file as another device or an old version
    would: written over when the name exists, else made), `bookmarks_seen` (the live bookmarks of every bookmark file and
    sync.json merged), `ids_ever` (every file id the account ever had), `snapshot`.

    Like the real API it answers 401 to a request without a token (`Bearer null` — what the app sends once sign-out has
    cleared it). `requests` logs every (method, url) it receives, and `account_requests` the same with the token's sub
    first (`None` without a token). `hold_list = True` / `hold_create = True` keep the next listing / multipart create
    pending until `release_held()` serves them — a sync cycle parked on that await. `fail_list = <status>` answers every
    listing with that status.
    """

    START = datetime.datetime(2026, 12, 15, 0, 0, 0, tzinfo=datetime.timezone.utc)

    def __init__(self):
        self._lock = threading.Lock()
        self.reset()

    def reset(self):
        with self._lock:
            self._accounts: dict[str, dict[str, _DriveFile]] = {}
            self._ever: dict[str, set[str]] = {}
            self._changes: dict[str, list[str]] = {}
            self._next_id = 0
            self._now = self.START
        self.requests: list[tuple[str, str]] = []
        self.account_requests: list[tuple[str | None, str, str]] = []
        self.hold_list = False
        self.hold_create = False
        self.fail_list: int | None = None
        self.fail_changes: int | None = None
        self.page_size: int | None = None
        self.held: list[Route] = []

    # ── State; call with `_lock` held ──

    def _files(self, sub: str | None) -> dict[str, _DriveFile]:
        return self._accounts.setdefault(sub or DEFAULT_SUB, {})

    def _changed(self, sub: str | None, file_id: str):
        self._changes.setdefault(sub or DEFAULT_SUB, []).append(file_id)

    def _tick(self) -> str:
        now = self._now
        self._now += datetime.timedelta(seconds=1)
        return now.strftime("%Y-%m-%dT%H:%M:%S.") + f"{now.microsecond // 1000:03d}Z"

    def _create(self, sub: str | None, name: str, body: str) -> _DriveFile:
        self._next_id += 1
        f = _DriveFile(f"file-{self._next_id:04d}", name, body, self._tick())
        self._files(sub)[f.id] = f
        self._ever.setdefault(sub or DEFAULT_SUB, set()).add(f.id)
        self._changed(sub, f.id)
        return f

    def _named(self, sub: str | None, name: str) -> list[_DriveFile]:
        return sorted((f for f in self._files(sub).values() if f.name == name), key=lambda f: (f.created, f.id))

    # ── Helpers ──

    def advance(self, seconds: float):
        """Move the clock that stamps createdTime and modifiedTime."""
        with self._lock:
            self._now += datetime.timedelta(seconds=seconds)

    def names(self, sub: str | None = None) -> list[str]:
        """Sorted names of the account's files (a name twice when two files have it)."""
        with self._lock:
            return sorted(f.name for f in self._files(sub).values())

    def body_named(self, name: str, sub: str | None = None):
        """The parsed body of the earliest file of that name (its text when it is no JSON); None when there is none."""
        with self._lock:
            files = self._named(sub, name)
            if not files:
                return None
            try:
                return json.loads(files[0].body)
            except ValueError:
                return files[0].body

    def file_named(self, name: str, sub: str | None = None) -> dict | None:
        """The metadata of the earliest file of that name: id, name, md5Checksum, version, createdTime, modifiedTime."""
        with self._lock:
            files = self._named(sub, name)
            return files[0].meta(["id", "name", "md5Checksum", "version", "createdTime", "modifiedTime"]) if files else None

    def put(self, name: str, body, sub: str | None = None) -> str:
        """Write a file as another device or an old version of the app would: over the earliest file of that name, or a
        new one. `body` is JSON-encoded unless it is a string. Returns the file id."""
        text = body if isinstance(body, str) else json.dumps(body)
        with self._lock:
            files = self._named(sub, name)
            if files:
                files[0].write(text, self._tick())
                self._changed(sub, files[0].id)
                return files[0].id
            return self._create(sub, name, text).id

    def bookmark_items_seen(self, sub: str | None = None) -> dict[str, dict]:
        """The live bookmark items of every bookmark file and sync.json together, merged as the app merges them: an id
        stays when one of its copies is newer than its latest tombstone, and the newest copy is kept."""
        with self._lock:
            sources = []
            for f in self._files(sub).values():
                try:
                    body = json.loads(f.body)
                except ValueError:
                    continue
                if f.name == SYNC_JSON:
                    sources.append((body.get("bookmarks") or {}))
                elif _BOOKMARKS_FILE.match(f.name):
                    sources.append(body.get("data") or {})
        death: dict[str, float] = {}
        copies: dict[str, list[dict]] = {}
        for src in sources:
            for id_, t in (src.get("tombstones") or {}).items():
                death[id_] = max(death.get(id_, float("-inf")), t)
            for id_, item in (src.get("items") or {}).items():
                copies.setdefault(id_, []).append(item)
        seen = {}
        for id_, items in copies.items():
            alive = [it for it in items if it.get("_u", 0) > death.get(id_, float("-inf"))]
            if alive:
                seen[id_] = max(alive, key=lambda it: it.get("_u", 0))
        return seen

    def bookmarks_seen(self, sub: str | None = None) -> list[str]:
        """Sorted names of the live bookmarks across every bookmark file and sync.json (`bookmark_items_seen`)."""
        return sorted(it.get("name") for it in self.bookmark_items_seen(sub).values() if it.get("type") == "bookmark")

    def ids_ever(self, sub: str | None = None) -> set[str]:
        """Every file id the account has had, deleted ones too."""
        with self._lock:
            return set(self._ever.get(sub or DEFAULT_SUB, set()))

    def snapshot(self, sub: str | None = None) -> list[tuple[str, str, str, int]]:
        """(id, name, md5, version) of every file: equal snapshots mean nothing was made, written or deleted."""
        with self._lock:
            return sorted((f.id, f.name, f.md5, f.version) for f in self._files(sub).values())

    def release_held(self):
        """Serve the held requests now — the listing answers with the files as they are at this point."""
        held, self.held = self.held, []
        for route in held:
            self._serve(route)

    # ── Routes ──

    @staticmethod
    def _is_list_url(url: str) -> bool:
        u = urllib.parse.urlparse(url)
        return u.path.endswith("/drive/v3/files") and "appDataFolder" in urllib.parse.parse_qs(u.query).get("spaces", [])

    @classmethod
    def _is_list(cls, req) -> bool:
        return req.method == "GET" and cls._is_list_url(req.url)

    def handle(self, route: Route):
        req = route.request
        sub = _sub_of_request(req)
        self.requests.append((req.method, req.url))
        self.account_requests.append((sub, req.method, req.url))

        if sub is None:
            route.fulfill(status=401)
            return
        is_list = self._is_list(req)
        is_create = req.method == "POST" and "uploadType=multipart" in req.url
        if (is_list and self.hold_list) or (is_create and self.hold_create):
            if is_list:
                self.hold_list = False
            else:
                self.hold_create = False
            self.held.append(route)
            return
        self._serve(route)

    def _serve(self, route: Route):
        req = route.request
        sub = _sub_of_request(req)
        u = urllib.parse.urlparse(req.url)
        query = urllib.parse.parse_qs(u.query)
        status, body = self._answer(req, sub, u.path, query)
        if body is None:
            route.fulfill(status=status)
        else:
            route.fulfill(status=status, content_type="application/json",
                          body=body if isinstance(body, str) else json.dumps(body))

    def _answer(self, req, sub: str | None, path: str, query: dict) -> tuple[int, object]:
        """(status, body) for a request: a dict is sent as JSON, a string as it is, None sends no body."""
        if self._is_list(req):
            if self.fail_list is not None:
                return self.fail_list, None
            q = query.get("q", [""])[0]
            exact = re.fullmatch(r"name='(.*)'", q)
            part = re.fullmatch(r"name contains '(.*)'", q)
            with self._lock:
                files = sorted(self._files(sub).values(), key=lambda f: (f.created, f.id))
                if exact:
                    files = [f for f in files if f.name == exact.group(1)]
                elif part:
                    files = [f for f in files if part.group(1) in f.name]
                size = self.page_size or int(query.get("pageSize", ["100"])[0])
                start = int(query.get("pageToken", ["0"])[0])
                page = files[start:start + size]
                out: dict = {"files": [f.meta(_fields_of(query, "files")) for f in page]}
            top = _fields_of(query)
            if start + size < len(files) and (top is None or "nextPageToken" in top):
                out["nextPageToken"] = str(start + size)
            return 200, out

        if req.method == "POST" and path.endswith("/upload/drive/v3/files"):
            meta, content = _multipart(req)
            name = meta.get("name")
            if not isinstance(name, str) or meta.get("parents") != ["appDataFolder"]:
                return 400, None
            with self._lock:
                f = self._create(sub, name, content)
                return 200, f.meta(_fields_of(query))

        if req.method == "GET" and path.endswith("/drive/v3/changes/startPageToken"):
            if self.fail_changes is not None:
                return self.fail_changes, None
            with self._lock:
                count = len(self._changes.get(sub or DEFAULT_SUB, []))
            return 200, {"kind": "drive#startPageToken", "startPageToken": str(count)}
        if req.method == "GET" and path.endswith("/drive/v3/changes"):
            if self.fail_changes is not None:
                return self.fail_changes, None
            at = query.get("pageToken", [""])[0]
            with self._lock:
                log = list(self._changes.get(sub or DEFAULT_SUB, []))
            if not at.isdigit() or int(at) > len(log):
                return 400, None
            size = int(query.get("pageSize", ["100"])[0])
            after = log[int(at):]
            out = {"kind": "drive#changeList", "changes": [{"fileId": i} for i in after[:size]]}
            if len(after) > size:
                out["nextPageToken"] = str(int(at) + size)
            else:
                out["newStartPageToken"] = str(len(log))
            return 200, out

        if "/files/" not in path:
            return 400, None
        file_id = urllib.parse.unquote(path.rsplit("/files/", 1)[1])
        with self._lock:
            f = self._files(sub).get(file_id)
            if f is None:
                # Another account's file id, or a deleted file: the real API answers 404 to both.
                return 404, None
            if req.method == "GET" and query.get("alt") == ["media"]:
                return 200, f.body
            if req.method == "GET":
                return 200, f.meta(_fields_of(query))
            if req.method == "PATCH" and query.get("uploadType") == ["media"]:
                f.write(req.post_data or "", self._tick())
                self._changed(sub, f.id)
                return 200, f.meta(_fields_of(query))
            if req.method == "DELETE":
                del self._files(sub)[file_id]
                self._changed(sub, file_id)
                return 204, None
        return 400, None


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

    Revocation (`oauth2.googleapis.com/revoke`): Google's /revoke ends the whole grant the account gave the app, not one
    token, so every device of that account loses its sign-in. `handle_revoke` logs the token in `revoke_calls` and marks
    its account revoked: from then on a refresh of that account answers 400 `invalid_grant`, and `is_revoked(sub)` tells
    the Drive and userinfo routes to answer 401 to its access tokens. A new consent (an auth code of that account) grants
    again. The app never calls it (ADR-081 §6); the model is there so a call would fail the other device's test.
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
        self.revoke_calls: list[str] = []
        self.revoked_subs: set[str] = set()
        # The `profile` scope (ADR-094 §1): an account in `profiles` gets its name and photo address from userinfo once a
        # sign-in that asked for `profile` was granted while `grant_profile` was on. `auth_scopes` logs each sign-in's scope.
        self.profiles: dict[str, dict] = {}
        self.grant_profile = True
        self.profile_subs: set[str] = set()
        self.auth_scopes: list[str] = []

    def scope_of(self, sub: str) -> str:
        """The token response's `scope` for the account, as Google writes it: full URLs, `profile` once granted."""
        scopes = ["https://www.googleapis.com/auth/drive.appdata", "https://www.googleapis.com/auth/userinfo.email"]
        if sub in self.profile_subs:
            scopes.append("https://www.googleapis.com/auth/userinfo.profile")
        return " ".join(scopes)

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
        scope = qs.get("scope", [""])[0]
        self.auth_scopes.append(scope)
        if self.mode == "ok" and self.grant_profile and "profile" in scope.split():
            self.profile_subs.add(self.sign_in_as)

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
            if sub in self.revoked_subs:
                route.fulfill(status=400, content_type="application/json", body=json.dumps({"error": "invalid_grant"}))
                return
        else:
            sub = _sub_of_token(form.get("code", [""])[0]) or DEFAULT_SUB
            self.revoked_subs.discard(sub)   # a new consent grants again
        body = self.token_response or {
            "access_token": access_token_for(sub),
            "refresh_token": refresh_token_for(sub),
            "expires_in": 3600,
            "scope": self.scope_of(sub),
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
        if sub is None or self.is_revoked(sub):
            route.fulfill(status=401)
            return
        if self.userinfo_status != 200:
            route.fulfill(status=self.userinfo_status, content_type="application/json",
                          body=json.dumps({"error": "fake_failure"}))
            return
        body = {"email": self.accounts.get(sub, f"{sub}@example.com")}
        # As Google's userinfo does (#1026): the picture comes with an `email`-only token too, the name only with `profile`.
        if sub in self.profiles:
            given = self.profiles[sub]
            if "picture" in given:
                body["picture"] = given["picture"]
            if sub in self.profile_subs and "name" in given:
                body["name"] = given["name"]
        if not self.userinfo_no_sub:
            body = {"sub": sub, **body}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(body))

    def handle_revoke(self, route: Route):
        token = urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query).get("token", [""])[0]
        if not token:
            token = urllib.parse.parse_qs(route.request.post_data or "").get("token", [""])[0]
        self.revoke_calls.append(token)
        sub = _sub_of_token(token)
        if sub is not None:
            self.revoked_subs.add(sub)
        route.fulfill(status=200, content_type="application/json", body="{}")

    def is_revoked(self, sub: str | None) -> bool:
        """Whether the account's grant was revoked (and no consent since): its access tokens are no longer accepted."""
        return sub is not None and sub in self.revoked_subs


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


_OAUTH_REVOKE_URL = re.compile(r"^https://oauth2\.googleapis\.com/revoke(\?|$)")


def _drive_route(fake_drive, fake_oauth):
    """The fake Drive, except that an access token of a revoked account answers 401 (`FakeOAuth` 「Revocation」)."""
    def handle(route: Route):
        sub = _sub_of_request(route.request)
        if fake_oauth.is_revoked(sub):
            fake_drive.requests.append((route.request.method, route.request.url))
            fake_drive.account_requests.append((sub, route.request.method, route.request.url))
            route.fulfill(status=401)
            return
        fake_drive.handle(route)
    return handle


def _wire(page: Page, fake_drive, fake_oauth) -> Page:
    """Route a page's Drive · OAuth requests to the fakes."""
    drive = _drive_route(fake_drive, fake_oauth)
    page.route("**/*googleapis.com/drive/**", drive)
    page.route("**/*googleapis.com/upload/**", drive)
    page.route(_OAUTH_REVOKE_URL, fake_oauth.handle_revoke)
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


def _device_id(page: Page) -> str:
    return page.evaluate("() => window.syncStoreV2.getDeviceId()")


def _own_name(page: Page, kind: str, device_id: str | None = None) -> str:
    """The name of this device's file of a feature (drive-files.js `ownName`), on a dev host."""
    return f"{PREFIX}{kind}-{device_id or _device_id(page)}.json"


def _own_data(fake_drive, page: Page, kind: str, sub: str | None = None):
    """The `data` of this device's file of a feature; None when the file is not on Drive."""
    body = fake_drive.body_named(_own_name(page, kind), sub)
    return body["data"] if isinstance(body, dict) else None


def _own_bookmark_names(fake_drive, page: Page, sub: str | None = None) -> list[str]:
    """Sorted names of the bookmarks in this device's bookmark file that no tombstone of the file hides."""
    data = _own_data(fake_drive, page, "bookmarks", sub) or {}
    tombs = data.get("tombstones", {})
    return sorted(it["name"] for id_, it in data.get("items", {}).items()
                  if it.get("type") == "bookmark" and not tombs.get(id_, float("-inf")) > it.get("_u", 0))


def _wrapped(device_id: str, data) -> dict:
    """A feature file's body (drive-files.js `wrap`)."""
    return {"schemaVersion": 1, "deviceId": device_id, "data": data}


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
        # 이 기기는 별도 섹션을 고른 기기다(처음 값은 구약에 포함, ADR-092 §6). 다른 기기의 저장이 더 나중이라 동기화로 덮인다
        page_b.evaluate("() => localStorage.setItem('bible-book-order', 'canonical')")
        go("/settings", ".book-list")
        assert page_b.locator(tab).count() == 1
        from_a("window.appStorage.saveBookOrder('vulgate')")
        page_b.wait_for_selector(tab, state="detached")
        page_b.wait_for_selector(".settings-popover:not([hidden])")
        from_a("window.appStorage.saveBookOrder('canonical')")
        page_b.wait_for_selector(tab, state="attached")   # 큰 화면은 구분 탭을 숨기고 묶음으로 보인다(ADR-099 §5)

        # 성서 목록 — 외경이 구약에 들어가면 외경 탭이 없어지고 그 주소는 구약으로 옮긴다
        go("/deuterocanon", ".book-list")
        from_a("window.appStorage.saveBookOrder('vulgate')")
        page_b.wait_for_function("() => location.pathname === '/old_testament'")

        # 장 화면은 본문을 다시 그리지 않고 제목의 ‹ ›만 외경의 차례로 고친다(ADR-099 §2). 구약에 포함이면 토비트 1장의 이전은 느헤미야 13장,
        # 따로 보이기면 말라기 3장이다
        go("/tob/1", ".chapter-text")
        assert page_b.get_attribute('#page-title .title-step[data-dir="prev"]', "href") == "/neh/13"
        from_a("window.appStorage.saveBookOrder('canonical')")
        assert page_b.evaluate("() => localStorage.getItem('bible-book-order')") == "canonical"
        page_b.wait_for_selector('#page-title .title-step[data-dir="prev"][href="/mal/3"]')
        assert page_b.locator(".chapter-text[data-keep='1']").count() == 1
    finally:
        page_a.context.close()
        page_b.context.close()


def test_synced_settings_show_in_the_open_settings_screen(browser, fake_drive, fake_oauth):
    """설정 화면을 연 동안 다른 기기에서 바꾼 테마와 「절기에 맞춰 바탕색 적용」을 받으면, 화면과 함께 고른 표시와 스위치도 바뀐다."""
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth, viewport={"width": 390, "height": 844})
    try:
        for page in (page_a, page_b):
            _load(page)
            _enable_sync(page)
            _wait_idle(page)
        page_b.evaluate("() => window.navigate('/settings')")
        switch = page_b.locator(".settings-view").get_by_role("switch", name="절기에 맞춰 바탕색 적용")
        dark = page_b.locator(".settings-view").get_by_role("button", name="다크")
        assert switch.is_checked() and dark.get_attribute("aria-pressed") == "false"
        page_a.evaluate("() => { window.appStorage.saveSeasonBg(false); window.appStorage.saveTheme('dark'); }")
        _sync_now(page_a)
        _sync_now(page_b)
        page_b.wait_for_function("() => !document.documentElement.hasAttribute('data-season')")
        assert page_b.evaluate("() => document.documentElement.getAttribute('data-theme')") == "dark"
        assert not switch.is_checked() and dark.get_attribute("aria-pressed") == "true"
    finally:
        page_a.context.close()
        page_b.context.close()


def test_fonts_stay_on_each_device_while_size_and_theme_sync(browser, fake_drive, fake_oauth):
    """화면 글꼴과 본문 글꼴은 기기마다의 설정이다(ADR-101 §8). A에서 설정의 두 선택 상자로 고른 글꼴은 B로 넘어가지 않고 A의
    설정 파일에도 실리지 않는다. 같이 바꾼 글자 크기와 테마는 B로 넘어간다. B에서 고른 글꼴도 A로 넘어가지 않는다."""
    fake_drive.reset()
    phone = {"width": 390, "height": 844}
    page_a = _make_page(browser, fake_drive, fake_oauth, viewport=phone)
    page_b = _make_page(browser, fake_drive, fake_oauth, viewport=phone)
    fonts = "() => [document.documentElement.dataset.uiFont, document.documentElement.dataset.bodyFont]"
    keys = "() => [localStorage.getItem('bible-ui-font'), localStorage.getItem('bible-body-font')]"
    try:
        for page in (page_a, page_b):
            _load(page)
            _enable_sync(page)
            _wait_idle(page)
        page_a.evaluate("() => window.navigate('/settings')")
        page_a.locator(".settings-view select[data-font-role='ui']").select_option("pretendard")
        page_a.locator(".settings-view select[data-font-role='body']").select_option("system")
        page_a.wait_for_function(f"() => ({fonts})().join() === 'pretendard,system'")
        page_a.evaluate("() => { window.appStorage.saveFontSize(22); window.appStorage.saveTheme('dark'); }")
        _sync_now(page_a)
        mine = _own_data(fake_drive, page_a, "settings")
        assert "uiFont" not in mine and "bodyFont" not in mine, mine
        assert mine["fontSize"]["v"] == 22 and mine["theme"]["v"] == "dark"

        _sync_now(page_b)
        page_b.wait_for_function("() => document.documentElement.getAttribute('data-theme') === 'dark'")
        assert page_b.evaluate("() => localStorage.getItem('bible-font-size')") == "22"
        assert page_b.evaluate(fonts) == ["system", "noto-serif"]
        assert page_b.evaluate(keys) == [None, None]

        page_b.evaluate("() => window.navigate('/settings')")
        page_b.locator(".settings-view select[data-font-role='body']").select_option("noto-sans")
        page_b.wait_for_function(f"() => ({fonts})()[1] === 'noto-sans'")
        _sync_now(page_b)
        _sync_now(page_a)
        assert page_a.evaluate(fonts) == ["pretendard", "system"]
        assert page_a.evaluate(keys) == ["pretendard", "system"]
    finally:
        page_a.context.close()
        page_b.context.close()


def test_fonts_an_older_3_0_build_synced_are_kept_but_not_applied(browser, fake_drive, fake_oauth):
    """이 결정 전의 3.0 빌드가 쓴 설정 파일의 `uiFont`, `bodyFont`는 이 기기의 글꼴을 바꾸지 않고, 모르는 설정 항목처럼 이 기기의
    설정 파일에 그대로 실린다(ADR-101 §8). 같은 파일의 테마는 받는다."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    other = "00000000-0000-4000-8000-0000000000ab"
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        _sync_now(page)
        fake_drive.put(f"{PREFIX}settings-{other}.json", _wrapped(other, {
            "uiFont": {"v": "pretendard", "_u": 4_000_000_000_000},
            "bodyFont": {"v": "maruburi", "_u": 4_000_000_000_000},
            "theme": {"v": "dark", "_u": 4_000_000_000_000},
        }))
        _sync_now(page)
        page.wait_for_function("() => document.documentElement.getAttribute('data-theme') === 'dark'")
        assert page.evaluate("() => [document.documentElement.dataset.uiFont, document.documentElement.dataset.bodyFont]") \
            == ["system", "noto-serif"]
        assert page.evaluate("() => [localStorage.getItem('bible-ui-font'), localStorage.getItem('bible-body-font')]") == [None, None]
        page.evaluate("window.appStorage.saveFontSize(20)")   # 이 기기의 설정 파일을 다시 올리게 한다
        _sync_now(page)
        mine = _own_data(fake_drive, page, "settings")
        assert mine["uiFont"] == {"v": "pretendard", "_u": 4_000_000_000_000}
        assert mine["bodyFont"] == {"v": "maruburi", "_u": 4_000_000_000_000}
    finally:
        page.context.close()


def test_drive_copy_with_equal_time_redraws_open_view(browser, fake_drive, fake_oauth):
    """수정 시각이 같은 사본은 「다른 기기의 변경」으로 세지 않지만, 병합이 다른 기기의 값을 남기면 열린 화면도 저장된 그 값을 따른다
    (ADR-041 §8). 시각이 같으면 문자열이 사전순으로 뒤에 오는 쪽이 남으므로(2단계 계획 해석 15) 켬(true)이 끔(false)보다 남는다."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    row = ".lect-choice:has-text('연중 13주 월요일')"
    other = "00000000-0000-4000-8000-0000000000aa"
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        page.evaluate("window.appStorage.saveLectionaryAltShow(false)")
        _sync_now(page)
        page.evaluate("(path) => window.navigate(path)", "/lectionary/2026-06-29")
        page.wait_for_selector(".lectionary", timeout=20_000)
        assert page.locator(row).count() == 0
        mine = _own_data(fake_drive, page, "settings")["lectionaryAltShow"]
        assert mine["v"] is False
        # 다른 기기의 설정 파일: 시각은 같고 값만 다른 사본
        fake_drive.put(f"{PREFIX}settings-{other}.json",
                       _wrapped(other, {"lectionaryAltShow": {**mine, "v": True}}))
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
        assert "After-Sign-Out" not in fake_drive.bookmarks_seen(), "Bookmark uploaded after sign-out"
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

        drive_names = _own_bookmark_names(fake_drive, page)
        assert "Legacy BM" in drive_names, f"Legacy bookmark not in this device's bookmark file: {drive_names}"
    finally:
        page.context.close()


def _drive_names(fake_drive, sub: str | None = None) -> list[str]:
    """Sorted names of the live bookmarks on the account's Drive, every device's file and sync.json together (the
    default account without `sub`)."""
    return fake_drive.bookmarks_seen(sub)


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
        assert _own_bookmark_names(fake_drive, page_a) == ["After", "Put-In-Folder", "Top"], "A의 파일에서 삭제 기록이 되지 않는다"
        assert _own_data(fake_drive, page_a, "bookmarks")["items"]["bm-put"]["parentId"] is None, "맨 위 항목으로 올라갔다"
        assert _drive_names(fake_drive) == ["After", "Put-In-Folder", "Top"]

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
        assert _own_bookmark_names(fake_drive, page) == ["Keep-me"], "this device's files are preserved"
    finally:
        page.context.close()


def test_drive_disconnect_delete_file(browser, fake_drive, fake_oauth):
    """'파일도 삭제' 경로: 다른 기기의 파일이 없으면 동기화를 해제하고 이 기기의 파일을 모두 지운다."""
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
        page.wait_for_function("() => window.driveSync.isDeletePending() === false", timeout=15_000)

        assert page.evaluate("window.driveSync.getStatus()") == "DISABLED", \
            "Sync should be DISABLED after disconnect"
        assert fake_drive.names() == [], "this device's files should have been deleted"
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

    The create is parked; the delete path stops sync, then waits for the sync lock that cycle holds before its own cycle
    lists the files. Listing at once (no file yet) would delete nothing and let the create land after.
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
        page.wait_for_function("() => window.driveSync.isDeletePending() === false", timeout=15_000)

        assert fake_drive.names() == [], "the in-flight create re-made a deleted file"
        assert page.evaluate("window.driveSync.getStatus()") == "DISABLED"
    finally:
        page.context.close()


def test_drive_disconnect_delete_failure_says_so(browser, fake_drive, fake_oauth):
    """'파일도 삭제' when the files can't be listed: the disconnect still happens, and a snackbar says
    the files stayed on Drive (it used to say nothing)."""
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
        assert _own_bookmark_names(fake_drive, page) == ["Stays-on-Drive"], "the files are still on Drive"

        # The snackbar is gone in seconds — settings keeps saying so, also after a reload (WCAG 2.2.1).
        note = ".settings-popover .settings-drive-note"
        open_settings(page)
        page.wait_for_selector(note, state="visible", timeout=5_000)
        assert "남아 있을 수 있습니다" in page.inner_text(note)
        page.reload()
        page.wait_for_function("() => window.driveSync", timeout=10_000)
        open_settings(page)
        page.wait_for_selector(note, state="visible", timeout=5_000)
    finally:
        page.context.close()


def test_drive_sign_out_in_one_tab_stops_the_other(browser, fake_drive, fake_oauth):
    """Two tabs of the same browser, both connected: '파일도 삭제' in one stops the other too (the sign-in
    flag is shared, the machine is per tab) — the other tab's next edit must not make this device's files
    again (code review 10)."""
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
        for _ in range(100):   # until the fake Drive has seen the deletes
            if not fake_drive.names():
                break
            tab_a.wait_for_timeout(50)
        assert fake_drive.names() == [], "deleted from tab A"

        tab_b.wait_for_function("() => window.driveSync.getStatus() === 'DISABLED'", timeout=5_000)
        _add_bookmark(tab_b, "From-B-after-A-signed-out")
        tab_b.evaluate("window.driveSync.scheduleUpload()")
        tab_b.wait_for_timeout(800)
        assert fake_drive.names() == [], "tab B re-created a deleted file"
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
        page.locator('.settings-view').get_by_role("button", name="로그아웃").click()
        page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        page.click("#drive-disconnect-delete")
        page.wait_for_selector('.settings-view [aria-label="Google Drive 연결"]', timeout=5_000)
        assert page.locator('.settings-view').get_by_role("button", name="로그아웃").count() == 0
        page.wait_for_function("() => window.driveSync.isDeletePending() === false", timeout=15_000)
        assert fake_drive.names() == []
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
        fake_drive.hold_list = True   # the delete path's cycle waits on its listing

        page.evaluate("openDriveDisconnectModal()")
        page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        page.click("#drive-disconnect-delete")
        _wait_held(page, fake_drive)

        open_settings(page)
        page.wait_for_selector('.settings-popover [aria-label="Google Drive 연결"]', timeout=5_000)
        assert page.locator('.settings-popover').get_by_role("button", name="로그아웃").count() == 0, \
            "'로그아웃' while the delete is still running"
        fake_drive.release_held()
        page.wait_for_function("() => window.driveSync.isDeletePending() === false", timeout=5_000)
        assert page.locator('.settings-popover [aria-label="Google Drive 연결"]').count() == 1
        assert fake_drive.names() == [], "the files were deleted"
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


def _wait_own(page: Page, fake_drive, kind: str, ok, timeout_ms=10_000):
    """Wait until `ok(data)` holds for the data of this device's file of `kind`, then for the cycle to finish."""
    waited = 0
    while waited < timeout_ms:
        data = _own_data(fake_drive, page, kind)
        if data is not None and ok(data):
            break
        page.wait_for_timeout(100)
        waited += 100
    data = _own_data(fake_drive, page, kind)
    assert data is not None and ok(data), f"{kind}: {data}"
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
    """읽는 동안 스크롤이 멈출 때는 읽던 위치를 저장만 하고 바로 동기화하지 않는다. 읽기를 멈춘 뒤의 동기화는
    `test_reading_position_goes_up_after_reading_stops`가 본다."""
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
        assert _own_data(fake_drive, page, "position")["v"] == {"bookId": "gen", "chapter": 24, "verse": _last_read_verse(page)}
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
        page.evaluate("window.navigate('/old_testament')")
        _wait_writes(page, fake_drive, writes + 1)
        assert _own_data(fake_drive, page, "position")["v"]["verse"] == _last_read_verse(page)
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
        page.evaluate("window.navigate('/old_testament')")
        _wait_writes(page, fake_drive, writes + 1)
        saved = _last_read_verse(page)
        assert saved != first, f"떠나기 직전의 스크롤 위치가 저장되어야 한다: {first} → {saved}"
        assert _own_data(fake_drive, page, "position")["v"] == {"bookId": "gen", "chapter": 24, "verse": saved}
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
        assert _own_data(fake_drive, page, "progress")["counts"][device]["gen"][23] == 1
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
        assert not _own_data(fake_drive, page, "progress").get("counts", {}).get(device, {}).get("gen"), "맨 아래 동기화 때는 아직 세지 않았다"
        page.wait_for_function("""(d) => window.syncStoreV2.loadReading().counts?.[d]?.gen?.[23] === 1""",
                               arg=device, timeout=15_000)
        # 센 뒤의 동기화가 진도 파일에 올린다. 맨 아래 동기화는 파일마다 올리므로 올린 횟수로는 그 동기화를 가리지 못한다
        _wait_own(page, fake_drive, "progress",
                  lambda d: (((d.get("counts") or {}).get(device) or {}).get("gen") or [])[23:24] == [1])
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
        assert _own_data(fake_drive, page, "progress")["cheered"] == 1
    finally:
        page.context.close()


def test_visible_app_receives_other_devices_edits_without_uploading(browser, fake_drive, fake_oauth):
    """앱이 보이는 동안 PC는 10초쯤마다, 그 밖의 기기는 30초쯤마다 다른 기기의 변경을 받아 온다. 받기만 하므로, 이 기기가 저장만
    해 둔 읽던 위치는 그때 올라가지 않고 정한 때의 동기화가 올린다(ADR-079 §1). B의 시계를 40초 앞당겨 기다리지 않는다."""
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
        assert (_own_data(fake_drive, page_b, "position") or {}).get("v") != position
        assert "PULL" in page_b.evaluate("() => window.syncDebugLog.dump()")

        # 정한 때의 동기화(여기서는 바로 요청한 동기화)가 B의 위치를 올린다
        _sync_now(page_b)
        assert len(b_writes) == 1
        assert _own_data(fake_drive, page_b, "position")["v"] == position, "the position goes up in B's own file"
        assert "Exodus 3" in _own_bookmark_names(fake_drive, page_a), "A's bookmark stays in A's file"
    finally:
        page_a.context.close()
        page_b.context.close()


def test_quiet_pull_asks_the_change_list_and_lists_only_after_a_change(browser, fake_drive, fake_oauth):
    """앱이 보이는 동안의 받기만 하는 동기화는 먼저 드라이브의 변경 목록에 묻고, 바뀐 것이 없으면 목록을 받지 않는다. 다른
    기기가 북마크를 고친 뒤의 받기는 목록을 받아 그 북마크를 보인다. 목록을 받은 다음 받기 한 번은 목록이 늦게 보였을 때를
    위해 바뀐 것이 없어도 목록을 한 번 더 받는다(ADR-081 §2). B의 시계를 앞당겨 기다리지 않는다."""
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth)
    page_b.clock.install()
    try:
        for page in (page_a, page_b):
            _load(page)
            _enable_sync(page)
            _wait_idle(page)
        _sync_now(page_a)   # A's files and B's are both on Drive and read by each other
        _sync_now(page_b)
        b_drive: list[str] = []
        page_b.on("request", lambda r: b_drive.append(r.url) if "googleapis.com/drive/" in r.url else None)

        def pull() -> list[str]:
            """One receive-only cycle of B: its Drive requests, as paths."""
            start = len(b_drive)
            pulls = page_b.evaluate("() => (window.syncDebugLog.dump().match(/\\] PULL$/gm) || []).length")
            page_b.clock.fast_forward(41_000)
            page_b.wait_for_function(
                """(n) => (window.syncDebugLog.dump().match(/\\] PULL$/gm) || []).length > n
                         && window.driveSync.getStatus() === 'IDLE'""", arg=pulls, timeout=10_000)
            return [urllib.parse.urlparse(u).path.rsplit("/drive/v3", 1)[-1] for u in b_drive[start:]]

        assert pull() == ["/changes/startPageToken", "/files"], "페이지 토큰이 없는 첫 받기는 시작 페이지 토큰을 받고 목록을 받는다"
        assert pull() == ["/changes", "/files"], "목록을 받은 다음 받기는 목록을 한 번 더 받는다"
        assert pull() == ["/changes"], "바뀐 것이 없으면 변경 목록에만 묻는다"

        _add_bookmark(page_a, "Exodus 3")
        _sync_now(page_a)
        assert "Exodus 3" not in _bookmark_names(page_b)
        paths = pull()
        assert paths[:3] == ["/changes", "/changes/startPageToken", "/files"], paths
        assert "Exodus 3" in _bookmark_names(page_b)
        assert pull() == ["/changes", "/files"]
        assert pull() == ["/changes"]
        dump = page_b.evaluate("() => window.syncDebugLog.dump()")
        assert "CHANGES http:200 changed:true" in dump and "CHANGES http:200 changed:false" in dump
    finally:
        page_a.context.close()
        page_b.context.close()


def test_turning_to_the_device_after_60s_receives_at_once(browser, fake_drive, fake_oauth):
    """입력이 없던 기기(터치 기기는 60초)에 입력이 오면 다른 기기의 변경을 바로 받는다(ADR-079 §1). B의 시계를 61초 앞당기면
    기본 받기가 한 번 돌고, 다음 기본 받기는 30초 뒤다. 그사이 A가 북마크를 더한 뒤 B에서 키 하나를 누르면, 받는 것은 입력
    때문이다."""
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth, has_touch=True, is_mobile=True)
    page_b.clock.install()
    try:
        for page in (page_a, page_b):
            _load(page)
            _enable_sync(page)
            _wait_idle(page)
        assert not page_b.evaluate("() => document.documentElement.classList.contains('os-desktop')"), "B는 PC가 아니다"
        page_b.clock.fast_forward(61_000)   # 입력 없이 61초: 기본 받기가 한 번 돈다
        _wait_idle(page_b)
        page_b.wait_for_timeout(3_500)   # 받기의 3초 건너뛰기를 넘긴다
        _add_bookmark(page_a, "Exodus 3")
        _sync_now(page_a)
        assert "Exodus 3" not in _bookmark_names(page_b), "기본 받기는 아직이다"
        pulls = page_b.evaluate("() => (window.syncDebugLog.dump().match(/\\] PULL$/gm) || []).length")
        page_b.keyboard.press("Shift")
        page_b.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'Exodus 3')",
                                 timeout=5_000)
        assert page_b.evaluate("() => (window.syncDebugLog.dump().match(/\\] PULL$/gm) || []).length") > pulls
    finally:
        page_a.context.close()
        page_b.context.close()


def test_reading_position_goes_up_after_reading_stops(browser, fake_drive, fake_oauth):
    """읽기를 멈추면 읽던 위치를 올린다. 마지막 저장 10초 뒤이고, 보통 동기화를 마친 지 1분이 안 되었으면 1분이 될 때다
    (ADR-079 §1). 시계를 앞당겨 기다리지 않는다."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    page.clock.install()
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        _open_chapter(page, _LONG_CHAPTER)
        page.wait_for_timeout(500)
        _wait_idle(page)
        _scroll_to(page, 0.5)
        verse = _last_read_verse(page)
        writes = _drive_writes(fake_drive)

        page.clock.fast_forward(15_000)
        page.wait_for_timeout(1_500)
        assert _drive_writes(fake_drive) == writes, "앱을 연 때의 동기화를 마친 지 1분이 되기 전에는 올리지 않는다"
        page.clock.fast_forward(50_000)
        _wait_writes(page, fake_drive, writes + 1)
        assert _own_data(fake_drive, page, "position")["v"] == {"bookId": "gen", "chapter": 24, "verse": verse}
        assert "position-idle" in page.evaluate("() => window.syncDebugLog.dump()")
    finally:
        page.context.close()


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
        page.evaluate("window.navigate('/old_testament')")
        _wait_writes(page, fake_drive, writes + 1)
        assert _own_data(fake_drive, page, "progress")["counts"][device]["gen"][23] == 1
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
        page.evaluate("window.navigate('/old_testament')")
        page.wait_for_timeout(1_000)
        assert fake_drive.requests == []
        assert errors == []
    finally:
        page.context.close()


# ── 동기화 기록은 설정 「디버그 모드」의 「보내기」가 보낸다(ADR-077 §2, §5) ─────────────

def test_drive_sync_log_leaves_out_the_account(browser, fake_drive, fake_oauth):
    """The 「백업 & 동기화」 description keeps the account line only: the sync log goes with 「디버그 모드」's 「보내기」. Its text
    says the address came, not what it is, and holds no token or Drive file id."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        page.wait_for_function("() => window.syncDebugLog.dump().includes('EMAIL_FETCHED')", timeout=5_000)

        open_settings(page)
        info_btn = page.get_by_role("button", name="백업 및 동기화 안내", exact=True)   # 소속교회에도 ⓘ 단추가 있다(ADR-041 §7)
        info_btn.click()
        info_row = page.locator(f"#{info_btn.get_attribute('aria-controls')}")
        info_row.wait_for()
        assert "test@example.com" in info_row.text_content()
        # 동기화 기록을 복사하던 단추는 「디버그 모드」로 옮겼고, 설명에는 닫기 단추도 없다(2026-12-23, #1048)
        assert info_row.locator("button").count() == 0, "설명에 단추가 없다"

        dump = page.evaluate("() => window.syncDebugLog.dump()")
        assert "EMAIL_FETCHED ok:true" in dump
        assert "TOKEN_STORED" in dump
        for leaked in ("@", "example.com", "token:", "ya29", DEFAULT_SUB):
            assert leaked not in dump, leaked
    finally:
        page.context.close()


# ── 드라이브 확인 (dev 호스트, 설정 「디버그 모드」) ─────────────────────────────

class CheckDrive:
    """The test file 「드라이브 확인」 makes, lists, updates and deletes (js/app/drive-check.js). Registered after `_wire`, it
    answers the check's requests first and passes the sync's own to `FakeDrive` (`route.fallback`). The check asks for the
    `size` field, which the sync never does, or names its own file. Lists show changes at once; the lag is unit-tested.
    The change list answers 400 on this page, as it did before `FakeDrive` had one: the check goes on without it (its
    test file is not in `FakeDrive`'s change list), and a pull here lists as without a page token."""

    def __init__(self):
        self.file: dict | None = None
        self.requests: list[tuple[str, str]] = []

    def handle(self, route: Route):
        req = route.request
        url = req.url
        query = urllib.parse.unquote(urllib.parse.urlparse(url).query)
        if "/drive/v3/changes" in urllib.parse.urlparse(url).path:
            self.requests.append((req.method, url))
            route.fulfill(status=400)
            return
        ours = "size" in query or "fields=version" in query or "dev-check-" in query or "check-file-id" in url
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
    """On a dev host (localhost is one) 「디버그 모드」 shows 「드라이브 확인 [시작]」. It runs with the signed-in token, makes,
    updates and deletes its own test file without touching the sync files, says where it is under the row, and its result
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
        synced = fake_drive.snapshot()
        assert synced, "the first sync wrote this device's files"
        sync_sent = len(fake_drive.requests)

        open_settings(page)
        start = page.get_by_role("button", name="드라이브 확인 시작", exact=True)
        start.click()
        page.wait_for_selector(".drive-check-caption:text-is('마쳤어요. ‘보내기’를 누르면 결과가 함께 가요.')", timeout=15_000)
        assert start.text_content() == "시작" and start.is_enabled()
        page.wait_for_selector("#notice-stack .snackbar:text-is('드라이브 확인을 마쳤어요. ‘보내기’로 결과를 보내 주세요.')")

        methods = [m for m, _ in check.requests]
        assert methods.count("POST") == 1 and methods.count("DELETE") == 1 and methods.count("PATCH") == 9, methods
        assert check.file is None, "the test file is gone"
        assert fake_drive.snapshot() == synced, "the sync files are untouched"
        assert not any(m != "GET" for m, _ in fake_drive.requests[sync_sent:]), fake_drive.requests[sync_sent:]
        assert not any(m != "GET" and "sync-file-id" in u for m, u in check.requests)

        page.get_by_role("button", name="진단 정보 보내기", exact=True).click()
        page.wait_for_selector("#diag-modal:not([hidden])")
        page.get_by_role("button", name="보낼 내용 보기", exact=True).click()
        lines = page.get_by_role("textbox", name="보낼 내용").input_value().splitlines()
        part = lines[lines.index("== 드라이브 확인 ==") + 1:]
        assert part[0].startswith("시작 "), part
        assert part[1].startswith("계정 정보 http:200 ") and f" sub:있음(숫자 {len(DEFAULT_SUB)}자) " in part[1], part[1]
        assert "- dev-sync.json 100B md5:있음 version:5 modifiedTime:2026-12-14T12:00:00.000Z" in part
        assert any(line.startswith("만든 파일이 목록에 보이기까지 ") for line in part), part
        assert any(line.startswith("같은 내용 다시 올리기 http:200 ") for line in part), part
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


# ── 로그인한 계정에 합친다(ADR-082) ─────────────────────────────────────────────

OTHER_SUB = "100000000000000000002"
OTHER_EMAIL = "other@example.com"


def _seed_before_first_load(js: str) -> str:
    """An init script that runs `js` on the first page load only. Init scripts run on every navigation (the sign-in
    redirect, a reload); what an old version left is there once, before the first start."""
    return f"""(() => {{
  if (localStorage.getItem('__e2e-seeded')) return;
  localStorage.setItem('__e2e-seeded', '1');
  {js}
}})();"""


# 앞 버전에서 로그아웃한 기기의 흔적: 로그인 시도 횟수 키만 남고 이메일은 지워졌다.
OLD_DEVICE_SIGNED_OUT = _seed_before_first_load("localStorage.setItem('bible-drive-redirect-attempts', '0');")


def _account_hash(sub: str) -> str:
    """ADR-082 §2: the first 32 hex characters of the sub's SHA-256."""
    return hashlib.sha256(sub.encode()).hexdigest()[:32]


def _remembered(page: Page) -> dict | None:
    return page.evaluate("() => JSON.parse(localStorage.getItem('bible-sync-account'))")


def _wait_drive_file(page: Page, fake_drive, sub: str, timeout_ms=10_000):
    """Wait until this device's bookmark file is on the account's Drive."""
    name = _own_name(page, "bookmarks")
    waited = 0
    while fake_drive.body_named(name, sub) is None and waited < timeout_ms:
        page.wait_for_timeout(100)
        waited += 100
    assert fake_drive.body_named(name, sub) is not None, f"no bookmark file of this device for {sub}"


def _drive_requests_of(fake_drive, sub: str) -> list[tuple[str, str]]:
    return [(m, u) for s, m, u in fake_drive.account_requests if s == sub]


def _uploads_of(fake_drive, sub: str) -> list[tuple[str, str]]:
    return [(m, u) for m, u in _drive_requests_of(fake_drive, sub) if "/upload/" in u]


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
    """This device syncs with the default account, makes a bookmark, uploads it and signs out (「파일 유지」): the
    account is remembered."""
    _load(page)
    _enable_sync(page)
    _wait_idle(page)
    _add_bookmark(page, bookmark)
    _sync_now(page)
    page.evaluate("window.driveSync.signOut()")


def _signs_in_with_other_and_merges(page: Page, fake_drive, fake_oauth, device_id: str):
    """Sign in with the other account on Google's screen: no question, this device's bookmark and the other account's
    pre-existing one end up on both its Drive and this device; nothing is asked of A's file with its token."""
    fake_oauth.sign_in_as = OTHER_SUB
    _enable_sync(page)
    _wait_idle(page, timeout=15_000)
    page.wait_for_function("() => window.syncStoreV2.loadBookmarks().length === 2", timeout=10_000)
    _wait_idle(page, timeout=15_000)
    assert sorted(_bookmark_names(page)) == ["A-Mark", "B-Mark"]
    assert _drive_names(fake_drive, OTHER_SUB) == ["A-Mark", "B-Mark"], "B의 것은 남고 이 기기의 것이 더해진다"
    assert _drive_names(fake_drive) == ["A-Mark"], "A의 드라이브는 그대로다"
    a_ids = fake_drive.ids_ever(DEFAULT_SUB)
    assert a_ids, "A의 드라이브에 파일이 있었다"
    assert not [r for r in _drive_requests_of(fake_drive, OTHER_SUB) if any(i in r[1] for i in a_ids)], \
        "B의 토큰으로 A의 파일에 요청하지 않는다"
    assert _remembered(page) == {"hash": _account_hash(OTHER_SUB)}
    assert page.evaluate("() => window.syncStoreV2.getDeviceId()") == device_id, "기기 식별자는 그대로"
    assert page.locator("[role=dialog]:visible").count() == 0, "묻지 않는다"
    dump = page.evaluate("() => window.syncDebugLog.dump()")
    assert "ACCOUNT_ADOPT" in dump
    for leaked in ("@", "example.com", DEFAULT_SUB, OTHER_SUB, _account_hash(DEFAULT_SUB), _account_hash(OTHER_SUB)):
        assert leaked not in dump, leaked


def test_first_sign_in_on_a_fresh_device_merges(browser, fake_drive, fake_oauth):
    """로그인한 적 없는 기기에서 북마크를 만들고 로그인하면 묻지 않고 그 계정에 합친다. 북마크가 그 계정의 드라이브에 올라가고, 기기는
    그 계정을 기억한다(ADR-082 §1, §2)."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        assert _remembered(page) is None
        _add_bookmark(page, "Before-Sign-In")
        _enable_sync(page)
        _wait_idle(page, timeout=15_000)
        _wait_drive_file(page, fake_drive, DEFAULT_SUB)
        assert _drive_names(fake_drive) == ["Before-Sign-In"]
        assert _remembered(page) == {"hash": _account_hash(DEFAULT_SUB)}
        dump = page.evaluate("() => window.syncDebugLog.dump()")
        assert "ACCOUNT_ADOPT" in dump
        # 기록에는 판단의 결과만 있고 계정의 값은 없다(ADR-077 §5)
        for leaked in ("@", "example.com", DEFAULT_SUB, _account_hash(DEFAULT_SUB)):
            assert leaked not in dump, leaked
    finally:
        page.context.close()


def test_old_device_signed_out_with_traces_merges(browser, fake_drive, fake_oauth):
    """앞 버전에서 로그아웃한 기기(시도 횟수 키만 남았다)는 처음 로그인한 계정에 묻지 않고 합친다(ADR-082 §1)."""
    fake_drive.reset()
    _upload_from_another_device(browser, fake_drive, fake_oauth, "From-Drive")
    page = _make_page(browser, fake_drive, fake_oauth)
    page.context.add_init_script(OLD_DEVICE_SIGNED_OUT)
    try:
        _load(page)
        assert _remembered(page) is None
        _add_bookmark(page, "On-This-Device")
        _enable_sync(page)
        _wait_idle(page, timeout=15_000)
        page.wait_for_function("() => window.syncStoreV2.loadBookmarks().length === 2", timeout=10_000)
        assert sorted(_bookmark_names(page)) == ["From-Drive", "On-This-Device"]
        assert _drive_names(fake_drive) == ["From-Drive", "On-This-Device"]
        assert "ACCOUNT_ADOPT" in page.evaluate("() => window.syncDebugLog.dump()")
    finally:
        page.context.close()


def test_signing_in_with_another_account_after_disconnecting_merges(browser, fake_drive, fake_oauth):
    """A와 동기화하고 연결을 해제한(「파일 유지」) 기기가 B로 로그인하면 묻지 않고 B에 합친다. B의 드라이브에는 이 기기의 북마크와 B에
    있던 북마크가 모두 있고, A의 드라이브는 그대로이며, B의 토큰으로 A의 파일에 요청하지 않는다(ADR-082 §1, §2)."""
    fake_drive.reset()
    fake_oauth.add_account(OTHER_SUB, OTHER_EMAIL)
    _upload_from_another_device(browser, fake_drive, fake_oauth, "B-Mark", OTHER_SUB)
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _remember_default_account(page, "A-Mark")
        assert _remembered(page) == {"hash": _account_hash(DEFAULT_SUB)}
        device_id = page.evaluate("() => window.syncStoreV2.getDeviceId()")
        _signs_in_with_other_and_merges(page, fake_drive, fake_oauth, device_id)
    finally:
        page.context.close()


@pytest.mark.parametrize("expiry", ["invalid_grant", "refresh_token_gone"])
def test_signing_in_with_another_account_after_the_login_expired_merges(browser, fake_drive, fake_oauth, expiry):
    """A와 동기화한 기기의 로그인이 만료되어(NEEDS_CONSENT) 다시 연결하며 구글 화면에서 B를 고르면 묻지 않고 B에 합친다(ADR-082 §1).
    갱신 토큰이 거절되었든(invalid_grant) 저장한 갱신 토큰이 없어졌든 A의 파일을 적은 기록(`bible-drive-files`)은 남아 있다. 그
    기록은 계정마다 읽으므로 B의 토큰으로 A의 파일을 요청하지 않는다(ADR-082 §2, 2단계 계획 해석 3)."""
    fake_drive.reset()
    fake_oauth.add_account(OTHER_SUB, OTHER_EMAIL)
    _upload_from_another_device(browser, fake_drive, fake_oauth, "B-Mark", OTHER_SUB)
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        _add_bookmark(page, "A-Mark")
        _sync_now(page)
        device_id = page.evaluate("() => window.syncStoreV2.getDeviceId()")
        if expiry == "invalid_grant":
            fake_oauth.token_status = 400
        else:
            page.evaluate("() => window.refreshStore.clearRefreshToken()")
        page.reload()
        page.wait_for_function("() => window.driveSync?.getStatus() === 'NEEDS_CONSENT'", timeout=15_000)
        fake_oauth.token_status = 200
        book = page.evaluate("() => JSON.parse(localStorage.getItem('bible-drive-files'))")
        assert book and book["account"] == _account_hash(DEFAULT_SUB), "A의 파일을 적은 기록이 남아 있다"
        assert {e["id"] for e in book["own"].values()} <= fake_drive.ids_ever(DEFAULT_SUB), book["own"]
        assert _remembered(page) == {"hash": _account_hash(DEFAULT_SUB)}
        _signs_in_with_other_and_merges(page, fake_drive, fake_oauth, device_id)
    finally:
        page.context.close()


def test_signing_in_again_with_the_same_account_keeps_everything(browser, fake_drive, fake_oauth):
    """로그아웃한 뒤 같은 계정으로 다시 로그인하면 로그아웃한 동안 만든 것까지 북마크와 설정이 그대로다(ADR-082 §1)."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _remember_default_account(page, "Kept")
        page.evaluate("window.appStorage.saveFontSize(24)")
        _add_bookmark(page, "Kept-While-Signed-Out")

        _enable_sync(page)
        _wait_idle(page, timeout=15_000)
        page.wait_for_function("() => window.syncDebugLog.dump().includes('ACCOUNT_SAME')", timeout=10_000)
        _sync_now(page)
        assert sorted(_bookmark_names(page)) == ["Kept", "Kept-While-Signed-Out"]
        assert page.evaluate("localStorage.getItem('bible-font-size')") == "24"
        assert _drive_names(fake_drive) == ["Kept", "Kept-While-Signed-Out"]
        assert "ACCOUNT_ADOPT" not in page.evaluate("() => window.syncDebugLog.dump()")
    finally:
        page.context.close()


def test_sign_in_with_another_account_in_one_tab_reloads_the_other_and_its_edit_stays_out(browser, fake_drive, fake_oauth):
    """두 탭에서 한 탭이 B로 로그인하면, A의 토큰을 아직 쥔 다른 탭이 다시 불러온다. 그 탭은 A에 아무것도 올리지 않고, 다시 불러오기
    직전에 저장한 북마크는 이 기기와 두 드라이브 어디에도 없다(ADR-082 §2).

    다른 탭의 다시 불러오기 요청을 붙잡아 두어, B로 판단을 마친 뒤(B를 기억한 뒤)에도 그 탭의 옛 페이지가 A의
    토큰을 쥔 채 살아 있게 한다. 그 페이지의 메모리는 합치기 전의 것이고, 그때 저장하는 것은 쓰기 막기가, 올리는 것은 사이클의 계정
    확인이 막아야 한다. 다시 불러오기가 붙잡혀 있는 동안 Playwright의 evaluate는 기다리기만 하므로, 저장은 그 페이지 안의 `storage`
    듣기가 하고 결과를 sessionStorage에 남긴다. 그 듣기는 2초 뒤에 동기화를 요청한다: 사이클의 계정 확인도 다시 불러오므로, 다시
    불러오기가 그보다 먼저 오면 `storage` 이벤트가 한 것이다."""
    fake_drive.reset()
    fake_oauth.add_account(OTHER_SUB, OTHER_EMAIL)
    _upload_from_another_device(browser, fake_drive, fake_oauth, "B-Mark", OTHER_SUB)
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
        assert tab_b.evaluate("window.driveSync.isAuthenticated()") is True

        reload_at: list[float] = []

        def hold_document(route: Route):
            if holding[0] and route.request.resource_type == "document":
                reload_at.append(time.time() * 1000)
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
            sessionStorage.setItem('__e2e-event-at', String(Date.now()));
            setTimeout(() => window.driveSync.scheduleUpload(), 2000);
        })""")

        # 탭 1은 연결을 해제하지 않고 다시 로그인하며 구글 화면에서 B를 고른다: 탭 2는 A의 토큰을 쥔 채 동기화 중이다.
        a_uploads = len(_uploads_of(fake_drive, DEFAULT_SUB))
        fake_oauth.sign_in_as = OTHER_SUB
        with tab_a.expect_navigation(url=re.compile(r"[?&]code="), timeout=15_000):
            tab_a.evaluate("window.driveSync.signIn()")
        tab_a.wait_for_function(
            "() => window.syncStoreV2?.loadBookmarks().some((b) => b.name === 'B-Mark')", timeout=15_000)
        for _ in range(100):
            if held_docs:
                break
            tab_a.wait_for_timeout(50)
        assert held_docs, "the other tab never reloaded"
        tab_a.wait_for_timeout(3_000)   # the old page's sync request (2 s) and its cycle would have run by now
        assert len(_uploads_of(fake_drive, DEFAULT_SUB)) == a_uploads, "A의 토큰을 쥔 탭이 A에 올리지 않는다"

        holding[0] = False
        for route in held_docs:
            route.continue_()
        tab_b.wait_for_function("() => window.driveSync?.getStatus() === 'IDLE'", timeout=15_000)
        edit = tab_b.evaluate("() => sessionStorage.getItem('__e2e-edit')")
        assert edit is not None, "the old page never saw the account change"
        assert edit == "failed", f"the old page's save must be refused: {edit}"
        event_at = float(tab_b.evaluate("() => sessionStorage.getItem('__e2e-event-at')"))
        assert reload_at[0] - event_at < 1_500, "the storage event reloads the page, before any sync of the old page"
        _wait_idle(tab_a, timeout=15_000)
        _sync_now(tab_b)

        assert sorted(_bookmark_names(tab_b)) == ["A-Mark", "B-Mark"]
        assert sorted(_bookmark_names(tab_a)) == ["A-Mark", "B-Mark"]
        assert _drive_names(fake_drive, OTHER_SUB) == ["A-Mark", "B-Mark"], "다른 탭의 저장은 B에 없다"
        assert _drive_names(fake_drive) == ["A-Mark"], "A의 드라이브는 그대로다"
        assert len(_uploads_of(fake_drive, DEFAULT_SUB)) == a_uploads
    finally:
        ctx.close()


# ── 기기마다 기능별 파일(2단계, ADR-081) ─────────────────────────────────────────

OTHER_DEVICE = "00000000-0000-4000-8000-0000000000bb"


def _legacy_doc(bookmarks: list[dict], u: int) -> dict:
    """An old version's sync.json holding `bookmarks` as top-level items saved at `u` (ms)."""
    items = {b["id"]: {**b, "parentId": None, "_order": i, "_u": u} for i, b in enumerate(bookmarks)}
    return {"schemaVersion": 2, "bookmarks": {"items": items, "tombstones": {}},
            "settings": {}, "lastRead": {"v": None, "_u": 0}}


def _now_ms() -> int:
    return int(time.time() * 1000)


def _delete_files(page: Page):
    """「해제」 → 「파일도 삭제」, then wait until the delete has finished (confirmed: the pending note is cleared)."""
    page.evaluate("openDriveDisconnectModal()")
    page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
    page.click("#drive-disconnect-delete")
    page.wait_for_function("() => window.driveSync.isDeletePending() === false", timeout=15_000)
    assert page.evaluate("window.driveSync.getStatus()") == "DISABLED"
    assert not page.evaluate(
        "() => [...document.body.children].some((n) => n.textContent.includes('삭제하지 못했습니다'))"
    ), "no failure notice"


def test_two_devices_see_each_others_bookmark(browser, fake_drive, fake_oauth):
    """두 기기가 같은 계정에서 각자 자기 파일에 쓰고 다른 기기의 파일은 읽기만 한다. 한 기기의 북마크가 다른 기기에 보이고,
    다른 기기의 변경을 합치기만 한 기기는 올리지 않으며, 아무도 sync.json을 만들지 않는다(ADR-081, 2단계 계획 해석 1). 목록은
    세 파일씩 여러 쪽으로 온다."""
    fake_drive.reset()
    fake_drive.page_size = 3
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page_a)
        _enable_sync(page_a)
        _wait_idle(page_a)
        _add_bookmark(page_a, "From-A")
        _sync_now(page_a)

        _load(page_b)
        _enable_sync(page_b)
        _wait_idle(page_b)
        page_b.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'From-A')",
                                 timeout=10_000)
        _add_bookmark(page_b, "From-B")
        _sync_now(page_b)

        a, b = _device_id(page_a), _device_id(page_b)
        assert a != b
        names = fake_drive.names()
        assert SYNC_JSON not in names, "sync.json is never made"
        for name in names:
            assert re.fullmatch(rf"dev-[a-z-]+-({a}|{b})(-\d{{4}})?\.json", name), name
        for device in (a, b):
            for kind in ("bookmarks", "settings", "position", "progress", "device"):
                assert f"{PREFIX}{kind}-{device}.json" in names, (kind, device, names)
        assert _own_bookmark_names(fake_drive, page_b) == ["From-A", "From-B"], "B's file holds B's whole list"

        b_files = [fake_drive.file_named(n) for n in names if b in n]
        a_uploads = []
        page_a.on("request", lambda r: a_uploads.append(r.url) if r.method in ("POST", "PATCH", "DELETE") else None)
        _sync_now(page_a)
        assert sorted(_bookmark_names(page_a)) == ["From-A", "From-B"]
        assert a_uploads == [], "merging B's change alone uploads nothing"
        assert _own_bookmark_names(fake_drive, page_a) == ["From-A"]
        assert [fake_drive.file_named(n) for n in names if b in n] == b_files, "A never writes B's files"
        lists = [u for m, u in fake_drive.requests if m == "GET" and FakeDrive._is_list_url(u)]
        assert any("pageToken=" in u for u in lists), "a later page was asked for"
    finally:
        page_a.context.close()
        page_b.context.close()


@pytest.mark.parametrize("button", ["#drive-disconnect-keep", "#drive-disconnect-delete"], ids=["keep", "delete"])
def test_disconnecting_one_device_keeps_the_other_signed_in(browser, fake_drive, fake_oauth, button):
    """같은 계정으로 연결한 두 기기에서 한 기기의 연결을 해제해도(「파일 유지」, 「파일도 삭제」) 다른 기기는 연결된 채로 동기화한다.
    구글의 /revoke는 토큰 하나가 아니라 그 계정이 앱에 준 허가 전체를 취소해 다른 기기의 로그인까지 끝낸다. 그래서 연결 해제는
    /revoke를 보내지 않고 이 기기의 토큰만 버린다(ADR-081 §6, 2026-12-16 실기기 보고). 가짜 OAuth가 그 취소를 흉내 낸다
    (`FakeOAuth` 「Revocation」)."""
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page_a)
        _enable_sync(page_a)
        _wait_idle(page_a)
        _add_bookmark(page_a, "From-A")
        _sync_now(page_a)
        _load(page_b)
        _enable_sync(page_b)
        _wait_idle(page_b)
        page_b.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'From-A')",
                                 timeout=10_000)

        page_a.evaluate("openDriveDisconnectModal()")
        page_a.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        page_a.click(button)
        page_a.wait_for_function("() => window.driveSync.isDeletePending() === false", timeout=15_000)
        page_a.wait_for_function("() => window.driveSync.getStatus() === 'DISABLED'", timeout=5_000)
        page_a.wait_for_timeout(500)   # a /revoke A sent would have reached the fake by now
        assert page_a.evaluate("window.driveSync.isAuthenticated()") is False, "A의 토큰은 버렸다"

        _add_bookmark(page_b, "From-B-after-A-left")
        page_b.evaluate("window.driveSync.scheduleUpload()")
        for _ in range(100):
            if "From-B-after-A-left" in _own_bookmark_names(fake_drive, page_b):
                break
            if page_b.evaluate("window.driveSync.getStatus()") in ("NEEDS_CONSENT", "ERROR", "DISABLED"):
                break
            page_b.wait_for_timeout(100)
        status_b = page_b.evaluate("window.driveSync.getStatus()")
        assert status_b in ("IDLE", "SYNCING") and page_b.evaluate("window.driveSync.isAuthenticated()"), \
            f"B는 연결된 채로 남는다(지금 {status_b}, /revoke 요청 {len(fake_oauth.revoke_calls)}건)"
        assert "From-B-after-A-left" in _own_bookmark_names(fake_drive, page_b), "B의 변경이 드라이브에 올라간다"
        assert fake_oauth.revoke_calls == [], f"구글의 /revoke로 보낸 요청: {fake_oauth.revoke_calls}"
    finally:
        page_a.context.close()
        page_b.context.close()


def test_old_sync_json_edit_reaches_new_device_and_stays_unwritten(browser, fake_drive, fake_oauth):
    """앞 버전의 기기가 쓴 sync.json의 북마크는 새 기기에 보이고 새 기기의 북마크 파일로 올라간다. 앞 버전이 sync.json을 다시
    고치면 그 변경도 받는다. 새 기기는 동기화하며 sync.json에 쓰지도 지우지도 않는다(2단계 계획 전체 제약, 해석 8). 지우는
    것은 다른 기기의 파일이 없을 때의 「파일도 삭제」뿐이다(ADR-081 §6)."""
    fake_drive.reset()
    old_1 = {"id": "bm-old-1", "type": "bookmark", "name": "Old-1", "label": "Old-1",
             "bookId": "gen", "chapter": 1, "vref": "gen 1:1", "verseSpec": "1"}
    old_2 = {**old_1, "id": "bm-old-2", "name": "Old-2", "label": "Old-2", "vref": "gen 1:2", "verseSpec": "2"}
    legacy_id = fake_drive.put(SYNC_JSON, _legacy_doc([old_1], _now_ms() - 60_000))
    seeded = fake_drive.file_named(SYNC_JSON)
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        page.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'Old-1')",
                               timeout=10_000)
        _wait_own(page, fake_drive, "bookmarks", lambda d: "bm-old-1" in d["items"])
        assert fake_drive.file_named(SYNC_JSON) == seeded, "sync.json is read only"

        # 앞 버전의 기기가 sync.json에 북마크를 더한다
        fake_drive.put(SYNC_JSON, _legacy_doc([old_1, old_2], _now_ms()))
        edited = fake_drive.file_named(SYNC_JSON)
        _sync_now(page)
        assert sorted(_bookmark_names(page)) == ["Old-1", "Old-2"]
        assert _own_bookmark_names(fake_drive, page) == ["Old-1", "Old-2"], "what sync.json changed goes up here"
        assert fake_drive.file_named(SYNC_JSON) == edited, "sync.json is still only what the old version wrote"
        touched = [(m, u) for m, u in fake_drive.requests if legacy_id in u and m != "GET"]
        assert touched == [], touched
    finally:
        page.context.close()


def test_delete_files_with_another_device_leaves_delete_request(browser, fake_drive, fake_oauth):
    """다른 기기의 파일이 있으면 「파일도 삭제」는 이 기기의 파일을 지우지 않고 기기 정보 파일에 삭제 요청 표시를 남긴다. 다른
    기기가 이 기기의 파일을 아직 합치기 때문이다. 다른 기기의 파일과 sync.json은 그대로다(2단계 계획 해석 11, ADR-081 §6)."""
    fake_drive.reset()
    fake_drive.put(SYNC_JSON, _legacy_doc([], _now_ms() - 120_000))
    other_mark = {"id": "bm-other", "type": "bookmark", "name": "Other-Mark", "label": "Other-Mark",
                  "bookId": "gen", "chapter": 1, "vref": "gen 1:1", "verseSpec": "1",
                  "parentId": None, "_order": 0, "_u": _now_ms() - 60_000}
    fake_drive.put(f"{PREFIX}bookmarks-{OTHER_DEVICE}.json",
                   _wrapped(OTHER_DEVICE, {"items": {"bm-other": other_mark}, "tombstones": {}}))
    fake_drive.put(f"{PREFIX}device-{OTHER_DEVICE}.json", _wrapped(OTHER_DEVICE, {
        "platform": {"os": "android", "browser": "chrome", "standalone": True},
        "firstConnected": "2026-12-01", "appVersion": "2.3.19"}))
    other_files = fake_drive.snapshot()
    legacy_before = fake_drive.file_named(SYNC_JSON)
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        _add_bookmark(page, "Mine")
        _sync_now(page)
        assert sorted(_bookmark_names(page)) == ["Mine", "Other-Mark"]
        own = sorted(n for n in fake_drive.names() if _device_id(page) in n)
        assert _own_data(fake_drive, page, "device").get("deleteRequested") is None

        _delete_files(page)
        assert _own_data(fake_drive, page, "device").get("deleteRequested") is True
        assert sorted(n for n in fake_drive.names() if OTHER_DEVICE not in n and n != SYNC_JSON) == own, "this device's files stay"
        assert "Mine" in _own_bookmark_names(fake_drive, page)
        assert [f for f in fake_drive.snapshot() if OTHER_DEVICE in f[1]] == [f for f in other_files if OTHER_DEVICE in f[1]], \
            "the other device's files stay as they were"
        assert fake_drive.file_named(SYNC_JSON) == legacy_before, "sync.json stays as it was"
    finally:
        page.context.close()


def test_delete_files_alone_removes_this_devices_files(browser, fake_drive, fake_oauth):
    """다른 기기의 파일이 없으면 「파일도 삭제」는 이 주소의 sync.json과 이 기기 이름의 파일을 뒷부분과 상관없이 모두 지운다
    (ADR-081 §6, 사용자 결정 2026-12-15). 운영 주소의 파일과 모르는 이름의 파일은 다른 기기의 것으로 세지 않고 지우지도
    않는다(2단계 계획 전체 제약, 해석 11)."""
    fake_drive.reset()
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        me = _device_id(page)
        # A later build's file of this device (a suffix this build does not write), an old version's sync.json of this
        # host, this device's file and sync.json on the production host, and a name no build of the app uses.
        later = f"{PREFIX}reading-log-{me}-delta.json"
        fake_drive.put(later, _wrapped(me, []))
        fake_drive.put(SYNC_JSON, _legacy_doc([], _now_ms() - 120_000))
        kept = sorted([f"bookmarks-{me}.json", f"{PREFIX}notes.json", "sync.json"])
        fake_drive.put(f"bookmarks-{me}.json", _wrapped(me, {"items": {}, "tombstones": {}}))
        fake_drive.put(f"{PREFIX}notes.json", {"note": "not the app's"})
        fake_drive.put("sync.json", _legacy_doc([], _now_ms() - 120_000))
        _enable_sync(page)
        _wait_idle(page)
        _add_bookmark(page, "Mine")
        _sync_now(page)
        assert _own_bookmark_names(fake_drive, page) == ["Mine"]
        assert later in fake_drive.names()
        assert SYNC_JSON in fake_drive.names()
        kept_before = [f for f in fake_drive.snapshot() if f[1] in kept]

        _delete_files(page)
        assert fake_drive.names() == kept, "this host's sync.json and every file of this device go, the others stay"
        assert [f for f in fake_drive.snapshot() if f[1] in kept] == kept_before
    finally:
        page.context.close()


# ── 오래된 기기와 삭제를 요청한 기기, sync.json의 정리(4단계, ADR-081 §6, §7) ─────────────────────────

_NINETY_ONE_DAYS = 91 * 24 * 3600

# Every snackbar the page shows from now on, in order, in window.__snackbars. The cleanup tells nothing (4단계 해석 15).
RECORD_SNACKBARS = """() => {
  window.__snackbars = [];
  new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) {
      if (n.nodeType === 1 && n.classList.contains('snackbar')) window.__snackbars.push(n.textContent);
    }
  }).observe(document.body, { childList: true, subtree: true });
}"""


def _snackbars(page: Page) -> list[str]:
    return page.evaluate("() => window.__snackbars")


def _cleanup_logged(page: Page, what: str, reason: str, files: int) -> bool:
    """The sync log has a CLEANUP of `files` files of `what` (device, sync.json) for `reason` (aged, requested): the one
    place a cleanup shows."""
    dump = page.evaluate("() => window.syncDebugLog.dump()")
    return re.search(rf"\] CLEANUP what:{re.escape(what)} reason:{reason} files:{files}\b", dump) is not None


def _drawer_bookmark_names(page: Page) -> list[str]:
    """Sorted names of the bookmarks the bookmark drawer shows, opened over Genesis 1."""
    page.evaluate("() => window.navigate('/gen/1')")
    page.wait_for_selector("article.chapter-text .verse")
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    return sorted(t.strip() for t in page.locator("#bookmark-drawer li.bm-bookmark .bm-bookmark-label").all_text_contents())


def _add_shown_bookmark(page: Page, name: str) -> str:
    """`_add_bookmark` with a label as well: the drawer shows a bookmark by its label."""
    id_ = _add_bookmark(page, name)
    page.evaluate("""([id, name]) => {
        const s = window.syncStoreV2;
        s.saveBookmarks(s.loadBookmarks().map((b) => (b.id === id ? { ...b, label: name } : b)));
    }""", [id_, name])
    return id_


def _remove_bookmark(page: Page, name: str):
    """Delete a bookmark through the store, as the drawer does: the saved tree leaves it out and a tombstone stays."""
    page.evaluate("""(name) => {
        const s = window.syncStoreV2;
        s.saveBookmarks(s.loadBookmarks().filter((b) => b.name !== name));
    }""", name)


def _files_of(fake_drive, device_id: str) -> list[str]:
    return [n for n in fake_drive.names() if device_id in n]


def _aged_device_cleaned(browser, fake_drive, fake_oauth) -> tuple[BrowserContext, Page, str, list[str]]:
    """A and B connect; A's last bookmark reaches B's document but not B's bookmark file (merging alone uploads nothing).
    A's page closes (its context keeps its storage) and Drive's clock moves 91 days on. B changes a setting and syncs:
    that cycle's listing is still all old, so nothing is aged yet (4단계 해석 2). B's next cycle uploads its own files
    again, A's bookmark in its bookmark file, and deletes every file of A, telling nothing (해석 7, 15).
    Returns A's context, B's page, A's device id and the names A's files had. When a step fails it closes both contexts
    itself: the caller never receives them, so its `finally` could not."""
    ctx_a = browser.new_context()
    page_b = None
    try:
        page_a = _wire(ctx_a.new_page(), fake_drive, fake_oauth)
        page_b = _make_page(browser, fake_drive, fake_oauth)
        _load(page_a)
        _enable_sync(page_a)
        _wait_idle(page_a)
        _add_shown_bookmark(page_a, "From-A")
        _sync_now(page_a)
        _load(page_b)
        _enable_sync(page_b)
        _wait_idle(page_b)
        page_b.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'From-A')",
                                 timeout=10_000)
        _add_shown_bookmark(page_b, "From-B")
        _sync_now(page_b)
        _add_shown_bookmark(page_a, "A-Late")
        _sync_now(page_a)
        _sync_now(page_b)
        assert sorted(_bookmark_names(page_b)) == ["A-Late", "From-A", "From-B"]
        assert _own_bookmark_names(fake_drive, page_b) == ["From-A", "From-B"], "A-Late is in A's file only"

        a = _device_id(page_a)
        a_files = _files_of(fake_drive, a)
        assert f"{PREFIX}bookmarks-{a}.json" in a_files and f"{PREFIX}device-{a}.json" in a_files
        page_a.close()
        fake_drive.advance(_NINETY_ONE_DAYS)

        page_b.evaluate(RECORD_SNACKBARS)
        page_b.evaluate("window.appStorage.saveLectionaryAltShow(true)")
        _sync_now(page_b)
        assert _files_of(fake_drive, a) == a_files, "the first listing after the 91 days holds no newer time yet"

        _sync_now(page_b)
        assert _files_of(fake_drive, a) == [], "every file of A is gone"
        assert _own_bookmark_names(fake_drive, page_b) == ["A-Late", "From-A", "From-B"], "B's file holds what A's held"
        assert fake_drive.bookmarks_seen() == ["A-Late", "From-A", "From-B"]
        assert sorted(_bookmark_names(page_b)) == ["A-Late", "From-A", "From-B"]
        assert _cleanup_logged(page_b, "device", "aged", len(a_files))
        page_b.wait_for_timeout(500)
        assert _snackbars(page_b) == [], "the cleanup tells nothing"
        assert page_b.evaluate("window.driveSync.getStatus()") == "IDLE"
        return ctx_a, page_b, a, a_files
    except BaseException:
        ctx_a.close()
        if page_b is not None:
            page_b.context.close()
        raise


def test_old_device_files_are_cleaned_after_90_days_and_bookmarks_stay(browser, fake_drive, fake_oauth):
    """91일 동안 동기화하지 않은 기기의 파일은 다른 기기의 다음 동기화에서 지워진다. 지우기 전에 그 기기의 북마크를 남은 기기의
    파일에 올리므로 북마크는 남은 기기의 화면과 파일에 그대로 있다. 정리했다고 알리지 않는다(4단계 계획 해석 2, 3, 7, 15).
    90일은 드라이브가 매긴 수정 시각끼리 비교하므로, 91일 뒤 첫 사이클의 목록은 아직 옛 시각뿐이라 정리하지 않는다."""
    fake_drive.reset()
    ctx_a, page_b = None, None
    try:
        ctx_a, page_b, _, _ = _aged_device_cleaned(browser, fake_drive, fake_oauth)
        assert _drawer_bookmark_names(page_b) == ["A-Late", "From-A", "From-B"]
        assert _snackbars(page_b) == []
    finally:
        for c in (ctx_a, page_b.context if page_b else None):
            if c:
                c.close()


def test_cleaned_device_returns_and_writes_its_files_again(browser, fake_drive, fake_oauth):
    """정리된 기기를 다시 열면 목록에 없는 자기 파일을 모두 다시 만든다. 그동안 다른 기기에서 지운 북마크는 되살아나지 않는다.
    정리한 기기가 그 기기의 북마크와 함께 자기가 지운 기록을 올렸기 때문이다(4단계 계획 해석 8, 14)."""
    fake_drive.reset()
    ctx_a, page_b = None, None
    try:
        ctx_a, page_b, a, a_files = _aged_device_cleaned(browser, fake_drive, fake_oauth)
        _remove_bookmark(page_b, "From-A")
        _sync_now(page_b)
        assert _own_bookmark_names(fake_drive, page_b) == ["A-Late", "From-B"]

        page_a = _wire(ctx_a.new_page(), fake_drive, fake_oauth)
        _load(page_a)
        assert _device_id(page_a) == a, "the same device comes back"
        _wait_own(page_a, fake_drive, "bookmarks", lambda d: True)
        for kind in ("bookmarks", "settings", "position", "progress", "device"):
            assert f"{PREFIX}{kind}-{a}.json" in _files_of(fake_drive, a), kind
        assert sorted(_bookmark_names(page_a)) == ["A-Late", "From-B"], "From-A stays deleted"
        assert _own_bookmark_names(fake_drive, page_a) == ["A-Late", "From-B"]
        assert fake_drive.bookmarks_seen() == ["A-Late", "From-B"]

        _sync_now(page_b)
        assert sorted(_bookmark_names(page_b)) == ["A-Late", "From-B"]
        a_after = _files_of(fake_drive, a)
        for kind in ("bookmarks", "settings", "position", "progress", "device"):
            assert f"{PREFIX}{kind}-{a}.json" in a_after, f"{kind} is still there after B's sync"
        assert sorted(a_after) == sorted(set(a_after)), "one file of each name"
    finally:
        for c in (ctx_a, page_b.context if page_b else None):
            if c:
                c.close()


def test_delete_requested_device_is_cleaned_by_the_next_device(browser, fake_drive, fake_oauth):
    """「파일도 삭제」로 연결을 해제한 기기는 다른 기기의 파일이 있어 삭제 요청 표시만 남긴다. 다음에 동기화하는 기기가 그 기기의
    북마크를 자기 파일에 올린 뒤 그 기기의 파일을 모두 지운다. 90일을 기다리지 않고, 알리지 않는다(4단계 계획 해석 4, 13, 15)."""
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page_a)
        _enable_sync(page_a)
        _wait_idle(page_a)
        _add_shown_bookmark(page_a, "From-A")
        _sync_now(page_a)
        _load(page_b)
        _enable_sync(page_b)
        _wait_idle(page_b)
        page_b.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'From-A')",
                                 timeout=10_000)
        _add_shown_bookmark(page_b, "From-B")
        _sync_now(page_b)
        _add_shown_bookmark(page_a, "A-Late")
        _sync_now(page_a)
        a = _device_id(page_a)

        _delete_files(page_a)
        assert _own_data(fake_drive, page_a, "device").get("deleteRequested") is True
        a_files = _files_of(fake_drive, a)
        assert f"{PREFIX}bookmarks-{a}.json" in a_files, "B's files are there, so A's stay for now"
        assert _own_bookmark_names(fake_drive, page_b) == ["From-A", "From-B"]

        page_b.evaluate(RECORD_SNACKBARS)
        _sync_now(page_b)
        assert _files_of(fake_drive, a) == [], "every file of A is gone"
        assert _own_bookmark_names(fake_drive, page_b) == ["A-Late", "From-A", "From-B"], "B's file holds what A's held"
        assert fake_drive.bookmarks_seen() == ["A-Late", "From-A", "From-B"]
        assert _cleanup_logged(page_b, "device", "requested", len(a_files))
        page_b.wait_for_timeout(500)
        assert _snackbars(page_b) == [], "the cleanup tells nothing"
        assert _drawer_bookmark_names(page_b) == ["A-Late", "From-A", "From-B"]
    finally:
        page_a.context.close()
        page_b.context.close()


def test_old_sync_json_is_deleted_after_90_days(browser, fake_drive, fake_oauth):
    """90일 넘게 아무도 쓰지 않은 sync.json은 그 내용을 이 기기의 파일에 올린 뒤 지운다. 그 북마크는 화면과 파일에 남고, 알리지
    않는다(4단계 계획 해석 11, 15). 기기의 파일이 아니므로 sync.json 하나를 지우고 기기는 정리하지 않는다."""
    fake_drive.reset()
    old_1 = {"id": "bm-old-1", "type": "bookmark", "name": "Old-1", "label": "Old-1",
             "bookId": "gen", "chapter": 1, "vref": "gen 1:1", "verseSpec": "1"}
    fake_drive.put(SYNC_JSON, _legacy_doc([old_1], _now_ms() - 60_000))
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        page.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'Old-1')",
                               timeout=10_000)
        _wait_own(page, fake_drive, "bookmarks", lambda d: "bm-old-1" in d["items"])
        _add_shown_bookmark(page, "Mine")
        _sync_now(page)
        own = sorted(_files_of(fake_drive, _device_id(page)))
        fake_drive.advance(_NINETY_ONE_DAYS)

        page.evaluate(RECORD_SNACKBARS)
        page.evaluate("window.appStorage.saveLectionaryAltShow(true)")
        _sync_now(page)
        assert SYNC_JSON in fake_drive.names(), "the first listing after the 91 days holds no newer time yet"

        _sync_now(page)
        assert SYNC_JSON not in fake_drive.names()
        assert sorted(_files_of(fake_drive, _device_id(page))) == own, "this device's files stay"
        assert _own_bookmark_names(fake_drive, page) == ["Mine", "Old-1"]
        assert fake_drive.bookmarks_seen() == ["Mine", "Old-1"]
        assert sorted(_bookmark_names(page)) == ["Mine", "Old-1"]
        dump = page.evaluate("() => window.syncDebugLog.dump()")
        assert re.search(r"\] DELETE_LEGACY http:204 ok:true", dump), dump
        assert _cleanup_logged(page, "sync.json", "aged", 1)
        page.wait_for_timeout(500)
        assert _snackbars(page) == [], "the cleanup tells nothing"
        assert _drawer_bookmark_names(page) == ["Mine", "Old-1"]
    finally:
        page.context.close()


# ── 읽은 때의 기록과 사용자 자료 DB(5단계 계획) ──────────────────────────────────

# The page's read log: the user-data DB's entries (None when the page has no IndexedDB or the DB cannot be read) and the
# old field `reading.log` of the sync doc (5단계 계획 해석 1, 2).
READ_LOG = """async () => {
    const RL = window.readingLog;
    let db = null;
    if (RL && RL.hasIndexedDB()) { try { db = await RL.all(); } catch { db = null; } }
    return { db, field: window.syncStoreV2.loadReading().log || [] };
}"""


def _read_log(page: Page) -> dict:
    return page.evaluate(READ_LOG)


def _count_heard(page: Page, path: str) -> list:
    """Open the chapter and count it as heard to the end (`chapterHeard`, the audio path), which also asks for a sync.
    Returns the entry it added, from the DB or the old field: [t in UTC seconds, bookId, chapter, 95, 1, units, n]."""
    _open_chapter(page, path)
    book, ch = path.strip("/").split("/")
    # false until the tracker runs on the chapter; true once it counted it
    page.wait_for_function("([b, c]) => window.readingProgress.chapterHeard(b, c, 95)", arg=[book, int(ch)],
                           timeout=10_000)
    found: list = []

    def added() -> bool:
        got = _read_log(page)
        found[:] = [e for e in [*(got["db"] or []), *got["field"]] if e[1:3] == [book, int(ch)]][:1]
        return bool(found)
    waited = 0
    while not added():
        assert waited < 5_000, f"{path}: no entry in the read log"
        page.wait_for_timeout(50)
        waited += 50
    return found[0]


def _wait_moved(page: Page, entries: list, timeout_ms=5_000):
    """Wait until the DB holds exactly `entries` (any order) and the old field none."""
    want = sorted(map(tuple, entries))
    waited = 0
    while True:
        got = _read_log(page)
        if got["db"] is not None and sorted(map(tuple, got["db"])) == want and not got["field"]:
            return
        assert waited < timeout_ms, f"read log: {got}"
        page.wait_for_timeout(50)
        waited += 50


def _log_name(device_id: str, entry: list) -> str:
    """This device's read-log file of the UTC year the entry was counted in (drive-files.js `ownFiles`)."""
    year = datetime.datetime.fromtimestamp(entry[0], datetime.timezone.utc).year
    return f"{PREFIX}reading-log-{device_id}-{year}.json"


def _wait_file(page: Page, fake_drive, name: str, ok, timeout_ms=10_000):
    """Wait until `ok(data)` holds for the data of the file `name`, then for the cycle to finish."""
    waited = 0
    while True:
        body = fake_drive.body_named(name)
        data = body.get("data") if isinstance(body, dict) else None
        if data is not None and ok(data):
            break
        assert waited < timeout_ms, f"{name}: {body}"
        page.wait_for_timeout(100)
        waited += 100
    _wait_idle(page)


def _same_entries(*entries):
    """An `ok` for `_wait_file`: the file holds these entries, in any order."""
    want = sorted(map(tuple, entries))
    return lambda data: sorted(map(tuple, data)) == want


def _first_request(fake_drive, since: int, file_id: str, upload: bool) -> int | None:
    """Index in `fake_drive.requests` of the first download (`upload` false) or upload of the file after `since`."""
    for i, (method, url) in enumerate(fake_drive.requests[since:], since):
        if f"/files/{file_id}?" not in url:
            continue
        if (not upload and method == "GET" and "alt=media" in url) or (upload and "/upload/" in url and method == "PATCH"):
            return i
    return None


def test_counted_read_moves_to_the_db_and_goes_up(browser, fake_drive, fake_oauth):
    """장을 세면 그 건은 장 횟수와 함께 동기화 문서의 옛 필드에 먼저 저장되고, 사용자 자료 DB로 옮겨진 뒤 옛 필드에서 빠진다. 센
    뒤의 동기화가 그 건을 DB에서 읽어 이 기기의 그해 읽은 때의 기록 파일에 올린다(5단계 계획 해석 2, 4)."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        assert _read_log(page) == {"db": [], "field": []}
        entry = _count_heard(page, "/gen/25")
        _wait_moved(page, [entry])
        name = _log_name(_device_id(page), entry)
        _wait_file(page, fake_drive, name, _same_entries(entry))
        assert _read_log(page) == {"db": [entry], "field": []}, "the doc's old field does not grow"
        device = _device_id(page)
        assert _own_data(fake_drive, page, "progress")["counts"][device]["gen"][24] == 1
    finally:
        page.context.close()


def test_counted_read_without_indexeddb_stays_in_the_old_field_and_goes_up(browser, fake_drive, fake_oauth):
    """`indexedDB`가 없는 페이지는 4단계처럼 동작한다. 센 건은 옛 필드에 남고, 동기화가 옛 필드로 이 기기의 그해 읽은 때의 기록
    파일을 만든다(5단계 계획 해석 7). 장을 세는 곳의 확인(`hasIndexedDB`)은 유닛 하네스로 닿지 않아 여기서 본다."""
    fake_drive.reset()
    ctx = browser.new_context()
    ctx.add_init_script("Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true })")
    page = _wire(ctx.new_page(), fake_drive, fake_oauth)
    try:
        _load(page)
        assert page.evaluate("() => window.readingLog.hasIndexedDB()") is False
        _enable_sync(page)
        _wait_idle(page)
        _open_chapter(page, _LONG_CHAPTER)
        entry = _count_heard(page, "/gen/25")
        _wait_file(page, fake_drive, _log_name(_device_id(page), entry), _same_entries(entry))
        assert _read_log(page) == {"db": None, "field": [entry]}
        _sync_now(page)
        assert _read_log(page)["field"] == [entry], "the cycle keeps the log in the old field"
    finally:
        ctx.close()


_DELETE_USER_DB = """() => new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase('bible-user-data');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
})"""


def test_db_emptied_alone_reads_own_log_file_before_uploading(browser, fake_drive, fake_oauth):
    """읽은 때의 기록을 올린 뒤 사용자 자료 DB만 지워지면(`localStorage`는 그대로), 다시 연 앱은 DB 식별자가 파일 기록의 것과 달라
    읽은 때의 기록 파일에 대해 적어 둔 것을 버린다. 자기 해 파일을 받아 DB에 넣은 뒤에만 그 파일을 올리므로, 파일은 모든 건을
    담고 DB도 모든 건을 다시 갖는다(5단계 계획 해석 6). 적어 둔 것을 믿으면 빈 DB로 자기 파일을 덮어써 건을 잃는다."""
    page = _connected_on_chapter(browser, fake_drive, fake_oauth)
    try:
        first = _count_heard(page, "/gen/25")
        second = _count_heard(page, "/gen/26")
        _wait_moved(page, [first, second])
        name = _log_name(_device_id(page), first)
        assert name == _log_name(_device_id(page), second)
        _wait_file(page, fake_drive, name, _same_entries(first, second))
        file_id = fake_drive.file_named(name)["id"]

        page.evaluate(_DELETE_USER_DB)
        assert _read_log(page) == {"db": [], "field": []}, "the entries are only on Drive now"
        since = len(fake_drive.requests)
        page.reload()
        page.wait_for_function("() => window.driveSync && window.syncTransport", timeout=10_000)
        _wait_idle(page, timeout=10_000)
        _sync_now(page)
        _wait_moved(page, [first, second])
        _wait_file(page, fake_drive, name, _same_entries(first, second))

        downloaded = _first_request(fake_drive, since, file_id, upload=False)
        uploaded = _first_request(fake_drive, since, file_id, upload=True)
        assert downloaded is not None, "the own file is read again"
        assert uploaded is None or downloaded < uploaded, fake_drive.requests[since:]
        assert "LOG_DB_RESET" in page.evaluate("() => window.syncDebugLog.dump()")
    finally:
        page.context.close()


# Makes the user-data DB fail to open, until the page sets the flag `e2e-user-db` to "open". Other DBs open.
_BLOCK_USER_DB = """(() => {
    if (localStorage.getItem('e2e-user-db') === 'open') return;
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, ...rest) {
        if (name === 'bible-user-data') throw new DOMException('e2e: the user-data DB does not open', 'UnknownError');
        return open.call(this, name, ...rest);
    };
})()"""


def test_db_that_cannot_open_keeps_the_read_and_syncs_bookmarks(browser, fake_drive, fake_oauth):
    """사용자 자료 DB를 열지 못하면 센 건은 옛 필드에 남는다. 북마크는 그대로 올라가고, 읽은 때의 기록 파일은 받지도 올리지도
    않는다. 알리지 않는다(5단계 계획 해석 7, 14). DB가 다시 열리면 다음 사이클이 그 건을 DB로 가져가 올린다(해석 3)."""
    fake_drive.reset()
    ctx = browser.new_context()
    ctx.add_init_script(_BLOCK_USER_DB)
    page = _wire(ctx.new_page(), fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        page.evaluate(RECORD_SNACKBARS)
        _open_chapter(page, _LONG_CHAPTER)
        entry = _count_heard(page, "/gen/25")
        _add_bookmark(page, "While-Blocked")
        _sync_now(page)
        me = _device_id(page)
        assert _own_bookmark_names(fake_drive, page) == ["While-Blocked"]
        assert [n for n in fake_drive.names() if "reading-log" in n] == [], "no read-log file goes up"
        assert _read_log(page) == {"db": None, "field": [entry]}
        assert _own_data(fake_drive, page, "progress")["counts"][me]["gen"][24] == 1, "the count goes up"
        assert "LOG_DB_FAIL at:snapshot" in page.evaluate("() => window.syncDebugLog.dump()")
        page.wait_for_timeout(500)
        assert _snackbars(page) == [], "it tells nothing"

        page.evaluate("() => localStorage.setItem('e2e-user-db', 'open')")
        page.reload()
        page.wait_for_function("() => window.driveSync && window.syncTransport", timeout=10_000)
        _wait_idle(page, timeout=10_000)
        _sync_now(page)
        _wait_file(page, fake_drive, _log_name(me, entry), _same_entries(entry))
        got = _read_log(page)
        assert got["db"] == [entry]
    finally:
        ctx.close()


# ── 프로필(ADR-094) ──────────────────────────────────────────────────────────

# The profile button and the editor of the phone layout (ADR-094 §4).
PHONE = {"width": 390, "height": 844}
PICTURE = "https://lh3.googleusercontent.com/a/e2e-account=s96-c"
# A 1×1 PNG.
PICTURE_PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc000000301"
    "0100c9fe92ef0000000049454e44ae426082")


def _serve_picture(page: Page, calls: list):
    def handle(route: Route):
        calls.append(route.request.url)
        route.fulfill(status=200, content_type="image/png", body=PICTURE_PNG, headers={"access-control-allow-origin": "*"})
    page.route("https://lh3.googleusercontent.com/**", handle)


def _greeting(page: Page) -> str:
    page.wait_for_selector(".home-greeting-text")
    return page.locator(".home-greeting-text").inner_text()


def _google_record(page: Page):
    return page.evaluate("""() => new Promise((res) => {
      const r = indexedDB.open('bible-user-data');
      r.onsuccess = () => {
        const db = r.result;
        const g = db.transaction('meta').objectStore('meta').get('google-profile');
        g.onsuccess = () => { res(g.result ?? null); db.close(); };
        g.onerror = () => { res('error'); db.close(); };
      };
      r.onerror = () => res('error');
    })""")


def test_sign_in_asks_for_profile_and_keeps_the_account_photo_on_the_device(browser, fake_drive, fake_oauth):
    """연결은 `profile` 범위를 요청한다. 계정의 이름은 인사말과 메뉴에, 사진은 한 번만 받아 사용자 자료 DB에 두고 다시 열어도 받지
    않는다. 로그아웃(파일 유지)하면 계정의 이름과 사진은 이 기기에서 지운다(ADR-094 §1, §2, §5)."""
    fake_drive.reset()
    fake_oauth.profiles[DEFAULT_SUB] = {"name": "김요셉", "picture": PICTURE}
    calls: list = []
    page = _make_page(browser, fake_drive, fake_oauth, viewport=PHONE)
    _serve_picture(page, calls)
    try:
        _load(page)
        _enable_sync(page)
        assert "profile" in fake_oauth.auth_scopes[-1].split()
        assert "https://www.googleapis.com/auth/drive.appdata" in fake_oauth.auth_scopes[-1].split()
        page.wait_for_function("() => document.querySelector('.home-greeting-text')?.textContent === '주님께서 김요셉님과 함께'", timeout=10_000)
        page.wait_for_selector(".home-greeting .profile-btn img.profile-photo", timeout=10_000)
        assert calls == ["https://lh3.googleusercontent.com/a/e2e-account=s256-c"]
        record = _google_record(page)
        assert record["name"] == "김요셉" and record["photo"].startswith("data:image/png;base64,")

        page.reload()
        page.wait_for_function("() => window.driveSync?.isAuthenticated() === true", timeout=15_000)
        page.wait_for_selector(".home-greeting .profile-btn img.profile-photo", timeout=10_000)
        page.wait_for_timeout(300)
        assert len(calls) == 1, "같은 주소의 사진은 다시 받지 않는다"

        page.evaluate("openDriveDisconnectModal()")
        page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        page.click("#drive-disconnect-keep")
        page.wait_for_function("() => document.querySelector('.home-greeting-text')?.textContent === 'Via Media'", timeout=5_000)
        assert _google_record(page) is None
        assert page.locator(".home-greeting .profile-btn svg.profile-person").count() == 1
    finally:
        page.context.close()


def test_import_asks_for_consent_when_the_token_has_no_profile(browser, fake_drive, fake_oauth):
    """`profile` 없이 동의한 사람은 사용자 정보로 사진만 받는다. 그래도 「이름과 사진 가져오기」는 동의 화면을 열고, 돌아와 이름을
    받은 뒤 앱 안의 이름과 사진을 계정의 것으로 되돌린다(ADR-094 §1, §4, #1026)."""
    fake_drive.reset()
    fake_oauth.profiles[DEFAULT_SUB] = {"name": "김요셉", "picture": PICTURE}
    fake_oauth.grant_profile = False
    calls: list = []
    page = _make_page(browser, fake_drive, fake_oauth, viewport=PHONE)
    _serve_picture(page, calls)
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        page.evaluate("() => { window.syncStoreV2.saveProfileEntry('name', '별명'); window.appProfile.refresh(); }")
        assert _greeting(page) == "주님께서 별명님과 함께"
        # 범위 없이 받은 사진은 그대로 보인다.
        page.wait_for_selector(".home-greeting .profile-btn img.profile-photo", timeout=10_000)
        assert len(calls) == 1
        assert _google_record(page)["hasProfile"] is False, "사진만 받은 것은 `profile`을 받은 것이 아니다"

        fake_oauth.grant_profile = True
        page.goto(f"{BASE_URL}/profile")
        page.wait_for_function("() => window.driveSync?.isAuthenticated() === true", timeout=15_000)
        page.locator(".profile-edit-view").get_by_role("button", name="가져오기").click()
        page.wait_for_function("() => window.appProfile && window.syncStoreV2?.loadProfile().name?.v === null", timeout=15_000)
        assert len(fake_oauth.auth_scopes) == 2, "동의 화면을 한 번 더 열었다"
        assert "profile" in fake_oauth.auth_scopes[-1].split()
        page.goto(BASE_URL)
        page.wait_for_function("() => document.querySelector('.home-greeting-text')?.textContent === '주님께서 김요셉님과 함께'", timeout=10_000)
        page.wait_for_selector(".home-greeting .profile-btn img.profile-photo", timeout=10_000)
        assert _google_record(page)["hasProfile"] is True
    finally:
        page.context.close()


def test_import_declined_keeps_the_app_profile_and_says_so(browser, fake_drive, fake_oauth):
    """동의 화면에서 거절하고 돌아오면 앱 안의 이름과 사진을 바꾸지 않고, 받지 못했다고 알린다. 동기화는 예전 로그인으로 이어 간다
    (ADR-094 §4)."""
    fake_drive.reset()
    fake_oauth.profiles[DEFAULT_SUB] = {"name": "김요셉", "picture": PICTURE}
    fake_oauth.grant_profile = False
    page = _make_page(browser, fake_drive, fake_oauth, viewport=PHONE)
    _serve_picture(page, [])
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        page.evaluate("() => { window.syncStoreV2.saveProfileEntry('name', '별명'); window.appProfile.refresh(); }")
        page.goto(f"{BASE_URL}/profile")
        page.wait_for_function("() => window.driveSync?.isAuthenticated() === true", timeout=15_000)
        fake_oauth.mode = "error"
        page.locator(".profile-edit-view").get_by_role("button", name="가져오기").click()
        page.wait_for_function(
            "() => [...document.body.children].some((n) => n.textContent.includes('Google 계정의 이름과 사진을 받지 못했습니다'))",
            timeout=15_000)
        assert page.evaluate("() => window.syncStoreV2.loadProfile().name.v") == "별명"
        assert page.evaluate("() => window.driveSync.isAuthenticated()") is True
        # 연결한 채인 사람에게 「‘연결’을 눌러 주세요」를 함께 띄우지 않는다.
        assert not page.evaluate("() => [...document.body.children].some((n) => n.textContent.includes('‘연결’을 눌러 주세요'))")
    finally:
        page.context.close()


def test_profile_set_on_one_device_shows_on_another(browser, fake_drive, fake_oauth):
    """한 기기에서 정한 이름은 그 기기의 프로필 파일로 올라가고, 다른 기기가 받아 인사말에 보인다(ADR-094 §6)."""
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth, viewport=PHONE)
    page_b = _make_page(browser, fake_drive, fake_oauth, viewport=PHONE)
    try:
        _load(page_a)
        _enable_sync(page_a)
        _wait_idle(page_a)
        assert _own_data(fake_drive, page_a, "profile") is None, "정한 적 없으면 프로필 파일이 없다"
        page_a.goto(f"{BASE_URL}/profile")
        page_a.wait_for_function("() => window.driveSync?.isAuthenticated() === true", timeout=15_000)
        name = page_a.locator("#profile-view-name-input")
        name.fill("요셉")
        name.press("Enter")
        page_a.wait_for_timeout(400)
        _wait_idle(page_a, timeout=10_000)
        data = _own_data(fake_drive, page_a, "profile")
        assert data is not None and data["name"]["v"] == "요셉"

        _load(page_b)
        _enable_sync(page_b)
        _wait_idle(page_b)
        page_b.goto(BASE_URL)
        page_b.wait_for_function("() => document.querySelector('.home-greeting-text')?.textContent === '주님께서 요셉님과 함께'", timeout=15_000)
    finally:
        page_a.context.close()
        page_b.context.close()


# ── 절 단위 읽기 기록과 옛 형식의 기기(ADR-078 §3, 설계 verse-reading-progress §6, §11) ──

def test_verse_reads_sync_with_a_device_of_the_old_format(browser, fake_drive, fake_oauth):
    """일부만 읽은 절(`verses`)을 아는 이 기기와, 장 횟수만 아는 옛 형식의 기기(2.4.x)가 한 드라이브에서 서로의 기록을 모두 갖는다.
    옛 기기는 `verses`를 모르는 칸이라 받은 사본 하나를 통째로 옮기며 장 횟수만 큰 값으로 합친다. 그 파일에 이 기기의 지난 `verses`
    사본과 그 뒤 올림으로 늘어난 장 횟수가 함께 있어도, 한 번 읽은 절이 두 번이 되지 않는다(값에 그때의 장 횟수 c를 적는 까닭)."""
    page = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page)
        _enable_sync(page)
        _wait_idle(page)
        me = _device_id(page)
        # 이 기기가 마태 5장(48단위)의 1-12절을 읽었다(전례독서로 읽은 것과 같은 기록)
        page.evaluate("""() => {
            const s = window.syncStoreV2, r = s.loadReading();
            window.readingProgress.addUnitReads(r, s.getDeviceId(), 'matt', 5, 48, Array.from({ length: 12 }, (_, i) => i));
            s.saveReading(r);
        }""")
        _sync_now(page)
        assert _own_data(fake_drive, page, "progress")["verses"] == {me: {"matt": {"5": [48, 0, 0, 11, 1]}}}

        # 옛 형식의 기기: 제 장 횟수와 옛 건(값 넷)만 있다. 이 기기의 값을 받아 그대로 옮겨 두었다
        old_entry = [1796000000, "gen", 1, 300]
        fake_drive.put(f"{PREFIX}progress-{OTHER_DEVICE}.json", _wrapped(OTHER_DEVICE, {
            "counts": {OTHER_DEVICE: {"gen": [1]}},
            "verses": {me: {"matt": {"5": [48, 0, 0, 11, 1]}}},
        }))
        fake_drive.put(_log_name(OTHER_DEVICE, old_entry), _wrapped(OTHER_DEVICE, [old_entry]))
        fake_drive.put(f"{PREFIX}device-{OTHER_DEVICE}.json", _wrapped(OTHER_DEVICE, {
            "platform": {"os": "android", "browser": "chrome", "standalone": True},
            "firstConnected": "2026-12-01", "appVersion": "2.4.2"}))
        _sync_now(page)
        reading = page.evaluate("() => window.syncStoreV2.loadReading()")
        assert reading["counts"][OTHER_DEVICE]["gen"] == [1]
        assert reading["verses"] == {me: {"matt": {"5": [48, 0, 0, 11, 1]}}}
        _wait_moved(page, [old_entry])

        # 이 기기가 나머지를 읽어 마태 5장을 다 읽었다: 장 횟수가 1이 되고 더 읽은 횟수는 지운다
        assert page.evaluate("""() => {
            const s = window.syncStoreV2, r = s.loadReading();
            const up = window.readingProgress.addUnitReads(r, s.getDeviceId(), 'matt', 5, 48, Array.from({ length: 36 }, (_, i) => 12 + i));
            s.saveReading(r);
            return up;
        }""") == 1
        _sync_now(page)
        assert "verses" not in _own_data(fake_drive, page, "progress")

        # 옛 기기가 이 기기의 새 장 횟수를 받아 합쳤지만 verses는 제 지난 사본을 남겨 올렸다
        fake_drive.put(f"{PREFIX}progress-{OTHER_DEVICE}.json", _wrapped(OTHER_DEVICE, {
            "counts": {OTHER_DEVICE: {"gen": [1]}, me: {"matt": [0, 0, 0, 0, 1]}},
            "verses": {me: {"matt": {"5": [48, 0, 0, 11, 1]}}},
        }))
        _sync_now(page)
        counts = page.evaluate("() => window.readingProgress.unitReadCounts(window.syncStoreV2.loadReading(), 'matt', 5, 48)")
        assert counts == [1] * 48, "1-12절도 한 번이다"
        assert "verses" not in page.evaluate("() => window.syncStoreV2.loadReading()")
        assert "verses" not in _own_data(fake_drive, page, "progress")
    finally:
        page.context.close()


def test_lectionary_reads_reach_the_other_device(browser, fake_drive, fake_oauth):
    """전례독서 화면에서 읽은 단위와 그 건(곳과 화면의 날짜를 적은 여덟 값, ADR-103 설계 §4)이 다른 기기에 그대로 간다(ADR-078 §5,
    설계 verse-reading-progress §11의 동기화 두 기기). 다른 기기는 그 건을 사용자 자료 DB에 넣고, 이 기기의 더 읽은 횟수를 셈에 넣는다.
    저장하는 길은 전례독서 화면의 추적기가 방문을 끝낼 때와 같다(더 읽은 횟수와 건을 한 저장에, 그 뒤 건을 DB로)."""
    fake_drive.reset()
    page_a = _make_page(browser, fake_drive, fake_oauth)
    page_b = _make_page(browser, fake_drive, fake_oauth)
    try:
        _load(page_a)
        _enable_sync(page_a)
        _wait_idle(page_a)
        a = _device_id(page_a)
        # 아침기도(곳 3)에서 묵시 22:12-17, 21과 시편 23편 전체(대조표로 바꾼 시편의 모든 단위)를 읽었다
        entries = page_a.evaluate("""async () => {
            const s = window.syncStoreV2, rp = window.readingProgress, r = s.loadReading(), dev = s.getDeviceId();
            rp.addUnitReads(r, dev, 'rev', 22, 21, [11, 12, 13, 14, 15, 16, 20]);
            rp.addUnitReads(r, dev, 'ps', 23, 6, [0, 1, 2, 3, 4, 5]);
            const e1 = rp.addReadLog(r, 'rev', 22, 1798102800, 40, 3, '11-16,20', 21, '2026-12-24');
            const e2 = rp.addReadLog(r, 'ps', 23, 1798102800, 12, 3, '0-5', 6, '2026-12-24');
            s.saveReading(r);
            await window.readingLog.moveEntry(e1);
            await window.readingLog.moveEntry(e2);
            return [e1, e2];
        }""")
        assert all(len(e) == 8 and e[7] == "2026-12-24" for e in entries)
        _wait_moved(page_a, entries)
        _sync_now(page_a)
        assert _own_data(fake_drive, page_a, "progress")["verses"] == {a: {"rev": {"22": [21, 0, 11, 16, 1, 20, 20, 1]}}}

        _load(page_b)
        _enable_sync(page_b)
        _wait_idle(page_b)
        _wait_moved(page_b, entries, timeout_ms=10_000)
        reading_b = page_b.evaluate("() => window.syncStoreV2.loadReading()")
        assert reading_b["verses"] == {a: {"rev": {"22": [21, 0, 11, 16, 1, 20, 20, 1]}}}
        assert reading_b["counts"][a]["ps"][22] == 1, "시편 23편을 다 읽어 장 횟수로 올렸다"
        counts = page_b.evaluate("() => window.readingProgress.unitReadCounts(window.syncStoreV2.loadReading(), 'rev', 22, 21)")
        assert [i for i, c in enumerate(counts) if c] == [11, 12, 13, 14, 15, 16, 20]
    finally:
        page_a.context.close()
        page_b.context.close()
