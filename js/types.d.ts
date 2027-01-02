// ── Via Media PWA — Sync Layer Types ─────────────────────────────────────────
// Type definitions for js/sync/* and js/drive-sync.js. Domain types are
// exported (importable via JSDoc `@typedef {import("../types.js").Foo} Foo`),
// while runtime singletons attached to `window.*` are augmented onto the
// global Window interface so that `window.syncTransport.X()` is type-safe
// from any caller.
//
// Style: pragmatic over precise. Where a shape is genuinely fluid (legacy
// localStorage values), we lean on broader unions rather than exhaustive
// overloads.
//
// Phase 2h 단계 4 이후 — GIS/Implicit Flow 관련 타입 (GsiTokenClient,
// GsiCredentialResponse, GoogleIdentityServices 등)은 모두 제거됐다.

// ── MTimed wrapper (per-record mtime) ────────────────────────────────────────

export type MTimed<T> = { v: T | null; _u: number };

// ── Bookmark / Folder shapes ─────────────────────────────────────────────────
// Two views: tree form (used at app.js boundary) and flat-map form (used
// inside store-v2 and on the wire).

export interface BookmarkTreeBookmark {
  id: string;
  type: "bookmark";
  bookId?: string;
  chapter?: number;
  vref?: string;
  verseSpec?: string;
  color?: string;
  label?: string;
  note?: string;
  name?: string;
  /** The verse being read when the ribbon saved this whole chapter; the list opens there (`?at=`, ADR-096 §2). */
  at?: number;
  createdAt?: number;
  updatedAt?: number;
  children?: BookmarkTreeNode[];
}

export interface BookmarkTreeFolder {
  id: string;
  type: "folder";
  name: string;
  expanded?: boolean;
  createdAt?: number;
  updatedAt?: number;
  children: BookmarkTreeNode[];
}

export type BookmarkTreeNode = BookmarkTreeBookmark | BookmarkTreeFolder;

// Flat-map form: every node has positional metadata. `type` left as union
// rather than discriminated because store-v2 manipulates these uniformly.
export interface SyncFlatItem {
  id: string;
  type: "bookmark" | "folder";
  name?: string;
  bookId?: string;
  chapter?: number;
  vref?: string;
  verseSpec?: string;
  color?: string;
  label?: string;
  note?: string;
  at?: number;
  createdAt?: number;
  updatedAt?: number;
  expanded?: boolean;
  parentId: string | null;
  _order: number;
  _u: number;
}

// ── Settings ─────────────────────────────────────────────────────────────────

/** 감사성찬례 탭과 아침기도, 저녁기도 탭을 여는 형식(설정 「전례/예식문 보기」, ADR-086 §1, ADR-059 §1). 그날의 독서만이거나 예식문 전체다. */
export type OfficeBody = "readings" | "rite";
/** 감사성찬례 탭의 형식. 성무일과 탭과 같은 설정이다(`OfficeBody`). */
export type EucharistBody = OfficeBody;
/** 예식문의 독서 후 송가(ADR-059 §1, §3). 인쇄된 짝이거나 송가 배정표의 요일별 송가다. */
export type OfficeCanticles = "printed" | "weekly";
/**
 * 설정 「해 질 때 저녁기도」가 저장하고 동기화하는 위치(ADR-074 §4, ADR-112 §3). 위도와 경도는 소수 첫째 자리로 줄였고, `zone`은 저장할 때의 시간대
 * 이름(`Intl.DateTimeFormat().resolvedOptions().timeZone`)이다.
 */
export interface SunsetPlace { lat: number; lon: number; zone: string; }

/**
 * The large layout's player (ADR-100, storage.js `bible-audio-player`): hidden, docked on the PC's right edge, and where
 * the floating bar was moved — "top" on a tablet's press, or its centre as fractions of the window; null is its first place.
 */
export interface AudioPlayerPrefs { hidden: boolean; docked: boolean; at: null | "top" | { x: number; y: number }; }
/**
 * 오늘 저녁기도를 여는 시각(자정부터의 분)과 그 까닭(ADR-074 §2). 일몰(`sunset`)이 아니면 17시다. `off`는 설정이 꺼짐, `zone`은 시간대가
 * 저장할 때와 다름, `range`는 그날 일몰이 없거나 14시 전이나 21시부터다.
 */
export interface EveningStart { minutes: number; why: "sunset" | "off" | "zone" | "range"; }

// 전례독서 알림(ADR-109, js/app/reminders.js)
export type ReminderKind = "eucharist" | "morning" | "midday" | "evening" | "compline";
// 화면의 한 줄. `minute`은 「모든 날」의 시각, `week`와 `days`는 「요일별」의 시각과 알리는 요일(비트 0이 일요일). 시각은 자정부터의 분이다
// `sunset`은 저녁기도를 해 지는 시각에 맞췄을 때만 있다(설계 prayer-reminders.md §5.1). `minute`은 해가 지지 않는 날에 쓴다
export interface ReminderRow { on: boolean; weekly: boolean; minute: number; days: number; week: number[]; sunset?: true; }
export type ReminderRows = Record<ReminderKind, ReminderRow>;
// 서버에 보내는 줄
export interface ReminderItem { kind: ReminderKind; minute: number; days: number; sunset?: true; }
export interface NextReminder { kind: ReminderKind; minute: number; ahead: number; weekday: number; }
// 기기에 저장하는 값(설계 §9.3). `endpoint`와 `tz`는 서버에 마지막으로 등록한 것, `checked`는 마지막으로 확인한 날, `gone`은 서버에서 지우지
// 못한 구독, `lost`는 켜 둔 알림이 꺼져 다시 켜야 하는지다. 날짜는 "YYYY-MM-DD"
// 시간대의 대표 도시(없으면 null)와, 이 기기가 있는 곳이 그보다 몇 분 늦게 해가 지는지
export interface ReminderSunset { zone: string; city: [number, number] | null; sun: number; }
export interface ReminderState {
  on: boolean; lost: boolean; rows: ReminderRows; rev: number; token: string;
  endpoint: string | null; tz: string; checked: string | null;
  gone: { endpoint: string; token: string; tried: string } | null;
  // 「모든 기기」의 그룹 식별자와 그것을 고를 때의 계정(syncAccounts의 해시). 「이 기기만」이면 둘 다 빈 글이다
  group: string; owner: string;
  // 다른 시간표로 옮기는 중이고 서버가 받아들였는지 아직 모른다
  pending: boolean;
  // 해 지는 시각에 맞춘 알림에 서버가 쓰는 기준
  sunset?: ReminderSunset;
  // 「모든 기기」를 고르기 전의 시각. 다른 기기의 것으로 바뀐 것을 알릴 때까지 둔다(`takeReplaced`)
  mine?: ReminderRows;
}
// "ok" 했다, "later" 잠깐의 실패다, "absent" 알림 서비스가 없는 서버다, "refused" 받아들이지 않았다
export type ReminderResult = "ok" | "later" | "absent" | "refused";
// createReminders가 쓰는 브라우저의 기능. 유닛이 가짜로 바꾼다
export interface ReminderEnv {
  load: () => string | null; save: (text: string) => void; clear: () => void;
  fetch: (url: string, init: RequestInit) => Promise<Pick<Response, "status" | "json"> & { headers: Pick<Headers, "get"> }>;
  registration: () => Promise<{ pushManager: Pick<PushManager, "getSubscription" | "subscribe"> }>;
  permission: () => NotificationPermission; requestPermission: () => Promise<NotificationPermission>;
  lock: <T>(fn: () => Promise<T>) => Promise<T>;
  today: () => string; tz: () => string; offset: () => string; signal: () => AbortSignal | undefined;
  // 설정 「해 질 때 저녁기도」가 저장한 위치
  place: () => SunsetPlace | null;
  // 로그아웃했는지(오류로 동기화가 멈춘 것은 아니다), 지금 계정의 해시(모르면 빈 글), 지금 동기화하기
  signedOut: () => boolean; account: () => string; syncNow: () => Promise<boolean>;
  // Drive로 동기화하는 그룹 비밀값. 지금 계정에서 만든 것이 없으면 빈 글, 계정을 모르면 null. `groupId`는 서버에 보내는 그룹 식별자를 파생한다
  groupId: (group: string, owner: string) => Promise<string>;
  newGroup: () => string; readGroup: () => Promise<string | null>; writeGroup: (group: string) => Promise<void>;
}
/**
 * 아침기도와 저녁기도 탭이 보이는 형식(ADR-059 §1). 독서만, 예식문(인쇄된 송가), 요일별 송가의 예식문이다. 주소는 차례로 쿼리 없음,
 * `rite=1`, `rite=1&canticles=1`이고, 설정을 따라 연 방문 기록에는 그때의 값을 적는다(`history.state.officeBody`).
 */
export type OfficeForm = "readings" | "rite" | "weekly";

/** 글꼴의 두 역할(ADR-101): 화면 글꼴(제목, 단추, 절 번호, 지시문)과 본문 글꼴. */
export type FontRole = "ui" | "body";
/**
 * 고를 수 있는 글꼴 하나(js/pre-fetch.js `FONT_CATALOG`). `kind`는 받는 방식이다: 기기의 글꼴(system), Google Fonts의 조각(sliced,
 * 오프라인에서는 시스템 글꼴), 굵기마다 파일 하나(file, 받아 둔 기기에서는 오프라인에서도 그 글꼴). `family`는 css/style.css의 글꼴 이름,
 * `sheet`는 Google Fonts css2의 `family` 값, `cached`는 그 글꼴의 파일 주소가 시작하는 곳(글꼴 캐시에서 고르지 않은 글꼴을 지울 때 쓴다).
 */
export interface FontChoice {
  id: string;
  family: string | null;
  name: string;
  group: "system" | "serif" | "sans";
  /** 화면 글꼴로도 고를 수 있다 */
  ui: boolean;
  kind: "system" | "sliced" | "file";
  sheet?: string;
  cached?: string;
}
/** js/pre-fetch.js가 `window.fontCatalog`에 둔 목록과 도구. */
export interface FontCatalog {
  list: ReadonlyArray<FontChoice>;
  /** 목록에서 뺀 글꼴(`KOPUB_ON`)까지 모든 글꼴의 파일 주소가 시작하는 곳. 글꼴 캐시에서 고르지 않은 글꼴의 파일을 지울 때 쓴다. */
  cachedPrefixes: string[];
  fontFor: (role: FontRole, stored: string | null) => FontChoice;
  addFontSheet: (sheet: string) => HTMLLinkElement | null;
  markFont: (role: FontRole, font: FontChoice, off: boolean) => void;
  keys: Record<FontRole, string>;
  defaults: Record<FontRole, string>;
}

export type SettingKey =
  | "fontSize"
  | "theme"
  | "seasonBg"
  | "bookOrder"
  | "startupBehavior"
  | "startPage"
  | "citeShow"
  | "audioShow"
  | "audioContinuous"
  | "lectionaryAltShow"
  | "officeBody"
  | "officeCanticles"
  | "baptismalSaint"
  | "parish"
  | "autoUpdate"
  | "bookmarkSort"
  | "bookmarkSortDir"
  | "sunsetPlace"
  | "reminderGroup";

// Per-setting value type. All settings store one MTimed wrapper; the inner
// value type is intentionally `unknown` so that store-v2 can index by a
// dynamic SettingKey without TS computing an intersection of mismatched
// MTimed<T> instantiations. Caller-side narrowing happens at apply-time
// (applyFontSize / applyTheme / etc.).
export type SyncSettingValue = MTimed<unknown>;

// The index signature is deliberate: a newer build may store a setting key this
// build has never heard of, and the merge has to carry it through untouched
// instead of dropping it (which would delete that setting on the other device).
export type SyncSettings = Record<SettingKey, SyncSettingValue>
                         & Record<string, SyncSettingValue>;

export interface LastReadValue {
  bookId: string;
  chapter: number;
  verseSpec?: string;
}

// ── Sync document (canonical shape, both local and remote) ───────────────────

export interface SyncDoc {
  bookmarks: {
    items: { [id: string]: SyncFlatItem };
    tombstones: { [id: string]: number };
  };
  settings: SyncSettings;
  lastRead: MTimed<LastReadValue>;
  reading?: ReadingRecord;
  profile?: SyncProfile;
  schemaVersion?: 2;
  deviceId?: string;
}

// 앱 안의 이름과 사진(ADR-094 §3). 값이 null이면 Google 계정의 것을 따른다. 사진은 256×256 JPEG의 data URL이다. 이 버전이
// 모르는 항목도 병합이 남긴다.
export type SyncProfile = { name?: MTimed<string>; photo?: MTimed<string>; [key: string]: MTimed<unknown> | undefined };

// A stopped read of one chapter: round r (0 = the first), n verse elements seen, verse v where it stopped, d seconds spent
// on the chapter so far (absent in records written before the read log, ADR-069 §2), u units read from the chapter's start
// (ADR-078 §3; absent in records old builds wrote, which count for the reading place only).
export type ReadingPartial = { r: number; n: number; v: number; d?: number; u?: number };

// One read (ADR-069 §2, ADR-078 §4): [t, bookId, chapter, d, place, units, n] — t the UTC time in seconds, d the visit's
// seconds (on a passage screen, the chapter's share of them), place 0 the chapter screen, 1 audio, 2-6 the lectionary's
// tabs and 7 the liturgical psalter's chapter screen, units the unit numbers newly read ("0-11,15"), n the chapter's unit
// count. A lectionary tab's entry adds the screen's date ("YYYY-MM-DD") as its eighth value (ADR-103 설계 §4). Entries before ADR-078 stage 2 are [t, bookId, chapter, d] (a chapter counted) and [t, bookId, chapter, d, 1]
// (counted by audio). Values a later build adds are kept as they are.
export type ReadingLogEntry = [t: number, bookId: string, chapter: number, d: number, ...rest: Array<number | string>];

// Reading progress in the sync document (설계 reading-progress §2). counts[device][bookId][i] is how many times chapter
// i+1 was read on that device; partial[bookId][chapter] a stopped read; cheered how many whole-Bible reads were celebrated;
// log one entry per counted read, with its time and duration; offices the days a lectionary office was read on its day;
// rounds the picture and finish time of each read-through round.
export type ReadingRecord = {
  counts?: Record<string, Record<string, number[]>>;
  partial?: Record<string, Record<string, ReadingPartial>>;
  // verses[device][bookId][chapter] = [n, c, start, end, k, …]: units start..end read c + k times on that device (ADR-078 §3)
  verses?: Record<string, Record<string, Record<string, number[]>>>;
  cheered?: number;
  log?: ReadingLogEntry[];
  // offices["YYYY-MM-DD"] = the letters of the lectionary offices read that day on that day, each once in code point
  // order: e 감사성찬례, m 아침기도, d 낮기도, v 저녁기도, c 밤기도 (ADR-103, 설계 office-days-week-line §4). Letters a later
  // build adds are kept.
  offices?: Record<string, string>;
  // rounds["2"] = one read-through round (ADR-102 §4, 설계 reading-grid §5), keyed by its number from 1
  rounds?: Record<string, ReadingRound>;
  [key: string]: unknown;
};

// One read-through round (ADR-102 §4, 설계 reading-grid §5): p the picture id (16 lowercase hex digits) and t the time
// it was picked (UTC seconds) — a picture record only with both in form —, c 1 when picked signed in to Google, done the
// time the round was finished (UTC seconds). A round finished with no picture holds done alone; a round finished before
// ADR-102 has no entry. Fields a later build adds stay with the picture record kept.
export type ReadingRound = { p?: string; t?: number; c?: 1; done?: number; [key: string]: unknown };

// What a write to localStorage came to: "saved"; "full" when the browser refused it for its storage quota
// (QuotaExceededError); "failed" for any other refusal. Bookmark saves and the sync's merge result report it
// (known-issues §15.4).
export type SaveOutcome = "saved" | "full" | "failed";

// ── State machine ────────────────────────────────────────────────────────────
// Phase 2h 단계 4: GIS와 묶여있던 INITIALIZING/IDENTIFYING/AUTHENTICATING 제거.

export type SyncState =
  | "DISABLED"
  | "IDLE"
  | "SYNCING"
  | "OFFLINE"
  | "NEEDS_CONSENT"
  | "ERROR";

export type SyncEvent =
  | { type: "ENABLE" }
  | { type: "DISABLE" }
  | { type: "USER_CONSENT_REQUEST" }
  | { type: "SYNC_REQUEST"; pull?: boolean }
  | { type: "SYNC_DONE" }
  | { type: "SYNC_FAIL"; reason: string }
  // A receive-only cycle (ADR-079 §1) failed: no retry, the next pull tries again.
  | { type: "PULL_FAIL"; reason: string }
  // A receive-only cycle found the sync lock held by another tab (2단계 계획 해석 4): it did nothing.
  | { type: "SYNC_SKIPPED" }
  | { type: "NET_RECOVERED" }
  // Internal "tag" events used only for transition logging — never dispatched
  // through the public API but still reach _transition's `event` parameter.
  | { type: "REDIRECT_CAP" }
  | { type: "REDIRECT_CODE_RECEIVED" }
  | { type: "REDIRECT_CODE_ACCEPTED" }
  | { type: "CODE_EXCHANGE_FAIL" }
  | { type: "SILENT_REFRESH_OK" }
  | { type: "SILENT_REFRESH_INVALID" }
  | { type: "SILENT_REFRESH_NET_FAIL" }
  | { type: "ENABLE_NO_REFRESH_TOKEN" }
  | { type: "NET_RECOVERED_NO_TOKEN" };

export interface SyncMachineCtx {
  netFails: number;
  reAuthFails: number;
  backoffTimer: ReturnType<typeof setTimeout> | null;
}

// What the state machine knows of its token's account (state-machine.js `_session`, 2단계 계획 해석 12): userinfo for
// the token (`gate`), the token whose account is settled and its hash, why sync is held for the rest of the page, and the
// settled account's email once remembered.
export interface SyncSession {
  gate: { token: string; info: Promise<UserInfoResult> | null; scope: string | null } | null;
  settledToken: string | null;
  settledHash: string | null;
  held: null | "stopped" | "reloading";
  email: string | null;
  /** The page token for the next receive-only cycle (ADR-081 §2); replaced by an empty holder whenever it is dropped. */
  changes: ChangesHolder;
}

// createSyncMachine options (drive-sync.js). reloadApp: reloads the page when a cycle finds that another tab changed
// the remembered account (ADR-082 §2).
export interface SyncMachineOptions {
  onStateChange?: (state: SyncState) => void;
  reloadApp?: () => void;
}

export interface SyncMachine {
  enable: () => void;
  disable: () => void;
  // Drops the token, clears the saved refresh token and the email, and stops sync (「파일 유지」). Nothing is revoked at
  // Google (ADR-081 §6). The data, the remembered account and Drive's files stay (ADR-082 §1).
  signOut: () => void;
  // opts.throttleMs: skip if a cycle finished within this many ms. Used by
  // poll-style callers (visibilitychange) to avoid back-to-back round-trips.
  requestSync: (opts?: { throttleMs?: number; pull?: boolean }) => void;
  // One full sync and its result (설계 reading-grid §6): true when the next full cycle to start ends done with its merged
  // doc saved, false when it fails or none ends within timeoutMs (20 s by default).
  syncOnce: (timeoutMs?: number) => Promise<boolean>;
  dispatch: (event: SyncEvent) => void;
  // PKCE entry: drive-sync.js IIFE stashes {code, verifier} from a redirect
  // callback; initDriveSync hands them off here. Exchanges for access+refresh
  // tokens, persists refresh to IndexedDB, transitions to IDLE.
  acceptRedirectCode: (code: string, verifier: string) => Promise<void>;
  getState: () => SyncState;
  // When the last cycle that could upload (not a receive-only pull) started and ended, and when the last such cycle that
  // ended done started (Date.now() ms, 0 when none has). drive-sync.js times the reading position's sync with it
  // (ADR-079 §1).
  lastFullSync: () => { startedAt: number; endedAt: number; okStartedAt: number };
  // Sync stopped for the rest of the page: the account could not be settled (no sub, or remembering it failed).
  isHeld: () => boolean;
  getToken: () => string | null;
  getEmail: () => string | null;
  isEnabled: () => boolean;
  isAuthenticated: () => boolean;
  // "파일도 삭제" disconnect (2단계 계획 해석 11) — true when the delete request was written to this device's info file
  // or this device's files were deleted, false when that could not be confirmed, null when there was nothing to do
  // (not connected). Stops sync first, takes the token out of the machine (settings shows "연결" at once), runs one
  // cycle under the sync lock; nothing is revoked at Google (ADR-081 §6). `refreshToken` (already gone from IDB) buys one
  // quiet refresh if the access token has expired.
  deleteRemoteFile: (opts?: { refreshToken?: string | null }) => Promise<boolean | null>;
}

// ── Transport (Drive REST + PKCE OAuth) ──────────────────────────────────────


// One file of appDataFolder as listAppFiles reads it (2단계 계획 작업 3). A value Drive leaves out or gives with the wrong type
// is null.
export interface DriveListedFile {
  id: string;
  name: string;
  md5: string | null;
  version: string | null;
  modifiedTime: string | null;
  createdTime: string | null;
}

// Every page of the listing; any failed page (0 = network error, an unreadable body or the time limit) fails it, `files: []`.
export interface DriveListResult {
  status: number;
  files: DriveListedFile[];
}

// downloadFile — `body` is the parsed JSON of a 2xx, null otherwise; an unreadable 2xx is status 0. `unreadable`: the
// 2xx body arrived but is no JSON (still a failed download; the cycle logs it once per file and checksum).
export interface DriveFileDownload {
  status: number;
  body: unknown;
  unreadable?: true;
}

// uploadFile — `file` from a 2xx answer, null when its body cannot be read or the write failed.
export interface DriveFileUpload {
  ok: boolean;
  status: number;
  file: { id: string; version: string | null; md5: string | null } | null;
}

// getStartPageToken — `token` is the change list's startPageToken from a 2xx, null otherwise (a 2xx without one keeps its
// status; a body cut while read is status 0).
// `reason`: Drive's for a 403 (a rate limit or another refusal), null otherwise.
export interface DriveStartTokenResult {
  status: number;
  token: string | null;
  reason: string | null;
}

// checkChanges — `changed` from well-formed 2xx pages (null otherwise; a malformed 2xx keeps its status, a body cut while
// read is status 0). `next` is the last
// page's newStartPageToken when nothing changed, null otherwise. `pages`: the requests sent (empty pages are followed, five
// at most). `reason`: Drive's for a 403, null otherwise.
export interface DriveChangesResult {
  status: number;
  changed: boolean | null;
  next: string | null;
  pages: number;
  reason: string | null;
}

// PKCE Authorization Code callback. Success branch carries the auth code and
// PKCE verifier for the follow-up POST to /token.
export type RedirectCallbackResult =
  | { ok: true; code: string; verifier: string; returnTo: string }
  | { ok: false; reason: string; returnTo?: string };

// /token endpoint responses for the two grant types we use.
// Failure path is structured so callers can branch on `status` / `error`
// without throwing.
export type TokenExchangeResponse =
  | {
      ok: true;
      access_token: string;
      refresh_token: string;
      expires_in: number;
      scope: string;
    }
  | { ok: false; status: number; error: string };

export type RefreshTokenResponse =
  | {
      ok: true;
      access_token: string;
      // null when Google did NOT rotate — caller must keep the existing
      // refresh token in storage rather than overwriting it.
      refresh_token: string | null;
      expires_in: number;
      /** The granted scopes, space-separated; "" when the response had none (ADR-094 §1). */
      scope: string;
    }
  | { ok: false; status: number; error: string };

export interface SyncTransport {
  DRIVE_HOSTNAMES: readonly string[];
  isIOS: () => boolean;
  // PKCE Authorization Code Flow
  generatePKCEPair: () => Promise<{ verifier: string; challenge: string }>;
  beginRedirectAuth: (
    clientId: string,
    scope: string,
    opts?: { prompt?: string },
  ) => Promise<void>;
  consumeRedirectCallback: () => RedirectCallbackResult | null;
  exchangeCodeForToken: (
    code: string,
    verifier: string,
    clientId: string,
  ) => Promise<TokenExchangeResponse>;
  refreshAccessToken: (
    refreshToken: string,
    clientId: string,
  ) => Promise<RefreshTokenResponse>;
  /** The token's account; never throws, status 0 for a network error, an unreadable body or 15 s without an answer. */
  fetchUserInfo: (token: string) => Promise<UserInfoResult>;
  /** Every Drive request ends as status 0 after this many milliseconds (30 s). */
  DRIVE_TIMEOUT_MS: number;
  listAppFiles: (token: string) => Promise<DriveListResult>;
  downloadFile: (token: string, id: string) => Promise<DriveFileDownload>;
  uploadFile: (token: string, upload: { id?: string; name: string; text: string }) => Promise<DriveFileUpload>;
  deleteFile: (token: string, id: string) => Promise<{ ok: boolean; status: number }>;
  /** The change list's start page token now (ADR-081 §2). */
  getStartPageToken: (token: string) => Promise<DriveStartTokenResult>;
  /** Whether appDataFolder changed since `pageToken` (ADR-081 §2); empty pages are followed, CHANGE_PAGES_MAX at most. */
  checkChanges: (token: string, pageToken: string) => Promise<DriveChangesResult>;
  CHANGE_PAGES_MAX: number;
  /** Drive asks to wait: status 0, 429, a 5xx, or a 403 whose reason is a rate limit. */
  asksToWait: (status: number, reason: string | null) => boolean;
}

// ── IndexedDB plumbing (js/idb.js, ADR-015 D3) ──────────────────────────────
// One description per DB; every module that keeps data in IndexedDB opens it
// through globalThis.bibleIdb.

export interface IdbSpec {
  name: string;
  version: number;
  /**
   * Runs in the upgrade transaction: create or migrate the stores from oldVersion (0 for a new DB). tx is that
   * transaction — reach a store that already exists through tx.objectStore(); db.transaction() throws while it runs.
   */
  upgrade: (db: IDBDatabase, oldVersion: number, tx: IDBTransaction) => void;
}

export interface BibleIdb {
  open: (spec: IdbSpec) => Promise<IDBDatabase>;
  withDB: <T>(spec: IdbSpec, fn: (db: IDBDatabase) => Promise<T>) => Promise<T>;
  /** One transaction on one store; resolves with fn's value once the transaction has completed, aborts it (if still running) when fn rejects. */
  withStore: <T>(
    spec: IdbSpec,
    storeName: string,
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => Promise<T>,
  ) => Promise<T>;
  request: <T>(req: IDBRequest<T>) => Promise<T>;
  done: (tx: IDBTransaction) => Promise<void>;
}

// ── Read log in the user-data DB (js/sync/reading-log.js, 5단계 계획 작업 2) ──────
// DB "bible-user-data" v1: "reading-log" (key = the entry's JSON text), "meta" (key "db" = the DB id), "uploaded".

export interface ReadingLogApi {
  USER_DATA_DB: IdbSpec;
  /** Puts the well-formed entries in one transaction, each once under its JSON text; rejects when the DB cannot be opened or the commit fails. */
  putMany: (entries: unknown[]) => Promise<void>;
  /** Puts the entry, then takes it out of the old field (syncStoreV2.dropLogEntry). true when both went through; never rejects (LOG_DB_FAIL at "move", once until it succeeds). */
  moveEntry: (entry: ReadingLogEntry) => Promise<boolean>;
  /** One read-write transaction: the DB id (made when missing), the old field's entries the DB lacks put, every entry in merge order. Rejects on failure. */
  snapshot: (legacy: unknown) => Promise<{ id: string; entries: ReadingLogEntry[] }>;
  /** snapshot on the DB `spec` names; only the dev 「드라이브 확인」 passes a scratch DB of USER_DATA_DB's schema. */
  _snapshotIn: (spec: IdbSpec, legacy: unknown) => Promise<{ id: string; entries: ReadingLogEntry[] }>;
  /** Every entry, read-only, in merge order. */
  all: () => Promise<ReadingLogEntry[]>;
  /** The page has indexedDB; false: the cycle and countVisit keep the log in the old field (해석 7). */
  hasIndexedDB: () => boolean;
}

// ── Refresh Token Store (Phase 2h 단계 1) ────────────────────────────────────
// AES-GCM encrypted IndexedDB persistence for OAuth refresh tokens.

export interface RefreshTokenStore {
  /** true when stored; false when a sign-out voided it first. `replacing`: the token this one rotates. */
  saveRefreshToken: (plain: string, opts?: { replacing?: string }) => Promise<boolean>;
  loadRefreshToken: () => Promise<string | null>;
  /** A sign-out; with `failed` (a token Google refused), drop that record only if it is still the stored one. */
  clearRefreshToken: (opts?: { failed?: string }) => Promise<void>;
}

// ── Audio cache LRU sidecar (ADR-016) ────────────────────────────────────────
// IndexedDB-backed metadata for AUDIO_CACHE (sw.js). Cache API does not
// expose access time, so we record byteSize/lastPlayedAt/addedAt here and
// drive LRU eviction from both SW (hard cap on put) and page (soft cap on
// visibilitychange).

export interface AudioCacheEntry {
  url: string;
  byteSize: number;
  addedAt: number;
  // null = received but never played; sorted before any non-null entries
  // when picking eviction candidates (ADR-016 §D).
  lastPlayedAt: number | null;
}

export interface BibleAudioCache {
  recordEntry: (url: string, byteSize: number) => Promise<void>;
  touch: (url: string) => Promise<void>;
  totalSize: () => Promise<number>;
  pickEvictions: (targetCap: number) => Promise<{ urls: string[]; freedBytes: number }>;
  removeEntries: (urls: string[]) => Promise<void>;
  AUDIO_CACHE_NAME: string;
  SOFT_CAP: number;
  HARD_CAP: number;
  _listAll: () => Promise<AudioCacheEntry[]>;
}

// ── Content-hash manifest sync (js/manifest-sync.js, ADR-021) ───────────────

export interface ManifestEntries {
  [path: string]: string;
}

export interface ContentManifest {
  format: number;
  generated_at: string;
  entries: ManifestEntries;
}

export interface ManifestSync {
  // Whether a file 「오프라인 저장」 keeps changed since the last pass (ADR-045 §4).
  // `audioBusy`: true leaves the audio cache for a later pass (ADR-021 §2).
  syncManifests: (audioBusy?: () => boolean) => Promise<boolean>;
  _staleKeys: (current: ContentManifest, previous: ContentManifest | null) => Set<string>;
  _urlToManifestKey: (requestUrl: string) => string | null;
}

// ── Offline save (ADR-045) ───────────────────────────────────────────────────

/** "checking": the switch is on and the saved set is not measured yet. "failed": a server error or a
 *  failed write; the next app open retries. "no-space": the device ran out of room and the switch went off. */
export type OfflineSaveStatus = "off" | "checking" | "saving" | "done" | "offline" | "failed" | "no-space";

export interface OfflineSaveState {
  status: OfflineSaveStatus;
  /** Bytes of the saved set now stored; null until measured. */
  saved: number | null;
  /** Bytes of the whole set; null until the size list is read. */
  total: number | null;
}

export interface OfflineSaveSummary {
  /** Bytes the device stores for the whole set. */
  total: number;
}

export interface OfflineSave {
  isEnabled: () => boolean;
  getState: () => OfflineSaveState;
  subscribe: (fn: (state: OfflineSaveState) => void) => () => void;
  enable: () => void;
  disable: () => Promise<void>;
  resume: () => void;
  forget: () => void;
  summary: () => Promise<OfflineSaveSummary | null>;
  savedBytes: () => Promise<number>;
  _parseSizeList: (data: unknown) => { files: Map<string, number>; summary: OfflineSaveSummary } | null;
  _run: () => Promise<void>;
}

// ── Store v2 ─────────────────────────────────────────────────────────────────

// The marker a signed-in device leaves while it waits for the upload of a picture it picked (설계 reading-grid §6의 7):
// the round, the picture and its time as in rounds[R], and when the marker was left (Date.now()).
export type RoundPickMarker = { R: number; p: string; t: number; at: number };

export interface SyncStoreV2 {
  getDeviceId: () => string;
  loadLocal: () => SyncDoc;
  /** "failed" without writing on a page that may not write the account's data (syncAccounts.writable()). */
  saveLocal: (doc: SyncDoc) => SaveOutcome;
  /** Drops retired settings entries ({ v: null }) older than ageDays; bookmark tombstones are kept. */
  sweepRetiredSettings: (ageDays?: number) => void;
  /** Takes out the reminder group of the account this device synced with before (ADR-109 §2). */
  dropReminderGroup: () => void;
  /** Whether localStorage holding this many characters (keys and values) leaves 64 KiB of Safari's 5 MiB, 2 bytes a character. */
  fitsStorage: (chars: number) => boolean;
  loadBookmarks: () => BookmarkTreeNode[];
  saveBookmarks: (tree: BookmarkTreeNode[]) => SaveOutcome;
  /** This store's entry once saveBookmarks(tree) ran — its key, the characters of key and value, and the keys the save removes when storage is full (none since 2단계). */
  projectedBookmarksEntry: (tree: BookmarkTreeNode[]) => { key: string; chars: number; givesUp: string[] };
  saveSetting: (key: SettingKey, value: unknown) => void;
  saveLastRead: (value: LastReadValue) => void;
  /** 앱 안의 이름과 사진(ADR-094 §3). */
  loadProfile: () => SyncProfile;
  saveProfileEntry: (key: "name" | "photo", value: string | null) => SaveOutcome;
  /** Merges two reading records without lowering any count; undefined when neither side has one. */
  mergeReading: (local: ReadingRecord | undefined, remote: ReadingRecord | undefined) => ReadingRecord | undefined;
  /** Whether two docs hold the same reading record, whatever the key order (the book list compares bare records too). */
  sameReading: (a: { reading?: unknown }, b: { reading?: unknown }) => boolean;
  loadReading: () => ReadingRecord;
  saveReading: (reading: ReadingRecord) => SaveOutcome;
  /** Whether a value is a well-formed read log entry. */
  isLogEntry: (x: unknown) => x is ReadingLogEntry;
  /** Every entry of both sides, an identical entry once, in a settled order. */
  mergeLog: (a: unknown, b: unknown) => ReadingLogEntry[];
  /** A copy of the doc without reading.log, and that field's well-formed entries; the doc given is not changed. */
  splitLog: (doc: SyncDoc) => { doc: SyncDoc; log: ReadingLogEntry[] };
  /** Takes the entry (same JSON) out of the old field and saves; null, writing nothing, when it is not there. */
  dropLogEntry: (entry: ReadingLogEntry) => SaveOutcome | null;
  /** The fields of a progress file's data this build does not know (not counts, partial, cheered, log); [] for data that is no object. */
  unknownReadingFields: (data: unknown) => string[];
  /** The localStorage key of the marker of a pick not yet uploaded (설계 reading-grid §6의 7). */
  PICK_KEY: string;
  /** The marker `{ R, p, t, at }` if one is stored in form. */
  loadPickMarker: () => RoundPickMarker | null;
  /** false when the browser refused it. */
  savePickMarker: (marker: RoundPickMarker) => boolean;
  clearPickMarker: () => void;
  /** Takes rounds[R]'s p, t, c out while they are still the marker's; null when there was nothing to take back. */
  withdrawPick: (marker: unknown) => SaveOutcome | null;
  /** Before the page's first sync cycle: takes back the pick of a marker older than 30 s (or dated after now) and drops it. */
  dropStalePick: (nowMs: number) => void;
  migrateLegacyIfNeeded: () => void;
  /** Moves settings an earlier version kept on the device only into the document at time 0; one the document already holds goes to the device key (ADR-112 §2). */
  adoptDeviceSettings: () => void;
  /** Saves the choices of the ADR-112 settings that only the device keys hold (made under 2.4.x, or refused by a full storage); returns the ones refused again (ADR-112 §2). */
  takeKeyChoices: () => Set<SettingKey>;
  /** Merges two docs; equal times go by the tie rule, which looks at the two copies only. The third argument is unused. */
  mergeDocs: (local: SyncDoc, remote: SyncDoc, deviceId?: string) => SyncDoc;
  /** `local` merged with every source, the same result in any order of `sources`; a folder's expand state is `local`'s alone. */
  mergeAll: (local: SyncDoc, sources: SyncDoc[]) => SyncDoc;
  /** Whether the merge brought in a setting, reading position or bookmark change to tell the user about (the reading record is left out). */
  remoteChanges: (local: SyncDoc, merged: SyncDoc) => boolean;
  /** cyrb53 of `JSON.stringify(value) ?? "null"`, to compare one feature's data on this device. */
  dataHash: (value: unknown) => string;
  /** Whether the stored doc is the one saveLocal last wrote ("bible-sync-doc-hash"); true when there is neither doc nor hash. */
  docHashMatches: () => boolean;
  /** Writes a new device id to "bible-sync-meta" and returns it; a refused write keeps it for the page load. */
  renewDeviceId: () => string;
  validateRemote: (data: unknown) => boolean;
  bookmarkTreeFromFlat: (items: { [id: string]: SyncFlatItem }) => BookmarkTreeNode[];
  /** Writes the merged doc to the keys app.js reads; returns the keys the browser refused (all of them, unwritten, on a page that may not write the account's data). */
  applyToLegacyKeys: (doc: SyncDoc) => string[];
}

// ── Drive files (js/sync/drive-files.js, 2단계 계획 작업 2) ────────────────────

/** A feature with its own Drive file on each device (2단계 계획 해석 7, 10). */
export type FileKind = "bookmarks" | "settings" | "position" | "progress" | "reading-log" | "profile" | "device";

/** A file name read by parseName: `suffix` is "" or what follows the device id ("-2026", "-delta"). */
export interface ParsedName { kind: FileKind; deviceId: string; suffix: string; }

/** The data of a device info file (`device-<기기>.json`, 해석 10). os and browser are a guess from the user agent. */
export interface DeviceInfoData {
  platform: {
    os: "ios" | "android" | "macos" | "windows" | "linux" | "other";
    browser: "safari" | "chrome" | "firefox" | "edge" | "samsung" | "other";
    standalone: boolean;
  };
  /** "YYYY-MM-DD" */
  firstConnected: string;
  appVersion: string;
  deleteRequested?: true;
}

export interface SyncDriveFilesApi {
  KINDS: readonly FileKind[];
  /** The longest photo (a data URL) and other profile text a profile file may hold (ADR-094 §6). */
  PROFILE_PHOTO_MAX: number;
  PROFILE_TEXT_MAX: number;
  /** "" when `window._syncFilePrefix` is "", "dev-" otherwise (unset included). */
  prefix: () => "" | "dev-";
  /** prefix() + "sync.json" */
  legacyName: () => string;
  /** null for a name that is no feature file of this host. */
  parseName: (name: string) => ParsedName | null;
  /** The device id in the name of a device's file of this host, of any kind (a later build's too); else null. */
  ownerOf: (name: string) => string | null;
  /** This host's name of a device's file; `year` gives the read log's yearly file. */
  ownName: (kind: FileKind, deviceId: string, year?: number) => string;
  /** The file body: JSON of { schemaVersion: 1, deviceId, data }. */
  wrap: (deviceId: string, data: unknown) => string;
  /** The data of a parsed body; null when the body is not this file's (schemaVersion, deviceId, the feature's shape). Settings and the reading position come back as a new object with a _u that is no finite number read as 0 and a setting that is no object left out. */
  unwrap: (parsed: ParsedName, body: unknown) => unknown | null;
  /** This device's files but the device info file; the read log has one a year (UTC). */
  /** The read log files from `log` (never doc.reading.log); null: no read log file (5단계 계획 해석 4, 7). */
  ownFiles: (doc: SyncDoc, deviceId: string, log: unknown[] | null) => { name: string; kind: FileKind; data: unknown }[];
  /** A sync doc holding one feature's data, to merge. */
  docFrom: (kind: FileKind, data: unknown) => SyncDoc;
  deviceInfo: (o: { ua: string; standalone: boolean; appVersion: string; firstConnected: string; deleteRequested?: boolean }) => DeviceInfoData;
}

// ── Drive file book (js/sync/drive-book.js, 2단계 계획 작업 4) ──────────────────

/** What this device noted about one of its own files (해석 3, 5, 10). */
export interface OwnFileEntry {
  id: string;
  version: string;
  md5: string;
  /** dataHash of the data last sent with a success. */
  sent?: string;
  /** dataHash of the data being sent, written before the upload. */
  sending?: string;
  deleteRequested?: boolean;
  /** The settings file last sent says 「해 질 때 저녁기도」 is off, so it holds no place (ADR-112 §3). */
  placeOff?: boolean;
  /** Device time (ms) this device last wrote the file; for the device info file. */
  writtenAt?: number;
}

/** A file of another device (or sync.json) read last; `skipped` when its body was not a file of that name (해석 9).
 *  `deleteRequested`: another device's info file read at `md5` asked for its device's files to be deleted (4단계 해석 4). */
export interface OtherFileEntry { name: string; md5: string; skipped?: boolean; deleteRequested?: true; }

/** localStorage "bible-drive-files" (해석 3), plus `loadedGen`, which is not stored. */
export interface FilesBook {
  /** 2 from the 5단계 on; a stored v 1 record reads as 2 with logDbId null (5단계 계획 해석 8). */
  v: 2;
  gen: string;
  /** The account hash (syncAccounts.accountHash). */
  account: string;
  deviceId: string;
  /** "YYYY-MM-DD"; null until set. */
  firstConnected: string | null;
  /** The user-data DB id (reading-log meta "db") the read-log notes were taken against; null: none (해석 6). */
  logDbId: string | null;
  /** By this device's file name. */
  own: { [name: string]: OwnFileEntry };
  /** By Drive file id. */
  others: { [fileId: string]: OtherFileEntry };
  /** By this device's file name: dataHash of the data last merged or sent (해석 1). */
  base: { [name: string]: string };
  /** This device's file names to upload whatever the hashes say. */
  forced: string[];
  /** Drive file ids of the last listing. */
  listed: string[];
  /** The stored record's gen when the book was loaded (null: none); save writes only over that record. Not stored. */
  loadedGen: string | null;
}

// ── Cleanup (js/sync/cleanup.js, 4단계 계획 작업 2) ──────────────────────────────

/** Another device's files, or one sync.json (`deviceId` null), to delete once its content went up in this device's files.
 *  `files` in the order to delete (the device info file last); `kinds`: this device's features to upload first. */
export interface CleanupTarget {
  deviceId: string | null;
  why: "requested" | "aged";
  files: DriveListedFile[];
  kinds: FileKind[];
}

/** `now`: Drive's time read from the listing (null with no file of this host); requested devices first, then the longest
 *  unwritten, MAX_DEVICES at most; every aged sync.json. */
export interface CleanupPicked {
  now: number | null;
  devices: CleanupTarget[];
  legacy: CleanupTarget[];
}

export interface SyncCleanupApi {
  /** 90 days in ms. */
  STALE_MS: number;
  MAX_DEVICES: number;
  /** The latest modifiedTime (ms) of this host's files this build reads: device files of a known kind (suffixed ones
   *  too) and sync.json. Another host's files, unknown names and a kind this build does not know are left out; null with
   *  none that has a readable time. */
  serverNow: (files: DriveListedFile[]) => number | null;
  pick: (o: { files: DriveListedFile[]; others: FilesBook["others"]; deviceId: string }) => CleanupPicked;
  /** Whether a target picked from `first` still stands in the listing taken again just before deleting. */
  stillHolds: (first: DriveListedFile[], second: DriveListedFile[], target: CleanupTarget) => boolean;
  /** The files of a listing that stillHolds compares for `target`: a sync.json by its id, a device's by its owner. */
  ofTarget: (files: DriveListedFile[], target: CleanupTarget) => DriveListedFile[];
}

export interface SyncDriveBookApi {
  /** "bible-drive-files" */
  KEY: string;
  /** The record of this account and device id; an empty book (nothing forced) when missing, damaged or another's. */
  load: (account: string, deviceId: string) => FilesBook;
  /** false on a page that may not write, when the stored record is not the one loaded (its gen), or when storage refuses. */
  save: (book: FilesBook) => boolean;
  /** The same write: "full" when the browser refused it for its storage quota, "failed" for any other refusal. */
  saveOutcome: (book: FilesBook) => SaveOutcome;
}

// ── Sync cycle (js/sync/cycle.js, 2단계 계획 작업 5) ──────────────────────────────

/** What one cycle needs from the state machine. */
export interface CycleDeps {
  token: string;
  /** A receive-only cycle (ADR-079 §1): it downloads and merges, and uploads nothing (the device info file neither). */
  pull: boolean;
  /** The settled account's hash (syncAccounts.accountHash): whose record of the Drive files to read. */
  account: string;
  appVersion: string;
  /** Checked after every await: false when the cycle must stop (sign-out); the cycle then ends with "ended". */
  isLive: (at: string) => boolean;
  /** Checked right before every upload and delete, synchronously: true when the account moved; the cycle ends with "ended". */
  accountMoved: (at: string) => boolean;
  /** Saves the merged doc; anything but "saved" leaves this device as it was (the cycle uploads nothing). */
  apply: (merged: SyncDoc, hadRemoteChanges: boolean, before: SyncDoc["settings"]) => SaveOutcome;
  /**
   * Receive-only cycles only (ADR-081 §2): the page's change-list token. With a token the cycle asks the change list
   * first and ends without listing when nothing changed. It leaves a new token for the next pull only when it ended
   * clean (null otherwise), except that a pull ended by an answer asking to wait (0, 429, a 5xx, a 403 rate limit:
   * transport `asksToWait`) puts the held token back and lists nothing. Without the holder a pull lists every time.
   */
  changes?: ChangesHolder;
}

/**
 * The change list's page token a page keeps for its next receive-only cycle; page memory only (ADR-081 §2). `relist`:
 * the last pull listed, so the next one lists once more even when the change list is empty. `gen`: the generation of the
 * record of the Drive files the token was kept with; another one (or none) stored means the pull lists. `listedAt`: when
 * a pull last listed (Date.now()); ten minutes on, the next pull lists.
 */
export interface ChangesHolder {
  token: string | null;
  relist: boolean;
  gen: string | null;
  listedAt: number | null;
}

/**
 * - done: `hasOthers` — the listing held another device's file of this host (any kind, any suffix; sync.json is not
 *   one); `ownIds` — this device's files after the cycle, any suffix; `legacyIds` — every sync.json of this host listed;
 *   `legacyUnmerged` — a sync.json of this host whose download failed, or whose merge was not saved, this cycle, or any
 *   sync.json listed when the read log could not be put in the user-data DB (5단계 계획 해석 7);
 *   `pending` — this device's files not written over because
 *   they were not confirmed (a failed download, a skipped file; every read-log file of this device, the names noted,
 *   listed and this year's, when the cycle could not read the user-data DB or put the entries received in it) and, when
 *   the merge was not saved, every file that needed an upload; `rerun` — a new device id was made: the next cycle is
 *   needed now.
 * - fail: a failed listing, a 401 anywhere, a failed upload (the first ends the cycle), or `sending` not saved
 *   (`book_full` when the browser refused it for its storage quota, `book_save` for any other refusal).
 * - ended: stopped (sign-out, the account moved); the state machine dispatches nothing.
 */
export type CycleOutcome =
  | { type: "done"; hasOthers: boolean; ownIds: string[]; legacyIds: string[]; legacyUnmerged: boolean; pending: string[]; rerun: boolean }
  | { type: "fail"; reason: "401" | "book_save" | "book_full" | `http_${number}` }
  | { type: "ended" };

export interface SyncCycleApi {
  run: (deps: CycleDeps) => Promise<CycleOutcome>;
  /**
   * 「파일도 삭제」 after a cycle (해석 11의 4-5). Unconfirmed (ok false) unless `done` is done with nothing pending and no
   * rerun. Then, when the listing held another device's file of this host, this device's info file gets
   * `deleteRequested: true`; otherwise, unless a sync.json was not merged (`legacyUnmerged`), every sync.json of this host (`legacyIds`) is deleted, then every file of this
   * device (`ownIds`). ok true: the request written or the files deleted; `reason` says why not ("401" asks the caller for a refreshed token).
   */
  finishDelete: (deps: CycleDeps, done: CycleOutcome) => Promise<{ ok: boolean; reason?: string }>;
  /** A receive-only cycle lists when its last listing is this old (10 minutes), the change list empty or not. */
  PULL_RELIST_MS: number;
  /** The confirming listing after a pull's listing comes from the first pull this long (30 s) after it (ADR-081 §2). */
  RELIST_AFTER_MS: number;
  /** A cleanup target that changed or whose delete failed is not picked again for this long (an hour), in the page. */
  CLEANUP_RETRY_MS: number;
}

// ── Accounts (js/sync/accounts.js, ADR-082) ─────────────────────────────────

// transport.js fetchUserInfo: `sub` and `email` are null when the answer lacks them (or on failure).
/** What state-machine.js hands the profile once an account is settled (ADR-094 §2). */
export interface AccountProfileInfo {
  hash: string;
  email: string | null;
  name: string | null;
  picture: string | null;
  /** The token response's scope (space-separated), null when the response had none (ADR-094 §1). */
  scope: string | null;
}

export interface AppProfileApi {
  onAccountInfo: (info: AccountProfileInfo) => void;
  /** The stored profile changed (a merge): redraw what shows it. */
  refresh: () => void;
  /** Sign-out: forget the account's name and photo on this device (ADR-094 §2). */
  forgetAccount: () => Promise<void>;
}

export interface UserInfoResult {
  ok: boolean;
  status: number;
  email: string | null;
  sub: string | null;
  /** The account's name (only with the `profile` scope) and photo address (may come without it, #1026). Missing in older stubs. */
  name?: string | null;
  picture?: string | null;
}

export interface SyncAccountsApi {
  /** localStorage "bible-sync-account": { hash } of the account this device synced with last (other fields ignored). */
  ACCOUNT_KEY: string;
  /** The first 32 hex digits of the SHA-256 of `sub`; rejects an empty or non-string `sub`. */
  accountHash: (sub: string) => Promise<string>;
  /** The remembered account's hash, null when none (or the value is damaged). */
  rememberedHash: () => string | null;
  /** same: the remembered account, nothing changes. adopted: another (or the first) account — `hash` remembered as
   *  this page's account; the device's data and id stay, and nothing is cleared (the record of the Drive files names its
   *  account). failed: the browser refused to remember it. */
  settle: (hash: string) => "same" | "adopted" | "failed";
  /** The remembered account is the one this page knows. */
  writable: () => boolean;
  /** Whether another tab's localStorage write means this page reloads: the remembered account changed (none → an
   *  account included). */
  reloadsOnStorage: (e: { key: string | null; oldValue: string | null; newValue: string | null }) => boolean;
}

// ── Debug log ────────────────────────────────────────────────────────────────

export type SyncLogKind = "TRANSITION" | "ACTION" | "NETWORK" | "ERROR";

export interface SyncLogEntry {
  kind: SyncLogKind;
  event?: string;
  // Free-form fields tolerated; extras are spread into the entry. Typed as
  // `any` (not `unknown`) so callers and `_format` can interpolate fields
  // into template literals without explicit casts at every site.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

export type SyncLogMaskField = "token" | "email" | "fileId" | "payload" | string;

export interface SyncDebugLog {
  log: (entry: SyncLogEntry) => void;
  mask: (field: SyncLogMaskField, value: unknown) => string | null | undefined;
  dump: () => string;
}

// ── Drive sync facade (drive-sync.js) ────────────────────────────────────────

export interface DriveSyncFacade {
  initDriveSync: () => void;
  signIn: () => void;
  signOut: () => void;
  // 「파일도 삭제」 (2단계 계획 해석 11): true when the delete request was written or this device's files were deleted.
  deleteRemoteFile: () => Promise<boolean | null>;
  // A 「파일도 삭제」 of this device's files that did not finish (failed, or the page closed mid-way) — settings keeps a
  // note until a delete succeeds, the user reconnects or keeps the file.
  isDeletePending: () => boolean;
  clearDeletePending: () => void;
  scheduleUpload: (reason?: string) => void;
  requestSync: () => void;
  // One full sync and its result (state-machine.js syncOnce, 설계 reading-grid §6).
  syncOnce: (timeoutMs?: number) => Promise<boolean>;
  // Returning to the app (app.js visibilitychange): a sync unless one that could upload finished within the last
  // POLL_THROTTLE_MS (15 s), then a receive-only pull now and 4 s and 10 s later (ADR-079 §1).
  pollSync: () => void;
  // The reading position was saved with a new value (storage.js saveReadingPosition): syncs 10 s after the last save,
  // at most once a minute (ADR-079 §1).
  positionSaved: () => void;
  isEnabled: () => boolean;
  isAuthenticated: () => boolean;
  getUserEmail: () => string | null;
  getStatus: () => SyncState;
  // Sync stopped for the rest of the page (state-machine.js isHeld).
  isHeld: () => boolean;
  // Off production only (drive-sync.js): the token the dev host's 「드라이브 확인」 sends (js/app/drive-check.js).
  getAccessToken?: () => string | null;
}

// ── App-level (app.js) domain types ─────────────────────────────────────────
// Shapes consumed by js/app.js. Local-only (not all are part of the Drive
// sync wire format) — see `LastReadValue` for the synced equivalent of
// `ReadingPosition`.

// `STORAGE_KEY = "bible-last-read"`. Distinct from `LastReadValue` (synced
// shape uses `verseSpec?: string`) — here `verse` is a single integer
// populated by the scroll-tracking heuristic. Both shapes are intentional:
// app.js consumes the local form, the sync layer carries the synced form.
// `chapter` may be the literal string "prologue" for books that have one
// (e.g. Sirach prologue) — see ADR-002.
export interface ReadingPosition {
  bookId: string;
  chapter: number | "prologue";
  verse: number | null;
}

// `AUDIO_POS_KEY`. Resume-from-time-offset for the chapter audio player.
export interface AudioPosition {
  bookId: string;
  chapter: number;
  time: number;
}

// `SEARCH_HISTORY_KEY`. Whitespace-normalized strings, LRU-deduped, capped
// at SEARCH_HISTORY_MAX. Local-only (see ADR-014).
export type SearchHistoryList = string[];

// Timestamped recent-search entry (ADR-014 개정 2026-06-07). Stored shape is
// `SearchHistoryEntry[]`; `ts` is the search time (ms) or null for entries
// migrated from the legacy `string[]` format.
export interface SearchHistoryEntry {
  q: string;
  ts: number | null;
}

// Active during a bookmark-list reorder drag (module-state `_dragState`).
export interface DragState {
  id: string;
  ghost: HTMLElement;
  origLi: HTMLElement;
  startY: number;
  origTop: number;
}

// `THEME_KEY`. "system" defers to prefers-color-scheme; light/dark are
// explicit overrides.
export type ThemeMode = "dark" | "light" | "system";

// `BOOK_ORDER_KEY`. Whether deuterocanonical books are shown in their own
// (canonical/Korean Anglican Communion) division or interleaved with the OT
// (vulgate/Catholic ordering).
export type BookOrderKind = "canonical" | "vulgate";

// `bible-launch-palette`: what js/pre-fetch.js colors the launch screen with before the stylesheet loads (ADR-088 §8).
// `starts` is season.js seasonStarts (a null season ends the list); `top` is css/style.css --home-top per season, light
// then dark.
export interface LaunchPalette {
  starts: Array<[string, LiturgicalSeason | null]>;
  top: Partial<Record<LiturgicalSeason, [string, string]>>;
}

// `data/books.json` parse shape. 75 entries; `division` partitions OT/NT/DC, plus
// "liturgical" for the two prayer-book books (`lps` 전례시편 · `cant` 송가 — ADR-039)
// that the reading UI hides (the division tabs list only the three).
// `has_prologue` is true only for sir.
export interface BookEntry {
  id: string;
  name_ko: string;
  short_name_ko: string;
  name_en: string;
  division: "old_testament" | "new_testament" | "deuterocanon" | "liturgical";
  chapter_count: number;
  has_prologue: boolean;
  /** 송가(`cant`)만: 장 번호마다 송가 이름(「6」: 「이사야 셋째 송가」). 데이터 ADR-039 「`books.json` · 송가」, ADR-047 §5. */
  titles?: { [chapter: string]: string };
  /** 송가(`cant`)만: 장 번호마다 라틴어 이름(「12」: 「Magnificat」). 검색의 「바로 가기」가 읽는다(ADR-091 §5). */
  titles_la?: { [chapter: string]: string };
  /** 송가(`cant`)만: 장 번호마다 기도서가 제목 옆에 인쇄한 출처(「12」: 「루가 1:46-55」). 출처가 없는 송가는 키가 없다. 데이터 ADR-039, ADR-047 §6. */
  sources?: { [chapter: string]: string };
  /** 송가(`cant`)만: 목록에 보이는 장의 차례(`[12, 1, 2, …]`). 없거나 어긋나면 번호 차례다(`chapterOrder`, ADR-047 §6). */
  chapter_order?: number[];
}

export type BooksData = ReadonlyArray<BookEntry>;

// ADR-022 §2 — one entry inside a cite's `parallels`. `tradition` is a
// display-only label (e.g. "칠십인역") and is omitted when no label applies.
export interface CiteParallelRef {
  ref: string;
  tradition?: string;
}

// `data/bible/{book_id}-{chapter}.json` parse shape. `verses` is the rendered
// unit; segments hold prose/poetry mix and inter-verse stanza/paragraph cues.
export interface BibleVerseSegment {
  type: "prose" | "poetry";
  text: string;
  paragraph_break?: boolean;
  // ADR-039 — 전례시편·송가(lps·cant)의 계응 구조. 응답 반행(회중이 받는 줄)에만
  // 붙는다. 다른 책에는 없는 필드다(additive — 기존 렌더 경로에 무해).
  response?: boolean;
  // ADR-022 — citation metadata, omitted when absent.
  cite?: string;
  parallels?: CiteParallelRef[];
  tradition?: string;
}

export interface BibleVerseNote {
  id: string;
  anchor: string;
  body: string;
  anchor_occurrence?: number;
}

export interface BibleVerse {
  number: number;
  part?: string;
  range_end?: number;
  alt_ref?: number | null;
  lxx_only?: boolean;
  // 다른 장에서 옮겨 실린 절의 원래 장 번호(ADR-003 — 이사 40 의 41:6-7). 파이프라인이 정수로 낸다(parser.py).
  chapter_ref?: number;
  stanza_break?: boolean;
  // ADR-039 — 전례시편·송가만. `versicle` = 번호 없는 후속 구절(¶, 앞 절의 번호를
  // 물려받는다 → 한 장에 같은 number 가 둘 이상 생긴다), `section` = 부(部) 번호로
  // 그 부의 모든 절에 붙는다(부분 발췌에서도 "(N)" 소제목을 붙일 수 있게).
  versicle?: boolean;
  section?: number;
  text?: string;
  segments?: BibleVerseSegment[];
  notes?: BibleVerseNote[];
}

// One run of a copy citation's verse numbers (verse-spec.js `selectionCitation` → `formatVerseRanges`): whole verses
// `[first, last]`, or one half of a data half verse `[n, n, part]` — `part` is the verse's `part` letter ("a" → 「8ㄱ」).
export type VerseRun = [number, number, string?];

// ADR-027 §2: a chapter-level parallel-passage marker. `range` is a verse-spec
// string (same grammar as `<cite src>`'s verse part: "<ch>", "<ch>:<v>-<v>",
// "<ch>:<v>-<ch>:<v>"). `src` carries one or more parallel sources with optional
// per-source `tradition` labels (CiteParallelRef shape).
export interface ChapterParallel {
  src: CiteParallelRef[];
  range: string;
}

export interface BibleChapter {
  book_id: string;
  book_name_ko: string;
  book_name_en: string;
  chapter: number;
  // 성무일과 송가(`cant`)만 — 인쇄본 제목(「즈가리야 송가 Benedictus Dominus Deus」). 다른 책에는 없다.
  chapter_title?: string;
  // 성무일과 송가(`cant`)만 — 끝에 영광송을 붙이지 않는 송가(창조송가 · 참회송가 · 찬양송가)가
  // `false` 다. 키가 없으면 붙인다(ADR-038 §3 — 영광송은 독서 뷰가 편 끝에 1회).
  gloria?: boolean;
  // 시편(`ps`)만 — 표제(「아들 압살롬에게 쫓길 때에 읊은 다윗의 노래」). 절이 아니다. 표제가 없는 편에는 키가 없다
  // (데이터 ADR-006 v2.5).
  superscription?: string;
  // 전례시편(`lps`)만 — 전례시편 단위(`verses`의 차례)마다 대응하는 시편 단위 번호의 목록과 그 편의 시편 단위 수(데이터 ADR-039 v2.2,
  // 앱 ADR-078 §5). 전례시편에서 읽은 것을 시편의 단위로 바꿔 센다.
  psalm_units?: number[][];
  psalm_unit_count?: number;
  has_dual_numbering?: boolean;
  has_lxx_only?: boolean;
  verses: BibleVerse[];
  parallels?: ChapterParallel[];  // ADR-027: section-level parallel-passage markers
}

export interface BiblePrologue {
  book_id: string;
  book_name_ko: string;
  paragraphs: string[];
}

// ── Route descriptor (js/app/routing.js parsePath, ADR-009) ─────────────────
// What parsePath() reads off the URL — one member per view, discriminated by
// `view`. route() narrows on it; the calendar · lectionary members are what
// their renderers take.

/**
 * /calendar · /calendar/YYYY-MM — `month` 가 null 이면 이번 달. /calendar/list · /calendar/list/YYYY-MM-DD — `date` 가 null 이면 오늘.
 * 값의 검사는 뷰가 한다(잘못된 값은 뷰의 안내 화면).
 */
export type CalendarRoute =
  | { view: "calendar"; mode: "month"; month: string | null }
  | { view: "calendar"; mode: "list"; date: string | null };

/**
 * 화면이 돌려주는 제목. 방문 기록(구글 애널리틱스)의 제목이 문서 제목과 다를 때만 이 형식이다(ADR-041 §8). 세례명 줄과 축성일 화면은 문서 제목이
 * 「전례독서」이고, 방문 기록의 제목은 그날을 소속교회와 세례명 없이 열 때의 제목이다. 둘 다 앱 이름을 붙이기 전의 제목이다.
 */
export interface ViewTitle {
  title: string;
  pageViewTitle: string;
}

/** /lectionary · /lectionary/YYYY-MM-DD — `date` 가 null 이면 오늘. 쿼리의 범위 밖 · 깨진 값은 null(routing.js `positive`). */
export interface LectionaryRoute {
  view: "lectionary";
  date: string | null;
  /** `/lectionary/d/<slug>`의 슬러그(ADR-044 §1): 독서 세트 식별자나 전례일 키를 쉼표로 이은 것. 날짜 주소면 null이다. */
  slug?: string | null;
  /** 보조 주소의 `?from=YYYY-MM-DD`(ADR-044 §1): 그날부터 처음 지키는 날을 연다. 형식이 맞지 않거나 날짜 주소면 null이다. */
  from?: string | null;
  obs: string | null;
  track: 1 | 2 | null;
  set: number | null;
  collect: number | null;
  /**
   * 탭(ADR-060 §1, ADR-068 §1, ADR-071 §1): `?office=morning`은 아침기도, `?office=midday`는 낮기도, `?office=evening`은 저녁기도, `?office=compline`은
   * 밤기도다. 없거나 다른 값이면 감사성찬례(null)다.
   */
  office?: "morning" | "midday" | "evening" | "compline" | null;
  /** 시각으로 고르는 탭(ADR-066 §2): `?office=auto`면 화면이 기기의 시각으로 탭을 고르고 주소를 그 탭의 주소로 고쳐 쓴다. 이때 `office`는 null이다. */
  byTime?: true;
  /**
   * 예식문(ADR-059 §1, ADR-086 §1): 아침기도나 저녁기도 탭, 또는 감사성찬례 탭의 주소에 `rite=1`이 있으면 그 탭이 예식문 전체다. 없으면 독서만이라
   * 칸이 없다. 시각으로 고르는 탭(`byTime`)과 보조 주소(`slug`)에는 없다.
   */
  rite?: true;
  /**
   * 감사성찬례 예식문에서 고른 형식, 양식, 특정문의 번호(ADR-086 §1): `?rite=1&form=2&ep=3`처럼 이름이 키이고 값은 1부터다. 감사성찬례 탭의 예식문
   * 주소에만 있고, 범위는 화면이 본다.
   */
  eucharistPicks?: EucharistPicks;
  /** 요일별 송가(ADR-059 §1, §3): 예식문 주소에 `canticles=1`이 있으면 독서 후 송가가 송가 배정표를 따른다. 예식문 주소에만 있다. */
  canticles?: true;
  /** 예식문의 초대 시편(ADR-059 §3): `?invitatory=N`은 아침기도 시작송가의 칩에서 고른 시편의 차례(1부터)다. 예식문 주소에만 있다. */
  invitatory?: number;
  /** 「또는」이 있는 칸에서 고른 것(ADR-060 §1): `?gospel=2`처럼 칸의 이름이 키이고 값은 고른 차례(1부터)다. 아침기도나 저녁기도 탭의 주소에만 있다. */
  picks?: Partial<Record<OfficeReading["slot"], number>>;
  /**
   * 낮기도와 밤기도에서 고른 것(ADR-071 §3, ADR-068 §3): `?psalm=2&lesson=4&collect=3&prayer=2`처럼 고른 차례(1부터)다. 두 탭의 주소에만 있다.
   * 낮기도는 `psalm`, `lesson`, `prayer`만 읽고, 낮기도의 `collect`(「오늘」의 본기도 대체안)는 `collect` 칸이다.
   */
  ritePicks?: RitePicks;
}

export type Route =
  | { view: "home" }
  | { view: "search"; query: string; page: number; filterBooks: string[]; group: "psalter" | "lectionary" | null; book: string | null }
  | { view: "bookmark-read"; folderId: string | null }
  | { view: "bookmarks" }
  | { view: "settings" }
  | { view: "profile" }
  | { view: "reminders" }
  | { view: "stats" }
  | { view: "churches"; churchId: string | null }
  | CalendarRoute
  | LectionaryRoute
  // 성서 목록. `division: null`은 대표 주소 `/bible`이다(ADR-090 §2)
  | { view: "division"; division: string | null }
  | { view: "chapters"; bookId: string }
  | { view: "prologue"; bookId: string }
  | {
      view: "chapter";
      bookId: string;
      chapter: number;
      highlightQuery: string | null;
      highlightVerse: number | null;
      highlightVerseEnd: number | null;
      highlightVerseSpec: string | null;
      resume: boolean;
      at: number | null;
    };

// ── Liturgical engine (js/app/liturgical-engine.js, ADR-037 §6) ─────────────
// 엔진이 뷰·검색과 함께 쓰는 공유 타입(설계서 §3.2). 엔진 내부 계산용 shape
// (YearAnchors · TransferPass · 인덱스)은 그 파일 안의 @typedef 다.

export type LiturgicalSeason = "advent" | "christmas" | "ordinary" | "lent" | "easter";
export type LiturgicalDayType = "sunday" | "weekday" | "feast" | "fast";
// 일요일 코드는 없다 — 주일은 `type: "sunday"` 다(설계서 §5.1).
export type WeekdayCode = "mon" | "tue" | "wed" | "thu" | "fri" | "sat";
// A/B/C 는 주일 주기(대림 전환), I/II 는 연중 평일 주기(1/1 전환) — 설계서 §4.7.
export type CycleCode = "A" | "B" | "C" | "I" | "II";
// 정식 전례색 넷과 선택 대체색 둘(장미색 · 청색)은 다른 축이다(설계서 R-6.4-color-order).
export type LiturgicalColor = "white" | "red" | "green" | "violet";
export type LiturgicalColorAlt = "rose" | "blue";
// 재일 — 대재일(재의 수요일 · 성 금요일) · 소재일(사순 주간 40일 · 사계재일 · 성탄절기 밖 금요일).
// `fastOf(resolved)` 의 반환이고 `ResolvedDate` 에는 싣지 않는다(설계서 R-6.3-friday-fast).
export type LiturgicalFast = "major" | "minor";
export type LiturgicalRank =
  | "principal" | "privileged_sunday" | "major_feast" | "sunday"
  | "minor_feast" | "commemoration" | "feria" | "regional_festival";
// 여섯 값 — 밀려 옮김과 선택 봉헌을 한 열에 담는다(설계서 R-6.2-destinations).
export type TransferTo =
  | "next_day" | "commemorate_only" | "nearby_sunday"
  | "sunday_0102_0108" | "sunday_1030_1105" | "easter7_sunday";
// `null | 코드 | 코드 배열` 3형 — 원소 하나짜리 배열도 실재한다(설계서 §5.2).
export type CodeField<T extends string> = T | T[] | null;

/** 그날의 절기 위치와 주기. `year` 는 연중 평일이면 I/II, 그 밖은 A/B/C(설계서 §5.1). */
export interface LiturgicalCoord {
  season: LiturgicalSeason;
  week: number | null;
  type: "sunday" | "weekday";
  weekday: WeekdayCode | null;
  year: CycleCode | null;
}

/** temporal-feasts 의 `rule` — 빌드 시 구조화돼 있다(ADR-036 §5). */
export interface LiturgicalRule {
  kind: string;
  days?: number;
  month?: number;
  day?: number;
  nth?: number;
  anchor?: { kind: string; days?: number; month?: number; day?: number };
}

/**
 * 전례일 — 정의 표(sanctoral · temporal-feasts)의 행을 **그대로** 담는다. 표의 행에 엔진이 합성한
 * 값(옮겨 온 날짜 등)은 얹지 않고 `Candidate` 가 싣는다(설계서 §1.3 · §5.5).
 * 격자(`grid:`) · 보호 기간(`guard:`)은 표에 없는 합성 전례일이고 id 접두사로 가린다 — 격자는 엔진이 통째로
 * 만들므로 `name` 처럼 「무엇인가」를 말하는 표지(`properWeekday`)를 단다. 「어디서 왔나」는 여기에도 싣지 않는다.
 */
export interface Observance {
  id: string;
  kind: "sanctoral" | "temporal";
  name: string;
  aliases?: string[] | null;
  // sanctoral
  date?: string | null;
  lunar?: string | null;
  sanctoral_class?: string | null;
  common_names?: string[] | null;
  has_proper?: boolean;
  // temporal
  coord_name?: string | null;
  season?: LiturgicalSeason | null;
  week?: number | null;
  type?: LiturgicalDayType | null;
  rule?: LiturgicalRule | null;
  note?: string | null;
  // 사계재 4행에만 `true`, 다른 행은 null 이거나 키가 없다 — `=== true` 로 읽는다(설계서 §5.2).
  penitential?: boolean | null;
  // 분류(ADR-036 §6 · §8)
  rank: LiturgicalRank | null;
  precedence: number | null;
  priority_group?: "A" | "B" | "C" | null;
  transferable?: boolean;
  transfer_to?: TransferTo | null;
  outranks_sunday?: boolean;
  // 고유 독서가 기본 독서가 아니라 대체 독서인 축일(2.11 병자를 위한 기도일 — ADR-038 §3). 월별 축일 표에만 있다.
  alternate_readings?: boolean;
  color: LiturgicalColor | null;
  // `null | 스칼라 | 배열` 3형(ADR-036 §4 · 설계서 §5.2) — 대림 3주일은 ["rose", "blue"] 둘 다 허용한다.
  color_alt?: CodeField<LiturgicalColorAlt>;
  /**
   * 고유명 평일(성주간 월~수 · 재의 수요일 후 목~토)의 격자 전례일에만 `true` — 그 밖에는 키가 없다. 절기 위치가
   * `(lent, null, weekday)` 로 같은 날 가운데 이름이 그날의 고유 이름인 여섯 날의 표지라, 뷰가 절기 위치의 뜻을
   * 따로 들고 있지 않고 이것을 읽는다(설계서 §5.5). 정의 표의 행에는 없다 — 엔진이 격자를 합성하며 단다.
   */
  properWeekday?: true;
}

/**
 * 후보의 상태 — 여섯 값을 PR 2 가 전부 선언한다. PR 2 는 `proper` 만 내고 나머지는
 * B1(PR 3)이 만든다 — 닫힌 union 을 넷으로 두면 PR 3 의 정상 값이 타입 오류가 된다(설계서 §5.5).
 */
export type CandidateStatus =
  | "proper" | "transferred_in" | "transferred_out"
  | "optional" | "commemorated" | "omitted";

/** 전례일을 감싸는 래퍼 — 「어디서 왔나」·「왜 왔나」를 싣는다(설계서 §5.5). */
export interface Candidate {
  observance: Observance;
  status: CandidateStatus;
  /** 원래 날짜 "YYYY-MM-DD" — transferred_in · optional 에만. */
  from?: string;
  /** 도착 날짜 "YYYY-MM-DD" — transferred_out 에만. */
  to?: string;
  /** 밀어낸 것의 id — 충돌로 밀린 후보에만. 활성화된 선택 봉헌에는 없다(택한 것). */
  displacedBy?: string;
  /**
   * 저녁 전례(부활밤 — 성 토요일 저녁)에만 `true`. 그날의 대표 · 색 · 재분류에 참여하지
   * 않고 후보 목록 맨 끝에 온다 — 설계서 R-6.1-evening(미결20 닫힘, 사용자 결정 2026-10-15). `status` 는 `proper`.
   */
  evening?: true;
}

/** `periods.json` 의 겹침 표시 행(배너용 — 우선순위 비교에 참여하지 않는다). */
export interface LiturgicalPeriod {
  id: string;
  from: string;
  to: string;
  name: string;
  note?: string | null;
}

/**
 * `resolveDate` 의 반환. `official` 은 엔진이 정한 지정 전례일 — 뷰의 초기 선택이고, 후보는 전부
 * `candidates` 에 남는다(설계서 §5.5). 색 필드 셋(2026-10-10 사용자 결정 — 설계서 R-6.4-color-order ·
 * R-6.4-ember-color): `color` 는 그날의 대표색 하나, `colors` 는 병기 목록(책자의 [자/백] — 사계재 날
 * 축일이 이기면 둘, 그 밖은 `[color]`), `colorAlt` 는 선택 대체색(장미색 · 청색) 전용이고 데이터
 * `color_alt` 와 같은 3형이다(대림 3주일은 둘 다 — ["rose", "blue"]).
 */
export interface ResolvedDate {
  date: string;
  coord: LiturgicalCoord;
  candidates: Candidate[];
  official: Candidate | null;
  periods: LiturgicalPeriod[];
  color: LiturgicalColor | null;
  colorAlt: CodeField<LiturgicalColorAlt>;
  colors: LiturgicalColor[];
}

/** 독서 슬롯 — 위치가 아니라 `slot` 이름으로 읽는다(ADR-037 §1 「슬롯 배정」). */
export interface ReadingSlot {
  slot: "first" | "psalm" | "second" | "gospel";
  bookId: string;
  refs: Array<{ chapter: number; verseSpec: string }>;
  label: string;
  canticle?: string;
  scripture_ref?: string;
}

/**
 * 반절(상 `a` · 하 `b`) 하나의 경계 — 데이터 `lectionary/half-verses.json`(사용자 결정 2026-10-22, 원료는 데이터
 * 저장소 `liturgical/half-verses.md`). `line`은 그 절이 그려진 줄(1부터 — views.js appendVerses 의 줄)이다. `text`가
 * 있으면 그 줄 안의 경계 문구다 — 상은 문구까지(포함), 하는 문구부터. 없으면 줄 경계다 — 상은 그 줄까지, 하는 그
 * 줄부터. `whole`이면 나누지 않는다(로마 3:22하).
 */
export interface HalfVerse {
  bookId: string;
  chapter: number;
  verse: number;
  half: "a" | "b";
  line?: number;
  text?: string | null;
  whole?: boolean;
}

/**
 * 그날 축성되거나 축복된 교회 하나 — 데이터 `lectionary/local-observances.json`의 `parishes[]`(원료는 데이터 저장소
 * `liturgical/calendar/parishes.md`). `name`은 표의 이름 그대로다(북한에 있던 성당은 「북.」으로 시작한다).
 */
export interface ParishDedication {
  name: string;
  kind: "consecration" | "blessing";
  /** 교회 식별자(무작위 6자, ADR-041 §6). 소속교회의 축성일을 찾는다. 업데이트 전의 표라 없으면 null이다. */
  church_id: string | null;
  /** 축성일 전례일의 분류. 본당 표 `dedication`의 값 그대로이고(축성은 주요축일 C, 축복은 기념일), 없으면 null이다. */
  rank: LiturgicalRank | null;
  precedence: number | null;
  priority_group: "A" | "B" | "C" | null;
  color: LiturgicalColor | null;
  /** 독서와 본기도의 공통 분류(`commons.json`의 키, 「dedication」). */
  common: string | null;
  transferable: boolean;
  transfer_to: TransferTo | null;
}

/**
 * 설립일. 데이터 `lectionary/local-observances.json`의 `province`(관구)와 `dioceses`(교구)에서 온다. 원료는 데이터 저장소
 * `liturgical/calendar/dioceses.md`다. 관구 설립일은 모든 사용자에게, 교구 설립일은 소속교회가 그 교구에 속한 사람에게 그날의 본기도 뒤에
 * 설립일 본기도를 잇는다(ADR-041 §6). `collect`는 설립일 공통 본기도(`commons.json`의 `anniversary`)에 이름을 넣고 「교구(관구)」를
 * 종류에 맞게 고른 것이다.
 */
export interface Founding {
  level: "province" | "diocese";
  /** 관구는 「대한성공회」, 교구는 「서울」처럼 「교구」를 뗀 이름이다. */
  name: string;
  /** 표시 이름. 관구는 「관구」, 교구는 「서울교구」다(이름 줄과 본기도가 함께 쓴다). */
  label: string;
  /** 「MM.DD」 */
  date: string;
  year: number | null;
  collect: CollectOption | null;
}

/**
 * `findReadings` 의 그룹 — 세트 하나가 그룹 하나. 고유는 본문 레코드에서, 성인 공통은
 * `commons.json` 에서 만든다(`common` 이 분류 키, id `common:<class>-s<set>`) — 설계서 §5.6.
 */
export interface ReadingGroup {
  id: string;
  title: string;
  reading_track: 1 | 2 | null;
  set_no: number;
  set_total: number;
  set_note: string | null;
  readings: ReadingSlot[];
  common: string | null;
}

// ── Daily Office engine (js/app/office-engine.js, ADR-056) ───────────────────

/**
 * 성무일과 표의 한 칸(데이터 `lectionary/office-readings.json`의 `readings[]`, ADR-042 §3). `refs[].optional`은 생략할 수 있는 절(「8-13」)이나
 * 생략할 수 있는 시편 한 편(「all」)이고, `or`는 「또는」 뒤의 칸, `partial`은 인쇄된 「중」(절의 일부, 경계는 정하지 않았다)이다.
 */
export interface OfficeReading {
  slot: "psalm" | "first" | "second" | "gospel";
  bookId: string;
  label: string;
  refs: Array<{ chapter: number; verseSpec: string; optional?: string }>;
  or?: Array<{ bookId: string; label: string; refs: Array<{ chapter: number; verseSpec: string; optional?: string }> }>;
  partial?: true;
}

/** 기도에 쓴 표의 줄. `cycle`이 null이면 두 해에 같이 쓰는 줄이고(주요축일, 전일과 전야 등), `eve`는 전일이나 전야의 줄이다. */
export interface OfficeRowInfo {
  id: string;
  title: string;
  name: string | null;
  cycle: 1 | 2 | null;
  eve: boolean;
}

/** 아침기도나 저녁기도 하나. 표에 그날의 줄이 없으면 `row`가 null이고 `readings`가 비어 있다. */
export interface OfficePrayer {
  row: OfficeRowInfo | null;
  readings: OfficeReading[];
}

/** `findOffice`의 반환. `cycle`은 그날의 성무일과의 해(ADR-056 §1)다. */
export interface OfficeDay {
  date: string;
  cycle: 1 | 2;
  morning: OfficePrayer;
  evening: OfficePrayer;
}

/**
 * 예식문 데이터(`lectionary/daily-office.json`, 기도서 148-191쪽)의 인쇄된 단락 하나. 안내(`rubric`)는 이은 문단 `text`를, 기도와 시(`text`)와
 * 절로 인쇄된 송가의 절(`verse`)은 인쇄된 행 `lines`를 쓴다. `mark`는 인쇄된 기호(○ 인도자, ⦿와 ● 회중)이고, `continues`는 앞 단락과 같은
 * 사람이 잇는 다음 연이다. `blank_before`는 앞 단락(기도, 응답, 선택지)과 인쇄된 빈 줄로 갈린 단락이고, 예식의 다음 부분이 시작하는 곳이다.
 */
export interface RiteLine {
  type: "text" | "rubric" | "verse";
  role?: "leader" | "people";
  mark?: string;
  lines?: string[];
  text?: string;
  continues?: boolean;
  blank_before?: boolean;
  n?: number;
}

/**
 * 예식문에 인쇄된 시편이나 송가. `ref`가 있으면 본문을 전례시편(`lps`)이나 성무일과 송가(`cant`)에서 읽고, 없으면 `body`에 본문이 있다(부활송가,
 * 「은혜로운 빛이여」). `n`은 고르는 번호이거나 몇째 독서 뒤인지이고, `when`은 쓰는 기간, `replaces`는 그 기간에 대신하는 번호다.
 */
export interface RiteSong {
  type: "psalm" | "canticle";
  n?: number;
  title: string;
  ref?: { bookId: string; chapter: number; verseSpec?: string };
  source?: string;
  body?: RiteLine[];
  when?: { from: string; to: string };
  replaces?: number[];
}

/** 밤기도에 인쇄된 고르는 것 하나(성서소구 하나, 본기도 하나). `n`은 인쇄된 번호이고 `items`는 그 글이다(ADR-068 §3). */
export interface RiteOption {
  type: "option";
  n: number;
  items: RiteLine[];
}

/** 예식문의 소제목 하나. `fill`은 그날의 것을 넣는 자리다(ADR-059 §3). */
export interface RiteSection {
  title: string;
  fill?: "psalms" | "readings" | "canticles" | "collect";
  items: Array<RiteLine | RiteSong | RiteOption>;
}

/** 예식 하나(아침기도, 저녁기도 등). */
export interface RiteOffice {
  id: string;
  title: string;
  intro?: RiteLine[];
  sections: RiteSection[];
  /** 성무일과 송가 예식(`id: "canticles"`, 182-191쪽)만: 송가 배정표와 절기 줄을 쓰는 기간(data#97, ADR-059 §3). 이 예식의 `sections`는 송가 항목이다. */
  schedule?: RiteScheduleRow[];
  schedule_seasons?: Partial<Record<RiteScheduleSeason, { from: string; to: string }>>;
}

/** 송가 배정표의 줄을 고르는 값. 요일이나 「대축일, 주의 축일」(ADR-059 §3). */
export type RiteScheduleKey = "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "feast";
/** 절기 줄. 데이터의 `schedule_seasons`가 기간을 적는다. */
export type RiteScheduleSeason = "advent" | "lent" | "easter";
/** 배정표 한 칸: 몇째 독서 뒤(`after`)에 어느 송가(`cant`의 장)인가. */
export interface RiteScheduleEntry {
  after: number;
  title: string;
  chapter: number;
}
/** 송가 배정표 한 줄. 예식마다 통상(`default`)과 절기의 칸이 있다. */
export interface RiteScheduleRow {
  n: number;
  key: RiteScheduleKey;
  day: string;
  page: number;
  offices: Partial<Record<"morning" | "evening", Partial<Record<"default" | RiteScheduleSeason, RiteScheduleEntry[]>>>>;
}

/**
 * 그날의 것으로 채운 예식문의 한 조각(`buildRite`, ADR-059 §3). 화면이 차례대로 그린다.
 * - `section`: 소제목.
 * - `rubric`: 안내. `line`: 인쇄된 기도나 시의 단락(`gap`은 앞에 빈 줄이 인쇄된 단락, `gloria`는 끝 송영의 첫 줄로
 *   시작하는 단락). `title`: 시편이나 송가의 이름.
 * - `song`: 전례시편이나 성무일과 송가에서 읽는 본문. `verses`: 절로 인쇄된 송가의 본문.
 * - `choice`: 고르는 시편이나 송가의 제목 칩. `selected`는 고른 것의 차례(0부터)이고 뒤에 고른 것의 조각이 온다. `refs`는 칩마다 본문을 읽는
 *   자리(인쇄된 글뿐이면 null)이고, 화면이 고르지 않은 것도 미리 받는다.
 * - `psalms`: 그날의 시편 칸. `gloria`는 시편 한 편이 끝날 때마다 싣는 인쇄된 송영(기호, 말하는 사람, 행).
 * - `reading`: 몇째 독서인지와 그 칸. `announce`는 독서를 알리는 인쇄된 틀.
 * - `collect`: 오늘의 본기도가 들어갈 자리. `rubric`은 그 자리의 안내를 화면의 글(경어체, `RITE_RUBRIC_TEXT`)로 바꾼 것이다(그날의 본기도를 찾지
 *   못했을 때 보인다).
 * - `numbers`: 밤기도와 낮기도 본기도 묶음의 번호 단추(`buildFixedRite`, ADR-068 §3, ADR-071 §3). 인쇄된 기도 `count`개 가운데 `selected`(0부터)를
 *   고르고, 뒤에 고른 기도가 온다. `rubric`은 번호 단추를 놓는 안내 줄의 화면의 글이다. `today`면 인쇄된 기도 뒤에 「오늘」 단추가 하나 더 있고,
 *   그것을 고르면(`selected === count`) 뒤에 오늘의 본기도 자리(`collect`)가 온다.
 * `section`의 `source`는 소제목 줄에 적는 인쇄된 출처(밤기도의 시므온송가)이고, `choice`와 `numbers`의 `param`은 고른 것을 적는 주소의 값,
 * `name`은 스크린 리더에 들리는 묶음의 이름이다.
 *
 * 감사성찬례 예식문(`buildEucharistRite`, ADR-086)이 더하는 것:
 * - `part`: 붉은 큰 제목(개회예식, 말씀의 전례, 성찬의 전례, 파송예식). 화면이 그 부를 접고 펼치는 단추를 둔다.
 * - `choice`의 `param`이 감사성찬례의 이름(`EucharistPickParam`)이면, `values`는 칩마다 주소에 적는 값이다(없으면 차례 + 1). 2형식의 「하지 않음」은
 *   0, 성찬기도 칩은 양식 번호(1, 2, 3, 4, 5)다. `initial`은 그날의 처음 값인 칩의 차례(0부터)이고, 그 칩을 고르면 주소에 적지 않는다.
 * - `eureading`: 그날의 독서 칸(`slot`) 하나. 1독서와 2독서는 `n`이 알리는 말의 번호이고 `announce`가 인쇄된 틀(「1독서는 (   )의 말씀입니다.」,
 *   2형식은 「1(2)독서는 …」)이다. 복음은 `n`이 0, `announce`가 null이고, 알리는 † 줄은 앞의 `line`에 복음사가를 넣어 이미 실었다(`evangelist`).
 * - `eupsalm`: 그날의 시편 칸. `gloria`가 false면 끝에 영광송을 싣지 않는다(성 목요일과 성 금요일, 120쪽).
 * - `line`의 `role`에 `celebrant`(† 집전자). `qa`는 세례언약 갱신(부활밤 142-143쪽)의 문답이고, 화면이 줄 앞에 「문)」, 「답)」을 붙인다.
 * - `choice`의 `labels`: 칩마다 스크린 리더에 들리는 이름. 칩의 글자가 번호뿐인 부활밤 구약 독서(「1」 → 「1) 천지창조」)에 둔다.
 * - `choice`의 `slots`: 칩마다 본문을 읽는 독서 칸(부활밤 구약 독서). 화면이 고르지 않은 독서의 장도 미리 받는다. 독서 하나가 여러 장에 걸쳐
 *   장 하나뿐인 `refs`에 담지 못해 따로 둔다.
 * - `eulesson`: 그날의 독서 칸에 없는 독서(부활밤 구약 독서, 성지 축복의 복음). `reading`이 본문을 읽을 장절이고 `label`이 인쇄된 출처다. 부활밤의
 *   제목과 출처는 앞의 `section`(`source`)이 소제목 줄에 적는다. 성지 축복의 복음은 장절을 적지 않는다.
 * - `verses`: 특별절기 예식에 절로 인쇄된 시편과 송가(시므온송가, 시편 69, 22, 책망가).
 */
export type RiteBlock =
  | { kind: "section"; title: string; source?: string | null }
  | { kind: "part"; title: string }
  | { kind: "rubric"; text: string }
  | {
    kind: "line"; role: "celebrant" | "leader" | "people" | null; mark: string | null; lines: string[]; continues: boolean; gap: boolean; gloria: boolean;
    qa?: "문" | "답";
  }
  | { kind: "title"; text: string; source: string | null }
  | { kind: "song"; ref: { bookId: string; chapter: number; verseSpec: string }; label: string }
  | { kind: "verses"; verses: Array<{ n: number; lines: string[] }> }
  | {
    kind: "choice"; param: RitePickParam | EucharistPickParam; name: string; titles: string[]; selected: number;
    refs: Array<{ bookId: string; chapter: number; verseSpec: string } | null>; values?: number[]; initial?: number; labels?: string[];
    slots?: ReadingSlot[];
  }
  | { kind: "psalms"; reading: OfficeReading; gloria: { role: "leader" | "people" | null; mark: string | null; lines: string[] } | null }
  | { kind: "reading"; n: number; reading: OfficeReading; announce: string | null }
  | { kind: "collect"; rubric: string | null }
  | { kind: "numbers"; param: "collect" | "prayer"; name: string; count: number; selected: number; rubric: string | null; today: boolean }
  | { kind: "eureading"; n: number; slot: "first" | "second" | "gospel"; announce: string | null; evangelist?: string }
  | { kind: "eupsalm"; gloria?: false }
  | { kind: "eulesson"; n: number; reading: ReadingSlot };

/** 예식문에서 고른 것을 적는 주소의 값. 아침기도의 초대 시편, 밤기도의 넷, 낮기도의 셋(psalm, lesson, prayer)이다(ADR-059 §3, ADR-068 §3, ADR-071 §3). */
export type RitePickParam = "invitatory" | "psalm" | "lesson" | "collect" | "prayer";
/** 밤기도와 낮기도에서 고른 것(주소의 값처럼 1부터). 없거나 범위 밖이면 첫째다(ADR-068 §3, ADR-071 §3). */
export type RitePicks = Partial<Record<"psalm" | "lesson" | "collect" | "prayer", number>>;

/** 본기도 하나 — 같은 전례일의 자유선택 대체안이 `collect_no` 로 갈린다. 송영은 코드만(ADR-036 §3). */
export interface CollectOption {
  id: number | string;
  title: string;
  collect_no: number;
  collect_total: number;
  text: string;
  ending: "A" | "B" | "C" | null;
  common: string | null;
  /** 공통 본기도만 — `{name}` 자리표시가 남은 원문과 넣은 이름들. 같은 유형의 성인이 한 날에 둘 이상이면 뷰가 이름을 모아 다시
   * 채운다(`joinNames` · `fillCommonName`, 사용자 결정 2026-11-03). */
  template?: string;
  names?: string[];
}

/** `findCollects` 의 원소 — 전례일별로 키잉한다(순서는 `candidates` 순, 설계서 §5.6). */
export interface CandidateCollects {
  candidate: Candidate;
  collects: CollectOption[];
}

// ── App helpers facade (js/app/helpers.js) ──────────────────────────────────
// Phase 1 of the app.js modularization (ADR-018). Common DOM helpers shared
// by all app/* modules.

/** 소속교회 목록의 교구 하나(ADR-041 §6) — 교회는 이름의 사전순이다. `id`는 본당 표의 `church_id`다. */
export interface ParishGroup {
  diocese: string;
  churches: { id: string; name: string }[];
}

/** 배포한 빌드의 식별자(ADR-052, ADR-063) — version.json 사본의 `app_commit`, 데이터 커밋(`/data/data-version.json`의 `commit`, 옛 빌드는 `data_commit`), 데이터 버전(`data-version.json`의 `version`, 그 커밋의 한국 시간 날짜). 저장소의 version.json에는 없어 빈 문자열이다. */
export interface AppBuild {
  app: string;
  data: string;
  dataVersion?: string;
  /** 앱 빌드 번호(ADR-070 §1). 없거나 양의 정수가 아니면 0. */
  build: number;
  /** 데이터 빌드 번호(ADR-070 §3). 없거나 양의 정수가 아니면 0. */
  dataBuild: number;
}

/** `ICON_PATHS`의 이름(Phosphor 아이콘, ADR-108). */
export type IconName = "bell" | "bellSlash" | "alarm" | "house" | "houseFill" | "bookOpen" | "bookOpenFill" | "calendarBlank" | "calendarBlankFill" | "calendarDots" | "notepad" | "notepadFill" | "magnifyingGlass" | "magnifyingGlassFill" | "magnifyingGlassPlus" | "magnifyingGlassMinus" | "cornersIn" | "caretLeft" | "caretRight" | "caretUp" | "listBullets" | "playFill" | "pauseFill" | "skipBackFill" | "skipForwardFill" | "timer" | "headphones" | "funnel" | "book" | "clockCounterClockwise" | "bookmarks" | "bookmarkSimple" | "bookmarkSimpleFill" | "folder" | "folderOpen" | "folderPlus" | "bookOpenText" | "list" | "dotsThree" | "dotsSixVerticalBold" | "check" | "checkBold" | "checkCircle" | "listChecks" | "uploadSimple" | "downloadSimple" | "share" | "trash" | "x" | "copy" | "notePencil" | "user" | "chartBar" | "gear" | "pencilSimple" | "camera" | "image" | "info" | "arrowClockwise" | "mapPin" | "phone" | "globe" | "mapTrifold";

export interface AppHelpers {
  /** 「북.」으로 시작하는 성당(북한에 있던 성당)인가 — 축성일 줄과 소속교회 목록에서 뺀다(ADR-038 §3, ADR-041 §6). */
  isFormerNorthChurch: (name: string) => boolean;
  churchName: (name: string) => string;
  /** 본당 표(`local-observances.json`)로 소속교회 목록을 만든다. 북한에 있던 성당, 교구나 식별자가 없는 줄은 뺀다(ADR-041 §6). */
  parishGroups: (table: any) => ParishGroup[];
  /** 설정 맨 아래 버전 줄의 글과 링크 — dev와 운영 모두 앱과 데이터의 빌드 번호를 보이고, 링크만 다르다(ADR-063 §1, ADR-070 §4). */
  versionFooter: (version: string | null | undefined, build: AppBuild | null | undefined, hostname: string) => { label: string; lines: string[]; href: string };
  isDevHost: (hostname: string) => boolean;
  /** 그 빌드의 릴리스 노트 주소 — dev 호스트에 앱 빌드 번호가 있으면 pre-release(`X.Y.Z.N`), 아니면 그 버전의 Release(ADR-063 §1, ADR-070 §4). */
  releaseUrl: (version: string | null | undefined, build: unknown, hostname: string) => string;
  /** 빌드 식별자 — `build`가 양의 정수면 「2.3.12.3」, 아니면 버전만(ADR-070 §1). */
  versionLabel: (version: string, build: unknown) => string;
  /** 화면에 보이는 앱 버전 — dev 호스트는 빌드 식별자, 운영은 버전만(ADR-070 §4). */
  shownVersion: (version: string, build: unknown, hostname: string) => string;
  _$: (id: string) => HTMLElement;
  chUnit: (bookId: string) => string;
  /** 단위를 이름으로 쓰는 자리의 낱말 — 「장」, 「편」, 송가는 「송가」(ADR-047 §3). */
  chUnitNoun: (bookId: string) => string;
  /** 송가 이름(books.json `titles`). 다른 책이거나 이름이 없으면 null(ADR-047 §5). */
  chapterTitle: (book: { titles?: { [chapter: string]: string } } | null | undefined, chapter: number | string | null | undefined) => string | null;
  chapterSource: (book: { sources?: { [chapter: string]: string } } | null | undefined, chapter: number | string | null | undefined) => string | null;
  /** 장 하나의 이름 — 「요한의 복음서 3장」, 송가는 「이사야 셋째 송가」(ADR-047 §1). */
  chapterLabel: (book: { id: string; name_ko: string; titles?: { [chapter: string]: string } }, chapter: number | string, bookName?: string) => string;
  /** 절 범위의 위치 — 「요한의 복음서 3:16」, 송가는 「이사야 셋째 송가 1-3」(ADR-047 §1). */
  verseRefLabel: (book: { titles?: { [chapter: string]: string } } | null | undefined, chapter: number | string, spec: string, bookName: string) => string;
  /** 끝 글자에 받침이 있는가 — 조사를 고를 때 쓴다. */
  hasBatchim: (word: string) => boolean;
  /** 없는 장의 안내 — 「성무일과 송가에는 14번 송가가 없습니다」(ADR-047 §3). */
  missingChapterText: (bookId: string, bookName: string, chapter: number) => string;
  el: <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    attrs?: Record<string, any> | null,
    ...children: Array<Node | string | null | undefined>
  ) => HTMLElementTagNameMap[K];
  clearNode: (node: Node) => void;
  /** 캘린더의 목록이나 월간 표가 #app에 있는 동안 `<html>`에 붙는 클래스(pitfalls §47). `clearNode`가 #app을 비우며 뗀다. */
  CAL_SCROLL_CLASS: string;
  /** 운문 줄 머리 따옴표의 걸침 클래스(ADR-006) — 따옴표가 아니면 "". */
  hangingQuoteClass: (ch: string | undefined) => string;
  quoteRuns: (text: string) => Array<[number, number]>;
  quoteRunPlan: (pieces: ReadonlyArray<string | null>) => Array<[number, number, number, number]>;
  wrapQuoteRuns: (root: ParentNode, lines?: string) => void;
  missingQuotes: (text: string) => { open: string; close: string };
  fillMissingQuotes: (groups: ReadonlyArray<ReadonlyArray<Element>>) => void;
  /** Strength of a gap between lines (「hemistich-break」 0, 「paragraph-break」 1, 「stanza-break」 2), -1 for anything else. */
  breakRank: (n: Element | null) => number;
  breakBefore: (line: HTMLElement) => void;
  verseRuns: (picks: ReadonlyArray<{ chapter: number; verses: ReadonlyArray<BibleVerse>; verse: BibleVerse }>) => number[][];
  holdStart: (text: string) => number;
  holdResponsoryMarks: (root: ParentNode) => void;
  setInert: (on: boolean, selectors: string) => void;
  trapFocus: (container: HTMLElement) => () => void;
  dragReleaseAction: (h: number, vh: number, minH?: number) => "close" | "snap-min" | "stay";
  emptyState: (opts: {
    icon: Node | null;
    title: string;
    subtitle: string;
    tag?: keyof HTMLElementTagNameMap;
    role?: string;
  }) => HTMLElement;
  /** 아이콘 하나(`ICON_PATHS`의 경로)를 인라인 SVG로 그린다. 256칸, `currentColor`로 채움, 크기는 CSS가 rem으로 정한다(ADR-108). */
  icon: (d: string, className?: string) => SVGSVGElement;
  /** 헤더 아이콘의 SVG — path `d` 만 받는다(`icon`에 `title-back-icon` 클래스). 단추 · 링크와 그 동작은 호출 쪽 몫. */
  headerIcon: (d: string) => SVGSVGElement;
  /** 앱의 아이콘 경로 — Phosphor 2.1.1, 글리프마다 하나. `Fill`로 끝나는 이름은 채운 모양, `Bold`로 끝나는 이름은 굵은 모양이다(ADR-108). */
  ICON_PATHS: Readonly<Record<IconName, string>>;
  /** 헤더 아이콘의 역할마다 그리는 글리프(`ICON_PATHS`의 항목. `back` 왼쪽 꺾쇠 · `home` 집 · `viewMonth` 점 찍힌 달력 · `viewList` 점과 줄 · `stepPrev` `stepNext` 날짜 이동 줄과 날짜 고르기 판의 ‹ › · `chapterPrev` `chapterNext` 플레이어 시트의 앞 장과 다음 장 · `timer` 플레이어의 타이머(초시계) · `headphones` 큰 화면 제목 줄의 플레이어 단추). 같은 역할의 단추는 모두 이것을 `headerIcon` 에 넘긴다. */
  HEADER_ICON_PATHS: Readonly<{ back: string; home: string; viewMonth: string; viewList: string; stepPrev: string; stepNext: string; chapterPrev: string; chapterNext: string; timer: string; headphones: string }>;
  isModifiedClick: (e: Event) => boolean;
  /** 위쪽 내용이 바뀌어도 브라우저가 보던 내용을 그 자리에 두는가(스크롤 고정 — Chrome · Edge · Firefox, Safari 27+). */
  SCROLL_ANCHORING: boolean;
  /** 같은 화면을 다시 그리는 링크(`data-focus-key`)를 누른 자리 — 라우터가 이동 직전에 잰다(routing.js). 키가 없으면 null. */
  focusSpotOf: (a: Element, e: Event, root: Element | null) => FocusSpot | null;
  /**
   * 새 화면이 커밋된 뒤 같은 키(없으면 `fallback`)의 컨트롤에 포커스를 둔다 — 누른 때의 화면 위치로. 찾은 컨트롤 또는 null.
   * 포커스가 body 일 때만 — 다시 그리는 사이 독자가 다른 데(머리 검색 · 팝오버 · 탭 바)로 옮겼으면 아무것도 하지 않는다.
   */
  restoreFocusSpot: (spot: FocusSpot | null, root: Element | null) => HTMLElement | null;
  /** 탭 줄의 밑줄이 지금 그려진 자리. `under`를 주면 그 탭 아래에서 쉴 자리. 고른 탭이 없거나 줄이 보이지 않으면 null(ADR-024 §1). */
  tabUnderlineSpot: (row: ParentNode | null | undefined, under?: Element | null) => TabUnderlineSpot | null;
  /**
   * 고른 탭의 밑줄을 `from`에서 제자리로 미끄러뜨린다. 같은 탭이거나 움직임 줄이기 설정이면 움직이지 않는다(ADR-024 §1). `opening`은 시각으로 고른
   * 전례독서를 열 때의 느린 움직임이다(ADR-066 §4). 움직임을 돌려주고, 움직이지 않으면 null.
   */
  slideTabUnderline: (tab: Element | null | undefined, from: TabUnderlineSpot | null, opening?: boolean) => Animation | null;
  /**
   * 탭이 줄의 스크롤된 내용에서 `left`부터 `right`까지(줄의 안쪽 여백을 더한 자리)일 때 그 탭이 다 보이는 `scrollLeft`. `start`에서 가장 적게
   * 옮긴다. `view`는 줄의 보이는 폭, `max`는 가장 큰 `scrollLeft`다(ADR-068 §1).
   */
  revealScrollLeft: (start: number, left: number, right: number, view: number, max: number) => number;
  /**
   * 옆으로 밀리는 탭 줄에서 `tab`이 다 보이게 줄을 옮긴다. `from`은 시작할 `scrollLeft`(null이면 지금 자리). `slide`(같은 변화의
   * `slideTabUnderline` 움직임)를 주면 그 지연, 길이, 가속으로 함께 옮겨 가고 함께 멈춘다. 없거나 움직임 줄이기 설정이면 바로 옮긴다. 줄이 넘치지
   * 않으면 아무 일도 없다(ADR-068 §1). `asLoaded`면 지금 자리에서가 아니라 새로 그린 줄(`scrollLeft` 0)에서 가장 적게 옮긴 자리, 곧 그 탭의 주소를
   * 직접 연 화면의 자리에서 끝난다(시각으로 연 화면, ADR-068 §2).
   */
  revealTopTab: (row: HTMLElement, tab: Element | null, o?: { from?: number | null, slide?: Animation | null, asLoaded?: boolean }) => void;
  // The large-layout condition (ADR-050 §2) — the app's area at least 700px wide and 600px tall. The small layout is
  // its exact complement. One string for every module that asks.
  LARGE_LAYOUT_QUERY: string;
  isLargeLayout: () => boolean;
  isSmallLayout: () => boolean;
  // Two columns (ADR-097 §4) — a large layout at least 1180px wide, where an open right panel stands beside the screen.
  TWO_COLUMN_QUERY: string;
  isTwoColumn: () => boolean;
  // 끌기도 하고 누르기도 하는 손잡이(떠 있는 플레이어 바, 인용된 구절의 떠 있는 패널)에서, 끌기 뒤에 터치가 늦게 보내는 click을 누르기로
  // 치지 않는다(#1169, #1191). pointerdown마다 down(), 끌기가 끝나면 dragged(), click에서 afterDrag()가 참이면 무시한다.
  dragClickGuard: (ms?: number) => { down: () => void; dragged: () => void; afterDrag: () => boolean };
  // The span [left, right] across the window narrowed to what open side panels (dock, float, popover) leave around x, each
  // kept gap away (ADR-104, #1143, #1153). The note tooltip and the month table's preview stay inside it.
  roomBesidePanels: (x: number, left: number, right: number, gap: number,
    panels?: ReadonlyArray<{ left: number, right: number, width: number }>) => { left: number, right: number };
  // 큰 화면의 떠 있는 오른쪽 패널을 스크립트로 만든다: 제목과 「닫기」의 머리, 그 아래 스크롤하는 몸통(ADR-097 §3). 설정과 프로필 편집이 쓴다.
  buildSidePanel: (o: { className: string, title: string, id: string, onClose: () => void }) =>
    { panel: HTMLElement, head: HTMLElement, body: HTMLElement, close: HTMLButtonElement };
  // Touch input (ADR-050 §3) — a finger that cannot hover. Gestures follow this, not the layout.
  TOUCH_INPUT_QUERY: string;
  isTouchInput: () => boolean;
  /** 바텀 시트가 열린 동안 막아 두는(inert) 뒤 화면. 책 고르기 시트와 캘린더 날짜 고르기 판이 같이 쓴다. */
  SHEET_INERT_SELECTORS: string;
  /** 앱 안의 이름(ADR-090 §9) */
  APP_NAME: string;
  /** 날짜 고르기 판의 제목 단추와 판의 링크가 함께 다는 포커스 열쇠. 고른 뒤 새 화면의 제목 단추로 포커스가 돌아온다. */
  DATE_PICKER_FOCUS_KEY: string;
  /** 날짜 고르기 판을 여는 상단 바의 제목 단추(캘린더의 달, 전례독서의 날짜). */
  datePickerTrigger: (content: Node, label?: string) => HTMLButtonElement;
  calendarDropTrigger: (label: string) => HTMLButtonElement;
}

/**
 * 다시 그린 화면에서 포커스를 돌려줄 자리(helpers.js `focusSpotOf` → `restoreFocusSpot`, 라우터가 잇는다) — 누른 컨트롤의
 * `data-focus-key` · 그 컨트롤이 없을 때 넘겨받을 `data-focus-fallback`, 그때의 스크롤 · 화면 위치(viewport top) · 바꿔
 * 그리는 루트(#app) 안에서의 위치. 새 화면의 같은 컨트롤을 누른 때와 같은 화면 위치에 둔다 — 스크롤 고정(scroll
 * anchoring)이 있는 브라우저는 `top` 으로, 없는 브라우저는 `y` · `offset` 으로.
 */
export interface FocusSpot {
  key: string;
  fallback: string | null;
  y: number;
  top: number;
  /** 루트 안 위치 — 루트 밖 컨트롤(머리의 구분 탭 — sticky)은 null. */
  offset: number | null;
  /** 마우스 · 탭으로 눌렀다(`detail` > 0) — 복원한 포커스에 링을 그리지 않는다. Enter 는 false. */
  pointer: boolean;
}

/** 탭 줄(`.top-tabs`)의 밑줄이 그려진 자리 — 고른 탭을 바꾸기 전에 재고, 새 탭의 밑줄이 여기서 미끄러진다(helpers.js `slideTabUnderline`). */
export interface TabUnderlineSpot {
  /** 그때 고른 탭 */
  tab: HTMLElement;
  /** 그 탭이 줄의 몇째 탭인가(0부터). 다시 그린 줄에서 같은 탭을 알아본다 */
  index: number;
  /** 밑줄 가운데의 화면 x(px). 미끄러지는 중이면 그 순간의 자리다 */
  x: number;
  /** 밑줄이 쉬는 자리에서 이 길이가 되는 탭의 폭(px) — 밑줄은 탭 폭에 비례한다 */
  w: number;
  /** 미끄러지는 중이었으면 그 움직임(출발점의 이동 dx, 늘임 s, 화면을 열 때의 느린 움직임인가, 지난 시간 t ms) */
  run: { dx: number; s: number; opening: boolean; t: number } | null;
}

// ── Overlay/dialog lifecycle controller (js/app/overlay.js, ADR-032) ─────────
// Single factory over appHelpers primitives that owns the open/close + .hidden
// toggle + scrim + trapFocus + Escape + setInert + focus-restore plumbing for
// modals, drawers, sheets and popovers. See the module header for the Escape
// opt-in migration note.
export interface OverlayOptions {
  panel: HTMLElement;
  scrim?: HTMLElement | null;
  // Whether the open panel blocks the rest of the app (default true). False, read at each open: no inert, no focus trap,
  // no outside-click close — the small layout's drop-down calendar (ADR-058 §3).
  modal?: boolean | (() => boolean);
  inertSelectors?: string | null;
  rootClass?: string | null;
  closeOnEsc?: boolean;
  closeOnOutside?: boolean;
  outsideIgnore?: string | null;
  // 참이면(열 때마다 묻는다) 뒤를 막지 않는 팝오버다. 밖을 누르면 닫고, 열면 열린 다른 팝오버를 닫는다(큰 화면의 장 고르기, ADR-099 §3, 이슈 #1142).
  popover?: (() => boolean) | null;
  initialFocus?: (() => HTMLElement | null) | HTMLElement | string | null;
  returnFocus?: boolean | HTMLElement;
  ariaExpanded?: string | null;
  onOpen?: (() => void) | null;
  onClose?: (() => void) | null;
  // The class the sheet's exit animation plays with. The controller adds it on close, hides the panel when the animation ends
  // (at once when none runs), then takes off the class and the inline size a drag left; a re-open during it does the same
  // clearing. `onExited` runs after that, for what else the caller put on the panel (the citations' place).
  exitClass?: string | null;
  onExited?: (() => void) | null;
  // An exit the caller runs itself: close() defers panel.hidden=true to finalizeHide
  // (call on animation end); a re-open before then cancels it (seq-guarded).
  closeTransition?: ((panel: HTMLElement, finalizeHide: () => void) => void) | null;
  // A route change calls this instead of hiding the still-visible panel at once (open or mid-dismiss), and the exit
  // animation finishes over the incoming view (the small layout's drop-down calendar, ADR-058 §3).
  onNavigateAway?: (() => void) | null;
  // 소리를 따라 화면이 옮겨 가도 닫지 않는 시트(플레이어 시트). `anyOverlayShown({ exceptFollowsAudio })`도 세지 않는다(ADR-073 §3).
  followsAudio?: boolean;
  // 큰 화면에서 떠 있는 오른쪽 패널로 연다(ADR-097). 창이 1180px 이상이면 두 열("dock"), 아니면 `cover`대로 덮거나("cover") 덮지 않는다("float").
  // 열린 채 창이 그 폭이나 큰 화면의 경계를 넘으면 방식을 다시 정하고 `onLayoutChange`를 부른다. 작은 화면이 되면 방식을 정하지 않고 그것만 부른다.
  // `popover`가 참이면 큰 화면에서 패널 대신 `anchor` 아래의 팝오버("popover")로 연다. 덮지 않고 화면을 옮기지 않으며, 밖을 누르면 닫는다(태블릿의 북마크 목록, ADR-097 §7).
  sidePanel?: { cover?: boolean | (() => boolean); asSheet?: (() => boolean) | null; popover?: (() => boolean) | null; anchor?: (() => HTMLElement | null) | null; overOthers?: boolean; dock?: SidePanelDock | null; onLayoutChange?: (() => void) | null } | null;
  // 주소가 바뀔 때(closeAllOverlays) 새 주소로 묻는다. 참이면 열린 패널을 새 화면 위에 그대로 둔다(PC의 북마크 패널, ADR-097 §7).
  staysOnNavigate?: (() => boolean) | null;
  // 닫을 때 돌아갈 요소가 문서에서 빠졌거나 숨었으면(남은 패널 밑에서 화면을 다시 그렸을 때) 대신 포커스를 줄 곳.
  returnFocusFallback?: (() => HTMLElement | null) | null;
  // 닫을 때 묻는다. 요소를 돌려주면 돌아갈 요소 대신 그곳으로 가고 화면은 옮기지 않는다(본문을 따라 다른 안내로 바뀐 특정문 패널, ADR-086 §9). null이면 그대로다.
  returnFocusTo?: (() => HTMLElement | null) | null;
}

export type SidePanelMode = "dock" | "float" | "cover" | "popover";

export interface OverlayController {
  open: (returnFocusEl?: HTMLElement | null) => void;
  // `fromOutside`: 바깥 누르기처럼 닫는다. 초점이 이미 다른 곳으로 갔으면 여는 단추로 돌려주지 않는다(ADR-097 §9).
  // `keepFocus`: 초점을 여는 단추로 돌려주지 않는다(창이 더는 담지 못해 닫는 패널, ADR-104 §2).
  close: (opts?: { fromOutside?: boolean, keepFocus?: boolean }) => void;
  // 열린 오른쪽 패널의 방식을 지금의 조건으로 다시 정한다. `animate`는 사용자가 바꾼 때(손잡이 메뉴로 다른 쪽에 둘 때, ADR-104 §4)라 화면과 패널이 움직인다.
  relayout: (opts?: { animate?: boolean }) => void;
  readonly isOpen: boolean;
  // 떠 있는 오른쪽 패널의 지금 방식. 작은 화면이거나 패널이 아니면 null이다(ADR-097 §4, §5).
  readonly sideMode: SidePanelMode | null;
}

/** 상단 바와 화면 아래 막대의 자리를 재는 곳(js/app/bars.js). 상단 바의 아래 끝, 그 아래에 두는 스크롤, 크기 변화를 지켜보기, 화면 아래 막대가 가리기 시작하는 자리. */
export interface AppBars {
  /** 상단 바(`#sticky-group`)의 아래쪽 — 화면 위에서 잰 px. 그 위는 상단 바가 가린다. 호출할 때마다 잰다. */
  barBottom: () => number;
  /** iOS가 보이는 영역을 내린 동안 상단 바를 내린 길이(`--vv-shift`, px). 어긋나지 않았으면 0이다(known-issues §88). `barBottom()`에 들어 있다. */
  barShift: () => number;
  /**
   * 화면 아래 막대를 옮긴 길이(`--vv-bottom-shift`, px). 상단 바와 함께 내리고, 고정 위치의 기준 영역이 창보다 긴 동안은 그만큼 올린다
   * (known-issues §88, §93). 음수는 위로다. 둘 다 아니면 0이다.
   */
  bottomBarShift: () => number;
  /** 고정 위치의 기준 영역(`position: fixed; top: 0; bottom: 0`인 숨은 상자)을 잰 상자. 처음 부를 때 그 상자를 만든다. dev의 화면 진단이 쓴다. */
  fixedBox: () => DOMRect;
  /**
   * 그 요소의 위쪽이 상단 바 바로 아래에 오게 스크롤한다. 다음 프레임에 한 번 더 맞추고, 그사이 독자가 스크롤을 시작하면 맞추지 않는다.
   * 캘린더 목록의 주소 줄과 이어 읽기의 절이 쓴다.
   */
  scrollUnderBar: (target: Element, below?: number | (() => number)) => void;
  /**
   * 상단 바를 지켜보는 앱의 관찰 하나를 시작한다. app.js가 시작할 때 한 번 호출한다. 상단 바의 크기가 바뀔 때마다 높이를 `:root`의
   * `--top-bar-h`에 넣고(CSS용), `onBarResize`로 받은 함수를 부른다.
   */
  watchBar: () => void;
  /**
   * 상태 표시줄 자리가 흐린 방식(홈 화면 앱이 페이지를 상태 표시줄 밑까지 그린 방식)으로 열렸으면 `reload`로 페이지를 한 번 다시 불러온다
   * (known-issues §126, ADR-087). `busy`가 참인 동안은 기다린다. 앱을 끄기 전까지 한 번만이다. app.js가 dev에서만 한 번 부른다.
   */
  watchStatusBarMode: (reload: () => void, busy: () => boolean) => void;
  /** 이 앱을 연 뒤 다시 불러온 기록(JSON 글). 없으면 null이다. 화면 진단이 싣는다. */
  statusBarReloadNote: () => string | null;
  /**
   * 창 크기는 그대로이고 상단 바의 크기만 바뀔 때마다 `fn`을 부른다. 상단 바의 아래 끝에 맞춰 둔 것(내려오는 판, 캘린더 목록의 고정된 주간
   * 라벨, 주석 툴팁)이 상단 바를 따로 지켜보지 않고 이것으로 따라간다. 구독할 때는 부르지 않는다. 돌려주는 함수나 `signal`의 중단으로 멈춘다.
   */
  onBarResize: (fn: () => void, opts?: { signal?: AbortSignal }) => () => void;
  /**
   * 지금 보이는 화면 아래 막대(탭 독, 오디오 바, 선택 바와 카운트 칩, 이어 읽기 알약)가 가리기 시작하는 자리 — 화면 위에서 잰 px. 그 아래는
   * 막대가 가린다. 화면 아래쪽 절반에 막대가 없으면 화면 높이다. 호출할 때마다 잰다. 하단 알림 열과 장을 읽은 시간이 쓴다.
   */
  bottomBarsTop: () => number;
  /** `bottomBarsTop`의 계산: 화면 아래쪽 절반에 위쪽이 있는 빈 상자가 아닌 것 가운데 가장 위의 위쪽, 없으면 `viewportHeight`. */
  barsTopOf: (rects: ReadonlyArray<{ top: number; height: number }>, viewportHeight: number) => number;
}

// 상단 바 아래로 내려오는 판(drop-panel.js, ADR-058 §3, ADR-062 §6). 작은 화면의 달력과 장 고르기 판이 함께 쓴다.
export interface AppDropPanel {
  POPOVER_GAP: number;
  mount: (panel: HTMLElement) => void;
  place: (panel: HTMLElement, trigger: HTMLElement | null, maxHeight?: number) => void;
  clearPlace: (panel: HTMLElement) => void;
  dropLength: (panel: HTMLElement) => number;
  pushedBy: () => number;
  pushMoving: () => boolean;
  finishPushMotion: () => void;
  push: (panel: HTMLElement | null) => void;
  settle: () => void;
  track: (panel: HTMLElement, isOpen: () => boolean, replace: () => void) => void;
  foldUp: (panel: HTMLElement, closingClass: string, finalizeHide: () => void) => () => void;
}

// 왼쪽에도 둘 수 있는 큰 화면의 패널(ADR-104 §12). `id`는 자리를 기억하는 키, `name`은 손잡이와 알림의 이름, `buttons`는 여는 단추의 선택자,
// `head`는 손잡이를 맨 앞에 넣을 패널의 머리다.
// 큰 화면 패널의 기억한 자리(ADR-106 §8). 쪽만이거나 그 쪽의 위나 아래 칸이다.
export type PanelPlace = "left" | "right" | "left-top" | "left-bottom" | "right-top" | "right-bottom";

export interface SidePanelDock {
  id: string;
  name: string;
  buttons?: string | null;
  head?: (() => HTMLElement | null) | null;
  // 그 패널의 Esc 처리기가 포커스가 패널 안이거나 아무 데도 없을 때만 닫는다(북마크 목록, ADR-097 §9). 패널이 둘일 때 Esc가 고르는 데 쓴다.
  escInside?: boolean;
}

// 손잡이 메뉴의 줄 하나(ADR-104 §4). `side`는 왼쪽과 오른쪽의 줄이 갖고, `disabled`는 지금 할 수 없는 줄이다(흐리게, 누를 수 없게).
export interface SideMenuRow {
  label: string;
  run: () => void;
  side?: "left" | "right";
  id?: string;
  disabled?: boolean;
}

export interface AppOverlay {
  createOverlay: (opts: OverlayOptions) => OverlayController;
  // Dismiss every currently-open overlay (route() calls this on navigation).
  // ADR-034 PR5b — replaces the router's hardcoded per-overlay teardown list.
  // `keepNonBlocking`: 같은 주소를 다시 그리므로 뒤를 막지 않는 판(작은 화면의 달력)은 열어 둔다(ADR-058 §3).
  // `keepFollowsAudio`: 소리를 따라 화면을 옮기므로 `followsAudio` 시트는 닫지 않는다(ADR-073 §3).
  closeAllOverlays: (opts?: { keepNonBlocking?: boolean, keepFollowsAudio?: boolean }) => void;
  // 뒤를 막는 창이 하나도 없으면 바로, 있으면 마지막 창이 닫힌 뒤에 실행한다(route()가 그 창들을 닫으므로 다시 그리기를 미룬다).
  whenNoOverlayOpen: (fn: () => void, opts?: { exceptStaying?: boolean }) => void;
  // 지금 뒤를 막는 창이 열려 있는가. 날짜 고르기 판을 늦게 불러온 사이 다른 창이 열렸으면 판을 열지 않는다(lectionary.js `openDatePicker`).
  anyOverlayOpen: (opts?: { exceptStaying?: boolean }) => boolean;
  // 열린 창이 하나라도 있는가. 뒤를 막지 않는 판(작은 화면의 달력과 장 고르기 판)도 센다. 자동 업데이트가 미루는 때다(ADR-067 §2).
  // `exceptFollowsAudio`: `followsAudio` 시트는 세지 않는다(`window.userBusy`). `exceptPanel`: 그 판 하나를 세지 않는다(업데이트 모달, ADR-075 §2).
  anyOverlayShown: (opts?: { exceptFollowsAudio?: boolean, exceptPanel?: HTMLElement | null }) => boolean;
  // Bottom-sheet drag plumbing (ADR-032 §2), shared by the bookmark drawer +
  // cite sheet. Lifecycle stays with the overlay/caller; these only wire the
  // drag gesture onto a handle element.
  attachSheetDrag: (
    handle: HTMLElement,
    sheet: HTMLElement,
    opts: { onClose: () => void; maxRatio?: number; minHeight?: () => number; fitContent?: boolean },
  ) => void;
  attachSheetResize: (
    handle: HTMLElement,
    sheet: HTMLElement,
    opts?: { minWidthRem?: number; maxRatio?: number },
  ) => void;
  // 큰 화면의 플레이어를 PC에 붙였는가(ADR-100 §6). 두 열이 되는 창이면 붙인 패널처럼 화면을 옆 칸으로 옮긴다.
  setPlayerDocked: (on: boolean) => void;
  // 붙인 플레이어가 지금 선 쪽, 붙지 않았으면 붙을 쪽(ADR-106 §5, §7). 두 열이 아니거나 왼쪽에 설 수 없으면 오른쪽이다.
  playerSide: () => "left" | "right";
  // 붙인 플레이어의 칸(ADR-106 §1). 붙지 않았으면 null이다.
  playerCell: () => "full" | "top" | "bottom" | null;
  // 플레이어가 지금 왼쪽에 설 수 있는가. 두 열의 창이고, 양쪽이 들어가지 않는 창에 책 선택이 열려 있지 않을 때다.
  playerCanLeft: () => boolean;
  // 떠 있는 바에서 붙일 쪽을 기억한다(`bible-panel-sides`의 `player`). 같은 쪽이면 기억한 칸을 지킨다(ADR-106 §6).
  setPlayerSide: (side: "left" | "right") => void;
  // 손잡이 메뉴의 네 줄(ADR-106 §6). 등록한 패널의 `dock.id`나 "player". `before`는 고른 뒤 옮기기 전에 실행한다.
  placeMenuRows: (id: string, name: string, before?: () => void) => SideMenuRow[];
  // 손잡이의 자리 메뉴를 열거나, 그 손잡이가 연 메뉴면 닫는다(플레이어의 손잡이, ADR-100 §5).
  toggleSideMenu: (handle: HTMLElement, panel: HTMLElement, label: string, rows: SideMenuRow[]) => void;
  // 그 패널이나 플레이어의 손잡이가 연 메뉴를 닫는다.
  closeSideMenu: (panel: HTMLElement) => void;
  // 등록한 패널이 지금 설 쪽(ADR-104 §5, 설계 §5 `sideOf`). 단추의 자리와 팝오버가 맞추는 끝이 읽는다.
  dockSide: (id: string) => "left" | "right";
  // 패널이나 붙인 플레이어의 자리를 바꾼다(손잡이의 메뉴, ADR-106 §6). 기억하고, 열린 패널을 옮기고, 단추의 자리를 다시 정한다.
  setDockPlace: (id: string, place: PanelPlace) => DockResult | null;
  // 그 쪽에 서는 여는 단추의 선택자들(views.js `fitTopBar`가 제목 줄의 양 끝을 잰다).
  dockButtons: (side: "left" | "right") => string[];
  // 이 Esc가 그 패널을 닫을 차례인가(ADR-104 §10). 열을 차지한 패널이 둘이면 포커스가 든 패널, 없으면 나중에 연 패널만 참이다.
  escClaims: (panel: HTMLElement) => boolean;
  // 두 열의 자리 계산(ADR-104 §3). 유닛 시험이 읽는다.
  twoColumnPlaces: (o: { vw: number; width: number; panelW: number; edge: number; gap: number; left: boolean; right: boolean }) => TwoColumnPlaces | null;
  // 칸을 정하는 순수 함수와 메뉴의 줄(ADR-106 §12, 설계 §15.7). 유닛 시험이 읽는다.
  arrangeDock: (state: DockState) => DockResult;
  dockMenuRows: (state: DockState, id: string) => { place: string; side: "left" | "right"; pos: "top" | "bottom"; disabled: boolean }[];
  // 쪽 단위의 메뉴 줄(ADR-107 §2): 혼자 설 쪽은 한 줄(쪽), 함께 설 쪽은 그 쪽의 두 칸. 유닛 시험이 읽는다.
  dockMoveRows: (state: DockState, id: string) => { place: string; side: "left" | "right"; pos: "top" | "bottom" | null; disabled: boolean }[];
  // 끌어서 놓을 칸(ADR-107 §2, 설계 §16.4): 메뉴의 누를 수 있는 줄마다 하나. 유닛 시험이 읽는다.
  dockDropZones: (o: {
    rows: { place: string; side: "left" | "right"; pos: "top" | "bottom" | null; disabled: boolean }[];
    columns: number;
    metrics: { vw: number; vh: number; width: number; panelW: number; edge: number; gap: number; topBar: number };
    band?: number;
  }) => DropZone[];
  // 포인터가 든 칸, 없으면 null.
  dockDropAt: (zones: DropZone[], x: number, y: number) => DropZone | null;
  // 지금 그 패널(`dock.id`)이나 플레이어("player")를 놓을 수 있는 칸. 끌 수 없으면 null이다.
  // band: 플레이어의 칸은 창의 좌우 끝 그 폭(px)에서만 고른다(ADR-107 §5).
  dropZonesFor: (id: string, opts?: { band?: number }) => DropZone[] | null;
  // 손잡이의 누름 하나를 따라가 8px을 넘으면 끌기로 바꾼다(ADR-107 §1). zones가 null이면 끌기는 아무것도 하지 않는다.
  dockDrag: (handle: HTMLElement, e: PointerEvent, o: {
    name: string;
    element: HTMLElement;
    zones: () => DropZone[] | null;
    drop: (zone: DropZone | null, ev: PointerEvent) => void;
    guard: { down: () => void; dragged: () => void };
  }) => void;
  // 칸에 놓은 것을 메뉴의 줄처럼 옮기고 알린다.
  moveToPlace: (id: string, name: string, place: string) => void;
  // 끄는 동안의 칸 상자(떠 있는 플레이어 바가 쓴다).
  showDropZones: (zones: DropZone[]) => void;
  markDropZone: (zone: DropZone | null) => void;
  hideDropZones: () => void;
  // 하던 끌기를 그만둔다(아무것도 옮기지 않는다).
  cancelDockDrag: () => void;
  // 다른 모듈의 끌기(떠 있는 플레이어 바)를 창의 변화가 그만두게 맡긴다. 돌려주는 함수가 맡긴 것을 거둔다.
  holdDrag: (element: HTMLElement, cancel: () => void) => () => void;
  // 놓기 전에 그만둔 끌기의 늦은 놓기가 보내는 click을 누름으로 세지 않는다.
  guardLateRelease: (pointerId: number, guard: { dragged: () => void }) => void;
  // 패널 위에 막는 대화상자가 열려 있는가(그동안 끌기는 아무것도 하지 않는다).
  dockDialogOpen: () => boolean;
}

// 끌어서 놓을 칸 하나(ADR-107 §2). hit은 포인터가 그 칸을 고르는 범위, box는 그리는 상자다(창의 px).
export interface DropZone {
  place: string;
  side: "left" | "right";
  pos: "top" | "bottom" | null;
  hit: { left: number; top: number; right: number; bottom: number };
  box: { left: number; top: number; right: number; bottom: number };
}

// 칸에 선 것 하나(ADR-106, overlay.js `arrangeDock`).
export interface DockItem {
  id: string;
  place: string;
  seq: number;
  pinned?: boolean;
  rightOnly?: boolean;
  covers?: boolean;
  side?: "left" | "right" | null;
  cell?: "full" | "top" | "bottom" | null;
}
export interface DockState {
  items: DockItem[];
  columns: 0 | 1 | 2;
  gather?: "left" | "right" | null;
  focusId?: string | null;
  event: { type: "open" | "close" | "move" | "refit"; id?: string; to?: string };
}
export interface DockResult {
  items: { id: string; side: "left" | "right"; cell: "full" | "top" | "bottom" }[];
  close: string[];
  gather: "left" | "right" | null;
  places: Record<string, string>;
}

export interface TwoColumnPlaces {
  mode: "still" | "bundle" | "beside";
  colLeft: number;
  colWidth: number;
  leftPanel: number | null;
  rightPanel: number | null;
}

// ── App storage facade (js/app/storage.js) ──────────────────────────────────
// Phase 2 of the app.js modularization (ADR-018). All localStorage-backed
// load/save helpers. Each save also notifies the sync layer (window.syncStoreV2
// + window.driveSync) when applicable.

// `INSTALL_NUDGE_KEY` shape — install.js `maybeShowInstallNudge` controls when
// the Add-to-Home prompt re-appears. Stored as JSON in localStorage.
export interface InstallNudgeState {
  visits: number;
  nextShow: number;
  neverShow: boolean;
}

export interface AppStorage {
  // UI-shared constants (also used by settings popover in Phase 3 and search
  // history panel controller in Phase 5).
  readonly FONT_SIZES: ReadonlyArray<number>;
  readonly DEFAULT_FONT_SIZE: number;
  /** 「화면 꺼짐 방지」 슬라이더의 눈금(분). 0은 끔이다(ADR-065 §1). */
  readonly KEEP_AWAKE_STOPS: ReadonlyArray<number>;
  readonly SEARCH_HISTORY_MAX: number;

  // Reading position
  saveReadingPosition: (
    bookId: string,
    chapter: number | "prologue",
    verse?: number | null,
  ) => void;
  loadReadingPosition: () => ReadingPosition | null;
  clearReadingPosition: () => void;

  // Audio time
  saveAudioTime: (bookId: string, chapter: number, time: number) => void;
  loadAudioTime: (bookId: string, chapter: number) => number | null;
  clearAudioTime: () => void;
  loadAudioHeard: () => HeardStore;
  saveAudioHeard: (store: HeardStore) => void;
  // Cite/note visibility (ADR-022 §6 — 인용 · 주석 표시 설정)
  loadCiteShow: () => boolean;
  saveCiteShow: (on: boolean) => void;
  // Audio book on/off (오디오 북 설정)
  loadAudioShow: () => boolean;
  saveAudioShow: (v: boolean) => void;
  loadAudioContinuous: () => boolean;
  saveAudioContinuous: (v: boolean) => void;
  loadAudioPlayerPrefs: () => AudioPlayerPrefs;
  saveAudioPlayerPrefs: (prefs: AudioPlayerPrefs) => void;
  // 큰 화면의 패널마다 왼쪽에 둘지 오른쪽에 둘지(`bible-panel-sides`, ADR-104 §6). 기기마다, 동기화하지 않는다.
  loadPanelSides: () => Record<string, PanelPlace>;
  savePanelSide: (id: string, side: PanelPlace) => void;

  // Search history
  normalizeSearchQuery: (q: unknown) => string;
  loadSearchHistory: () => SearchHistoryList;
  loadSearchHistoryEntries: () => SearchHistoryEntry[];
  saveSearchHistory: (list: SearchHistoryList | SearchHistoryEntry[]) => void;
  pushSearchHistory: (q: string) => SearchHistoryList;
  removeSearchHistory: (q: string) => SearchHistoryList;
  clearSearchHistory: () => SearchHistoryList;

  // Settings
  OFFICE_BODIES: Record<OfficeBody, { label: string }>;
  loadFontSize: () => number;
  saveFontSize: (size: number) => void;
  loadSeasonBg: () => boolean;
  saveSeasonBg: (on: boolean) => void;
  saveLaunchPalette: (palette: LaunchPalette | null) => void;
  /** 화면 글꼴이나 본문 글꼴(ADR-101). 저장된 값이 목록에 없으면 처음 값이다. */
  loadFontChoice: (role: FontRole) => FontChoice;
  saveFontChoice: (role: FontRole, id: string) => void;
  loadTheme: () => ThemeMode;
  saveTheme: (theme: string) => void;
  loadBookOrder: () => BookOrderKind;
  saveBookOrder: (order: string) => void;

  // Bookmarks
  generateId: () => string;
  loadBookmarks: () => BookmarkTreeNode[];
  /** Saves the list — the sync store first, then the legacy key; the outcome is the sync store's (ADR-015 D7). */
  saveBookmarks: (store: BookmarkTreeNode[]) => SaveOutcome;
  /** Rewrite stored bookmarks in place, both copies, keeping the sync store's per-item time (`_u`) — the move of pre-#205 verse ranges. */
  rewriteBookmarks: (patch: (bm: BookmarkTreeBookmark | SyncFlatItem) => boolean) => void;
  /** The most characters localStorage holds while saveBookmarks(store) runs — the bookmark import's size check (ADR-040). */
  projectedStorageChars: (store: BookmarkTreeNode[], withGivenUp?: boolean) => number;

  // Lectionary track (ADR-038 §3 — 독서 1/2 선택). 마지막으로 고른 트랙 하나를 날짜 · 해와 무관하게 기억한다
  // (사용자 결정 2026-10-13). 로컬 전용(Drive 동기화 없음).
  loadLectionaryTrack: () => 1 | 2 | null;
  saveLectionaryTrack: (track: 1 | 2) => void;
  // 전례독서의 독서 카드를 접어 두었는가(ADR-038 §3). 한 번 접으면 모든 날에 접힌 채로 보인다(사용자 결정 2026-11-05). 로컬 전용.
  loadLectionaryCardsFolded: () => boolean;
  saveLectionaryCardsFolded: (folded: boolean) => void;
  /** 설정 「화면 꺼짐 방지」의 분(ADR-065). 0은 끔이고, 기기마다 따로라 동기화하지 않는다. */
  loadKeepAwakeMinutes: () => number;
  saveKeepAwakeMinutes: (minutes: number) => void;
  /** 「화면 꺼짐 방지」를 켤 때의 분(ADR-065 §1, §7). 켜져 있으면 켜 둔 시간, 아니면 마지막으로 고른 시간이나 30분이다. */
  loadKeepAwakeChosen: () => number;
  saveKeepAwakeChosen: (minutes: number) => void;
  /** 설정 「자동 업데이트」(ADR-067 §3). 처음에는 켬이고, 동기화한다(ADR-112 §1). */
  loadAutoUpdate: () => boolean;
  saveAutoUpdate: (on: boolean) => void;
  /** 설정 「키보드 단축키」(ADR-091 §8). 끄면 글자 키 하나로 된 단축키가 동작하지 않는다. 처음에는 켬이고, 기기마다 따로라 동기화하지 않는다. */
  loadKeyShortcuts: () => boolean;
  saveKeyShortcuts: (on: boolean) => void;
  /** 글자 키 하나로 된 단축키를 실행해도 되는 keydown인가(ADR-091 §8): 설정이 켬이고, Ctrl, Alt, Meta 없이, 한글 조합 중이 아니며, 다른 처리기가 받지 않았다. */
  keyShortcutAllowed: (e: KeyboardEvent) => boolean;
  /** 설정 「키보드 단축키」 줄의 ⓘ가 보이는 단축키 목록(#1122). `gated`는 스위치가 끄는 글자 키다. */
  KEY_SHORTCUT_LIST: ReadonlyArray<Readonly<{ key: string; label: string; spoken?: string; action: string; gated: boolean }>>;
  /** 설정 「디버그 모드」(ADR-077 §1). 저장값이 없으면 dev 호스트는 켬, 운영은 끔이고, 기기마다 따로라 동기화하지 않는다. */
  loadDebug: () => boolean;
  saveDebug: (on: boolean) => void;
  /** 이 탭과 다른 탭에서 「디버그 모드」가 바뀔 때마다 부른다. */
  watchDebug: (fn: (on: boolean) => void) => void;
  // 전례독서 목록에 대체 독서의 줄을 보이는가(ADR-038 §3). 처음에는 숨긴다(사용자 결정 2026-11-05).
  loadLectionaryAltShow: () => boolean;
  saveLectionaryAltShow: (on: boolean) => void;
  loadOfficeBody: () => OfficeBody;
  loadEucharistBodyOn: (date: string) => OfficeBody;
  isRiteAlwaysDay: (date: string) => boolean;
  saveOfficeBody: (body: OfficeBody) => void;
  loadOfficeCanticles: () => OfficeCanticles;
  saveOfficeCanticles: (value: OfficeCanticles) => void;
  loadSunsetPlace: () => SunsetPlace | null;
  saveSunsetPlace: (place: SunsetPlace | null) => void;
  // 세례명의 성인 식별자(ADR-041 §5, 데이터 `sanctoral.json`의 `saints[].id`). 빈 문자열은 선택 안 함이다. Drive 동기화 대상.
  loadBaptismalSaint: () => string;
  saveBaptismalSaint: (saintId: string) => void;
  // 소속교회의 교회 식별자(ADR-041 §6, 데이터 본당 표의 `church_id`). 빈 문자열은 선택 안 함이다. Drive 동기화 대상.
  loadParish: () => string;
  saveParish: (churchId: string) => void;
  // 마지막 캘린더 보기의 주소(ADR-038 §1). 캘린더 탭과 전례독서 머리의 오른쪽 단추가 쓴다. 앱을 다시 열어도 이어진다(사용자 결정 2026-11-07). 로컬 전용.
  loadCalendarLastView: () => string | null;
  saveCalendarLastView: (path: string) => void;

  // Install nudge state
  _loadNudgeState: () => InstallNudgeState;
  _saveNudgeState: (state: InstallNudgeState) => void;

  // Persisted-storage one-shot request — also called from audio play (Phase 7
  // owner). State `_persistAttempted` is encapsulated in the module.
  _maybeRequestPersist: () => void;
}

// ── App citations facade (js/app/citations.js) ─────────────────────────────
// ADR-022 cite chip + verse note rendering helpers.

/** One comma-separated piece of a cite: 「40:6-8」, or over chapters 「18:13-20:19」 (`endCh`). A single verse has no `endV`. */
export interface CitePart { startCh: number; startV: number; endCh: number | null; endV: number | null }

export interface AppCitations {
  _computeCiteShowPositions: (verses: ReadonlyArray<BibleVerse>) => Set<string>;
  // Test seams — the chapters a cite takes verses from, and those verses of one chapter file.
  _citedChapters: (parts: ReadonlyArray<CitePart>) => number[];
  _selectVerses: (allVerses: ReadonlyArray<BibleVerse>, parts: ReadonlyArray<CitePart>, currentCh: number) => BibleVerse[];
  // Test seam — ADR-003 cross-chapter relocation lookup, bounded to RELOCATION_MAX_DISTANCE chapters.
  _findRelocated: (
    bookId: string,
    ch: number,
    parts: ReadonlyArray<CitePart>,
  ) => Promise<{ verses: Array<BibleVerse>; fromChapter: number; chapterData: BibleChapter } | null>;
  // Test seam — known-issues §74, where Tab moves focus around an open note tooltip (null: the browser's own order).
  _noteTooltipTabTarget: <T>(at: {
    shift: boolean;
    active: T | null;
    anchor: T;
    inside: ReadonlyArray<T>;
    after: T | null;
  }) => T | null;
  // Test seam — known-issues §73, whether closing the tooltip on a click outside it returns focus to the anchor.
  _outsideClickReturnsFocus: (at: {
    active: Element | null;
    body: Element;
    anchor: Element | null;
    tooltip: Element;
    target: Element;
  }) => boolean;
  chipText: (
    src: string,
    parallels: ReadonlyArray<CiteParallelRef> | null | undefined,
    tradition: string | null | undefined,
  ) => string;
  buildCiteChip: (
    src: string,
    parallels: ReadonlyArray<CiteParallelRef> | null | undefined,
    tradition: string | null | undefined,
    segmentType: "prose" | "poetry",
  ) => HTMLElement;
  wrapNoteAnchorsInArticle: (
    article: HTMLElement,
    verses: ReadonlyArray<BibleVerse>,
  ) => void;
  // 설정 「인용·주석 표시」를 이미 그린 어절 주석에 적용한다(켜면 단추, 끄면 보통 글자). settings-ui.js applyCiteShow가 부른다.
  setNoteAnchorsActive: (on: boolean, root?: ParentNode) => void;
  openNoteTooltip: (
    anchorEl: HTMLElement,
    anchor: string,
    body: string | ReadonlyArray<string | HTMLElement>,
  ) => void;
  closeNoteTooltip: () => void;
  // 포커스를 옮기지 않고 주석 툴팁을 닫는다. 화면이 바뀔 때 routing.js route()가 시작할 때 부르고, 끝날 때는
  // `ifAnchorGone`으로 표지가 문서에서 사라진 툴팁만 닫는다.
  hideNoteTooltip: (opts?: { ifAnchorGone?: boolean }) => void;
  openCiteSheet: (
    src: string,
    parallels: ReadonlyArray<CiteParallelRef> | null,
    tradition: string | null,
    returnFocusEl: HTMLElement | null,
    // 연 곳: 인용 칩("cite", 기본)이면 제목 「인용된 구절」, 병행 본문 ※("parallel")이면 「병행 본문」(ADR-027, #1170)
    kind?: "cite" | "parallel",
  ) => Promise<void>;
  closeCiteSheet: () => void;
  initCiteSheet: () => void;
  maybeShowCoachmark: () => void;
}

// ── App parallels facade (js/app/parallels.js) ─────────────────────────────
// ADR-027 chapter-level parallel-passage banner. Inserted by views
// immediately before the first verse of each `ChapterParallel.range`.

export interface AppParallels {
  parseRange: (range: string) => {
    startCh: number;
    startV: number;
    endCh: number;
    endV: number | null;  // null = entire chapter shorthand (e.g. "13")
  } | null;
  buildTooltipBody: (parallel: ChapterParallel) => Array<string | HTMLElement>;
  buildParallelAnchor: (parallel: ChapterParallel) => HTMLElement;
  findParallelsStartingAt: (
    parallels: ReadonlyArray<ChapterParallel> | null | undefined,
    verseNumber: number,
    currentChapter?: number,
  ) => Array<ChapterParallel>;
  initParallels: () => void;
}

// ── App settings-ui facade (js/app/settings-ui.js) ──────────────────────────
// Phase 3 of the app.js modularization (ADR-018). Settings popover, icon
// recoloring, theme/color/font apply, launch screen.

export interface AppSettings {
  initSettings: () => void;
  renderSettingsView: () => void;
  applyFontSize: (size: number | string) => void;
  applyTheme: (theme: string) => void;
  applySeasonBg: (on: boolean) => void;
  applyCiteShow: (on: boolean) => void;
  /** 설정 「화면 꺼짐 방지」의 분을 적용한다(ADR-065 §5). 0은 끔이다. 브라우저에 그 기능이 없으면 아무것도 하지 않는다. */
  applyKeepAwake: (minutes: number) => void;
  /** 설정 「키보드 단축키」를 키 표시에 적용한다(ADR-091 §8). 끄면 검색 창의 「/」와 검색 방법의 「?」를 숨긴다. */
  applyKeyShortcuts: (on: boolean) => void;
  dismissLaunchScreen: () => void;
  /** `theme-color`를 지금 화면의 바탕색으로 맞춘다. 홈(`<html class="home-view">`)에서는 홈의 맨 위 색이다(ADR-088 §8, ADR-090 §5). */
  updateThemeMetaColor: () => void;
  /** 설정의 교회 목록(교구별 묶음, ADR-041 §6). 검색 결과의 안내 카드도 쓴다(ADR-044 §3). 받지 못하면 오류로 끝나고 다음 호출에 다시 받는다. */
  loadParishOptions: () => Promise<SelectOption[]>;
  fillSelect: (select: HTMLSelectElement, options: SelectOption[], value: string) => void;
  /** 「모양」의 앞 네 줄(글자 크기, 화면 글꼴, 본문 글꼴과 그 안내, 테마). 장 화면의 글자 패널도 같은 줄을 쓴다(ADR-101 §6). 누르면 줄을 그 자리에서 고친다. */
  makeAppearanceRows: () => HTMLElement[];
  /** 글자 크기 줄에 저장된 크기를 보인다(가운데의 크기 숫자와 양 끝 단추의 쓸 수 없음). 열린 글자 패널이 다른 기기의 크기를 받을 때 부른다. */
  updateFontSizeRow: (row: Element) => void;
  /** 테마 줄에서 저장된 테마의 단추를 눌린 것으로 보인다. 열린 글자 패널이 다른 기기의 테마를 받을 때 부른다. */
  updateThemeRow: (row: Element) => void;
  /** 기기의 운영체제(토글의 모양, 위치를 허용하는 방법). 아이패드는 터치 지점으로 아이폰과 같이 본다. 가까운 교회 찾기도 쓴다(ADR-111 §2). */
  detectOS: () => "ios" | "android" | "desktop";
}

/** A settings <select> entry: [value, visible text], or a labelled group of them (settings-ui.js). */
export type SelectOption = [string, string] | { label: string; options: [string, string][] };

// ── Reading context (js/app/reading-context.js) ─────────────────────────────
// Phase 6a of the app.js modularization (ADR-018 §5.1 Option A). Cross-
// module transient state for the chapter view.

export interface ReadingContext {
  bookId: string | null;
  chapter: number | null;
  verseSelectMode: boolean;
  selectedVerses: Set<string>;
  selectAnchor: string | null;
}

// ── App bookmark facade (js/app/bookmark.js) ────────────────────────────────
// `window.appBookmark` — the aggregate bookmark.js assigns (nothing reads it today; other
// modules call the per-name globals below). The verse-spec helpers moved to verse-spec.js
// and the bookmark-core QUERY helpers (findExistingChapterBookmarks / _walkBookmarks /
// _findItemInStore / _findParentFolderId / removeItemById / insertItem / collectFolderOptions)
// are ESM-only — neither is on the aggregate.

export interface AppBookmark {
  moveBookmarkItem: (draggedId: string, targetId: string, position: "before" | "after" | "into") => void;
  closeSwipedRow: (except: HTMLElement | null) => void;
  _setupDragHandle: (li: HTMLElement, row: HTMLElement) => void;
  resetSwipedRow: () => void;
  closeSwipedRowIfOutside: (target: EventTarget | null) => void;
  buildBookmarkHeaderBtn: (bookId?: string | null, chapter?: number | null) => HTMLButtonElement;
  buildBookmarkListBtn: (bookId?: string | null, chapter?: number | null) => HTMLButtonElement;
  /** Show the chapter screen's ribbon for this chapter, or hide it (null) — ADR-096 §1. */
  setRibbonChapter: (chapter: { bookId: string, chapter: number } | null) => void;
  openBookmarkDrawer: (bookId: string | null, chapter: number | null, returnFocusEl?: HTMLElement | null) => void;
  closeBookmarkDrawer: () => void;
  renderBookmarkTree: (target?: HTMLElement) => void;
  refreshBookmarkHeaderBtn: () => void;
  enterVerseSelectMode: (bookId: string, chapter: number) => void;
  exitVerseSelectMode: () => void;
  updateVerseSelectionBoundaries: (scope?: Element | null) => void;
  updateVerseSelectBar: () => void;
  enterBookmarkSelectMode: () => void;
  exitBookmarkSelectMode: () => void;
  openDriveDisconnectModal: () => void;
  openConfirmModal: (opts: { title: string; message: string; confirmLabel?: string; onConfirm: () => void }) => void;
  openNoticeModal: (opts: { title: string; message: string; label?: string; returnTo?: () => (HTMLElement | null) }) => void;
  initBookmarkSheetDrag: () => void;
  initBookmarkDrawerResize: () => void;
}

// ── App install facade (js/app/install.js) ──────────────────────────────────
// Phase 4 of the app.js modularization (ADR-018). PWA install detection,
// install guide modal, and install nudge auto-show.

export interface InstallSubscriptionState {
  platform: string;
  canPrompt: boolean;
}

export interface InstallObject {
  isStandalone: () => boolean;
  detectPlatform: () => string;
  subscribe: (fn: (state: InstallSubscriptionState) => void) => () => void;
  triggerPrompt: () => Promise<{ outcome: string }>;
}

// ── Window augmentation ──────────────────────────────────────────────────────

export type HeardRanges = Array<[number, number]>;
/** Heard ranges of chapter audio keyed by `bookId-chapter`; `d` is the duration in seconds (localStorage `bible-audio-heard`). */
export type HeardStore = Record<string, { d: number; r: HeardRanges }>;

export type ReadingProgressFacade = {
  chapterCount: (reading: ReadingRecord, bookId: string, chapter: number, n?: number) => number;
  // 단위마다 읽은 횟수(ADR-078 §3). 절 격자가 묻는다(ADR-102 §3)
  unitReadCounts: (reading: ReadingRecord, bookId: string, chapter: number, n: number) => number[];
  rememberUnitCount: (bookId: string, chapter: number, n: number) => void;
  bookRounds: (reading: ReadingRecord, book: BookEntry) => number;
  bookProgress: (reading: ReadingRecord, book: BookEntry) => { flags: boolean[]; read: number; total: number; rate: number } | null;
  readingRate: (read: number, total: number) => number;
  readThroughs: (reading: ReadingRecord, books: ReadonlyArray<BookEntry>) => number;
  readingPlace: (reading: ReadingRecord, book: BookEntry) => { chapter: number; verse: number | null; rounds: number; started: boolean };
  readingHref: (reading: ReadingRecord, book: BookEntry) => string;
  // 성서 목록에서 책을 누를 때 가는 곳. 검색의 「바로 가기」 책 줄도 쓴다(ADR-091 §5)
  bookListHref: (reading: ReadingRecord, book: BookEntry, lastRead: ReadingPosition | null) => string;
  addChapterRead: (reading: ReadingRecord, deviceId: string, bookId: string, chapter: number) => void;
  addUnitReads: (reading: ReadingRecord, deviceId: string, bookId: string, chapter: number, n: number, units: ReadonlyArray<number>) => number;
  formatUnitRanges: (units: ReadonlyArray<number>) => string;
  setPartial: (reading: ReadingRecord, bookId: string, chapter: number, n: number, v: number, d?: number, u?: number, units?: number) => void;
  // 읽은 때와 걸린 시간(ADR-069 §2)
  partialSeconds: (reading: ReadingRecord, bookId: string, chapter: number) => number;
  // 전례독서 탭(곳 2-6)의 건은 화면의 날짜를 여덟째 값으로 적는다(ADR-103 설계 §4)
  addReadLog: (reading: ReadingRecord, bookId: string, chapter: number, t: number, d: number, place: number, units?: string, n?: number, date?: string) => ReadingLogEntry | null;
  placeRecord: (reading: ReadingRecord) => ReadingRecord;
  wholeSeconds: (ms: number) => number;
  // 장 읽기 재기(ADR-078 §2, 설계 verse-reading-progress §5). 측정값만 받는 규칙과, 뒤의 셋이 장 화면의 추적기다.
  isSeen: (top: number, bottom: number, viewTop: number, viewBottom: number) => boolean;
  tickTime: (elapsedMs: number) => number;
  lineNeed: (text: string) => number;
  allotReading: (filled: number[], needs: ReadonlyArray<number>, seen: ReadonlyArray<boolean>, elapsedMs: number) => void;
  linesRead: (filled: ReadonlyArray<number>, needs: ReadonlyArray<number>) => boolean[];
  initialFilled: (needs: ReadonlyArray<number>, n: number) => number[];
  leadingCount: (flags: ReadonlyArray<boolean>) => number;
  unitsRead: (read: ReadonlyArray<boolean>, unitOf: ReadonlyArray<number>, n: number) => boolean[];
  startReadingTracker: (bookId: string, chapter: number, verses?: ReadonlyArray<BibleVerse>) => void;
  /** Ends the visit (saves the stopped read, this device's extra reads and a read log entry), then stops measuring. */
  stopReadingTracker: () => void;
  /** The chapter's audio was heard to the end: counts it unless this visit already did or another screen is tracked. */
  chapterHeard: (bookId: string, chapter: number, heardSec?: number) => boolean;
  // 전례독서 화면과 전례시편의 장 화면에서 재기(ADR-078 §5, 설계 verse-reading-progress §8). 라우터가 그린 뒤 시작한다
  startLectionaryTracker: () => void;
  startPsalterTracker: (chapter: number, data: BibleChapter) => void;
  /** lectionary.js가 그리기를 마친 화면의 날짜와 탭(그리기를 시작하거나 실패하면 null, ADR-103 설계 §5 「재는 방문」). */
  noteLectionaryDrawn: (info: { date: string; tab: string; openedDay: string } | null) => void;
  /** 재고 있는 전례독서 방문: 화면의 날짜와 탭, 줄마다 이번 방문에서 읽었는지. 이번 주 줄의 판정이 읽는다. */
  lectionaryVisit: () => ({ date: string; tab: string; openedDay: string; lines: Element[]; read: boolean[] }) | null;
  groupedUnitsRead: (read: ReadonlyArray<boolean>, keyOf: ReadonlyArray<string | null>, unitOf: ReadonlyArray<number>, groupOf: ReadonlyArray<number>) => Map<string, Set<number>>;
  validPsalmMap: (units: unknown, lpsCount: number, psalmCount: unknown) => boolean;
  psalmUnitsRead: (lpsRead: ReadonlySet<number>, units: ReadonlyArray<ReadonlyArray<number>>, psalmCount: number) => number[];
  secondsByKey: (filled: ReadonlyArray<number>, keyOf: ReadonlyArray<string | null>, shownMs: number) => Map<string, number>;
  LECTIONARY_PLACES: Readonly<{ eucharist: number; morning: number; midday: number; evening: number; compline: number }>;
  PSALTER_PLACE: number;
  unionRanges: (a: HeardRanges, b: HeardRanges) => HeardRanges;
  recordHeard: (store: HeardStore, key: string, duration: number, ranges: HeardRanges) => HeardStore;
  heardEnough: (entry: { d: number; r: HeardRanges } | undefined) => boolean;
  heardSeconds: (entry: { d: number; r: HeardRanges } | undefined) => number;
  cheerLines: (n: number) => string[];
  cheerMessage: (n: number, pick: number) => string;
  cheerIfDue: () => void;
};

// ── 가까운 교회 찾기의 지도(ADR-111 §4, js/map/church-map-protocol.js) ──────────────
export interface ChurchMapPoint { id: string; name: string; lat: number; lng: number }
export interface ChurchMapLatLng { lat: number; lng: number }
export type ChurchMapErrorReason = "auth" | "load";
export type ChurchMapToFrame =
  | { type: "church-map:init"; churches: ChurchMapPoint[]; selected: string | null; view?: { center: ChurchMapLatLng; zoom: number } | null; clientId: string }
  | { type: "church-map:select"; id: string | null }
  | { type: "church-map:fit"; ids: string[] }
  | { type: "church-map:user-location"; position: ChurchMapLatLng | null; keepView?: boolean };
export type ChurchMapFromFrame =
  | { type: "church-map:loaded" }
  | { type: "church-map:background"; ready: boolean }
  | { type: "church-map:pick"; id: string }
  | { type: "church-map:moved"; center: ChurchMapLatLng; zoom: number }
  | { type: "church-map:error"; reason: ChurchMapErrorReason };
interface ChurchMapMessageEvent { source: unknown; origin: string; data: unknown }
export interface ChurchMapProtocol {
  TYPES: Readonly<{
    READY: "church-map:ready"; CONNECT: "church-map:connect"; INIT: "church-map:init"; SELECT: "church-map:select";
    FIT: "church-map:fit"; USER_LOCATION: "church-map:user-location"; LOADED: "church-map:loaded"; BACKGROUND: "church-map:background"; PICK: "church-map:pick";
    MOVED: "church-map:moved"; ERROR: "church-map:error";
  }>;
  MAX_CHURCHES: number;
  readToFrame: (data: unknown) => ChurchMapToFrame | null;
  isParentConnect: (event: ChurchMapMessageEvent, frame: { parent: unknown; selfOrigin: string }) => boolean;
}

declare global {
  // js/map/church-map-protocol.js — the map document's checks (classic script loaded by js/map/map.html).
  var churchMapProtocol: ChurchMapProtocol;
  // js/idb.js — set in the page and in the service worker (importScripts), hence a global, not a Window member.
  var bibleIdb: BibleIdb;
  // HTML `FocusOptions.focusVisible`(Safari 18.4+ · Chrome 145+ · Firefox 104+) — TS 5.9 의 lib.dom 에는 아직 없다.
  interface FocusOptions {
    focusVisible?: boolean;
  }
  interface Window {
    // Sync layer singletons (set by their respective modules at load time).
    syncTransport: SyncTransport;
    syncStoreV2: SyncStoreV2;
    syncAccounts: SyncAccountsApi;
    syncDriveFiles: SyncDriveFilesApi;
    syncDriveBook: SyncDriveBookApi;
    readingLog: ReadingLogApi;
    syncCleanup: SyncCleanupApi;
    syncCycle: SyncCycleApi;
    syncDebugLog: SyncDebugLog;
    refreshStore: RefreshTokenStore;
    bibleAudioCache: BibleAudioCache;
    manifestSync: ManifestSync;
    offlineSave: OfflineSave;
    createSyncMachine: (opts?: SyncMachineOptions) => SyncMachine;
    driveSync: DriveSyncFacade;
    // 읽기 기록(ADR-069). js/app/reading-progress.js 가 노출한다.
    readingProgress?: ReadingProgressFacade;
    // The statistics screen (js/app/stats.js): refresh draws the reading record again while the screen is shown.
    readingStats?: { refresh: () => void };
    // The marks of the offices read in the calendar list (js/app/calendar.js, ADR-103 §8): refresh reads the record again.
    calendarMarks?: { refresh: () => void };
    /** The home's 읽던 위치 and 최근 북마크, redrawn when what they show changed (home.js, #1223). */
    homeScreen?: { refresh: () => void; seeAllFallback: () => HTMLElement | null };

    // search.js가 commitTopSearch를 노출한다.
    commitTopSearch?: (rawQuery: string) => string;
    resetTabCollapse?: () => void;
    // ADR-030 후속⁵: 슬라이딩 인디케이터 재배치(스크롤 축소 해제·외부 트리거용).
    syncTabIndicator?: () => void;
    // ADR-034 PR3: tabbar.js 가 노출, route()(views)가 라우트마다 호출.
    syncTabBarActive?: () => void;
    // tabbar.js 가 노출하는 탭 바의 홈 탭. search.js 의 포커스 대비책(focusFunnelOrHome)이 포커스를 옮길 때 읽는다.
    tabBarHome?: () => HTMLElement | null;

    // ADR-031: 탭 히스토리(탭별 위치 복원). tab-history.js 가 노출 — route() 가
    // onRouteStart/onRouteEnd 로 스크롤을 저장·복원하고, tabbar.js 가 lastPath/tabOf
    // 로 홈·검색·캘린더 탭(데스크톱은 헤더의 캘린더 단추) 재진입 시 마지막 경로를 복원한다.
    // "calendar" 는 /calendar · /lectionary 의 탭(ADR-038 §1 · §3).
    tabHistory?: {
      tabOf: (path: string) => "home" | "bible" | "search" | "calendar";
      fullPath: () => string;
      shownPath: () => string;
      onRouteStart: () => void;
      onRouteEnd: () => void;
      // 업데이트로 다시 불러오기 직전에 보던 자리를 sessionStorage에 적는다(ADR-067 §4).
      saveForUpdate: (first?: boolean) => boolean;
      // 지금 그린 화면이 업데이트로 다시 연, 이미 방문을 보낸 화면인가(한 번만 참, ADR-067 §4).
      takeUpdateReopen: () => boolean;
      reopenedForUpdate: () => boolean;
      restoresForUpdate: () => boolean;
      // 라우트가 끝날 때 이 주소의 기억된 스크롤을 되살릴 것인가(뒤로 가기, 탭 전환, 업데이트). 장 화면이 `?at=`의 절로 옮기지 않는다.
      restoresScroll: () => boolean;
      requestRestore: () => void;
      lastPath: (tab: "home" | "bible" | "search" | "calendar") => string;
      recordPath: (path: string) => void;
      rememberCalendarView: () => void;
      rememberReadingDate: (date: string) => void;
      // 그 주소를 떠날 때 기억한 스크롤. 「오늘」이 같은 시간대의 읽던 자리로 돌아갈 때 읽는다(ADR-084 §3)
      scrollOf: (path: string) => number | null;
      lastCalendarView: () => string;
      isCalendarListPath: (path: string) => boolean;
      calendarTabDest: () => string;
      _scrollMemory: Map<string, number>;
      _lastPathForTab: Record<"home" | "bible" | "search" | "calendar", string>;
    };

    // Cross-module globals set by drive-sync.js / state-machine.js.
    _syncClientId?: string;
    /** The prefix of the per-device Drive files: "" on the production host, "dev-" elsewhere (drive-sync.js). */
    _syncFilePrefix?: string;
    _syncScope?: string;
    _syncRedirectAttemptsKey?: string;
    // PKCE callback stash — populated by the IIFE in drive-sync.js, consumed
    // by initDriveSync().
    __pendingRedirectCode?: { code: string; verifier: string };
    __pendingRedirectError?: string;

    // Pre-fetched data/books.json promise (js/pre-fetch.js). app.js's
    // loadBooks() awaits this when present rather than re-issuing the fetch.
    booksPromise?: Promise<BooksData>;
    // A service worker took the page before app.js ran (js/pre-fetch.js). app.js then reloads, or
    // compares the builds when no worker controlled the page before (`reloadOnControllerChange`, ADR-067 §4).
    swSwitchedBeforeApp?: boolean;
    // The version.json of the build this page runs, read by js/pre-fetch.js on a page no service worker controls (a first
    // visit). app.js compares it with the first worker's build (ADR-067 §4); null when it could not be read.
    pageBuildPromise?: Promise<{ version?: string, app_commit?: string, build?: unknown } | null>;
    // The data files the search worker reads, once it has started (js/app/search.js); app.js has the first service worker
    // keep them with the page's own (ADR-067 §4).
    searchDataUrls?: () => string[];

    // App-layer module facades (ADR-018, see docs/archive/design/app-modularization.md).
    appHelpers: AppHelpers;
    appBars: AppBars;
    appOverlay: AppOverlay;
    appDropPanel: AppDropPanel;
    appStorage: AppStorage;
    appSettings: AppSettings;
    appBookmark: AppBookmark;
    appCitations: AppCitations;
    appParallels: AppParallels;
    appViewsRouting: { [key: string]: any }; // Phase 7a aggregate (full type Phase 7b)
    readingContext: ReadingContext;

    // verse-spec.js facade reached as `window.X` (views.js — appendVerses' DOM ids · the
    // system-copy serializer). The other verse-spec facades are bare-global `function`
    // declarations below.
    serializeVerseRange: (firstNode: Node, lastNode: Node) => string;
    // views.js: draws verses as the reading view does; the cite sheet's too (citations.js, which imports nothing).
    appendVerses: typeof import("./app/views.js").appendVerses;
    verseInstanceKeys: (verses: ReadonlyArray<BibleVerse>) => string[];

    // Phase 7a constants (also declared as bare globals above for app.js's
    // Phase 7b territory). Window assignment is what views.js does.

    // Phase 6b: bookmark UI module reads books metadata via this getter
    // since `booksCache` lives in views.js (Phase 7a). Always set
    // by views.js at module-load time.
    getBooksCache: () => BooksData | null;
    // Monotonic route counter (ADR-031 _routeSeq). Async view renderers read it
    // before awaiting and bail if it changed (ADR-033). Set by views.js.
    routeSeq?: () => number;
    // Hands the visits still waiting for an idle callback to the tag (routing.js). app.js calls it right before an
    // update reloads the page (ADR-067 §4).
    flushPageViews?: () => void;
    // audio-player.js: the player audio-engine.js keeps, while a chapter is in it. app.js reads it to let the space key
    // play and pause only while a chapter is in it, and to hold an update while audio plays (ADR-067 §2). Optional
    // because the module sets it at load.
    getCurrentAudio?: () => HTMLAudioElement | null;
    // audio-player.js: the bar's play button (audio-engine.js `toggle`), which the space key presses too.
    toggleAudio?: () => void;
    // audio-engine.js: the play log kept in localStorage (`bible-audio-log`) while 「디버그 모드」 is on (ADR-077 §3). app.js notes
    // an update reload in it; settings-ui.js sends it in the report and clears it.
    audioLog?: { note(what: string, detail?: string): void; report(): string; clear(): void };
    // settings-ui.js: closes the 「진단 정보 보내기」 consent dialog if it is open (ADR-077 §4). app.js's Escape calls it.
    closeDiagnosticsDialog?: () => boolean;
    // Google Analytics gtag.js wrapper — set by gtag-init.js (window.gtag).
    // Module-load assignment because each ESM module has its own gtag scope.
    gtag?: (...args: any[]) => void;
    dataLayer?: any[];
    // App version mirror — set by views.js's loadVersion() (Phase 7a
    // owner). Read by settings-ui.js's version footer.
    appVersion?: string | null;
    // Build ids of the deployed app and data builds (ADR-052, ADR-063 §2), set by loadVersion() next to appVersion; null when version.json failed.
    appBuild?: AppBuild | null;

    // Install carousel object (Phase 4 owner: js/app/install.js). The module
    // assigns `window.install = install` at load time so settings-ui can read
    // `window.install.detectPlatform()` without a `declare const install`
    // redeclare conflict at the global scope.
    install?: InstallObject;
    openInstallModal?: (lead?: string) => void;
    closeInstallModal?: () => void;
    maybeShowInstallNudge?: () => void;
    maybeLeaveInAppBrowser?: () => boolean;

    // UI side-effects defined in app.js. Optional because state-machine.js
    // guards each call with `typeof ... === "function"`.
    rebuildDriveSyncSection?: () => void;
    /** `action`: 알림 줄에 두는 단추 하나. 누르면 알림 줄이 사라지고 `run`을 실행한다 */
    _showSyncSnackbar?: (msg: string, action?: { label: string, run: () => void }) => void;
    closeSettings?: () => void;
    /** 큰 화면의 설정 팝오버를 프로필 단추 아래에 연다(settings-ui.js, ADR-092 §3). 프로필 메뉴의 「설정」과 `/settings` 주소, 전례독서 ⓘ 설명의 링크가 부른다. */
    openSettings?: (focusFirst?: boolean, returnTo?: HTMLElement | null) => void;
    /** 설정을 열어 단축키 줄의 ⓘ 목록을 펼친다(#1122). 검색 방법 패널의 「키보드 단축키 목록」 줄이 부른다 */
    openKeyShortcutList?: (returnTo?: HTMLElement | null) => void;
    /** 프로필 메뉴를 닫는다(profile-menu.js, ADR-092 §2). 열려 있지 않으면 false. app.js의 Esc가 부른다. */
    closeProfileMenu?: () => boolean;
    /** ‹ 단추가 있는 화면을 들어온 곳의 표시와 함께 연다(profile-menu.js `enterScreen`, ADR-092 §3). */
    enterScreen?: (path: string, viaMenu: boolean, returnFocus?: string | null) => void;
    /** 뒤로 가기(popstate)가 시작한 라우트. 다 그리면 풀린다(routing.js). */
    poppedRoute: () => Promise<void>;
    // profile.js (ADR-094): the account's name and photo, the app's own name and photo. state-machine.js hands it what
    // userinfo gave (onAccountInfo, or `_pendingAccountInfo` before profile.js ran) and asks it to redraw after a merge.
    appProfile?: AppProfileApi;
    _pendingAccountInfo?: AccountProfileInfo;
    // profile-edit.js: the profile editor as a popover below the top bar's profile button (large layout, ADR-094 §4),
    // and the phone's `/profile` view.
    openProfileEdit?: (focusFirst?: boolean) => void;
    closeProfileEdit?: () => boolean;
    renderProfileView?: () => void;
    // reminders-ui.js(ADR-109): 큰 화면의 「전례독서 알림」 팝오버와 휴대폰의 화면, 앱을 열 때의 구독 확인
    openReminders?: (focusFirst?: boolean) => void;
    closeReminders?: () => boolean;
    remindersOpen?: () => boolean;
    renderRemindersView?: () => void;
    checkReminders?: () => void;
    closeChapterPopover?: () => void;
    // views.js — rebuilds the chapter title's ‹ › after a synced 외경 setting (ADR-099 §2)
    refreshChapterSteps?: () => void;
    /** 캘린더의 날짜 고르기 판을 닫는다(calendar.js, ADR-038 §2). 캘린더 모듈을 받기 전에는 없다. */
    closeCalendarPicker?: () => boolean;
    /** 감사성찬례 예식문의 「절기에 맞는 다른 …」 시트를 닫는다(lectionary.js, ADR-086 §9). 열려 있지 않으면 false. app.js의 Esc와 인용 시트가 부른다. */
    closePropersSheet?: () => boolean;
    /** 글자 패널을 닫는다(type-panel.js, ADR-101 §6). 열려 있지 않으면 false다. app.js의 Esc 차례가 부른다. */
    closeTypePanel?: () => boolean;
    /** 큰 화면의 글자 팝오버가 열려 있는지(type-panel.js, ADR-101 §6). Esc를 받는 다른 층이 팝오버에 먼저 양보한다. */
    typePopoverOpen?: () => boolean;
    /** 큰 화면의 설정 팝오버가 열려 있는지(settings-ui.js, ADR-092 §3). Esc를 받는 아래의 패널이 팝오버에 먼저 양보한다. */
    settingsPopoverOpen?: () => boolean;
    /** 큰 화면의 프로필 편집 팝오버가 열려 있는지(profile-edit.js, ADR-105 §5). Esc를 받는 아래의 패널이 팝오버에 먼저 양보한다. */
    profileEditOpen?: () => boolean;
    /** 설정 팝오버가 열려 있고 그 위에 다른 창(알림 창)이 없는지. 맨 위의 층일 때만 Esc가 팝오버를 닫는다. */
    settingsPopoverOnTop?: () => boolean;
    /** 판이 열린 채 다시 그린 상단 바의 새 단추를 판의 단추로 삼는다(calendar.js `adoptPickerTrigger`). 캘린더 모듈을 받기 전에는 없다. */
    adoptCalendarPickerTrigger?: (trigger: HTMLElement, view: "month" | "list" | "lectionary") => boolean;
    closeBookmarkDrawer?: () => void;
    // 지금 레이아웃에 보이는 북마크 목록 단추(제목 줄의 것, 큰 화면 성서 목록에서는 상단 바의 것, ADR-097 §2)
    visibleBookmarkListBtn?: () => HTMLElement | null;
    closeSaveModal?: () => void;
    closeNewFolderModal?: () => void;
    closeMergeModal?: () => void;
    closeImportModal?: () => void;
    closeConfirmModal?: () => void;
    closeDriveDisconnectModal?: () => void;
    renderBookmarkTree?: () => void;
    rerenderActiveBookmarkTree?: () => void;
    // bookmark-core.js — the move of pre-#205 verse ranges (coding-pitfalls §38): the stored list before the first
    // view (app.js), a merged sync document before it is saved (state-machine.js, optional for its unit harness).
    migrateStoredBookmarks: () => Promise<void>;
    migrateLegacyBookmarkDoc?: (doc: SyncDoc) => void;
    // route() calls these on every navigation (routing.js). bookmark.js re-exposes the
    // select-mode exit from bookmark-select.js; search.js owns the in-field book tokens.
    exitBookmarkSelectMode?: () => void;
    // bookmark.js re-exposes the select-mode entry too (its comment says for e2e; no test reads it today).
    enterBookmarkSelectMode?: () => void;
    syncSearchFields?: () => void;
    // search.js — patches the /search URL keeping the rest of its state (the tab-bar pill's clear keeps the book scope).
    navigateSearch?: (patch: { q?: string; page?: number; filterBooks?: string[] }) => void;
    // Bookmark reading view (ADR-035, bookmark-read.js) — resolves to the page title.
    renderBookmarkReadView: (folderId?: string | null) => Promise<string>;
    // Mobile tab-bar full-screen views (ADR-029 / P2). Always assigned at
    // module load; route() in views.js calls them on the mobile branch.
    // The chapter screen's ribbon (bookmark-ribbon.js through bookmark.js, ADR-096 §1).
    setRibbonChapter?: (chapter: { bookId: string, chapter: number } | null) => void;
    renderSettingsView: () => void;
    renderSearchView: (state?: { filterBooks?: string[] }) => Promise<void>;
    applyFontSize?: (size: number | string) => void;
    applySeasonBg?: (on: boolean) => void;
    /** js/pre-fetch.js가 둔 글꼴 목록(ADR-101). */
    fontCatalog: FontCatalog;
    applyTheme?: (theme: string) => void;
    applyCiteShow?: (on: boolean) => void;
    applyAudioShow?: (on: boolean) => void;
    // routing.js: redraws the open view when a synced setting changed what it shows; state-machine.js calls it,
    // and so does settings-ui.js when the settings popover closes.
    redrawIfSyncedSettingsChanged?: () => Promise<void> | undefined;
    // routing.js: draws the current address again. Every caller says what it does about a blocking window, the event and
    // the visit; undefined while it waits for the windows to close.
    redrawHere?: (how: { whenBlocked: "close" | (() => void), beforeEvent: boolean, pageView: boolean }) => Promise<void> | undefined;
    // Runs a chapter scroll-stop still waiting on its timer, before a panel fixes the body (routing.js, ADR-079 §1).
    flushReadingScroll?: () => void;
    // routing.js: draws a path in place of the current address (history.replaceState, no new entry) and sends no page
    // view. audio-engine.js moves the screen to the chapter playing next with it (ADR-073 §3).
    replaceRoute?: (path: string) => void;
    // app.js: whether the user has something in progress that moving the screen would lose: an open window, selected
    // verses or bookmarks, a search not yet run (ADR-067 §2's update check without the audio). audio-engine.js holds the
    // move to the next chapter while it is true (ADR-073 §3).
    userBusy?: () => boolean;
    // Manual SW update check — set by app.js inside registerServiceWorker()
    // so it can capture the registration and reuse showUpdateDialog() (ADR-075). Returns
    // a status object the caller can surface as transient feedback.
    checkForUpdates?: () => Promise<{ ok: boolean; status?: string; reason?: string }>;
    // 형식 확인(ADR-063 §5) — set by app.js at module load. data-fetch.js's loadVersion() calls it when this app
    // cannot read the server's data format: switch to the waiting service worker at once, or find one.
    requireAppUpdate?: () => void;
    // data-fetch.js: whether this app reads the format of the data the server has now (app.js `createDataChecker`).
    readsServerData?: () => Promise<boolean>;
    // 설정 「자동 업데이트」를 바꾼 뒤 settings-ui.js가 부른다(ADR-067 §3). 켜면 업데이트 모달을 닫고, 끄면 기다리는 새 버전의 모달을 띄운다(ADR-075 §2).
    applyAutoUpdateSetting?: () => void;
  }

  // App-layer functions still owned by app.js as of Phase 5 (ADR-018). Each
  // declared global is assigned via `window.X = X` by its owning module at
  // module-load time, so callers can use bare `openInstallModal()` etc. Migration
  // out of this global declaration as their owners ship in later phases:
  //   announce               → moves with $announce anchor (Phase 8 owner)
  //   openInstallModal       → install.js (Phase 4) — DONE
  //   maybeShowInstallNudge  → install.js (Phase 4) — DONE
  //   renderSearchResults, renderSearchView → search.js (Phase 5) — DONE
  //   openDriveDisconnectModal → bookmark.js (Phase 6) or stays
  //   clearAllCaches         → settings-ui? or app-main (Phase 8)
  //   parsePath, route, navigate → views.js (Phase 7)
  //   setTitle                   → views.js (Phase 7)
  //   hideAudioBar               → audio player section (Phase 7)
  function announce(msg: string): void;
  function openInstallModal(lead?: string): void;
  function maybeShowInstallNudge(): void;
  // Bookmark utility helpers (Phase 6a — js/app/bookmark.js). Module-load
  // assigns these to globalThis so app.js's Phase 6b territory (UI / tree
  // / modals / drawer handlers) can call them as bare globals until those
  // callers move into bookmark.js in Phase 6b.
  function parseVerseSpec(spec: string): Array<{ start: number; end: number; part?: string }>;
  function selectedVersesToSpec(refs: string[]): string;
  function mergeVerseSpecs(specA: string, specB: string): string;
  // bookmark-core QUERY helpers are ESM-only now (see Window interface note above).
  function moveBookmarkItem(draggedId: string, targetId: string, position: "before" | "after" | "into"): void;
  function closeSwipedRow(except: HTMLElement | null): void;
  function _setupDragHandle(li: HTMLElement, row: HTMLElement): void;
  function resetSwipedRow(): void;
  function closeSwipedRowIfOutside(target: EventTarget | null): void;
  // Phase 6b — bookmark UI surface. Module-load assigns these to globalThis
  // so app.js's Phase 7 territory (Views / Routing / chapter rendering /
  // initBookmarkSheetDrag) can call them as bare globals.
  // Phase 7a — views.js: data fetching + rendering helpers +
  // initScrollElevation. Module-load assigns these to globalThis so app.js's
  // Phase 7b territory (Views/Routing/Audio Player) can call them as bare
  // globals.
  function loadBooks(): Promise<BooksData>;
  function loadVersion(): Promise<string>;
  function loadChapter(bookId: string, chapter: number): Promise<BibleChapter>;
  function loadPrologue(bookId: string): Promise<BiblePrologue>;
  function setTitleWithChapterPicker(book: BookEntry, currentCh: number): void;
  function buildDivisionTabs(activeDivision: string): HTMLElement;
  // Partial like views.js DIVISION_LABELS — a lookup by an arbitrary string can miss.
  function divisionLabels(): Readonly<Partial<Record<string, string>>>;
  function divisionOrder(): string[];
  function effectiveDivision(book: BookEntry): string;
  // 「성서 목록으로」 destination — `/bible` on the large layout, the book's own tab on the phone (전례시편 · 송가 are in 「성시」).
  function bookListPath(book: BookEntry): string;
  // The book list's own address (`/bible`), where the 성서 tab goes with no Bible screen remembered (ADR-090 §3).
  function bibleListPath(): string;
  function initScrollElevation(): void;
  // (Phase 7a's temporary DIVISION_LABELS / OT_SUBCATEGORY{,_ORDER,_LABELS}
  // global declares were removed in Phase 7b — all callers now live inside
  // views.js so the bare-global hop is unnecessary.)
  // Google Analytics gtag wrapper (gtag-init.js) — module-load assigns
  // `window.gtag = gtag`. Declared as bare global so views.js's
  // trackPageView can `typeof gtag === "function"` guard + call directly.
  function gtag(...args: any[]): void;
  const dataLayer: any[];
  function setPendingBookFocus(bookId: string): void;
  function buildBookmarkHeaderBtn(bookId?: string | null, chapter?: number | null): HTMLButtonElement;
  function openBookmarkDrawer(bookId: string | null, chapter: number | null, returnFocusEl?: HTMLElement | null): void;
  function closeBookmarkDrawer(): void;
  function closeSaveModal(): void;
  function closeNewFolderModal(): void;
  function closeMergeModal(): void;
  function closeImportModal(): void;
  function closeConfirmModal(): void;
  function renderBookmarkTree(target?: HTMLElement): void;
  function enterVerseSelectMode(bookId: string, chapter: number): void;
  function exitVerseSelectMode(): void;
  function updateVerseSelectionBoundaries(article: Element | null): void;
  function updateVerseSelectBar(): void;
  function initBookmarkSheetDrag(): void;
  function initBookmarkDrawerResize(): void;
  function renderSearchResults(query: string, page: number, autoNavigate?: boolean, opts?: { filterBooks?: string[]; group?: "psalter" | "lectionary" | null; book?: string | null }): Promise<void>;
  function renderSearchView(state?: { filterBooks?: string[] }): Promise<void>;
  function isMobile(): boolean;
  function highlightTextNodes(nodes: ReadonlyArray<Text>, query: string | null): void;
  function consumeSearchAutoNavigate(): boolean;
  function openDriveDisconnectModal(): void;
  function closeDriveDisconnectModal(): void;
  function clearAllCaches(): Promise<void>;
  // routing.js — the view-discriminated route descriptor (`Route` above).
  function parsePath(): Route;
  function route(opts?: { pageView?: boolean, redraw?: boolean, followsAudio?: boolean }): Promise<void>;
  function navigate(path: string): void;
  function setTitle(text: string): void;
  // views.js — fit the title row again (audio-player.js, after the headphone button joins or leaves its left end, ADR-100 §2).
  function applyTitleCompactness(): void;
  function hideAudioBar(): void;
  // views.js — the search view's full-screen failure, drawn in the results' place (ADR-048 §6).
  function renderSearchFailure(title: string, target: HTMLElement): void;
}

// ── 감사성찬례 예식문(js/app/eucharist-rite.js, docs/design/eucharist-rite.md) ─────────────

/** 특정문의 id — 데이터 `lectionary/eucharist-rite.json`의 `propers.sets` 키. */
export type ProperSetId =
  | "advent" | "christmas" | "epiphany" | "lent-early" | "lent-late" | "maundy-thursday"
  | "easter" | "ascension" | "pentecost" | "trinity" | "corpus-christi" | "all-saints" | "ordinary"
  | "saints" | "mary" | "apostles" | "dedication" | "baptism" | "unity" | "burial" | "marriage"
  | "special-needs" | "nation" | "healing";

/** 예식문이 읽는 그날 — 전례독서 화면 모델에서 `eucharistDayOf`로 만든다. */
export type EucharistDay = {
  date: string;
  season: LiturgicalSeason;
  sunday: boolean;
  observanceId: string;
  kind: "sanctoral" | "temporal" | string;
  rank: string;
  sanctoralClass: string | null;
};

/** 그날의 처음 값 — 기원송가(1 기리에, 2 거룩하신 하느님, 3 우리에게 오시어, 4 영광송), 신경(1 니케아, 2 사도신경). */
export type EucharistDefaults = { kyrie: 1 | 2 | 3 | 4; creed: 1 | 2; easterDismissal: boolean; lent: boolean };

/**
 * 예식문에서 고른 것(주소의 값처럼 1부터, ADR-086 §1). 없거나 범위 밖이면 그날의 처음 값이다. `decalogue`는 사순절 죄의 고백(1 죄의 고백,
 * 2 십계명, 3 참회연도), `litany`는 사순절 개회예식(1 통상, 2 대연도), `veneration`은 성 금요일 십자가 경배(1 책망가, 2 십자가 찬가), `vigil`은
 * 부활밤 구약 독서의 번호(1-7)다.
 */
export type EucharistPicks = Partial<Record<
  "form" | "creed" | "intercession" | "ep" | "acclamation" | "decalogue" | "litany" | "veneration" | "vigil"
  | "alleluia" | "preface", number>>;
export type EucharistPickParam = keyof EucharistPicks;

/** 예식문에 넣는 그날의 독서 칸(전례독서 화면 모델의 `slots`에서). 2독서가 없는 날(주간)이 있다. */
export type EucharistReadings = { first?: ReadingSlot; psalm: ReadingSlot; second?: ReadingSlot; gospel: ReadingSlot };

/**
 * 예식문 데이터(`lectionary/eucharist-rite.json`)의 인쇄된 단락. 모양은 성무일과의 `RiteLine`과 같고, 다음을 더한다.
 * `replace`는 그날의 특정문이 대신하는 단락(`psalm`이면 시편이 대신하는 안내), `acclamation`은 성찬기도 1, 2양식에 인쇄된 기념환호송의 번호,
 * `when`은 쓰는 철(파송), `n`은 십계명의 번호다.
 */
export interface EucharistItem {
  type: "text" | "rubric" | "verse";
  page?: number;
  role?: "celebrant" | "leader" | "people";
  mark?: string;
  lines?: string[];
  text?: string;
  continues?: boolean;
  blank_before?: boolean;
  replace?: "exhortation" | "peace" | "offertory" | "postcommunion" | "blessing" | "psalm";
  acclamation?: number;
  when?: "easter" | "not-easter";
  n?: number;
  qa?: "문" | "답";
  printed_n?: number;
}
/** 그날의 것을 넣는 자리. 1형식은 collect, first, second, gospel_acclamation, gospel, preface, acclamation, 2형식은 kyrie, collect, readings, gospel, creed, sanctus(2형식의 kyrie와 sanctus는 싣지 않는다). */
export interface EucharistSlot { type: "slot"; name: string; when?: "easter" | "not-easter" }
/** 성찬기도 양식 안의 소제목(「거룩하시다 Sanctus」). */
export interface EucharistHeading { type: "heading"; title: string; page?: number }
/** 번호를 붙여 인쇄된 선택지 하나(파송의 세 문장). */
export interface EucharistOption { type: "option"; n: number; items: EucharistEntry[]; when?: "easter" | "not-easter"; page?: number }
/** 고르는 묶음(기원송가, 신앙고백, 교회와 세상을 위한 기도, 성찬기도, 성 금요일의 십자가 경배). */
export interface EucharistGroup {
  type: "group";
  group: "kyrie" | "creed" | "intercession" | "prayer" | "veneration";
  options: Array<{ title: string; n?: number; page?: number; items: EucharistEntry[] }>;
}
/** 특별절기 예식에 인쇄된 성서독서 표 한 줄. `label`은 그 앞의 해의 안내(「가해」). */
export interface EucharistRefs { type: "refs"; label?: string; cells: string[]; page?: number }
/** 부활밤 구약 독서 하나(138-141쪽). `items`는 독서 뒤의 본기도다. */
export interface EucharistLesson { type: "lesson"; n: number; title: string; source: string; items: EucharistItem[]; page?: number }
export type EucharistEntry = EucharistItem | EucharistSlot | EucharistHeading | EucharistOption | EucharistGroup | EucharistRefs | EucharistLesson;
export interface EucharistSection { title: string; page?: number; items: EucharistEntry[] }
export interface EucharistPart { title: string; page?: number; sections: EucharistSection[] }
export interface EucharistRite { id: string; title: string; pages?: number[]; intro?: EucharistItem[]; parts: EucharistPart[] }
/** 특별절기 예식(110-146쪽). `days`는 그 예식을 쓰는 전례일 id다. 제목이 없는 부와 소제목이 있다(부활밤 밖의 부, 말씀의 전례 첫머리). */
export interface EucharistSpecialRite {
  id: string; title: string; pages?: number[]; days: string[]; intro?: EucharistItem[];
  parts: Array<{ title: string | null; page?: number; sections: Array<{ title: string | null; page?: number; items: EucharistEntry[] }> }>;
}
/** 여러 가지 연도(219-228쪽). `end`는 대연도에서 감사성찬례가 싣는 항목의 수다(222쪽의 기도와 「⦿ 아멘」까지). */
export interface EucharistLitany { id: "great" | "penitential" | "pastoral"; title: string; pages?: number[]; rubrics?: EucharistItem[]; items: EucharistEntry[]; end?: number }

/** 특정문 하나의 일곱 자리. */
export type EucharistProperPartId = "exhortation" | "gospel_acclamation" | "peace" | "offertory" | "preface" | "postcommunion" | "blessing";
/**
 * 특정문 한 부분. `items`는 선택지 앞에 함께 싣는 글(선택지가 없으면 그 글 전체), `options`는 번호 선택지(`label`은 인쇄된 이름), `rubrics`는 앞의 안내다.
 * `lent_response`는 「(또는 그리스도여, …)」가 함께 인쇄된 복음환호송의 사순절 응답이다.
 */
export interface EucharistProperPart {
  title: string;
  page?: number;
  rubrics?: EucharistItem[];
  items?: EucharistItem[];
  options?: Array<{ n: number; label?: string; items: EucharistItem[] }>;
  lent_response?: string;
}
export interface EucharistProperSet {
  id: ProperSetId;
  title: string;
  page?: number;
  group: "season" | "feast";
  rubrics?: EucharistItem[];
  parts: Partial<Record<EucharistProperPartId, EucharistProperPart>>;
}
/** `lectionary/eucharist-rite.json`. 「사목을 위한 연도」(`pastoral`)는 데이터에만 있고 앱은 쓰지 않는다(설계 §6-2). */
export interface EucharistRiteDoc {
  meta?: { source?: string; note?: string };
  notes?: unknown[];
  rites: EucharistRite[];
  propers: { intro?: EucharistItem[]; sets: EucharistProperSet[] };
  decalogue: { title: string; page?: number; items: EucharistItem[] };
  special?: EucharistSpecialRite[];
  litanies?: EucharistLitany[];
}

// ── 가까운 교회 찾기(js/app/churches.js, ADR-111, 설계 docs/design/church-finder.md) ─────────────

/** 위도와 경도(도). */
export type ChurchPoint = { lat: number; lng: number };

/**
 * 화면이 쓰는 교회 하나 — 데이터 `lectionary/churches.json`(설계 §8.2)의 줄을 `parseChurches`가 고른 것. 없는 값은 빈 글이다.
 * 좌표는 주소가 있고 두 값이 다 맞을 때만 있다.
 */
export type Church = {
  id: string;
  name: string;
  diocese: string;
  deanery: string;
  address: string;
  tel: string;
  web: string;
  lat?: number;
  lng?: number;
};

/**
 * 찾기 화면이 지도 모듈(`church-map.js`의 `mountChurchMap`, 지도 PR #1248)에 넘기는 값(설계 §4.5 「앱 쪽 모듈」). `churches`는 화면의 교회 목록이다
 * (좌표가 없는 교회는 점이 없다). `opened`는 그 기기가 「지도 보기」를 누른 적이 있는지다. 누르면 `onOpenMap`, 지도의 둥근 「위치 찾기」는
 * `onLocate`, 점은 `onPick`, 「이 지도에서 다시 찾기」는 `onSearchHere`다. 휴대폰의 교회 화면은 그 교회만 보이므로 `onLocate`와 `onSearchHere`를
 * 넘기지 않고, 그러면 두 단추가 없다.
 */
export type ChurchMapMountOptions = {
  churches: ReadonlyArray<{ id: string; name: string; lat?: number; lng?: number }>;
  selected: string | null;
  opened: boolean;
  hasList?: boolean;
  view?: { center: ChurchPoint; zoom: number } | null;
  searchHere?: boolean;
  onOpenMap: () => void;
  onLocate?: () => void;
  onPick: (id: string) => void;
  onSearchHere?: (view: { center: ChurchPoint; zoom: number }) => void;
  onMove?: (view: { center: ChurchPoint; zoom: number }) => void;
};

/** 지도 모듈이 돌려주는 것. `select`는 목록에서 고른 교회를 지도에 표시하고, `showNearby`는 동의하고 받은 위치로 지도를 옮긴다. */
export type ChurchMapHandle = {
  select: (id: string | null) => void;
  showNearby: (near: { position: ChurchPoint; nearestIds: string[]; keepView?: boolean }) => void;
  destroy: () => void;
};

/** `setChurchMap`이 받는 것: 지도 모듈의 `mountChurchMap`. */
export type ChurchMapMount = (slot: HTMLElement, options: ChurchMapMountOptions) => ChurchMapHandle;
