// @ts-check
"use strict";

// 글꼴 설정(ADR-101): 화면 글꼴과 본문 글꼴을 고르고, 고른 글꼴을 받아 그린다. 목록은 js/pre-fetch.js(`window.fontCatalog`)에 있고,
// 첫 그리기 전에 그 파일이 고른 글꼴을 <html>에 적는다. 이 모듈은 그 뒤의 일을 맡는다.
// - 고를 때: 글꼴을 먼저 받고 나서 바꾼다. 바꾸기 전과 뒤에 `font-size:before-change`, `font-size:change`를 알려, 다시 그리지 않는
//   화면이 읽던 자리를 지킨다(routing.js `holdReadingPlace`, calendar.js의 맨 위 줄). 글자 크기를 바꿀 때와 같은 이벤트다.
// - 오프라인으로 시작했을 때: 파일째 받는 글꼴은 그 역할이 쓰는 굵기를 모두 글꼴 캐시에서 찾아야 그 글꼴로 그린다. 하나라도 없으면 그
//   역할의 대체 목록으로 그린다(굵기가 합성되거나 다른 글꼴과 섞이지 않게). 조각 글꼴은 늘 대체 목록이다(ADR-001).
// - 온라인일 때: 고른 파일 글꼴의 굵기를 모두 받아 두어 다음 오프라인을 준비하고, 고르지 않은 글꼴의 파일은 글꼴 캐시에서 지운다.

/** @typedef {import("../types.js").FontRole} FontRole */
/** @typedef {import("../types.js").FontChoice} FontChoice */

/** 고르는 곳의 안내(사용자 결정 2026-12-23). 조각 글꼴에는 늘 보이고, 파일 글꼴은 오프라인에서 받아 두지 못해 대체 목록으로 그리는 동안 보인다. */
const OFFLINE_NOTE = "오프라인에서는 시스템 글꼴이 사용됩니다.";

/**
 * 역할마다 그리는 굵기. 화면 글꼴은 css/style.css가 쓰는 네 굵기 모두다. 본문 글꼴로 그리는 글은 굵기 400뿐이다(장 화면, 전례독서, 예식문,
 * 검색 결과를 390px과 1280px에서 잼, 2026-12-23). 파일 글꼴은 이 굵기의 파일을 모두 받아 두어야 오프라인에서 쓴다. 본문에 굵은 글을 더하면
 * 여기에 그 굵기를 더한다(받아 두지 않은 굵기는 오프라인에서 다음 글꼴로 그려진다).
 * @type {Record<FontRole, number[]>}
 */
const ROLE_WEIGHTS = { ui: [400, 500, 600, 700], body: [400] };
/** 글꼴을 받는 것을 기다리는 가장 긴 시간. 그 뒤에는 받는 중이어도 바꾼다(그동안은 대체 목록으로 그리다 받으면 바뀐다). */
const LOAD_WAIT_MS = 4000;
/** sw.js `FONT_CACHE`. */
const FONT_CACHE = "fonts";

/** Whether the role's font is not drawn now (its fallback is). @param {FontRole} role */
const isOff = (role) => document.documentElement.hasAttribute(`data-${role}-font-off`);

/** @param {FontRole} role @returns {FontChoice[]} */
function fontList(role) {
  return window.fontCatalog.list.filter((f) => role === "body" || f.ui);
}

/**
 * The note under a font where it is picked, or null. A sliced font is always the system font offline. A file font is
 * drawn offline from the kept files; the note shows only while it is not drawn for want of them.
 * @param {FontRole} role @param {FontChoice} font  the role's chosen font
 * @returns {string | null}
 */
function offlineNoteFor(role, font) {
  if (font.kind === "sliced") return OFFLINE_NOTE;
  return font.kind === "file" && isOff(role) ? OFFLINE_NOTE : null;
}

/** The characters on the page now, once each: the slices a sliced font needs to draw them. @returns {string} */
function pageChars() {
  return [...new Set(document.body?.textContent ?? "")].join("") || "가";
}

/** @param {HTMLLinkElement} link @returns {Promise<void>} */
function sheetLoaded(link) {
  if (link.sheet) return Promise.resolve();
  return new Promise((resolve) => {
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener("error", () => resolve(), { once: true });
  });
}

/**
 * @template T @param {Promise<T>} promise @param {number} ms
 * @returns {Promise<T | undefined>} undefined when the time ran out
 */
function within(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(undefined), ms))]);
}

/**
 * Download a font for a role. A file font loads the file of every weight the role draws; a sliced font loads its
 * stylesheet, then the slices of the page's text at 400 (the others come as they are drawn).
 * Rejects when a file could not be fetched (offline and not kept, a host that does not answer).
 * @param {FontRole} role @param {FontChoice} font
 * @returns {Promise<void>}
 */
async function loadFont(role, font) {
  if (font.kind === "system" || !font.family || !document.fonts) return;
  if (font.sheet) {
    window.fontCatalog.addFontSheet(font.sheet);
    const link = document.querySelector(`link[data-font-sheet="${font.sheet}"]`);
    if (link instanceof HTMLLinkElement) await sheetLoaded(link);
    await document.fonts.load(`400 1em "${font.family}"`, pageChars());
    return;
  }
  await Promise.all(ROLE_WEIGHTS[role].map((w) => document.fonts.load(`${w} 1em "${font.family}"`, "가")));
}

/**
 * Change what <html> says about a role's font, keeping the reading place the way a font-size change does.
 * @param {FontRole} role @param {FontChoice} font @param {boolean} off
 */
function markHoldingPlace(role, font, off) {
  const root = document.documentElement;
  if (root.getAttribute(`data-${role}-font`) === font.id && isOff(role) === (off && font.kind !== "system")) return;
  window.dispatchEvent(new Event("font-size:before-change"));
  window.fontCatalog.markFont(role, font, off);
  window.dispatchEvent(new Event("font-size:change"));
}

/** The last apply for each role: an older one still loading gives way to it. @type {Record<FontRole, number>} */
const _applySeq = { ui: 0, body: 0 };

/**
 * Draw a role in a font: download it, then switch. Offline a sliced font stays off and a file font is drawn only when
 * every weight it needs is kept. Also the path for a font another device chose (sync).
 * @param {FontRole} role @param {FontChoice} font
 * @returns {Promise<void>}
 */
async function applyFont(role, font) {
  const seq = ++_applySeq[role];
  const offline = navigator.onLine === false;
  let ok = true;
  if (font.kind === "sliced" && offline) ok = false;
  else if (font.kind !== "system") {
    // Online the font is drawn whatever the download does: still loading after the wait, it swaps in when it arrives; a
    // host that does not answer leaves the browser's own fallback. Only offline does a missing file keep it off.
    try {
      const done = await within(loadFont(role, font).then(() => true), LOAD_WAIT_MS);
      ok = done === true || !offline;
    } catch {
      ok = !offline;
    }
  }
  if (seq !== _applySeq[role]) return;
  markHoldingPlace(role, font, !ok);
  if (!offline) dropUnchosenFontFiles();
}

/**
 * The user picked a font: save it (and sync it) and draw it.
 * @param {FontRole} role @param {string} id
 * @returns {Promise<void>}
 */
function chooseFont(role, id) {
  const font = window.fontCatalog.fontFor(role, id);
  window.appStorage.saveFontChoice(role, font.id);
  return applyFont(role, font);
}

/**
 * Delete from the font cache the files of the fonts on the list that neither role uses now, so trying fonts does not pile
 * up megabytes (KoPub is about 1.8MB a weight). Only online: a file deleted offline could not be fetched again.
 * @returns {Promise<void>}
 */
async function dropUnchosenFontFiles() {
  if (navigator.onLine === false || typeof caches === "undefined") return;
  const { list } = window.fontCatalog;
  const chosen = [window.appStorage.loadFontChoice("ui"), window.appStorage.loadFontChoice("body")];
  const keep = chosen.map((f) => f.cached).filter((p) => !!p);
  const known = list.map((f) => f.cached).filter((p) => !!p);
  try {
    const cache = await caches.open(FONT_CACHE);
    for (const req of await cache.keys()) {
      const url = req.url;
      if (known.some((p) => url.startsWith(/** @type {string} */ (p))) && !keep.some((p) => url.startsWith(/** @type {string} */ (p)))) {
        await cache.delete(req);
      }
    }
  } catch { /* best-effort: a file left behind is only unused storage */ }
}

/**
 * At boot, after the stylesheet: an offline start checks the kept files of a file font (pre-fetch.js left it off), and an
 * online start downloads every weight of the chosen file fonts so the next offline start finds them.
 */
function initFonts() {
  for (const role of /** @type {FontRole[]} */ (["ui", "body"])) {
    const font = window.appStorage.loadFontChoice(role);
    if (font.kind !== "file") continue;
    if (isOff(role)) applyFont(role, font);
    else loadFont(role, font).catch(() => { /* drawn with the fallback until the file arrives */ });
  }
  const idle = window.requestIdleCallback ?? ((/** @type {() => void} */ fn) => setTimeout(fn, 2000));
  idle(() => { dropUnchosenFontFiles(); });
}

/** Sync: a font another device chose (state-machine.js). @param {FontRole} role @param {string} id */
window.applyFontChoice = (role, id) => { applyFont(role, window.fontCatalog.fontFor(role, id)); };

export { OFFLINE_NOTE, ROLE_WEIGHTS, fontList, offlineNoteFor, chooseFont, applyFont, initFonts, dropUnchosenFontFiles };
