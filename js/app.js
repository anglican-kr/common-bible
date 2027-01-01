// @ts-check
"use strict";
// 타입 검사는 tsconfig.json 이 js/ 전체에 켠다(checkJs: true — ADR-012). 위 지시문은 관례로 남은 것이다.

// ── app-main ──
// app.js is the residual app-bootstrap module after the ADR-018 modular
// split (Phases 1–8). It owns: the document-level Accessibility keydown
// handler (Escape + spacebar audio toggle), `clearAllCaches`, the
// visibilitychange handler (audio cache soft-cap eviction + Drive sync
// trigger on tab return), `registerServiceWorker`, and the
// DOMContentLoaded bootstrap that kicks off route() and the deferred
// init chain. Everything else lives in js/app/*.js or js/sync/*.js.

const { _$, el, releaseUrl, shownVersion, isDevHost, SHEET_INERT_SELECTORS } = window.appHelpers;
const { watchBar } = window.appBars;
const {
  loadFontSize, loadTheme, loadSeasonBg, loadCiteShow, loadKeepAwakeMinutes, loadAutoUpdate, loadKeyShortcuts, keyShortcutAllowed,
} = window.appStorage;
const {
  initSettings, applyFontSize, applyTheme, applySeasonBg, applyCiteShow, applyKeepAwake, applyKeyShortcuts,
} = window.appSettings;

// Re-expose on window so the sync layer (state-machine.js) can apply Drive
// settings updates via its `typeof window.applyXxx === "function"` guards.
// `const` destructure does not auto-register on window — must be explicit.
window.applyFontSize = applyFontSize;
window.applyTheme = applyTheme;
window.applySeasonBg = applySeasonBg;
window.applyCiteShow = applyCiteShow;

// Cross-module bare-global facade for what app.js itself owns. Other
// modules (settings-ui, bookmark) call `announce(...)` and
// `clearAllCaches()` as bare globals; the assignments here promote the
// module-scoped functions to globalThis.
window.announce = announce;
window.clearAllCaches = clearAllCaches;

// DOM anchors used directly by this module's handlers.
const $announce = _$("a11y-announce");

// ── Accessibility ──

/** @param {string} msg */
function announce(msg) {
  $announce.textContent = "";
  requestAnimationFrame(() => { $announce.textContent = msg; });
}

// `trapFocus` was extracted to js/app/helpers.js (ADR-018 Phase 1).

// `matches(":open")` throws where the selector is unknown (Chrome < 133, Firefox < 136, Safari < 26.5).
const SUPPORTS_OPEN_SELECTOR = CSS.supports("selector(:open)");

/** @param {EventTarget | null} target @returns {boolean} */
function isOpenSelect(target) {
  return SUPPORTS_OPEN_SELECTOR && target instanceof HTMLSelectElement && target.matches(":open");
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    // The list of an open <select> takes this key for itself: settings stay up for the next one (ADR-041 §9).
    if (isOpenSelect(e.target)) return;
    // The update dialog opens over everything else (ADR-075 §2), so it closes first.
    if (closeUpdateDialog()) return;
    // The 「진단 정보 보내기」 consent dialog (ADR-077 §4) opens after the settings popover closed, so nothing else is above it.
    if (window.closeDiagnosticsDialog?.()) return;
    // Escape closes the topmost layer first, and each layer returns so a single
    // Escape never collapses two layers at once. The mobile search input takes
    // its own Escape before this runs (search.js, ADR-048 §5).
    //
    // Popovers own their lifecycle via the overlay controller (ADR-032): close
    // them through their controller (window.close{Settings,ChapterPopover}) so
    // focus-trap teardown + aria reset + focus restore run — never hide them
    // directly here. Settings sits above the chapter picker, so it wins first.
    // 캘린더의 날짜 고르기 패널(ADR-038 §2)은 뒤를 막는 창이 열리면 먼저 닫히므로(overlay.js `open`) 열려 있으면 가장 위에 있다. 다만 작은 화면의
    // 내려오는 패널(달력과 장 고르기 패널, ADR-058 §3, ADR-062 §6)은 뒤를 막지 않아 밀려난 화면에서 연 주석 툴팁이 그 위에 있을 수 있다. 툴팁은
    // citations.js가 이 키로 닫으므로 패널은 다음 Esc에 닫는다. 한 번의 Esc가 두 층을 닫지 않게 한다.
    // 달력이 열린 채면 아래의 「aria-expanded」 정리도 건너뛴다. 달력 아이콘이 열린 상태를 그대로 알려야 한다
    if (document.querySelector("#note-tooltip:not([hidden])") && document.querySelector(".drop-panel:not([hidden]):not(.drop-closing)")) return;
    if (window.closeCalendarPicker?.()) return;
    // The profile menu and the chapter picker are never open with the settings or profile-editor popover: those take the
    // menu's place, trap focus, close on a press outside, and close the picker when they open (ADR-092 §3, ADR-105 §5).
    if (window.closeProfileMenu?.()) return;
    // Closing, it is closed already (ADR-097 §11): this key goes to the layer under it (the large layout's popover fades for 0.4s).
    if (document.querySelector(".chapter-popover:not([hidden]):not(.drop-closing)")) { window.closeChapterPopover?.(); return; }
    // The 글자 panel (ADR-101 §6). On the large layout a popover hanging over any open right panel (the bookmark list,
    // the citations, the propers), so it closes before them; those panels' own Escape
    // handlers let this key pass while it is open (`typePopoverOpen`); one that listens after this one finds it closed
    // already, so this one stops the key here. The profile menu and the chapter picker above close it.
    if (window.closeTypePanel?.()) { e.stopImmediatePropagation(); return; }
    // The profile editor's layers (ADR-094 §4): the crop dialog, the photo menu, then the large layout's popover (ADR-105
    // §5), which hangs over any open right panel as the settings popover does: the key stops here.
    if (window.closeProfileEdit?.()) { e.stopImmediatePropagation(); return; }
    // The large layout's reminders popover (ADR-109 §7), in the same place.
    if (window.closeReminders?.()) { e.stopImmediatePropagation(); return; }
    // The large layout's settings popover (ADR-092 §3, #1131) hangs over any open right panel as the 글자 popover does: it
    // closes whole (not one step back to the menu), and the key stops here as above. A dialog opened over it (the
    // 「해 질 때 저녁기도」 notice) takes this key itself (bookmark.js `closeTopmostModal`), and nothing under the popover does.
    if (window.settingsPopoverOpen?.()) {
      if (window.settingsPopoverOnTop?.()) { window.closeSettings?.(); e.stopImmediatePropagation(); }
      return;
    }
    // The propers sheet (ADR-086 §9) sits under the layers above, so it closes only once they are gone. A note tooltip
    // opened from the rite behind it closes on this key in citations.js, so the sheet waits for the next Escape. Returning
    // here also keeps the same key from closing the ⓘ note under it.
    const propersOpen = document.querySelector("#propers-sheet:not([hidden]):not(.propers-sheet-closing)");
    if (propersOpen && document.querySelector("#note-tooltip:not([hidden])")) return;
    if (propersOpen instanceof HTMLElement && !window.appOverlay.escClaims(propersOpen)) { /* the other panel's to close */ }
    else if (window.closePropersSheet?.()) return;
    // Fallback: reset any stray aria-expanded trigger (e.g. bookmark overflow).
    // Fold buttons that keep their own state (the rite parts and the reading list, ADR-086 §6, the titles in the
    // propers sheet, §9, and the church finder's groups, ADR-111 §8) are not popups: Escape must not flip them, or every
    // rite part shows a folded chevron and focus jumps to the last one.
    // A trigger whose panel is still open (a right panel beside the screen, ADR-097 §9, which this key left open because
    // focus was elsewhere) keeps its state and does not take focus.
    /** @type {NodeListOf<HTMLElement>} */ (
      document.querySelectorAll("[aria-expanded='true']:not(.rite-part-fold):not(.lect-cards-fold):not(.propers-toggle):not(.church-fold)")
    ).forEach((b) => {
      const controls = b.getAttribute("aria-controls");
      const panel = controls ? document.getElementById(controls) : null;
      // Only a right panel: an open ⓘ description in the settings is visible too, and must fold (ADR-041 §7).
      if (panel && !panel.hidden && panel.classList.contains("side-panel")) return;
      b.setAttribute("aria-expanded", "false");
      b.focus();
    });
  }
  // Space to toggle audio playback (when not in an input/button). Audio
  // Player state lives in views.js (Phase 7b) — read via window
  // getter; null while no chapter audio is loaded. A single-key shortcut, so it runs only alone and while the
  // 「키보드 단축키」 setting (「‘/’와 ‘?’로 검색, 스페이스 재생」 from 2026-12-23 to 12-24) is on (ADR-091 §8, WCAG 2.1.4); otherwise the key scrolls the page as it does without audio.
  const audio = window.getCurrentAudio?.();
  const target = e.target;
  // A focused control that takes Space itself (a span role=button such as a cite chip, a tree item, a summary) is not
  // the page: its own handler may run after this one (citations.js, parallels.js register later), so skip it here.
  // As with 「/」 (search.js), a window that blocks the screen behind it (a dialog, a covering panel, a phone's sheet:
  // `appOverlay.anyOverlayOpen`) stops the key; one that leaves the screen usable does not (#1065, ADR-091 §8).
  if (e.key === " " && audio && keyShortcutAllowed(e) && target instanceof Element && !["INPUT", "BUTTON", "TEXTAREA", "SELECT"].includes(target.tagName)
    && !window.appOverlay?.anyOverlayOpen?.()
    && !target.closest('[role="button"], [role="switch"], [role="treeitem"], [role="tab"], [role="option"], [role="menuitem"], summary')) {
    e.preventDefault();
    // The bar's play button: the press is announced and stops an advance still waiting (audio-engine.js `toggle`).
    window.toggleAudio?.();
  }
});

// ── Audio cache LRU helpers (ADR-016) ──

// Soft-cap eviction. Page-driven (SW only enforces hard cap on put). Called
// on visibilitychange→hidden so the work runs while the user is not actively
// reading. SW already opens AUDIO_CACHE under the same name; we use the
// constant exported by audio-cache.js to avoid drift.
async function _enforceAudioSoftCap() {
  const ac = window.bibleAudioCache;
  if (!ac) return;
  try {
    const total = await ac.totalSize();
    if (total <= ac.SOFT_CAP) return;
    const { urls } = await ac.pickEvictions(ac.SOFT_CAP);
    if (!urls.length) return;
    const cache = await caches.open(ac.AUDIO_CACHE_NAME);
    await Promise.all(urls.map((u) => cache.delete(u)));
    await ac.removeEntries(urls);
    window.syncDebugLog?.log({
      kind: "ACTION", event: "audio-evict", reason: "soft",
      count: urls.length, totalBefore: total,
    });
  } catch (_) { /* best-effort */ }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    _enforceAudioSoftCap();
  } else if (document.visibilityState === "visible") {
    // Sync when the user returns to this tab, so changes made on another device show without a reload and what this
    // device saved meanwhile goes up. pollSync drops it when a sync ended within POLL_THROTTLE_MS (15 s), so rapid tab
    // switches don't fan out into back-to-back cycles, and receives now and 4 s and 10 s later (drive-sync.js, ADR-079 §1).
    window.driveSync?.pollSync?.();
  }
});

// ── Cache management ──

/** @returns {Promise<void>} */
async function clearAllCaches() {
  if (!("caches" in window)) return;
  // 앱의 확인 창으로 묻고 알린다(ADR-095 §1). 브라우저의 confirm()과 alert()는 모양을 정할 수 없다.
  const modals = window.appBookmark;
  if (!navigator.onLine) {
    const msg = "오프라인 상태에서는 캐시를 비울 수 없습니다.\n인터넷에 연결된 뒤 다시 시도해 주세요.";
    if (modals?.openNoticeModal) modals.openNoticeModal({ title: "캐시 초기화", message: msg }); else alert(msg);
    return;
  }
  const question = "캐시를 비우면 오프라인 데이터가 삭제됩니다. 저장된 북마크는 사라지지 않습니다. 비울까요?";
  if (modals?.openConfirmModal) {
    modals.openConfirmModal({ title: "캐시 초기화", message: question, confirmLabel: "비우기", onConfirm: () => { void wipeCaches(); } });
  } else if (confirm(question)) {
    await wipeCaches();
  }
}

/** Empties every cache, drops the service worker and reloads (clearAllCaches, once confirmed). @returns {Promise<void>} */
async function wipeCaches() {
  // 초기화는 오프라인 저장 스위치도 끈다. 켜 둔 채면 다시 열자마자 모두 다시 받는다(ADR-045 §6).
  window.offlineSave?.forget();
  try {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.unregister();
    } catch (_) { /* SW unregister failed — continue to reload */ }
    window.location.reload();
  } catch (err) {
    console.error("Cache clear failed:", err);
    const msg = "캐시를 비우지 못했습니다. 다시 시도해 주세요.";
    if (window.appBookmark?.openNoticeModal) window.appBookmark.openNoticeModal({ title: "캐시 초기화", message: msg }); else alert(msg);
  }
}

// Apply saved settings on load
window.syncStoreV2?.migrateLegacyIfNeeded();
window.syncStoreV2?.adoptDeviceSettings();
window.syncStoreV2?.sweepRetiredSettings();
applyFontSize(loadFontSize());
applyTheme(loadTheme());
applySeasonBg(loadSeasonBg());
applyCiteShow(loadCiteShow());
applyKeepAwake(loadKeepAwakeMinutes());
applyKeyShortcuts(loadKeyShortcuts());
initSettings();
window.appCitations?.initCiteSheet();
window.appParallels?.initParallels();


// ── 데이터 형식 확인(ADR-063 §5) ──
// data-fetch.js의 loadVersion()은 서버 데이터의 형식 번호를 이 앱의 version.json `data_formats`와 견주고, 읽지 못하면
// requireAppUpdate()를 부른다. 그 데이터를 읽는 새 앱은 이미 운영에 나가 있으므로(ADR-061 §3) 업데이트 알림을 띄우지
// 않고 바로 새 앱(기다리는 서비스 워커)으로 바꾼다. 아직 받지 않았으면 안내를 띄우고 찾는다. loadVersion()과
// registerServiceWorker()는 같은 idle 콜백에서 시작하므로, 등록이 끝나기 전에 불리면 등록이 끝날 때 이어서 한다.
let appUpdateRequired = false;
/** @type {ServiceWorkerRegistration | null} */
let swRegistration = null;

const APP_UPDATE_REQUIRED_TEXT = "새 버전으로 업데이트하는 중입니다. 잠시 기다려 주세요.";

function requireAppUpdate() {
  if (appUpdateRequired) return;
  appUpdateRequired = true;
  announce(APP_UPDATE_REQUIRED_TEXT);
  (document.getElementById("notice-stack") ?? document.body).appendChild(
    el("div", { id: "app-update-required", className: "snackbar" }, APP_UPDATE_REQUIRED_TEXT));
  if (swRegistration) applyRequiredUpdate(swRegistration);
}
window.requireAppUpdate = requireAppUpdate;

/**
 * Switch to the new app: the waiting service worker takes over (controllerchange reloads the page), an installing one
 * is applied by onWaiting when it is waiting, and otherwise look for one now. A look that finds nothing or fails
 * (offline, a server error while online, an install that fails) looks again when the device is back online or the
 * page is shown again, so the app does not wait for the hourly check.
 * @param {ServiceWorkerRegistration} reg
 */
function applyRequiredUpdate(reg) {
  if (reg.waiting) {
    reg.waiting.postMessage({ type: "SKIP_WAITING" });
    return;
  }
  if (reg.installing) return;
  reg.update().catch(() => {}).then(() => {
    // Found one: updatefound → trackInstalling → onWaiting applies it.
    if (!reg.installing && !reg.waiting) retryRequiredUpdateLater(reg);
  });
}

let requiredUpdateRetryPending = false;
/** @param {ServiceWorkerRegistration} reg */
function retryRequiredUpdateLater(reg) {
  if (requiredUpdateRetryPending) return;
  requiredUpdateRetryPending = true;
  const again = () => {
    if (document.visibilityState !== "visible" || navigator.onLine === false) return;
    window.removeEventListener("online", again);
    document.removeEventListener("visibilitychange", again);
    requiredUpdateRetryPending = false;
    applyRequiredUpdate(reg);
  };
  window.addEventListener("online", again);
  document.addEventListener("visibilitychange", again);
}

// ── 자동 업데이트(ADR-067) ──
// 설정 「자동 업데이트」가 켜져 있으면(기본값) 새 버전을 받아 두어도 알리지 않고, 앱 화면이 가려질 때 기다리는 서비스 워커에
// 바꿔 달라고 한다(SKIP_WAITING_IF_IDLE). 서비스 워커는 같은 앱의 창이 모두 가려져 있고 모두 하던 일이 없다고 답할 때만
// 바꾼다(UPDATE_IDLE_QUERY, sw.js `allWindowsIdle`). 하던 일이 있으면 다음에 가려질 때 다시 묻는다.
// 켠 동안에는 설정의 「지금 확인」으로 직접 찾은 새 버전만 알린다(§3, `updateNoticeAsked`).

// ── BEGIN AUTO_UPDATE ── (tests/unit/app.test.js 가 슬라이스해 검증)
// Things in progress the overlay controller does not track: the bookmark list's 「⋯」 menu
// (bookmark-menu.js), a settings row's ⓘ description (settings-ui.js `makeInfoRow`), the note tooltip (citations.js),
// selected verses (views.js), the bookmark list's select mode (bookmark-select.js) and the OS file picker of the bookmark
// import (bookmark-modals.js).
const UPDATE_BLOCKING_SELECTOR = ".verse-selected, .title-action-menu:not([hidden]), "
  + ".settings-drive-info-row:not([hidden]), #note-tooltip:not([hidden]), body.bm-select-active, body.file-picker-open";
// The header search field (large layout) and the search screen's own field (small layout).
const UPDATE_SEARCH_FIELD_SELECTOR = "#search-input, #search-inpage-input";

/**
 * Whether the element is rendered. A match inside something not displayed — a ⓘ description left open in the settings
 * popover after it closed, the header search field the small layout hides — is nothing the user sees, so it never blocks.
 * @param {Element} node
 */
function updateRendered(node) {
  return typeof node.checkVisibility === "function" ? node.checkVisibility() : node.getClientRects().length > 0;
}

/**
 * Whether reloading now would lose something the user has in progress (ADR-067 §2): audio playing, an open window
 * (`overlayShown`: any window of the overlay controller, overlay.js `anyOverlayShown` — dialogs, sheets, drawers,
 * popovers, the small layout's drop-down panels — and the ones the selector above lists), selected verses or
 * bookmarks, or a search field holding text not searched yet. A position paused part-way is not lost: the player saves
 * it on the device (`bible-audio-pos`) and restores it after the reload.
 * @param {Pick<Document, "querySelectorAll">} doc
 * @param {Pick<HTMLAudioElement, "paused"> | null} audio
 * @param {boolean} overlayShown
 * @param {string} searchedQuery  the query the shown screen searched ("" off the search screen)
 * @returns {boolean}
 */
function updateBlocked(doc, audio, overlayShown, searchedQuery) {
  if (audio && !audio.paused) return true;
  if (overlayShown) return true;
  for (const node of doc.querySelectorAll(UPDATE_BLOCKING_SELECTOR)) if (updateRendered(node)) return true;
  for (const field of doc.querySelectorAll(UPDATE_SEARCH_FIELD_SELECTOR)) {
    const typed = /** @type {HTMLInputElement} */ (field).value.trim();
    if (typed !== searchedQuery.trim() && updateRendered(field)) return true;
  }
  return false;
}
// ── END AUTO_UPDATE ──

/**
 * The large layout's player is part of the chapter screen, open while the user reads (ADR-100 §2), not a window left open
 * mid-task: it does not hold an update back. A playing chapter does (updateBlocked). The phone's player sheet still does.
 * @returns {boolean}
 */
function largePlayer() {
  return window.appHelpers?.isLargeLayout() ?? false;
}

/** @returns {boolean} the app is hidden and nothing is in progress, so it may reload now */
function idleForUpdate() {
  return document.visibilityState === "hidden"
    && !updateBlocked(document, window.getCurrentAudio?.() ?? null,
      window.appOverlay?.anyOverlayShown({ exceptPanel: $updateModal, exceptFollowsAudio: largePlayer() }) ?? false, searchedQuery());
}

/** @returns {string} the query the shown search screen searched; "" on any other screen (routing.js sets the fields so) */
function searchedQuery() {
  const here = window.parsePath?.();
  return here && here.view === "search" ? here.query ?? "" : "";
}

// 연속 재생이 화면을 다음 장으로 옮기지 않고 미루는 때다(audio-engine.js, ADR-073 §3). 자동 업데이트가 화면을 다시 불러오지 않는 때와
// 같고(ADR-067 §2), 재생 중인 소리는 따지지 않는다. 화면을 옮기면 열린 창이 닫히고 절 고르기가 끝나 쓰던 글이 사라진다.
window.userBusy = () => updateBlocked(document, null, window.appOverlay?.anyOverlayShown({ exceptFollowsAudio: true }) ?? false, searchedQuery());

// ── 업데이트 모달(ADR-075) ──
// 새 버전의 릴리스 노트와 단추 「나중에」, 「업데이트」. 뜨는 때는 전의 토스트와 같다(아래 `onWaiting`, ADR-075 §2). 노트는 열 때마다
// release-notes.js를 불러 GitHub에서 받는다(§3). 받는 동안이나 받지 못해도 단추는 쓸 수 있다.
const UPDATE_NOTES_LOADING = "릴리스 노트를 불러오는 중입니다.";
const UPDATE_NOTES_FAILED = "릴리스 노트를 불러오지 못했습니다.";
const $updateModal = _$("update-modal");
const $updateTitle = _$("update-modal-title");
const $updateNotes = _$("update-modal-notes");
const $updateLink = /** @type {HTMLAnchorElement} */ (_$("update-modal-link"));

// The settings' 「지금 확인」 found a new version (ADR-067 §3, 사용자 결정 2026-12-05). The user asked, so the dialog shows
// with 「자동 업데이트」 on as well: at once for a version already waiting, when the install finishes for one still
// installing. The ask is answered when the dialog closes (either button), the switch is turned on again
// (`applyAutoUpdateSetting`), the install it waited for fails (`trackInstalling`) or the page reloads.
let updateNoticeAsked = false;
/** @type {ServiceWorker | null} the waiting worker the open dialog switches to */
let updateDialogWorker = null;
// Bumped at each open and close: notes that arrive after their dialog closed, or after the next one opened, are dropped.
let updateNotesSeq = 0;

const updateOverlay = window.appOverlay.createOverlay({
  panel: $updateModal,
  scrim: _$("update-scrim"),
  inertSelectors: `${SHEET_INERT_SELECTORS}, #bm-select-bar, #notice-stack`,
  // The title, not the notes: a focused notes region draws a ring around the whole note as the dialog opens (사용자 교정
  // 2026-12-11). Tab moves on to the notes, which the arrow keys scroll. Escape goes through the coordinator above.
  initialFocus: () => $updateTitle,
  onClose: () => {
    updateNotesSeq++;
    updateDialogWorker = null;
    updateNoticeAsked = false;
  },
});

/**
 * @param {string} text
 * @param {boolean} busy  still fetching (`aria-busy` on the notes)
 */
function showUpdateNotesStatus(text, busy) {
  $updateNotes.replaceChildren(el("p", { className: "update-notes-status", role: "status" }, text));
  if (busy) $updateNotes.setAttribute("aria-busy", "true");
  else $updateNotes.removeAttribute("aria-busy");
}

/**
 * Open the dialog for the waiting worker: the title and the link at once, the notes when they arrive (ADR-075 §1, §3).
 * The title and link follow the old toast's rules on a dev host: the build id "X.Y.Z.N" when its number is known, and
 * the build's pre-release. Elsewhere the title is the version alone and the link the version's Release (ADR-063 §1,
 * ADR-070 §4: production always ships build 1, 사용자 결정 2026-12-17).
 * @param {ServiceWorker} waitingSW
 * @param {string} version
 * @param {number} build
 */
function openUpdateDialog(waitingSW, version, build) {
  const label = shownVersion(version, build, location.hostname);
  $updateTitle.textContent = label ? `새 버전 ${label}` : "새 버전";
  $updateLink.href = releaseUrl(version, build, location.hostname);
  showUpdateNotesStatus(UPDATE_NOTES_LOADING, true);
  updateOverlay.open();
  updateDialogWorker = waitingSW;
  const seq = ++updateNotesSeq;
  const failed = () => { if (seq === updateNotesSeq) showUpdateNotesStatus(UPDATE_NOTES_FAILED, false); };
  import("./app/release-notes.js").then(async (notes) => {
    const body = await notes.fetchReleaseNotes(notes.releaseNotesTags(version, build, isDevHost(location.hostname)));
    const blocks = body ? notes.parseReleaseNotes(body) : [];
    if (seq !== updateNotesSeq) return;
    if (!blocks.length) {
      failed();
      return;
    }
    $updateNotes.replaceChildren(notes.renderReleaseNotes(blocks));
    $updateNotes.removeAttribute("aria-busy");
  }).catch(failed);
}

/** @returns {boolean} whether the dialog was open */
function closeUpdateDialog() {
  if (!updateOverlay.isOpen) return false;
  updateOverlay.close();
  return true;
}

_$("update-modal-later").addEventListener("click", closeUpdateDialog);
_$("update-modal-close").addEventListener("click", closeUpdateDialog);
_$("update-scrim").addEventListener("click", closeUpdateDialog);
_$("update-modal-update").addEventListener("click", () => {
  // The worker waiting now: a newer one may have come after the dialog opened (its version is on the way to the title).
  const worker = swRegistration?.waiting ?? updateDialogWorker;
  closeUpdateDialog();
  try {
    worker?.postMessage({ type: "SKIP_WAITING" });
  } catch { /* the worker went away (another update replaced it): the next one's own call opens the dialog */ }
});

// ── 새 버전을 찾는 때(ADR-075 §5) ──
// ── BEGIN UPDATE_CHECK ── (tests/unit/app.test.js 가 슬라이스해 검증)
const UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000;

/**
 * When to look for a new service worker: at once when the app is shown again (and when the device is back online while it
 * is shown), and while it is shown every 10 minutes from the last look. Hidden: no look and no timer, so a phone in a
 * pocket makes no update traffic; the next show looks at once. Offline: no look, the timer keeps going. Registering the
 * worker looks once by itself, so `start` only sets the first timer. A look asks the server whether sw.js changed; an
 * unchanged file comes back without its content (the server's ETag).
 * @param {{ update: () => void, visible: () => boolean, online: () => boolean,
 *   setTimer: (fn: () => void, ms: number) => unknown, clearTimer: (id: unknown) => void }} deps
 * @returns {{ start: () => void, look: () => void }}
 */
function createUpdateChecker({ update, visible, online, setTimer, clearTimer }) {
  /** @type {unknown} */
  let timer = null;
  const schedule = () => {
    clearTimer(timer);
    timer = setTimer(look, UPDATE_CHECK_INTERVAL_MS);
  };
  function look() {
    clearTimer(timer);
    timer = null;
    if (!visible()) return;
    schedule();
    if (online()) update();
  }
  return { start: schedule, look };
}
// ── END UPDATE_CHECK ──

// ── 데이터 변경을 확인하는 때(ADR-021 §2) ──
// ── BEGIN DATA_CHECK ── (tests/unit/app.test.js가 슬라이스해 검증)
// Shorter than UPDATE_CHECK_INTERVAL_MS, so the timed looks all pass; it only thins out quick returns to the app.
const DATA_CHECK_MIN_GAP_MS = 5 * 60 * 1000;

/**
 * When to compare the content-hash manifests (js/manifest-sync.js). `start` is the app's launch: always, then
 * 「오프라인 저장」 goes on. `look` comes with each look for a new app version (createUpdateChecker) while the app stays
 * open, at least DATA_CHECK_MIN_GAP_MS after the last comparison, and 「오프라인 저장」 fetches only when files changed or
 * its last pass stopped on an error (the files evicted before it would stay unsaved until the next launch).
 * A look is put off while audio plays (its mp3 may be the changed file, and the player still reads it from the cache),
 * and does nothing when this app cannot read the server's data (the cached files are the ones it can read). Audio
 * started while the manifests are on their way, or paused in the middle of a chapter, puts off only the audio cache
 * (`audioHeld` handed to `sync`). The launch also leaves the audio cache alone when play was pressed meanwhile or there is
 * no connection: an mp3 an earlier look put off would be deleted with nothing to replace it.
 * A launch without a connection compares nothing (manifest-sync.js passes over the service worker's stored copies), so it
 * does not count as the last comparison: the look that comes with the connection compares at once. Nor does a time later
 * than now (the clock was set back).
 * When the launch's comparison never ends (iOS stopped the page), the first look that ends resumes 「오프라인 저장」 for it.
 * @param {{ sync: (audioBusy?: () => boolean) => Promise<boolean>, resume: () => void,
 *   failed: () => boolean, readable: () => Promise<boolean>, playing: () => boolean, audioHeld: () => boolean,
 *   online: () => boolean, now: () => number }} deps
 * @returns {{ start: () => Promise<void>, look: () => Promise<void> }}
 */
function createDataChecker({ sync, resume, failed, readable, playing, audioHeld, online, now }) {
  let last = -Infinity;
  let resumed = false;
  const goOn = () => { resumed = true; resume(); };
  return {
    async start() {
      if (online()) last = now();
      try { await sync(() => !online() || playing()); } catch { /* best-effort */ }
      goOn();
    },
    async look() {
      const since = now() - last;
      if (playing() || (since >= 0 && since < DATA_CHECK_MIN_GAP_MS)) return;
      last = now();
      try {
        if (!(await readable())) return;
        const changed = await sync(audioHeld);
        if (changed || !resumed || failed()) goOn();
      } catch { /* best-effort: the next look compares again */ }
    },
  };
}
// ── END DATA_CHECK ──

const dataChecker = createDataChecker({
  sync: (audioBusy) => window.manifestSync?.syncManifests(audioBusy) ?? Promise.resolve(false),
  resume: () => window.offlineSave?.resume(),
  failed: () => window.offlineSave?.getState().status === "failed",
  readable: () => window.readsServerData?.() ?? Promise.resolve(false),
  playing: () => { const audio = window.getCurrentAudio?.(); return !!audio && !audio.paused; },
  audioHeld: () => { const audio = window.getCurrentAudio?.(); return !!audio && !audio.ended && (!audio.paused || audio.currentTime > 0); },
  online: () => navigator.onLine !== false,
  now: () => Date.now(),
});

// ── Service Worker Registration & Update ──
// Registration runs from the deferred startup hook (DOMContentLoaded → requestIdleCallback)
// so SW lookup, update checks, and shell pre-caching never block first paint. Only the
// `controllerchange` listener (`reloadOnControllerChange`) is added at module evaluation.

// Set once `reloadOnControllerChange` has asked for the reload. The page keeps running until the reloaded one replaces
// it, so the startup work below starts nothing more: no first route when the switch came before this module ran, and
// none of the work after the first route (counting a visit for the install guide, registering the worker, handing an
// in-app browser's page to the device browser) when it came while that route was drawing.
let reloadingForSwitch = false;

const VERSION_REPLY_TIMEOUT_MS = 1500;

/**
 * Ask a worker for the version (with its app commit and build number) it has cached. Empty on timeout or error.
 * @param {ServiceWorker} worker @returns {Promise<{ version: string, app: string, build: number }>}
 */
function askWorkerVersion(worker) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    let settled = false;
    /** @param {{ version?: string, app?: string, build?: number } | undefined} reply — sw.js's GET_VERSION reply */
    const finish = (reply) => {
      if (settled) return;
      settled = true;
      resolve({
        version: (reply && reply.version) || "",
        app: (reply && reply.app) || "",
        build: (reply && reply.build) || 0,
      });
    };
    channel.port1.onmessage = (e) => finish(e.data);
    try {
      worker.postMessage({ type: "GET_VERSION" }, [channel.port2]);
    } catch {
      finish(undefined);
      return;
    }
    setTimeout(() => finish(undefined), VERSION_REPLY_TIMEOUT_MS);
  });
}

// ── BEGIN FIRST_TAKEOVER ── (tests/unit/app.test.js가 슬라이스해 검증)
/**
 * Whether a page and a worker are the same build (ADR-067 §4). False when either is unknown: the page then reloads.
 * @param {{ version?: string, app_commit?: string, build?: unknown } | null | undefined} page  the page's version.json
 * @param {{ version: string, app: string, build: number }} worker  the worker's GET_VERSION reply
 * @returns {boolean}
 */
function sameBuild(page, worker) {
  // A build without an app commit or a build number (the repo's file) answers "" and 0, as sw.js `versionReply`
  return !!page && !!page.version && page.version === worker.version
    && (page.app_commit || "") === worker.app && (page.build || 0) === worker.build;
}

/**
 * The files a page read before a worker took it, which went past the worker's caches.
 * @param {{ name: string, startTime: number }[]} entries  resource timings
 * @param {number} takenAt  when the worker took the page
 * @returns {string[]}
 */
function readBefore(entries, takenAt) {
  return entries.filter((e) => e.startTime < takenAt).map((e) => e.name);
}
// ── END FIRST_TAKEOVER ──

/**
 * Have the first service worker keep what this page read before it took the page, so the screens seen on a first visit
 * open offline (sw.js KEEP_LOADED). Reads still under way are told when they finish.
 * @param {ServiceWorker} worker @param {number} takenAt
 */
function keepWhatWasRead(worker, takenAt) {
  // A font tried and given up before the worker came is not kept, as fonts.js `dropUnchosenFontFiles` would not keep it
  const givenUp = (/** @type {string} */ url) => {
    const from = (/** @type {string | undefined} */ prefix) => !!prefix && url.startsWith(prefix);
    return window.fontCatalog.cachedPrefixes.some(from)
      && !from(window.appStorage.loadFontChoice("ui").cached) && !from(window.appStorage.loadFontChoice("body").cached);
  };
  /** @param {string[]} urls */
  const tell = (urls) => {
    // Absolute, as the timings are: the page and the search worker read some of the same files, each asked for once
    const full = [...new Set(urls.map((url) => new URL(url, location.href).href))].filter((url) => !givenUp(url));
    if (full.length) worker.postMessage({ type: "KEEP_LOADED", urls: full });
  };
  try {
    tell([...readBefore(performance.getEntriesByType("resource"), takenAt), ...(window.searchDataUrls?.() ?? [])]);
    new PerformanceObserver((list) => tell(readBefore(list.getEntries(), takenAt))).observe({ type: "resource" });
  } catch { /* those files are kept the next time they are read */ }
}

/**
 * Reload when another service worker takes this page. Listened for from the start, before the first route: another tab
 * can switch while this one is still drawing its first screen (the update dialog's button, data the app cannot read), and the
 * page would otherwise run on under the new worker, which serves the new build's files to this old app. A switch before
 * this module ran (while the modules before it were fetched) is noted by pre-fetch.js, the page's first script, and
 * handled at once (`swSwitchedBeforeApp`). The rest of the update code waits for the first route (`registerServiceWorker`).
 *
 * The first worker of a first visit is no switch: when it is the build this page runs, the page goes on under it. A
 * reload would only show the launch screen a second time to someone who has just opened the app (ADR-067 §4). It can take
 * the page before this module ran too: a page opened or refreshed while the worker was still installing.
 */
function reloadOnControllerChange() {
  if (!("serviceWorker" in navigator)) return;

  // Runs at module evaluation, before the startup hook is added: reading `navigator.serviceWorker` can throw (a
  // sandboxed document, storage blocked by the user), and a throw here would stop app.js before the first route.
  /** @type {ServiceWorkerContainer} */
  let container;
  try {
    container = navigator.serviceWorker;
  } catch {
    return;
  }
  if (!container) return;
  // Whether a service worker already controls this page. On a first visit none does: the new worker takes the page when
  // it activates (sw.js `clients.claim()`). Where that reloads the page (another build), the user has just opened it, so
  // the reload is recorded as a first takeover, not an update (tab-history.js `reopenedForUpdate`). pre-fetch.js read
  // the page's build only when no worker controlled the page, and that decides here: `controller` can already be the first
  // worker while its `controllerchange` is still queued (the event is a task of its own). After a switch before this module
  // ran `controller` is the new worker; that page has not drawn its first screen, and `saveForUpdate` records it as the
  // user's own opening unless an update reopened it.
  let controlled = !window.pageBuildPromise && !!container.controller;
  let refreshing = false;
  /** @param {boolean} [first]  the first worker took the page, not an update */
  const reload = (first = false) => {
    if (refreshing) return;
    refreshing = true;
    reloadingForSwitch = true;
    // 보던 화면, 스크롤, 탭마다 마지막 화면을 다시 불러온 화면이 되살린다(ADR-067 §4). 요청한 때가 아니라 지금 적는다.
    // iOS는 가려진 화면을 멈춰 두었다가 사용자가 돌아온 뒤에 이 처리를 실행할 수 있다.
    // 캘린더 목록은 스크롤 값이 아니라 주소로 자리를 잇는다(ADR-038 §2). 같은 주소를 다시 그리기 전과 같이 알려 목록이 맨 위 줄을 주소에
    // 적게 한 뒤(calendar.js `savePosition`) 그 주소를 기억에 적는다. 알림의 단추로 바꿀 때와 돌아와 스크롤한 뒤 바뀔 때도 그 줄로 열린다.
    window.dispatchEvent(new Event("route:before-redraw"));
    const saved = window.tabHistory?.saveForUpdate(first);
    // A screen drawn just now has its visit waiting for an idle callback that the reload can cut off, and the reloaded
    // page counts that screen as already sent (`saveForUpdate`). When nothing could be written (storage blocked or
    // full), the reloaded page sends that visit itself, so it is not sent here too.
    if (saved) window.flushPageViews?.();
    // 재생 기록(audio-engine.js, 설정 「디버그 모드」를 켠 동안. ADR-077 §3): 업데이트로 다시 불러온 때를 적는다
    window.audioLog?.note("업데이트로 다시 불러옴", document.visibilityState);
    window.location.reload();
  };
  const firstTakeover = () => {
    controlled = true;   // the next worker is an update
    const takenAt = performance.now();
    const worker = container.controller;
    if (!worker) {
      reload(true);
      return;
    }
    const pageBuild = Promise.race([window.pageBuildPromise, new Promise((resolve) => setTimeout(resolve, VERSION_REPLY_TIMEOUT_MS))]);
    Promise.all([pageBuild, askWorkerVersion(worker)]).then(([page, reply]) => {
      if (refreshing) return;
      if (sameBuild(/** @type {{ version?: string } | null | undefined} */ (page), reply)) keepWhatWasRead(worker, takenAt);
      else reload(true);
    });
  };
  container.addEventListener("controllerchange", () => {
    if (controlled) reload();
    else firstTakeover();
  });
  if (!window.swSwitchedBeforeApp) return;
  // pre-fetch.js read the page's build only when no worker controlled it: the switch was a first takeover
  if (window.pageBuildPromise) firstTakeover();
  else reload();
}

/**
 * 알림을 누르면 서비스 워커가 이 창에 주소를 보낸다(sw.js `openPath`, ADR-109). 같은 주소여도 다시 그린다. 어제 연 아침기도 화면에서 오늘의
 * 알림을 누르면 오늘의 것이 보여야 한다. Runs at module evaluation like `reloadOnControllerChange`: the browser hands out
 * queued messages once the document is parsed, so a listener added after the first view would miss a press made while the
 * app was starting.
 */
function openPathsFromWorker() {
  /** @type {ServiceWorkerContainer | undefined} */
  let container;
  try { container = navigator.serviceWorker; } catch { /* a sandboxed document */ }
  container?.addEventListener("message", (event) => {
    const path = event.data && event.data.type === "OPEN_PATH" ? event.data.path : null;
    // "/\host" and a tab or a line break before the second slash name another site as "//host" does: the URL parser
    // reads a backslash as a slash and drops the others.
    if (typeof path !== "string" || !/^\/(?![/\\\t\n\r])/.test(path)) return;
    // The page is about to be replaced by the new version: load the prayer in its place, or the reload drops the press.
    if (reloadingForSwitch) location.assign(path);
    else if (path === location.pathname + location.search) window.route();
    else window.navigate(path);
  });
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  // Reading `navigator.serviceWorker` can throw (a sandboxed document, storage blocked by the user). This runs in the
  // startup idle callback, and a throw would skip the work after it there (manifest sync, install nudge, Drive sync).
  try {
    if (!navigator.serviceWorker) return;
  } catch {
    return;
  }

  // Bumped by each call of `showUpdateDialog`: after the version round-trip only the latest call goes on (a second call
  // while the first waits — the settings' check right after registration — shows one dialog), and a dialog waiting for
  // other windows to close is dropped once a later call or the switch takes over.
  let updateDialogTicket = 0;

  /**
   * The one entry point for "a new worker is waiting": registration, an install that finished, the settings' manual
   * check. Data this app cannot read switches at once (ADR-063 §5). With 「자동 업데이트」 on there is no dialog unless the
   * manual check asked for it; a page already hidden asks to switch now, a visible one when it is hidden (ADR-067 §1).
   * Off: the update dialog (ADR-075 §2).
   * @param {ServiceWorker} waitingSW
   */
  function onWaiting(waitingSW) {
    // The first worker of a fresh install waits for a moment too (state "installed", no active worker yet). It is not a
    // new version: it activates by itself and takes the page, so there is nothing to announce or switch (2026-12-05).
    if (!swRegistration?.active) return;
    if (appUpdateRequired) {
      waitingSW.postMessage({ type: "SKIP_WAITING" });
      return;
    }
    if (loadAutoUpdate()) requestIdleSwitch(waitingSW);
    if (!loadAutoUpdate() || updateNoticeAsked) showUpdateDialog(waitingSW);
  }

  /** @param {ServiceWorker} waitingSW */
  function requestIdleSwitch(waitingSW) {
    if (!idleForUpdate()) return;
    try {
      waitingSW.postMessage({ type: "SKIP_WAITING_IF_IDLE" });
    } catch { /* the worker went away (another update replaced it): nothing to switch to */ }
  }

  /**
   * Show the update dialog for the waiting worker (ADR-075 §2). The version comes from the worker itself (up to 1.5 s).
   * It waits until no other window blocks the app, so it never lands on or under something the user is doing; a manual
   * check first closes the settings it was pressed in, so it opens at once unless the user opened another window while
   * the version was still installing. A newer version that comes while the dialog is open for an older one takes the
   * dialog over in place: the older worker will never switch.
   * @param {ServiceWorker} waitingSW
   */
  async function showUpdateDialog(waitingSW) {
    if (updateOverlay.isOpen && updateDialogWorker === waitingSW) return;
    const ticket = ++updateDialogTicket;
    // The worker is asked, since loadVersion() returns the version of the running app. Without an answer the dialog
    // still opens, with no version.
    const { version, build } = await askWorkerVersion(waitingSW);
    // 「자동 업데이트」 was switched on (which also withdraws a manual check's ask), or the data check required the update,
    // during the round-trip or while waiting for the other windows.
    const stillWanted = () => ticket === updateDialogTicket && !(updateOverlay.isOpen && updateDialogWorker === waitingSW)
      && !((loadAutoUpdate() && !updateNoticeAsked) || appUpdateRequired);
    if (!stillWanted()) return;
    if (updateOverlay.isOpen) {
      openUpdateDialog(waitingSW, version, build);
      return;
    }
    if (updateNoticeAsked) window.closeSettings?.();
    window.appOverlay.whenNoOverlayOpen(() => {
      // A worker replaced meanwhile has its own call (`onWaiting`).
      if (stillWanted() && !updateOverlay.isOpen && swRegistration?.waiting === waitingSW) {
        openUpdateDialog(waitingSW, version, build);
      }
    });
  }

  /** @param {ServiceWorkerRegistration} reg */
  function trackInstalling(reg) {
    if (!reg.installing) return;
    const worker = reg.installing;
    worker.addEventListener("statechange", () => {
      if (reg.waiting) onWaiting(reg.waiting);
      else if (worker.state === "redundant") {
        // The version a manual check found never arrived: its ask does not carry over to a version a later
        // automatic check finds.
        updateNoticeAsked = false;
        // An install that failed leaves nothing to switch to: look again later (ADR-063 §5).
        if (appUpdateRequired) retryRequiredUpdateLater(reg);
      }
    });
  }

  // The waiting worker asks every window whether it may switch (sw.js SKIP_WAITING_IF_IDLE, ADR-067 §2).
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (!event.data || event.data.type !== "UPDATE_IDLE_QUERY") return;
    const port = event.ports && event.ports[0];
    if (port) port.postMessage({ idle: idleForUpdate() });
  });
  // Messages queue until the page starts them; the document is parsed by now, which starts them too.
  navigator.serviceWorker.startMessages?.();

  // The app is hidden: the moment to switch to a version waiting since it came (ADR-067 §1).
  document.addEventListener("visibilitychange", () => {
    const waiting = swRegistration?.waiting;
    if (document.visibilityState !== "hidden" || !waiting || appUpdateRequired || !loadAutoUpdate()) return;
    requestIdleSwitch(waiting);
  });

  // The settings switch 「자동 업데이트」 changed (settings-ui.js, ADR-067 §3): on closes the update dialog — one a manual
  // check asked for too, and one still waiting for other windows — and follows §1; off shows the dialog for a version
  // already waiting, once the settings close (ADR-075 §2).
  window.applyAutoUpdateSetting = () => {
    const waiting = swRegistration?.waiting;
    if (loadAutoUpdate()) {
      updateNoticeAsked = false;
      updateDialogTicket++;
      closeUpdateDialog();
      if (waiting) requestIdleSwitch(waiting);
    } else if (waiting && !appUpdateRequired) {
      showUpdateDialog(waiting);
    }
  };

  navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then((reg) => {
    swRegistration = reg;
    // A waiting SW already exists (e.g. installed on a previous visit)
    if (reg.waiting) onWaiting(reg.waiting);
    // A new SW is being installed right now
    else if (reg.installing) trackInstalling(reg);
    // Listen for future updates — fired when reg.update() finds a new SW too
    reg.addEventListener("updatefound", () => trackInstalling(reg));
    // 새 버전을 찾는 때(ADR-075 §5): 앱 화면이 다시 보이면 바로, 보는 동안에는 10분마다.
    const checker = createUpdateChecker({
      update: () => {
        reg.update().catch(() => {});
        void dataChecker.look();
      },
      visible: () => document.visibilityState === "visible",
      online: () => navigator.onLine !== false,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (id) => clearTimeout(/** @type {ReturnType<typeof setTimeout> | undefined} */ (id)),
    });
    checker.start();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") checker.look();
    });
    window.addEventListener("online", () => checker.look());
    // loadVersion() found data this app cannot read before the registration was ready (ADR-063 §5).
    if (appUpdateRequired && !reg.waiting && !reg.installing) applyRequiredUpdate(reg);

    // Manual check trigger — settings panel's "업데이트 지금 확인" button calls this (shown with 「자동 업데이트」 on or
    // off, ADR-067 §3). Returns a small status object so the caller can render transient feedback ("최신 버전" /
    // "업데이트 발견" / "오류"). A version it finds shows the update dialog whatever the switch says: the same dialog
    // the switched-off flow uses (ADR-075 §2).
    // No active worker yet means the app was just opened for the first time and the worker installing (or briefly
    // waiting) is its first one, not a new version: 「최신 버전」, and no dialog is asked for (코드 리뷰 2026-12-05).
    /** @returns {"waiting" | "installing" | null} the new version found, after asking for its dialog */
    const noticeFound = () => {
      if (!reg.active || (!reg.waiting && !reg.installing)) return null;
      updateNoticeAsked = true;
      if (!reg.waiting) return "installing";   // `trackInstalling` shows the dialog when the install finishes
      onWaiting(reg.waiting);
      return "waiting";
    };
    /** @returns {Promise<{ok: boolean, status?: string, reason?: string}>} */
    window.checkForUpdates = async () => {
      try {
        let status = noticeFound();
        if (!status) {
          await reg.update();
          status = noticeFound();
        }
        return { ok: true, status: status ?? "up-to-date" };
      } catch (_) {
        return { ok: false, reason: "error" };
      }
    };
  }).catch(() => {});
}

// ── Bootstrap ──
// All deferred init calls below resolve via the window facade set by their
// owning module: route / loadVersion / initScrollElevation (views.js),
// initBookmarkSheetDrag / initBookmarkDrawerResize (bookmark.js),
// maybeShowInstallNudge / maybeLeaveInAppBrowser (install.js). registerServiceWorker is module-local
// to this file.
reloadOnControllerChange();
openPathsFromWorker();
window.addEventListener("DOMContentLoaded", () => {
  if (reloadingForSwitch) return;
  const idle = window.requestIdleCallback ?? ((cb) => setTimeout(cb, 200));

  // Redirect legacy hash URLs: bible.anglican.kr/#/gen/1 → /gen/1
  if (location.hash.startsWith("#/")) {
    history.replaceState(null, "", location.hash.slice(1));
  }

  // The top bar's height in CSS (`--top-bar-h`) before the first view paints — the calendar list leaves the bar
  // out of its scroll anchoring with it, and a list opened first gets its web fonts late (bars.js). The same
  // observer tells what follows the bar (`onBarResize`) when its size changes.
  watchBar();

  // dev 주소에서 시험 기록을 심은 동안(ADR-110): 통계 화면 맨 위에 「시험 기록」을 보인다(css `html[data-dev-seed]`)
  if (window.appHelpers.isDevHost(location.hostname)) {
    let seeded = false;
    try { seeded = localStorage.getItem("bible-dev-seed") !== null; } catch { /* none */ }
    document.documentElement.toggleAttribute("data-dev-seed", seeded);
  }

  // iOS opens the Home Screen app one of two ways each launch; in the one that draws the page under the status bar it blurs
  // that strip (known-issues §126). On dev, reload once to see whether that opens the other way (ADR-087), keeping the
  // screen like an update's reload and waiting for what an update's reload waits for.
  if (window.appHelpers.isDevHost(location.hostname)) {
    window.appBars.watchStatusBarMode(() => {
      window.dispatchEvent(new Event("route:before-redraw"));
      if (window.tabHistory?.saveForUpdate(false)) window.flushPageViews?.();
      window.audioLog?.note("상태 표시줄 자리가 흐린 방식이라 다시 불러옴", document.visibilityState);
      window.location.reload();
    }, () => updateBlocked(document, window.getCurrentAudio?.() ?? null,
      window.appOverlay?.anyOverlayShown({ exceptFollowsAudio: largePlayer() }) ?? false, searchedQuery()));
  }

  // 1. Prioritize UI rendering — once the stored bookmarks' pre-#205 verse ranges are in today's form, so the first
  //    view already reads them (coding-pitfalls §38). Only a start with something to move waits (for the book list).
  //    Called inside the promise, so a missing bookmark module cannot stop the first view.
  Promise.resolve().then(() => window.migrateStoredBookmarks()).catch(() => {}).finally(() => route().finally(() => {
    // 2. Load non-critical work after first paint. Each item targets a surface
    //    the user cannot interact with until they explicitly open it (drawers)
    //    or that has no first-paint impact (version label, header
    //    elevation observer, install nudge, SW registration).
    idle(() => {
      if (reloadingForSwitch) return;
      loadVersion();
      initScrollElevation();
      initBookmarkSheetDrag();
      initBookmarkDrawerResize();
      registerServiceWorker();
      // Manifest-driven lazy cache invalidation (ADR-021). Runs after SW
      // registration so cache.open targets the freshly named caches; safe
      // when SW is still installing — diff is a no-op without entries.
      // 오프라인 저장이 켜져 있으면 그 뒤에 지운 파일과 새 파일을 받는다(ADR-045 §4). 매니페스트를 견주기 전에
      // 받으면 막 받은 새 파일을 바뀐 파일로 보고 지운다.
      // 열어 둔 동안의 확인은 createUpdateChecker가 부른다(`dataChecker.look`).
      void dataChecker.start();
      // 알림을 켠 기기의 구독을 하루에 한 번 확인한다(ADR-109 §8). 쓴 적이 없으면 아무것도 보내지 않는다
      window.checkReminders?.();
      maybeShowInstallNudge();
      if (window.driveSync) window.driveSync.initDriveSync();
      // Last: an in-app browser hands the page to the device browser (ADR-008 §7).
      // Everything above is already under way if the hand-off stalls this document.
      window.maybeLeaveInAppBrowser?.();
    });
  }));
});

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
