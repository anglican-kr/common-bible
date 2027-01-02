// @ts-check

// All localStorage-backed load/save helpers. Each save also notifies the
// sync layer (window.syncStoreV2 + window.driveSync) when applicable, so
// settings/bookmarks/reading-position changes propagate to Drive.
//
// Module pattern: ES module + window.appStorage assignment. Phase 2 of the
// app.js modularization (ADR-018). This file is loaded as
// `<script type="module">` (rather than the multi-script `defer` baseline
// used by helpers.js) so its function declarations and `@typedef`s are
// confined to module scope — without this, names like `saveBookmarks` /
// `loadBookmarks` collide with store-v2.js (sync layer) at the TypeScript
// global level. See ADR-018 §"채택 방식 — module-vs-script 예외".

/** @typedef {import("../types.js").AppStorage} AppStorage */

// The return type is declared so a helper missing from `AppStorage` (types.d.ts) fails typecheck here, not
// later in whichever module destructures it (helpers.js does the same for `AppHelpers`).
window.appStorage = (/** @returns {AppStorage} */ () => {
  /** @typedef {import("../types.js").ReadingPosition} ReadingPosition */
  /** @typedef {import("../types.js").AudioPosition} AudioPosition */
  /** @typedef {import("../types.js").SearchHistoryList} SearchHistoryList */
  /** @typedef {import("../types.js").SearchHistoryEntry} SearchHistoryEntry */
  /** @typedef {import("../types.js").ThemeMode} ThemeMode */
  /** @typedef {import("../types.js").FontRole} FontRole */
  /** @typedef {import("../types.js").FontChoice} FontChoice */
  /** @typedef {import("../types.js").BookOrderKind} BookOrderKind */
  /** @typedef {import("../types.js").BookmarkTreeNode} BookmarkTreeNode */
  /** @typedef {import("../types.js").BookmarkTreeBookmark} BookmarkTreeBookmark */
  /** @typedef {import("../types.js").SyncFlatItem} SyncFlatItem */
  /** @typedef {import("../types.js").SaveOutcome} SaveOutcome */
  /** @typedef {import("../types.js").InstallNudgeState} InstallNudgeState */
  /** @typedef {import("../types.js").OfficeBody} OfficeBody */
  /** @typedef {import("../types.js").OfficeCanticles} OfficeCanticles */
  /** @typedef {import("../types.js").SunsetPlace} SunsetPlace */
  /** @typedef {import("../types.js").LaunchPalette} LaunchPalette */
  // ── Storage keys (private to this module) ──
  const STORAGE_KEY = "bible-last-read";
  const FONT_SIZE_KEY = "bible-font-size";
  const THEME_KEY = "bible-theme";
  const BOOK_ORDER_KEY = "bible-book-order";
  // 설정 「절기에 맞춰 바탕색 적용」(ADR-088 §3). "1"/"0" 또는 sync가 쓰는 "true"/"false". 키가 없으면 켬이다
  const SEASON_BG_KEY = "bible-season-bg";
  // 다음에 열 때 시작 화면을 칠할 색(ADR-088 §8). settings-ui.js가 적고 js/pre-fetch.js가 첫 화면을 그리기 전에 읽는다. 로컬 전용
  const LAUNCH_PALETTE_KEY = "bible-launch-palette";
  // 「읽던 페이지에서 시작」(`bible-startup`)과 「시작 화면」(`bible-start-page`)은 3.0에서 없앴다(ADR-090 §4). 그 값은 읽지도 지우지도
  // 않는다. 옛 버전의 기기와 동기화로 오가고, 앱을 되돌리면 다시 쓴다(ADR-090 §8)
  const CITE_SHOW_KEY = "bible-cite-show"; // "1"/"0" (saveCiteShow) or "true"/"false" (sync applyToLegacyKeys); default ON when unset
  const AUDIO_SHOW_KEY = "bible-audio-show"; // "1"/"0" or "true"/"false" via sync; default ON when unset
  // 장이 끝나면 다음 장을 이어서 재생할지. 기본은 켬이다(ADR-073 §1). "1"/"0" 또는 sync가 쓰는 "true"/"false"
  const AUDIO_CONTINUOUS_KEY = "bible-audio-continuous";
  const AUDIO_POS_KEY = "bible-audio-pos";
  // 큰 화면의 플레이어(ADR-100 §2, §5, §6): 숨겼는지, PC에 붙였는지, 옮긴 자리. 기기마다 창이 달라 동기화하지 않는다. 로컬 전용
  const AUDIO_PLAYER_KEY = "bible-audio-player";
  const AUDIO_HEARD_KEY = "bible-audio-heard"; // heard ranges per chapter; not synced (설계 reading-progress §5)
  const BOOKMARK_KEY = "bible-bookmarks";
  // 큰 화면의 패널마다 왼쪽에 둘지 오른쪽에 둘지(ADR-104 §6). {"bookmarks":"left"} 같은 객체. 기기의 화면에 맞춘 선택이라 동기화하지 않는다. 로컬 전용
  const PANEL_SIDES_KEY = "bible-panel-sides";
  const INSTALL_NUDGE_KEY = "bible-install-nudge";
  const SEARCH_HISTORY_KEY = "bible-search-history";
  // ADR-038 §3 — 전례독서 뷰의 연중 주일 트랙 선택(카드 「연속 독서」, 「복음 주제」). 값 하나 "1" | "2" — 마지막으로 고른 트랙이 날짜 · 해와
  // 무관하게 기본값이다(사용자 결정 2026-10-13 · ADR-036 §2 독서 연속성). 로컬 전용.
  const LECTIONARY_TRACK_KEY = "bible-lectionary-track";
  // ADR-038 §3 — 전례독서의 독서 카드를 접어 두었는가. 값 "1"이면 접음이고, 없으면 펼침이다. 한 번 접으면 모든 날에 접힌
  // 채로 보인다(사용자 결정 2026-11-05). 로컬 전용.
  const LECTIONARY_CARDS_FOLDED_KEY = "bible-lectionary-cards-folded";
  const LECTIONARY_ALT_SHOW_KEY = "bible-lectionary-alt-show"; // "1"/"0" or "true"/"false" via sync; default OFF when unset
  // 설정 「전례/예식문 보기」(ADR-086 §1, ADR-059 §1). 감사성찬례 탭과 성무일과 탭이 함께 읽는다. "readings" | "rite"; unset = "rite"
  const OFFICE_BODY_KEY = "bible-office-body";
  const OFFICE_CANTICLES_KEY = "bible-office-canticles"; // "printed" | "weekly"; unset = "printed" (ADR-059 §1, 요일별 송가)
  // 설정 「해 질 때 저녁기도」의 위치 `{lat, lon, zone}`. 없거나 `false`면 꺼짐이다. 동기화한다(ADR-074 §4, ADR-112 §3)
  const SUNSET_PLACE_KEY = "bible-sunset-place";
  // 설정 「화면 꺼짐 방지」(ADR-065). 값은 마지막 사용 뒤 화면을 켜 둘 분이고, 끔(0)이면 키를 지운다. 기기마다 따로라
  // 동기화하지 않는다(§3). 2.4까지의 슬라이더(끔이 첫 눈금)도 이 키를 같은 뜻으로 읽고 쓴다(§7).
  const KEEP_AWAKE_KEY = "bible-keep-awake-minutes";
  // 「화면 꺼짐 방지」 슬라이더에서 고른 분(ADR-065 §1, §7). 끈 동안에도 남아 다시 켤 때의 시간이 된다. 옛 버전은 읽지 않는다.
  const KEEP_AWAKE_CHOSEN_KEY = "bible-keep-awake-chosen";
  const KEEP_AWAKE_FIRST = 30;
  // 설정 「자동 업데이트」(ADR-067 §3). 처음에는 켬이라 키가 없고, 끄면 "0"을 둔다. 동기화하고, 켬을 받으면 "true"다(ADR-112 §1).
  const AUTO_UPDATE_KEY = "bible-auto-update";
  // 설정 「디버그 모드」(ADR-077 §1). "1"은 켬, "0"은 끔이다. 키가 없으면 dev 호스트는 켬, 운영은 끔이다. 기기마다 따로라
  // 동기화하지 않는다. 바뀌면 같은 탭에는 `debug-setting` 이벤트로, 다른 탭에는 storage 이벤트로 알린다(`watchDebug`).
  const DEBUG_KEY = "bible-debug";
  // 설정 「키보드 단축키」(ADR-091 §8, WCAG 2.1.4). 처음에는 켬이라 키가 없고, 끄면 "0"을 둔다. 기기마다 따로라 동기화하지 않는다.
  const KEY_SHORTCUTS_KEY = "bible-key-shortcuts";
  // 소속교회(ADR-041 §6, §8). 값은 데이터 본당 표의 교회 식별자(`church_id`, 무작위 6자)이고 빈 문자열은 선택 안 함이다.
  // 해제도 빈 문자열로 저장한다. 동기화가 기기에 쓸 때 `null`은 건너뛰어(`applyToLegacyKeys`) 해제가 다른 기기로 가지 않는다.
  const PARISH_KEY = "bible-parish";
  // 세례명(ADR-041 §5, §8). 값은 데이터 성인 표의 성인 식별자(`sanctoral.json`의 `saints[].id`, 무작위 6자)이고 빈 문자열은
  // 선택 안 함이다. 해제를 빈 문자열로 저장하는 까닭은 소속교회와 같다.
  const BAPTISMAL_SAINT_KEY = "bible-baptismal-saint";
  // ADR-038 §1 — 마지막 캘린더 보기의 주소. 캘린더 탭과 전례독서 머리의 오른쪽 단추가 쓴다. 앱을 다시 열어도 이어진다(사용자 결정 2026-11-07). 로컬 전용.
  const CALENDAR_LAST_VIEW_KEY = "bible-calendar-last-view";
  const SEARCH_HISTORY_MAX = 30; // storage cap (LRU)

  // ── UI-shared constants (consumed by settings-ui in Phase 3) ──
  const FONT_SIZES = [16, 18, 20, 22, 24];
  // 「화면 꺼짐 방지」 슬라이더의 눈금(분, ADR-065 §1). 끔은 스위치가 맡는다.
  const KEEP_AWAKE_STOPS = [5, 10, 15, 30, 60, 120];
  const DEFAULT_FONT_SIZE = 18;

  // ── Reading position ──

  // A page that may not write the account's data — another tab changed the remembered account and this page reloads
  // (ADR-082 §2) — leaves the reading position and the legacy bookmark key alone: this file writes them directly, past
  // the sync store's guard. The settings keys are left out on purpose: a setting changed in another tab at that moment
  // may reach the new account; small, accepted.
  /** @returns {boolean} */
  const accountWritable = () => window.syncAccounts?.writable() !== false;

  /**
   * @param {string} bookId
   * @param {number | "prologue"} chapter
   * @param {number | null} [verse]
   */
  function saveReadingPosition(bookId, chapter, verse = null) {
    if (!accountWritable()) return;
    try {
      const val = { bookId, chapter, verse };
      const json = JSON.stringify(val);
      const changed = localStorage.getItem(STORAGE_KEY) !== json;
      localStorage.setItem(STORAGE_KEY, json);
      // Local form (verse: number|null) intentionally diverges from the synced
      // LastReadValue (verseSpec?: string). Excess properties on a variable
      // are not checked at the call site, so this is safe.
      window.syncStoreV2?.saveLastRead(/** @type {import("../types.js").LastReadValue} */ (val));
      // 읽던 위치는 저장할 때 바로 동기화하지 않는다. 읽기를 멈추고 10초 뒤에, 1분에 한 번까지 동기화한다(사용자 결정
      // 2026-12-16, ADR-079 §1). 그 시각은 drive-sync.js가 잰다. Re-saving the same position (re-rendering the chapter)
      // tells nothing: there is nothing new to upload.
      if (changed) window.driveSync?.positionSaved?.();
    } catch (_) {}
  }

  /** @returns {ReadingPosition | null} */
  function loadReadingPosition() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      // Shape relies on saveReadingPosition writers; not validated at runtime.
      return /** @type {ReadingPosition} */ (JSON.parse(raw));
    } catch (_) {
      return null;
    }
  }

  function clearReadingPosition() {
    if (!accountWritable()) return;
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
  }

  // ── Audio time ──

  /**
   * @param {string} bookId
   * @param {number} chapter
   * @param {number} time
   */
  function saveAudioTime(bookId, chapter, time) {
    try {
      localStorage.setItem(AUDIO_POS_KEY, JSON.stringify({ bookId, chapter, time }));
    } catch (_) {}
  }

  /**
   * @param {string} bookId
   * @param {number} chapter
   * @returns {number | null}
   */
  function loadAudioTime(bookId, chapter) {
    try {
      const raw = localStorage.getItem(AUDIO_POS_KEY);
      if (!raw) return null;
      /** @type {AudioPosition} */
      const pos = JSON.parse(raw);
      if (pos && pos.bookId === bookId && pos.chapter === chapter && pos.time > 0) return pos.time;
    } catch (_) {}
    return null;
  }

  function clearAudioTime() {
    try { localStorage.removeItem(AUDIO_POS_KEY); } catch (_) {}
  }

  /** @returns {import("../types.js").HeardStore} */
  function loadAudioHeard() {
    try {
      const v = JSON.parse(localStorage.getItem(AUDIO_HEARD_KEY) || "null");
      if (v && typeof v === "object" && !Array.isArray(v)) return v;
    } catch (_) {}
    return {};
  }

  /** @param {import("../types.js").HeardStore} store */
  function saveAudioHeard(store) {
    try { localStorage.setItem(AUDIO_HEARD_KEY, JSON.stringify(store)); } catch (_) {}
  }

  // ── BEGIN SEARCH HISTORY HELPERS ──
  // Local-only (not Drive-synced — see ADR-014). Whitespace-normalized queries,
  // LRU-deduped, capped at SEARCH_HISTORY_MAX. Each entry now carries a `ts`
  // (search time) so the /search recents list can show an absolute date
  // (ADR-014 개정 2026-06-07). Stored shape is `[{ q, ts }]`; legacy `string[]`
  // is migrated on read (ts → null). loadSearchHistory() keeps returning
  // `string[]` (queries) for the header dropdown + existing callers; the dated
  // view uses loadSearchHistoryEntries().

  /** @param {unknown} q @returns {string} */
  function normalizeSearchQuery(q) {
    return String(q || "").trim().replace(/\s+/g, " ");
  }

  /** @returns {SearchHistoryEntry[]} */
  function loadSearchHistoryEntries() {
    try {
      const rawStr = localStorage.getItem(SEARCH_HISTORY_KEY);
      if (!rawStr) return [];
      const raw = JSON.parse(rawStr);
      if (!Array.isArray(raw)) return [];
      /** @type {SearchHistoryEntry[]} */
      const entries = [];
      for (const item of raw) {
        // Legacy format: bare query string (no timestamp).
        if (typeof item === "string") {
          if (item.length > 0) entries.push({ q: item, ts: null });
        } else if (item && typeof item.q === "string" && item.q.length > 0) {
          entries.push({ q: item.q, ts: typeof item.ts === "number" ? item.ts : null });
        }
      }
      return entries.slice(0, SEARCH_HISTORY_MAX);
    } catch (_) {
      return [];
    }
  }

  /** @returns {SearchHistoryList} */
  function loadSearchHistory() {
    return loadSearchHistoryEntries().map((e) => e.q);
  }

  /** @param {SearchHistoryEntry[]} entries */
  function saveSearchHistoryEntries(entries) {
    try {
      localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(entries.slice(0, SEARCH_HISTORY_MAX)));
    } catch (_) {}
  }

  /**
   * Legacy API: accepts a `string[]` (or entry array) and persists it. Strings
   * are stored with `ts: null`. Kept for API/back-compat; the timestamped path
   * is pushSearchHistory.
   * @param {SearchHistoryList | SearchHistoryEntry[]} list
   */
  function saveSearchHistory(list) {
    const entries = list.map((item) =>
      typeof item === "string" ? { q: item, ts: null } : { q: item.q, ts: item.ts ?? null });
    saveSearchHistoryEntries(entries);
  }

  /** @param {string} q @returns {SearchHistoryList} */
  function pushSearchHistory(q) {
    const norm = normalizeSearchQuery(q);
    if (!norm) return loadSearchHistory();
    const entries = loadSearchHistoryEntries().filter((e) => e.q !== norm);
    entries.unshift({ q: norm, ts: Date.now() });
    const trimmed = entries.slice(0, SEARCH_HISTORY_MAX);
    saveSearchHistoryEntries(trimmed);
    return trimmed.map((e) => e.q);
  }

  /** @param {string} q @returns {SearchHistoryList} */
  function removeSearchHistory(q) {
    const norm = normalizeSearchQuery(q);
    const entries = loadSearchHistoryEntries().filter((e) => e.q !== norm);
    saveSearchHistoryEntries(entries);
    return entries.map((e) => e.q);
  }

  /** @returns {SearchHistoryList} */
  function clearSearchHistory() {
    try { localStorage.removeItem(SEARCH_HISTORY_KEY); } catch (_) {}
    return [];
  }
  // ── END SEARCH HISTORY HELPERS ──

  /**
   * 설정 「전례/예식문 보기」의 두 값(ADR-086 §1, ADR-059 §1). 끄면 독서만(`readings`), 켜면 예식문 전체(`rite`)다. 이름은 2026-12-16까지의
   * 세그먼트 「성무일과」의 단추 글이다.
   * @type {Record<OfficeBody, { label: string }>}
   */
  const OFFICE_BODIES = {
    readings: { label: "독서만" },
    rite: { label: "예식문 전체" },
  };

  // ── Cite/note visibility (ADR-022) ──

  /** @returns {boolean} */
  function loadCiteShow() {
    const v = localStorage.getItem(CITE_SHOW_KEY);
    if (v === null) return true;  // default ON (ADR-022 §6)
    // Accept both this module's "1"/"0" save format and the JSON-serialized
    // "true"/"false" written by sync's applyToLegacyKeys (which always passes
    // non-string values through JSON.stringify). Without this, a cite=true
    // value round-tripped through Drive sync is read back as false on next
    // cold start, causing the setting to appear to reset.
    return v === "1" || v === "true";
  }

  /** @param {boolean} on */
  function saveCiteShow(on) {
    try {
      localStorage.setItem(CITE_SHOW_KEY, on ? "1" : "0");
      window.syncStoreV2?.saveSetting("citeShow", on);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  // ── Audio player visibility ──

  /** @returns {boolean} */
  function loadAudioShow() {
    const v = localStorage.getItem(AUDIO_SHOW_KEY);
    if (v === null) return true;  // default ON
    // Mirrors loadCiteShow's tolerance for the JSON-serialized "true"/"false"
    // shape that sync's applyToLegacyKeys writes back.
    return v === "1" || v === "true";
  }

  /** @param {boolean} on */
  function saveAudioShow(on) {
    try {
      localStorage.setItem(AUDIO_SHOW_KEY, on ? "1" : "0");
      window.syncStoreV2?.saveSetting("audioShow", on);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  /** @returns {boolean} */
  function loadAudioContinuous() {
    const v = localStorage.getItem(AUDIO_CONTINUOUS_KEY);
    if (v === null) return true;  // default ON (ADR-073 §1)
    // Same tolerance as loadAudioShow for sync's JSON-boolean strings.
    return v === "1" || v === "true";
  }

  /** @param {boolean} on */
  function saveAudioContinuous(on) {
    try {
      localStorage.setItem(AUDIO_CONTINUOUS_KEY, on ? "1" : "0");
      window.syncStoreV2?.saveSetting("audioContinuous", on);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  // ── The large layout's player (ADR-100) ──

  /**
   * Read the large layout's player state: hidden, docked on the PC, and where it was moved (`at`: "top", or the floating
   * bar's centre as fractions of the window). Anything unreadable falls back to the start: shown, floating, in its
   * first place.
   * @returns {import("../types.js").AudioPlayerPrefs}
   */
  function loadAudioPlayerPrefs() {
    /** @type {import("../types.js").AudioPlayerPrefs} */
    const prefs = { hidden: false, docked: false, at: null };
    try {
      const raw = JSON.parse(localStorage.getItem(AUDIO_PLAYER_KEY) ?? "null");
      if (!raw || typeof raw !== "object") return prefs;
      prefs.hidden = raw.hidden === true;
      prefs.docked = raw.docked === true;
      const at = raw.at;
      if (at === "top") prefs.at = "top";
      else if (at && typeof at === "object" && Number.isFinite(at.x) && Number.isFinite(at.y)) {
        prefs.at = { x: Math.min(1, Math.max(0, at.x)), y: Math.min(1, Math.max(0, at.y)) };
      }
    } catch { /* unreadable: the start */ }
    return prefs;
  }

  /** @param {import("../types.js").AudioPlayerPrefs} prefs */
  function saveAudioPlayerPrefs(prefs) {
    try { localStorage.setItem(AUDIO_PLAYER_KEY, JSON.stringify(prefs)); } catch { /* storage blocked: kept until reload */ }
  }

  // ── The large layout's panel places (ADR-104 §6, ADR-106 §8) ──

  /** A side only, or a cell of a side (ADR-106 §1). */
  const PANEL_PLACES = ["left", "right", "left-top", "left-bottom", "right-top", "right-bottom"];

  /**
   * Where each registered panel stands, by its id: a side, or a cell of a side. Unknown keys (a newer version's panels) are
   * kept; any other value is dropped. Unreadable or malformed → {}.
   * @returns {Record<string, import("../types.js").PanelPlace>}
   */
  function loadPanelSides() {
    try {
      const raw = JSON.parse(localStorage.getItem(PANEL_SIDES_KEY) || "{}");
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
      /** @type {Record<string, import("../types.js").PanelPlace>} */
      const out = {};
      for (const [k, v] of Object.entries(raw)) if (PANEL_PLACES.includes(v)) out[k] = /** @type {import("../types.js").PanelPlace} */ (v);
      return out;
    } catch { return {}; }
  }

  /**
   * Store one panel's place, keeping the others. Blocked storage: the caller's copy keeps it until reload.
   * @param {string} id @param {import("../types.js").PanelPlace} side
   */
  function savePanelSide(id, side) {
    try {
      // Only this key changes: a value a newer version wrote for another panel is kept as it is.
      /** @type {unknown} */
      let raw = {};
      try { raw = JSON.parse(localStorage.getItem(PANEL_SIDES_KEY) || "{}"); } catch { raw = {}; }
      /** @type {Record<string, unknown>} */
      const sides = raw && typeof raw === "object" && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : {};
      sides[id] = side;
      localStorage.setItem(PANEL_SIDES_KEY, JSON.stringify(sides));
    } catch { /* storage blocked: kept until reload */ }
  }

  // ── Font size ──

  /** @returns {number} */
  function loadFontSize() {
    try {
      const v = parseInt(localStorage.getItem(FONT_SIZE_KEY) ?? "", 10);
      return FONT_SIZES.includes(v) ? v : DEFAULT_FONT_SIZE;
    } catch (_) {
      return DEFAULT_FONT_SIZE;
    }
  }

  /** @param {number} size */
  function saveFontSize(size) {
    try {
      localStorage.setItem(FONT_SIZE_KEY, String(size));
      window.syncStoreV2?.saveSetting("fontSize", size);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  // ── Season background (ADR-088 §3) ──
  // 테마색 네 가지를 고르던 「색상」(`bible-color-scheme`)은 2026-12-22에 없앴다(ADR-088 §5). 저장된 값은 읽지도 지우지도 않는다. 앱을 앞
  // 버전으로 되돌리면 그 값이 다시 쓰인다.

  /** @returns {boolean} */
  function loadSeasonBg() {
    try {
      const v = localStorage.getItem(SEASON_BG_KEY);
      return v !== "0" && v !== "false";  // default ON; sync writes "true"/"false"
    } catch (_) {
      return true;
    }
  }

  /** @param {boolean} on */
  function saveSeasonBg(on) {
    try {
      localStorage.setItem(SEASON_BG_KEY, on ? "1" : "0");
      window.syncStoreV2?.saveSetting("seasonBg", on);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  // ── Fonts (ADR-101) ──
  // 화면 글꼴과 본문 글꼴의 아이디. 목록과 처음 값은 js/pre-fetch.js(`window.fontCatalog`)에 있고, 목록에 없는 값은 처음 값으로 읽는다.

  /** @param {FontRole} role @returns {FontChoice} */
  function loadFontChoice(role) {
    /** @type {string | null} */
    let stored = null;
    try { stored = localStorage.getItem(window.fontCatalog.keys[role]); } catch (_) {}
    return window.fontCatalog.fontFor(role, stored);
  }

  // 기기마다의 설정이라 동기화 문서에 쓰지 않는다(ADR-101 §8, 사용자 결정 2026-12-24).
  /** @param {FontRole} role @param {string} id */
  function saveFontChoice(role, id) {
    try { localStorage.setItem(window.fontCatalog.keys[role], id); } catch (_) {}
  }

  /** @param {LaunchPalette | null} palette null: the next launch starts on paper */
  function saveLaunchPalette(palette) {
    try {
      const text = palette && JSON.stringify(palette);
      if (text === localStorage.getItem(LAUNCH_PALETTE_KEY)) return;
      if (text) localStorage.setItem(LAUNCH_PALETTE_KEY, text);
      else localStorage.removeItem(LAUNCH_PALETTE_KEY);
    } catch (_) {}
  }

  // ── Theme ──

  /** @returns {ThemeMode} */
  function loadTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === "dark" || saved === "light" || saved === "system") return saved;
    } catch (_) {}
    return "system";
  }

  /** @param {string} theme */
  function saveTheme(theme) {
    try {
      localStorage.setItem(THEME_KEY, theme);
      window.syncStoreV2?.saveSetting("theme", theme);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  // ── Book order ──

  /** @returns {BookOrderKind} */
  function loadBookOrder() {
    try {
      const v = localStorage.getItem(BOOK_ORDER_KEY);
      if (v === "canonical" || v === "vulgate") return v;
    } catch (_) {}
    // 처음 값은 「구약에 포함」이다(ADR-092 §6). 2.4까지는 「별도 섹션에 표시」였다. 저장한 값은 위에서 그대로 따른다
    return "vulgate";
  }

  /** @param {string} order */
  function saveBookOrder(order) {
    try {
      localStorage.setItem(BOOK_ORDER_KEY, order);
      window.syncStoreV2?.saveSetting("bookOrder", order);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  // ── Bookmarks ──

  /** @returns {string} */
  function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  /** @returns {BookmarkTreeNode[]} */
  function loadBookmarks() {
    if (window.syncStoreV2) return window.syncStoreV2.loadBookmarks();
    try {
      const raw = localStorage.getItem(BOOKMARK_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (_) { return []; }
  }

  // The sync store goes first: it is the copy loadBookmarks reads, so when it refuses the list, the legacy key is left
  // as it was and the two copies still agree. The legacy key refusing alone does not fail the save — the next save or
  // the sync's merge result (applyToLegacyKeys) writes it again. The bookmark screens tell the user of a refused save
  // (bookmark-core.js commitBookmarks, ADR-015 D7, known-issues §15.4).
  /** @param {BookmarkTreeNode[]} store @returns {SaveOutcome} */
  function saveBookmarks(store) {
    const V2 = window.syncStoreV2;
    /** @type {SaveOutcome} */
    let outcome;
    try {
      if (V2) outcome = V2.saveBookmarks(store);
      else { localStorage.setItem(BOOKMARK_KEY, JSON.stringify(store)); outcome = "saved"; }
    } catch (err) {
      // Same reading as store-v2.js saveLocal; a sync store that throws while flattening the tree is "failed".
      outcome = !V2 && /** @type {{ name?: unknown } | null} */ (err)?.name === "QuotaExceededError" ? "full" : "failed";
    }
    if (outcome !== "saved") return outcome;
    if (V2) {
      try { localStorage.setItem(BOOKMARK_KEY, JSON.stringify(store)); } catch (_) {}
    }
    try {
      if (window.driveSync) window.driveSync.scheduleUpload();
      _maybeRequestPersist();
    } catch (_) {}
    return "saved";
  }

  // Rewrite stored bookmarks in place, both copies, keeping the sync store's per-item time (_u) — saveBookmarks would
  // give every changed item a new one, and a new time wins the sync over another device's edit. Nothing to upload, so
  // the sync is not woken. Used for the move of pre-#205 verse ranges (bookmark-core.js migrateStoredBookmarks).
  /** @param {(bm: BookmarkTreeBookmark | SyncFlatItem) => boolean} patch  changes a bookmark in place, true when it did */
  function rewriteBookmarks(patch) {
    /** @param {BookmarkTreeNode[]} nodes @returns {boolean} */
    const patchTree = (nodes) => {
      let changed = false;
      for (const node of nodes) {
        if (node?.type === "bookmark") changed = patch(node) || changed;
        else if (node?.type === "folder" && Array.isArray(node.children)) changed = patchTree(node.children) || changed;
      }
      return changed;
    };
    if (!accountWritable()) return;
    try {
      const raw = localStorage.getItem(BOOKMARK_KEY);
      const tree = raw ? JSON.parse(raw) : null;
      if (Array.isArray(tree) && patchTree(tree)) localStorage.setItem(BOOKMARK_KEY, JSON.stringify(tree));
    } catch (_) {}
    try {
      const V2 = window.syncStoreV2;
      if (!V2) return;
      const doc = V2.loadLocal();
      let changed = false;
      for (const item of Object.values(doc.bookmarks.items)) {
        if (item?.type === "bookmark") changed = patch(item) || changed;
      }
      if (changed) V2.saveLocal(doc);
    } catch (_) {}
  }

  // The most characters localStorage holds while saveBookmarks(store) runs — keys and values: the sync store's entry
  // measured from the very document it writes, and the legacy key at the larger of the list and what it holds now (it
  // still holds the old list when the sync store is written first, ADR-015 D7), every other key as it is. The bookmark
  // import checks this first, against Safari's quota on every browser — sync carries the list to every device (ADR-040).
  // A key the sync store gives up when storage is full (`givesUp`) is not counted; there is none since the base list
  // went (2단계 계획 해석 13).
  /** @param {BookmarkTreeNode[]} store @returns {number} */
  function projectedStorageChars(store) {
    const entry = window.syncStoreV2?.projectedBookmarksEntry(store);
    const list = JSON.stringify(store).length;
    const legacy = entry ? Math.max(list, (localStorage.getItem(BOOKMARK_KEY) ?? "").length) : list;
    let chars = BOOKMARK_KEY.length + legacy + (entry ? entry.chars : 0);
    const skip = new Set([BOOKMARK_KEY, entry?.key, ...(entry?.givesUp ?? [])]);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key === null || skip.has(key)) continue;
      chars += key.length + (localStorage.getItem(key) ?? "").length;
    }
    return chars;
  }

  // ── Install nudge state ──

  /** @returns {InstallNudgeState} */
  function _loadNudgeState() {
    try {
      const raw = localStorage.getItem(INSTALL_NUDGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    // nextShow starts at 2 so the install nudge never fires on the first visit:
    // it would cover the content like an intrusive interstitial for search
    // arrivals, and crawlers (stateless → always visit 1) would otherwise see
    // it on every render. A returning (2nd-visit) reader gets the nudge.
    return { visits: 0, nextShow: 2, neverShow: false };
  }

  /** @param {InstallNudgeState} state */
  function _saveNudgeState(state) {
    try { localStorage.setItem(INSTALL_NUDGE_KEY, JSON.stringify(state)); } catch (_) {}
  }

  // ── Persisted-storage one-shot request ──
  // Called on the first value moment (audio play, bookmark save; ADR-016 F).
  // Best-effort: Firefox shows a prompt; Safari and Chrome decide without one
  // (home screen app, site engagement). A granted origin is spared when the
  // device runs short of space; whether it also escapes Safari's 7-day
  // deletion of tab-only sites is not documented by WebKit (ADR-015 「미결
  // 사항」). Even if denied, the LRU loop in audio-cache.js still works.
  let _persistAttempted = false;
  function _maybeRequestPersist() {
    if (_persistAttempted) return;
    _persistAttempted = true;
    if (!navigator.storage?.persist) return;
    navigator.storage.persist()
      .then((granted) => {
        window.syncDebugLog?.log({ kind: "ACTION", event: "storage-persist", granted });
      })
      .catch(() => {});
  }

  // ── Lectionary track (ADR-038 §3) ──

  /**
   * 기억된 독서 트랙 — 마지막으로 고른 트랙이 날짜와 해를 가리지 않고 기본값이다(사용자 결정 2026-10-13: 「한번 선택하면
   * 계속 일관성 있게 같은 트랙이 기본값」). 없거나 깨졌으면 null(뷰가 1 을 기본으로 삼는다). 이 PR 안에서 잠시 쓰인
   * 전례년별 표(`{"2026":2}`)는 숫자가 아니라 null 로 읽힌다.
   * @returns {1 | 2 | null}
   */
  function loadLectionaryTrack() {
    try {
      const t = Number(localStorage.getItem(LECTIONARY_TRACK_KEY));
      return t === 1 || t === 2 ? t : null;
    } catch {
      return null;
    }
  }

  /** @param {1 | 2} track */
  function saveLectionaryTrack(track) {
    if (track !== 1 && track !== 2) return;
    try { localStorage.setItem(LECTIONARY_TRACK_KEY, String(track)); } catch { /* quota / private mode */ }
  }

  /**
   * 독서 카드를 접어 두었는가 — 처음에는 펼친다(사용자 결정 2026-11-05). 읽기에 실패하면 펼친다.
   * @returns {boolean}
   */
  function loadLectionaryCardsFolded() {
    try {
      return localStorage.getItem(LECTIONARY_CARDS_FOLDED_KEY) === "1";
    } catch {
      return false;
    }
  }

  /** @param {boolean} folded */
  function saveLectionaryCardsFolded(folded) {
    try {
      if (folded) localStorage.setItem(LECTIONARY_CARDS_FOLDED_KEY, "1");
      else localStorage.removeItem(LECTIONARY_CARDS_FOLDED_KEY);
    } catch { /* quota / private mode */ }
  }

  /**
   * 설정 「화면 꺼짐 방지」의 분 — 처음에는 끔(0)이다(ADR-065 §1). 눈금이 아닌 값이거나 읽기에 실패하면 끔으로 본다.
   * @returns {number}
   */
  function loadKeepAwakeMinutes() {
    try {
      const raw = localStorage.getItem(KEEP_AWAKE_KEY);
      const v = raw === null ? 0 : Number(raw);
      return KEEP_AWAKE_STOPS.includes(v) ? v : 0;
    } catch {
      return 0;
    }
  }

  /** @param {number} minutes  one of KEEP_AWAKE_STOPS; 0 (끔) removes the key */
  function saveKeepAwakeMinutes(minutes) {
    try {
      if (minutes > 0) localStorage.setItem(KEEP_AWAKE_KEY, String(minutes));
      else localStorage.removeItem(KEEP_AWAKE_KEY);
    } catch { /* quota / private mode */ }
  }

  /**
   * 「화면 꺼짐 방지」를 켤 때의 분(ADR-065 §1, §7). 켜져 있으면 켜 둔 시간이다. 옛 버전이 시간을 바꾸고 돌아왔으면 그 시간이 지금
   * 시간이기 때문이다. 꺼져 있으면 마지막으로 고른 시간, 고른 적이 없으면 30분이다.
   * @returns {number}
   */
  function loadKeepAwakeChosen() {
    const on = loadKeepAwakeMinutes();
    if (on) return on;
    try {
      const v = Number(localStorage.getItem(KEEP_AWAKE_CHOSEN_KEY));
      return KEEP_AWAKE_STOPS.includes(v) ? v : KEEP_AWAKE_FIRST;
    } catch {
      return KEEP_AWAKE_FIRST;
    }
  }

  /** @param {number} minutes  one of KEEP_AWAKE_STOPS */
  function saveKeepAwakeChosen(minutes) {
    try {
      localStorage.setItem(KEEP_AWAKE_CHOSEN_KEY, String(minutes));
    } catch { /* quota / private mode */ }
  }

  /**
   * 설정 「자동 업데이트」 — 처음에는 켬이다(ADR-067 §3). 저장값이 "0"이나 "false"일 때만 끔이고, 읽기에 실패하면
   * 켬으로 본다.
   * @returns {boolean}
   */
  function loadAutoUpdate() {
    try {
      const v = localStorage.getItem(AUTO_UPDATE_KEY);
      return v !== "0" && v !== "false";
    } catch {
      return true;
    }
  }

  /**
   * Saves and syncs the choice (ADR-112 §1). The value already held is not saved again: another tab's storage event
   * runs this tab's switch handler (settings-ui.js), and a new time on a value received from another device would beat
   * a change made on a third one meanwhile.
   * @param {boolean} on  켬이면 키를 지운다
   */
  function saveAutoUpdate(on) {
    if (loadAutoUpdate() === on) return;
    try {
      if (on) localStorage.removeItem(AUTO_UPDATE_KEY);
      else localStorage.setItem(AUTO_UPDATE_KEY, "0");
      window.syncStoreV2?.saveSetting("autoUpdate", on);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch { /* quota / private mode */ }
  }

  /**
   * 설정 「키보드 단축키」(ADR-091 §8). 글자 키 하나로 된 단축키(「/」, 「?」, 오디오의 Space)가 모두 이 값을 읽는다. 처음에는
   * 켬이고, 저장값이 정확히 "0"일 때만 끔이다. 읽기에 실패하면 켬으로 본다.
   * @returns {boolean}
   */
  function loadKeyShortcuts() {
    try {
      return localStorage.getItem(KEY_SHORTCUTS_KEY) !== "0";
    } catch {
      return true;
    }
  }

  /**
   * Whether a keydown may run a single-key shortcut (ADR-091 §8): the 「키보드 단축키」 setting is on, and the key is
   * pressed alone — not with Ctrl, Alt or Meta, not while composing Hangul, and not already taken by another handler.
   * Every single-key shortcut asks this; each caller still decides which focus targets type the key instead.
   * @param {KeyboardEvent} e
   * @returns {boolean}
   */
  function keyShortcutAllowed(e) {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return false;
    return loadKeyShortcuts();
  }

  /**
   * 설정 「키보드 단축키」 줄의 ⓘ가 보이는 단축키 목록(#1122). 앱이 정한 키를 모두 여기에 적는다. 단축키를 더하거나
   * 바꾸면 이 목록도 고친다. `gated`는 스위치가 끄는 글자 키, 곧 `keyShortcutAllowed`를 거치는 키다. 유닛 시험(storage.test.js)이
   * `keyShortcutAllowed`를 부르는 곳의 키와 이 목록의 `gated` 키를 맞춰 본다. 브라우저와 운영체제가 정한 키(Tab, 창을 닫는 Esc)와 검색 창
   * 아래 패널의 키 안내 줄에 있는 키(↑↓, Enter, Esc)는 넣지 않는다.
   * `spoken`은 화면 읽기 프로그램이 문장 부호를 읽지 않을 때를 위한 키의 이름이다.
   * @type {ReadonlyArray<Readonly<{ key: string, label: string, spoken?: string, action: string, gated: boolean }>>}
   */
  const KEY_SHORTCUT_LIST = Object.freeze([
    Object.freeze({ key: "/", label: "/", spoken: "빗금", action: "검색 창으로 가기", gated: true }),
    Object.freeze({ key: "?", label: "?", spoken: "물음표", action: "검색 방법 보기", gated: true }),
    Object.freeze({ key: " ", label: "스페이스", action: "오디오 재생과 멈춤", gated: true }),
    // 검색 창에서 커서가 글의 끝에 있을 때만(ADR-091 §9). 글자 키가 아니라 스위치와 상관없이 동작한다
    Object.freeze({ key: "Delete", label: "Del", action: "검색 창의 검색어 모두 지우기", gated: false }),
  ]);

  /** @param {boolean} on  켬이면 키를 지운다 */
  function saveKeyShortcuts(on) {
    try {
      if (on) localStorage.removeItem(KEY_SHORTCUTS_KEY);
      else localStorage.setItem(KEY_SHORTCUTS_KEY, "0");
    } catch { /* quota / private mode */ }
  }

  /**
   * 설정 「디버그 모드」(ADR-077 §1). 저장값이 없으면 dev 호스트는 켬, 운영은 끔이다. 읽기에 실패하면 끔으로 본다.
   * @returns {boolean}
   */
  function loadDebug() {
    try {
      const v = localStorage.getItem(DEBUG_KEY);
      if (v === "1") return true;
      if (v === "0") return false;
    } catch {
      return false;
    }
    return window.appHelpers?.isDevHost?.(location.hostname) ?? false;
  }

  /**
   * Store the choice explicitly (a dev host's default is on, so off must be kept) and tell this tab's listeners; other
   * tabs hear the storage event.
   * @param {boolean} on
   */
  function saveDebug(on) {
    const write = () => {
      try {
        localStorage.setItem(DEBUG_KEY, on ? "1" : "0");
        return true;
      } catch { return false; /* quota / private mode: the listeners below still follow this tab's choice */ }
    };
    const saved = write();
    window.dispatchEvent(new CustomEvent("debug-setting", { detail: { on } }));
    // A full storage is most likely full of the play log, which turning off has just cleared (audio-engine.js): write
    // once more, or the next load would read the old "1" and start recording again.
    if (!saved && !on) write();
  }

  /**
   * Call `fn` with the setting whenever it changes: in this tab (`saveDebug`) or in another (storage event, `null` key
   * when storage was cleared).
   * @param {(on: boolean) => void} fn
   */
  function watchDebug(fn) {
    window.addEventListener("debug-setting", (e) => fn(!!(/** @type {CustomEvent<{ on: boolean }>} */ (e).detail?.on)));
    window.addEventListener("storage", (e) => {
      if (e.key === null || e.key === DEBUG_KEY) fn(loadDebug());
    });
  }

  /**
   * 마지막으로 본 캘린더 보기의 주소. 없거나 캘린더 주소가 아니면 null이고, 그때 탭은 이번 달로 간다. 좁은 화면은 오늘 줄의 목록이다(ADR-038 §1).
   * @returns {string | null}
   */
  function loadCalendarLastView() {
    try {
      const path = localStorage.getItem(CALENDAR_LAST_VIEW_KEY);
      return path !== null && /^\/calendar(\/|$)/.test(path) ? path : null;
    } catch {
      return null;
    }
  }

  /** @param {string} path */
  function saveCalendarLastView(path) {
    try { localStorage.setItem(CALENDAR_LAST_VIEW_KEY, path); } catch { /* quota / private mode */ }
  }

  /**
   * 대체 독서(대축일, 주요축일, 고유 독서가 있는 축일에 그날의 평일, 주일 줄)를 전례독서 목록에 보이는가 — 처음에는 숨긴다(사용자 결정 2026-11-05).
   * 동기화가 쓰는 "true"/"false"도 읽는다(`loadCiteShow`와 같다).
   * @returns {boolean}
   */
  function loadLectionaryAltShow() {
    try {
      const v = localStorage.getItem(LECTIONARY_ALT_SHOW_KEY);
      return v === "1" || v === "true";
    } catch {
      return false;
    }
  }

  /** @param {boolean} on */
  function saveLectionaryAltShow(on) {
    try {
      localStorage.setItem(LECTIONARY_ALT_SHOW_KEY, on ? "1" : "0");
      window.syncStoreV2?.saveSetting("lectionaryAltShow", on);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  /**
   * 감사성찬례 탭과 아침기도, 저녁기도 탭을 여는 형식(설정 「전례/예식문 보기」, ADR-086 §1, ADR-059 §1). 그날의 독서만(`readings`)이거나
   * 예식문 전체(`rite`)다. 처음에는 예식문 전체이고(사용자 결정 2026-12-16), 표에 없는 값도 그렇다. 「독서만」을 고른 사람(저장된
   * `readings`)은 그대로 독서만이다.
   * @returns {OfficeBody}
   */
  function loadOfficeBody() {
    try {
      const body = localStorage.getItem(OFFICE_BODY_KEY);
      return body !== null && Object.hasOwn(OFFICE_BODIES, body) ? /** @type {OfficeBody} */ (body) : "rite";
    } catch {
      return "rite";
    }
  }

  /**
   * 그날 감사성찬례 탭을 여는 형식(ADR-093 §6). 주일과 성탄대축일(12월 25일)은 설정과 상관없이 예식문 전체이고, 그 밖의 날은 설정
   * 「전례/예식문 보기」(`loadOfficeBody`)다. 대축일도 평일처럼 설정을 따른다. 주일은 요일로 가린다. 날짜가 형식에 맞지 않으면 설정이다.
   * @param {string} date  "YYYY-MM-DD"
   * @returns {OfficeBody}
   */
  function loadEucharistBodyOn(date) {
    return isRiteAlwaysDay(date) ? "rite" : loadOfficeBody();
  }

  /**
   * 설정과 상관없이 감사성찬례를 예식문으로 여는 날인가 — 주일이거나 12월 25일이다(ADR-093 §6).
   * @param {string} date  "YYYY-MM-DD"
   */
  function isRiteAlwaysDay(date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!m) return false;
    if (m[2] === "12" && m[3] === "25") return true;
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay() === 0;
  }

  /** @param {OfficeBody} body */
  function saveOfficeBody(body) {
    try {
      localStorage.setItem(OFFICE_BODY_KEY, body);
      window.syncStoreV2?.saveSetting("officeBody", body);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  /**
   * 예식문의 독서 후 송가(ADR-059 §1, §3). 인쇄된 짝(`printed`)이거나 송가 배정표의 요일별 송가(`weekly`)다. 처음에는 인쇄된 짝이고,
   * 모르는 값도 그렇다.
   * @returns {OfficeCanticles}
   */
  function loadOfficeCanticles() {
    try {
      return localStorage.getItem(OFFICE_CANTICLES_KEY) === "weekly" ? "weekly" : "printed";
    } catch {
      return "printed";
    }
  }

  /** @param {OfficeCanticles} value */
  function saveOfficeCanticles(value) {
    try {
      localStorage.setItem(OFFICE_CANTICLES_KEY, value);
      window.syncStoreV2?.saveSetting("officeCanticles", value);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  /**
   * 설정 「해 질 때 저녁기도」가 저장한 위치(ADR-074 §4). 없거나, 위도와 경도가 범위 안의 수가 아니거나, 시간대 이름이 없으면 꺼진 것(null)으로
   * 읽는다. 손으로 고친 값이나 옛 형식에서도 화면이 멈추지 않게 한다.
   * @returns {SunsetPlace | null}
   */
  function loadSunsetPlace() {
    try {
      const v = JSON.parse(localStorage.getItem(SUNSET_PLACE_KEY) ?? "null");
      if (!v || typeof v !== "object") return null;
      const { lat, lon, zone } = v;
      if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90) return null;
      if (typeof lon !== "number" || !Number.isFinite(lon) || lon < -180 || lon > 180) return null;
      if (typeof zone !== "string" || !zone) return null;
      return { lat, lon, zone };
    } catch {
      return null;
    }
  }

  /**
   * 위치를 저장한다. 위도와 경도는 소수 첫째 자리(위도 약 11km, 경도 약 9km)로 줄이고, 줄인 값만 동기화한다(ADR-112 §3). `null`이면
   * 지운다(끔). 문서에는 `null`이 아니라 `false`로 적는다: `null`은 값이 없다는 뜻이라 다른 기기의 위치를 지우지 못한다(ADR-112 §1).
   * @param {SunsetPlace | null} place
   */
  function saveSunsetPlace(place) {
    try {
      /** @param {number} v */
      const round = (v) => Math.round(v * 10) / 10;
      const kept = place ? { lat: round(place.lat), lon: round(place.lon), zone: place.zone } : false;
      if (kept) localStorage.setItem(SUNSET_PLACE_KEY, JSON.stringify(kept));
      else localStorage.removeItem(SUNSET_PLACE_KEY);
      window.syncStoreV2?.saveSetting("sunsetPlace", kept);
      if (window.driveSync) window.driveSync.scheduleUpload();
      window.dispatchEvent(new Event("sunset-place"));   // 해 지는 시각에 맞춘 알림(reminders-ui.js)이 따라간다
    } catch { /* quota / private mode */ }
  }

  /**
   * 소속교회의 교회 식별자. 고르지 않았으면 빈 문자열이다(ADR-041 §6).
   * @returns {string}
   */
  function loadParish() {
    try {
      return localStorage.getItem(PARISH_KEY) ?? "";
    } catch {
      return "";
    }
  }

  /** @param {string} churchId 빈 문자열은 선택 안 함 */
  function saveParish(churchId) {
    try {
      localStorage.setItem(PARISH_KEY, churchId);
      window.syncStoreV2?.saveSetting("parish", churchId);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  /**
   * 세례명의 성인 식별자. 고르지 않았으면 빈 문자열이다(ADR-041 §5).
   * @returns {string}
   */
  function loadBaptismalSaint() {
    try {
      return localStorage.getItem(BAPTISMAL_SAINT_KEY) ?? "";
    } catch {
      return "";
    }
  }

  /** @param {string} saintId 빈 문자열은 선택 안 함 */
  function saveBaptismalSaint(saintId) {
    try {
      localStorage.setItem(BAPTISMAL_SAINT_KEY, saintId);
      window.syncStoreV2?.saveSetting("baptismalSaint", saintId);
      if (window.driveSync) window.driveSync.scheduleUpload();
    } catch (_) {}
  }

  // 「읽던 위치」 폴더의 펼침을 기억하던 키(2026-12-04부터 12-15까지). 이제 목록을 열 때마다 접으므로(ADR-069 §5) 남은 값을 지운다
  try { localStorage.removeItem("bible-reading-folder-expanded"); } catch { /* storage blocked: nothing to clear */ }

  return {
    FONT_SIZES, DEFAULT_FONT_SIZE, KEEP_AWAKE_STOPS, SEARCH_HISTORY_MAX, OFFICE_BODIES,
    saveReadingPosition, loadReadingPosition, clearReadingPosition,
    saveAudioTime, loadAudioTime, clearAudioTime, loadAudioHeard, saveAudioHeard,
    normalizeSearchQuery, loadSearchHistory, loadSearchHistoryEntries, saveSearchHistory,
    pushSearchHistory, removeSearchHistory, clearSearchHistory,
    loadCiteShow, saveCiteShow,
    loadAudioShow, saveAudioShow,
    loadAudioContinuous, saveAudioContinuous,
    loadAudioPlayerPrefs, saveAudioPlayerPrefs,
    loadPanelSides, savePanelSide,
    loadFontSize, saveFontSize,
    loadSeasonBg, saveSeasonBg, saveLaunchPalette,
    loadFontChoice, saveFontChoice,
    loadTheme, saveTheme,
    loadBookOrder, saveBookOrder,
    generateId, loadBookmarks, saveBookmarks, rewriteBookmarks, projectedStorageChars,
    loadLectionaryTrack, saveLectionaryTrack,
    loadLectionaryCardsFolded, saveLectionaryCardsFolded,
    loadKeepAwakeMinutes, saveKeepAwakeMinutes, loadKeepAwakeChosen, saveKeepAwakeChosen,
    loadAutoUpdate, saveAutoUpdate,
    loadKeyShortcuts, saveKeyShortcuts, keyShortcutAllowed, KEY_SHORTCUT_LIST,
    loadDebug, saveDebug, watchDebug,
    loadLectionaryAltShow, saveLectionaryAltShow,
    loadOfficeBody, saveOfficeBody, loadEucharistBodyOn, isRiteAlwaysDay,
    loadOfficeCanticles, saveOfficeCanticles,
    loadSunsetPlace, saveSunsetPlace,
    loadBaptismalSaint, saveBaptismalSaint,
    loadParish, saveParish,
    loadCalendarLastView, saveCalendarLastView,
    _loadNudgeState, _saveNudgeState,
    _maybeRequestPersist,
  };
})();

// Marker so TypeScript treats this file as an ES module (function/typedef
// scope = module scope). No actual exports needed — `window.appStorage` is
// the runtime contract.
export {};
