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
/** 고른 글꼴을 받는 동안 읽던 자리를 지키는 가장 긴 시간(그 뒤에 받으면 그때 바뀐다). 오프라인에서는 받아 둔 파일을 확인하는 한도다. */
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

/**
 * The characters a role draws now, once each: the slices a sliced font needs. The body font draws the text of #app; the
 * screen font the whole page.
 * @param {FontRole} role @returns {string}
 */
function pageChars(role) {
  const root = role === "body" ? document.getElementById("app") : document.body;
  return [...new Set(root?.textContent ?? "")].join("") || "가";
}

/** @param {HTMLLinkElement} link @returns {Promise<void>} once it came or failed (js/pre-fetch.js writes `data-state`) */
function sheetLoaded(link) {
  if (link.sheet || link.hasAttribute("data-state")) return Promise.resolve();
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
    await document.fonts.load(`400 1em "${font.family}"`, pageChars(role));
    return;
  }
  // A face that failed rejects the promise in Chromium; to stay right where an engine resolves instead, every face must be loaded
  const faces = await Promise.all(ROLE_WEIGHTS[role].map((w) => document.fonts.load(`${w} 1em "${font.family}"`, "가")));
  if (faces.some((list) => !list.length || list.some((f) => f.status !== "loaded"))) throw new Error(`${font.family}: not every weight loaded`);
}

/** The last apply for each role: an older one still loading gives way to it. @type {Record<FontRole, number>} */
const _applySeq = { ui: 0, body: 0 };
/**
 * A place held from a `font-size:before-change` whose `font-size:change` has not been sent (a font still loading). A
 * second choice made meanwhile keeps that hold, measured before the first switch, and sends the change when it is done.
 */
let _holding = 0;

/** Hold the reading place before a switch (once, while an earlier one still waits). */
function holdPlace() {
  if (_holding++ === 0) window.dispatchEvent(new Event("font-size:before-change"));
}
/** Put the place back after the last pending switch, and tell the title row and the panel that the font changed. */
function releasePlace() {
  if (_holding > 0 && --_holding > 0) return;
  _holding = 0;
  window.dispatchEvent(new Event("font-size:change"));
}

/**
 * Draw a role in a font. Online it switches at once and downloads in the background (사용자 결정 2026-12-23: the picker
 * does not wait); the reading place is held from before the switch until the download is in (or `LOAD_WAIT_MS` passed),
 * so the text the new font rewraps stays where it was. Offline a sliced font stays off, and a file font is drawn only
 * when every weight the role needs is kept (ADR-101 §4). Also the path for a font another device chose (sync).
 * @param {FontRole} role @param {FontChoice} font
 * @returns {Promise<void>}
 */
async function applyFont(role, font) {
  const seq = ++_applySeq[role];
  const root = document.documentElement;
  const offline = navigator.onLine === false;
  const same = root.getAttribute(`data-${role}-font`) === font.id && !isOff(role);
  if (offline && font.kind !== "system") {
    let ok = false;
    if (font.kind === "file") {
      try { ok = (await within(loadFont(role, font).then(() => true), LOAD_WAIT_MS)) === true; } catch { ok = false; }
    }
    if (seq !== _applySeq[role]) return;
    if (same && ok) return;
    holdPlace();
    window.fontCatalog.markFont(role, font, !ok);
    if (role === "body") releaseBodyFallback();
    releasePlace();
    return;
  }
  if (same) {
    loadFont(role, font).catch(() => { /* the fallback until the file arrives */ });
    return;
  }
  holdPlace();
  window.fontCatalog.markFont(role, font, false);
  // The body shown now follows the font just chosen, as it arrives (사용자 결정 2026-12-23), not the fallback it was held in
  if (role === "body") releaseBodyFallback();
  // A host that does not answer leaves the browser's own fallback; the place is put back all the same.
  await within(loadFont(role, font).catch(() => {}), LOAD_WAIT_MS);
  releasePlace();
  dropUnchosenFontFiles();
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
  const chosen = [window.appStorage.loadFontChoice("ui"), window.appStorage.loadFontChoice("body")];
  const keep = chosen.map((f) => f.cached).filter((p) => !!p);
  // Fonts taken off the list (KoPub without approval) too, so their kept files go as well
  const known = window.fontCatalog.cachedPrefixes;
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
 * online start downloads every weight of the chosen file fonts, so a download that failed or a cache the browser cleared
 * (iOS) is made good, and the next offline start finds them. A sliced screen font gets the slices of the app's own text.
 */
function initFonts() {
  for (const role of /** @type {FontRole[]} */ (["ui", "body"])) {
    const font = window.appStorage.loadFontChoice(role);
    if (font.kind !== "file") continue;
    if (isOff(role)) applyFont(role, font);
    else loadFont(role, font).catch(() => { /* drawn with the fallback until the file arrives */ });
  }
  whenIdle(() => {
    dropUnchosenFontFiles();
    prefetchScreenSlices();
  });
  // Back online after an offline start: a role left in the fallback (a sliced font, a file font short of a weight) gets
  // its font now rather than at the next launch.
  window.addEventListener("online", () => {
    for (const role of /** @type {FontRole[]} */ (["ui", "body"])) {
      if (isOff(role)) applyFont(role, window.appStorage.loadFontChoice(role));
    }
  });
}

/** @param {() => void} fn */
function whenIdle(fn) {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(fn, { timeout: 5000 });
  else setTimeout(fn, 2000);
}

/** Saving data, or a connection too slow to spend on text not yet asked for. */
function sparesData() {
  const c = /** @type {Navigator & { connection?: { saveData?: boolean, effectiveType?: string } }} */ (navigator).connection;
  return !!c && (c.saveData === true || c.effectiveType === "slow-2g" || c.effectiveType === "2g");
}

// ── Holding the body until its font (사용자 결정 2026-12-23) ──
// A chapter, a prologue or a lectionary day is shown in the body font from its first frame. The view calls
// `settleBodyFont()` right after it put the text in #app (same task, before a frame): if the faces that text needs are
// not loaded yet, #app is drawn transparent (`data-font-wait`) while they load, up to `BODY_FONT_WAIT_MS`. When they come
// later than that, the text stays in the role's fallback to the end (`data-body-font-fallback`) and the late font is used
// from the next text on, so one screen never shows two fonts. The fallback is dropped when another text is settled or a
// font is chosen (the reader then sees the new font as it arrives).

/** How long a body waits for its font before it is shown in the fallback. */
const BODY_FONT_WAIT_MS = 800;
let _settleSeq = 0;

/** Watches the held body leave #app (`watchHeldBody`). @type {MutationObserver | null} */
let _heldWatch = null;

/**
 * The wait and the fallback are for the text that was held. A view that does not hold its body (home, calendar, search)
 * replaces it without a new `settleBodyFont`: when the held text leaves #app, drop both, so that view is neither hidden
 * nor drawn in the fallback. A new settle in the same task bumps the sequence first, and this does nothing.
 * @param {HTMLElement} app @param {number} seq
 */
function watchHeldBody(app, seq) {
  _heldWatch?.disconnect();
  const held = [...app.children];
  if (!held.length || typeof MutationObserver !== "function") return;
  _heldWatch = new MutationObserver(() => {
    if (held.some((n) => n.parentElement === app)) return;
    _heldWatch?.disconnect();
    _heldWatch = null;
    if (seq !== _settleSeq) return;
    _settleSeq++;
    releaseBodyFallback();
  });
  _heldWatch.observe(app, { childList: true });
}

function releaseBodyFallback() {
  const app = document.getElementById("app");
  app?.removeAttribute("data-body-font-fallback");
  app?.removeAttribute("data-font-wait");
}

/** @param {string} text @returns {string} its characters once each */
const charsOf = (text) => [...new Set(text)].join("");

/**
 * Hold the text just put in #app until the body font can draw it (see above). Without a font to wait for (the system
 * font, a font off offline, faces already loaded) nothing is held.
 * @returns {Promise<void>}
 */
async function settleBodyFont() {
  const app = document.getElementById("app");
  if (!app) return;
  const seq = ++_settleSeq;
  releaseBodyFallback();
  const font = window.appStorage.loadFontChoice("body");
  if (font.kind === "system" || !font.family || isOff("body") || !document.fonts) return;
  const text = charsOf(app.textContent ?? "") || "가";
  const spec = `400 1em "${font.family}"`;
  // A sliced font's faces are known once its stylesheet is in: until then `check` says yes for want of faces
  const link = font.sheet ? document.querySelector(`link[data-font-sheet="${font.sheet}"]`) : null;
  // A stylesheet that failed (blocked, no answer) has nothing to wait for: the role falls back as the browser does
  if (link instanceof HTMLLinkElement && link.getAttribute("data-state") === "failed") return;
  if ((!(link instanceof HTMLLinkElement) || link.sheet) && document.fonts.check(spec, text)) return;
  app.setAttribute("data-font-wait", "");
  watchHeldBody(app, seq);
  const load = (async () => {
    if (link instanceof HTMLLinkElement) await sheetLoaded(link);
    await document.fonts.load(spec, text);
    return true;
  })().catch(() => true);   // a face that failed is drawn as the browser falls back; nothing to wait for
  const came = (await within(load, BODY_FONT_WAIT_MS)) === true;
  if (seq !== _settleSeq) return;
  app.removeAttribute("data-font-wait");
  if (!came) app.setAttribute("data-body-font-fallback", "");
}

/**
 * While the reader is on a chapter, fetch the slices the next chapter's text needs (a sliced body font only; a file font
 * is whole). In idle time, and not when saving data or on a slow connection.
 * @param {() => Promise<unknown>} nextText  resolves to the next chapter's data (any value whose JSON holds its text)
 */
function prefetchBodySlices(nextText) {
  const font = window.appStorage.loadFontChoice("body");
  if (font.kind !== "sliced" || !font.family || isOff("body") || navigator.onLine === false || sparesData()) return;
  whenIdle(() => {
    nextText().then((data) => {
      if (data) return document.fonts.load(`400 1em "${font.family}"`, charsOf(JSON.stringify(data)));
      return undefined;
    }).catch(() => { /* only a head start */ });
  });
}

/**
 * The Hangul of the app's own screen text (string literals in js/), so a sliced screen font (본고딕) has the slices of
 * every fixed label before it is drawn. tests/unit/fonts.test.js keeps it up to date with the code. Text that comes
 * with the data (book and day names) is added from the book list; search results and the like may still swap.
 */
const UI_CHARS = "가각간갈감강같개갱거건걷걸검것게겠겨견결겹겼경계고골곱곳공과관괄광괜교구군굽권그근글금긋기긴길김깁까꺼껐께꼴꼼꽂꾸꾼꿀꿇꿉꿨뀌뀐뀜끄끈끊끌끔끕끝나난날남낭낮낱낳내낼냈너넉넘넣네넷녁년념노녹높놓누눈눌눔눕뉴느는늘능니님다단닫달닭담답당대더던데도독돋돌동됐되된될됨됩두둔둘둠둡뒤듈드든듣들등디딕따때떠떼뗀뗐또뜨라락람랑래램략러럼렇레려력련렬렴렸령례로록료루룩룸류르른를름릅릎리린릴림립링마막만말망맞맺머먼멈메멘며면명모목몬못무묵묶문묻물므미민및바반받발밤방배백버번범법벗베벽변별병보복본볼봅봉부북분불붙브비빌빛빠빨빵빼뿌뿐사삭산살삼상새색샘생서석선설섭성세섹셉셔션셨소속송수순숨숫스습승시식신실심십써쓰쓸씀씁아안앉않알았앙앞애앱야약양어언얼엄업없었엎에엘여역연열엶엽였영옆예오온올옮옴옵와완외요욥용우운울움웁웃워원월웠웹위유으은을음응의이인일읽임입있잊자작잘잠장재저적전절접정제져조족존종좌죄주준줄줍중증지직진질짐집짜짝짧째쪽쯤찍차찬찮참창찾채책처천첫청체쳤초촛총최추축춘출춤춥춰췄취치친칠침칩카캐캘커컴케켜켠켬켭코콘퀘크큰키킨킬킵타탄탕태택탭터테템토톡통퇴트특튼파판패페펴편펼평포폰폴표풀퓨프플필하학한할함합항해했행향허헌험현혈형혜호홀홈화확환활황회후흐히힣";

/** A sliced screen font: load the slices of the app's text after launch (the screen font is variable: 400 has them all). */
function prefetchScreenSlices() {
  const font = window.appStorage.loadFontChoice("ui");
  if (font.kind !== "sliced" || !font.family || isOff("ui") || navigator.onLine === false) return;
  const spec = `400 1em "${font.family}"`;
  /** @type {Promise<unknown>} */
  const books = window.booksPromise ?? Promise.resolve(null);
  books.catch(() => null).then((data) => document.fonts.load(spec, charsOf(UI_CHARS + (data ? JSON.stringify(data) : ""))))
    .catch(() => { /* only a head start */ });
}

/** Sync: a font another device chose (state-machine.js). @param {FontRole} role @param {string} id */
window.applyFontChoice = (role, id) => { applyFont(role, window.fontCatalog.fontFor(role, id)); };

export {
  OFFLINE_NOTE, ROLE_WEIGHTS, BODY_FONT_WAIT_MS, UI_CHARS, fontList, offlineNoteFor, chooseFont, applyFont, initFonts, dropUnchosenFontFiles,
  settleBodyFont, prefetchBodySlices,
};
