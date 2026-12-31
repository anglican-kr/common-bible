// @ts-check
// ── 가까운 교회 찾기의 지도: 지도 문서를 넣는 쪽 ─────────────────────────────────
// ADR-111 §4, §5, design docs/design/church-finder.md §4.5, §9.4. The map is a document of its own
// (js/map/map.html) shown in a sandboxed frame: NAVER's script never runs in the app's document, cannot read the
// app's storage, and the address it sends NAVER is always the map document's.
//
// mountChurchMap draws into a slot of the finder screen: first a short notice and 「지도 보기」 (the map loads only
// after the user presses it, so the access details of someone who never opens the map do not reach NAVER — PM
// default from design §13 question 2, awaiting the user's confirmation). Once pressed, later mounts in the same run
// load the map at once; nothing is stored. Until the map has drawn, and whenever it cannot (offline, NAVER refused
// the key, the script did not arrive in time), the slot shows a notice instead and the list keeps working.

// The message types, the same strings as the map document's table (js/map/church-map-protocol.js; the two tables are
// held equal by tests/unit/church-map.test.js). The map document is a classic script in an opaque-origin frame and the
// app a module, so the two cannot share one file (tests/unit/tsconfig.test.js: a file is one or the other).
export const TYPES = Object.freeze({
  READY: "church-map:ready",
  CONNECT: "church-map:connect",
  INIT: "church-map:init",
  SELECT: "church-map:select",
  FIT: "church-map:fit",
  USER_LOCATION: "church-map:user-location",
  LOADED: "church-map:loaded",
  BACKGROUND: "church-map:background",
  PICK: "church-map:pick",
  MOVED: "church-map:moved",
  ERROR: "church-map:error",
});

/** The most churches the map document accepts in one INIT (its MAX_CHURCHES). */
export const MAX_CHURCHES = 1000;
const MAX_NAME_LENGTH = 80;
const ID_PATTERN = /^[0-9a-z]{1,32}$/;
/** @type {readonly import("../types.js").ChurchMapErrorReason[]} */
const ERROR_REASONS = Object.freeze(["auth", "load"]);

/** @param {unknown} v @returns {v is Record<string, unknown>} */
function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** @param {unknown} v @returns {v is string} */
function isId(v) {
  return typeof v === "string" && ID_PATTERN.test(v);
}

/**
 * A {lat, lng} with numbers in range, copied; null otherwise.
 * @param {unknown} v
 * @returns {import("../types.js").ChurchMapLatLng | null}
 */
export function readLatLng(v) {
  if (!isRecord(v)) return null;
  const { lat, lng } = v;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/**
 * Check a message the app received from the map over the port. Returns a clean copy (only the known fields) or null.
 * @param {unknown} data
 * @returns {import("../types.js").ChurchMapFromFrame | null}
 */
export function readFromFrame(data) {
  if (!isRecord(data)) return null;
  switch (data.type) {
    case TYPES.LOADED:
      return { type: TYPES.LOADED };
    case TYPES.BACKGROUND:
      return typeof data.ready === "boolean" ? { type: TYPES.BACKGROUND, ready: data.ready } : null;
    case TYPES.PICK:
      return isId(data.id) ? { type: TYPES.PICK, id: data.id } : null;
    case TYPES.MOVED: {
      const center = readLatLng(data.center);
      const zoom = data.zoom;
      return center && typeof zoom === "number" && Number.isInteger(zoom) && zoom >= 0 && zoom <= 21
        ? { type: TYPES.MOVED, center, zoom } : null;
    }
    case TYPES.ERROR: {
      const reason = ERROR_REASONS.find((r) => r === data.reason);
      return reason ? { type: TYPES.ERROR, reason } : null;
    }
    default:
      return null;
  }
}

/**
 * Whether a window message is the map frame's READY: it comes from that frame's window, and from an opaque origin
 * (the sandboxed frame) or the app's own (a frame without the sandbox).
 * @param {{ source: unknown, origin: string, data: unknown }} event
 * @param {{ frameWindow: unknown, selfOrigin: string }} app
 */
export function isFrameReady(event, app) {
  return event.source === app.frameWindow && event.source !== null &&
    (event.origin === "null" || event.origin === app.selfOrigin) &&
    isRecord(event.data) && event.data.type === TYPES.READY;
}

/** The map document. Under js/ so the app build carries it with the folder (the server's deploy list is shared with dev's 2.4.x builds, which have no such file). No query or fragment: NAVER's auth request sends this address. */
export const MAP_DOCUMENT = "/js/map/map.html";

/** How long the map may take to draw before the slot stops the frame and offers 「다시 시도」 (design §4.6). */
export const LOAD_TIMEOUT_MS = 8000;

// 네이버 Maps의 Client ID를 두는 데이터 파일(ADR-111 §4, 사용자 지시 2026-12-26: 공개 저장소의 코드와 기록에 넣지 않는다). 비공개인 데이터
// 저장소의 `lectionary/`에 있고 데이터와 함께 배포된다. 배포된 사이트에서는 누구나 볼 수 있는 값이다(브라우저가 스크립트의 주소에 싣는다).
export const MAP_CONFIG = "/data/lectionary/map-config.json";
const CLIENT_ID_PATTERN = /^[0-9A-Za-z]{1,64}$/;

/** @typedef {{ id: string } | { error: "missing" | "network" }} ClientIdRead */
/** @type {Promise<ClientIdRead> | null} */
let clientIdOnce = null;

/**
 * The Client ID from the data file, read once per run. `missing`: the file is absent or holds no usable value (also
 * a page answered in its place); `network`: the request failed. A failed read is not remembered, so the next attempt
 * asks again.
 * @param {string} url
 * @returns {Promise<ClientIdRead>}
 */
function readClientId(url) {
  clientIdOnce ??= fetch(url).then(
    (res) => (res.ok ? res.json().catch(() => null) : Promise.resolve(null)).then((doc) => {
      const id = doc && typeof doc === "object" ? doc.naver_maps_client_id : null;
      return typeof id === "string" && CLIENT_ID_PATTERN.test(id) ? { id } : /** @type {ClientIdRead} */ ({ error: "missing" });
    }),
    () => /** @type {ClientIdRead} */ ({ error: "network" }),
  );
  const pending = clientIdOnce;
  pending.then((read) => { if (!("id" in read) && clientIdOnce === pending) clientIdOnce = null; });
  return pending;
}

// 내 위치의 좌표를 지도 문서에 넘길지(설계 §5.4, ADR-111 §5). 와이어프레임(2026-12-17, 12-18)의 동의 글이 「지금 위치를 네이버 지도에 표시하고」이므로
// 동의한 뒤에는 넘겨 지도를 내 위치로 옮기고 표시를 그린다(사용자 지시 2026-12-26: 와이어프레임대로). 동의하기 전에는 찾기 화면이
// showNearby를 부르지 않는다. 좌표는 지도 문서 안에서만 쓰이고 네이버의 스크립트는 위치 기능을 부르지 않으며, 좌표 자체를 싣는 요청도
// 없다(3.10.6 정적 분석). 네이버는 지도의 가운데 둘레의 지도 조각 요청으로 대략의 지역을 안다. false로 두면 가까운 교회들이 보이게만 옮긴다.
export const SHARE_USER_LOCATION_WITH_MAP = true;

/** The sandbox the frame gets: scripts only, plus the new windows NAVER's logo and data notice open when pressed. No allow-same-origin, so the frame's origin is opaque. */
export const FRAME_SANDBOX = "allow-scripts allow-popups allow-popups-to-escape-sandbox";

export const TEXT = Object.freeze({
  notice: "지도는 네이버가 제공합니다. 지도를 열면 기기의 접속 정보와 보고 있는 지역이 네이버로 전달됩니다.",
  open: "지도 보기",
  loading: "지도를 불러오는 중…",
  offline: "인터넷에 연결하면 지도를 볼 수 있습니다.",
  failed: "지도를 불러오지 못했습니다.",
  unavailable: "지금은 지도를 쓸 수 없습니다.",
  // 위의 세 안내 뒤에 붙인다. 목록이 없는 화면(휴대폰의 교회 화면)에서는 붙이지 않는다
  useList: "목록에서 교회를 찾을 수 있습니다.",
  // 지도의 점은 그려졌지만 배경(지도 조각, 로고)이 오지 않았다. 브라우저의 추적 방지가 pstatic.net을 막는 때다(PM의 기본값 2026-12-26, 사용자 확인 대기).
  backgroundBlocked: "지도 배경을 불러오지 못했습니다. 브라우저의 추적 방지 설정이 네이버 지도를 막고 있을 수 있습니다.",
  retry: "다시 시도",
  frameTitle: "교회 위치 지도",
  locate: "위치 찾기",
  searchHere: "이 지도에서 다시 찾기",
});

// Phosphor 2.1.1 Regular `crosshair` (MIT, ADR-108; the notice is in THIRD-PARTY-NOTICES.md and helpers.js's ICON_PATHS).
const CROSSHAIR_PATH = "M232,120h-8.34A96.14,96.14,0,0,0,136,32.34V24a8,8,0,0,0-16,0v8.34A96.14,96.14,0,0,0,32.34,120H24a8,8,0,0,0,0,16h8.34A96.14,96.14,0,0,0,120,223.66V232a8,8,0,0,0,16,0v-8.34A96.14,96.14,0,0,0,223.66,136H232a8,8,0,0,0,0-16Zm-96,87.6V200a8,8,0,0,0-16,0v7.6A80.15,80.15,0,0,1,48.4,136H56a8,8,0,0,0,0-16H48.4A80.15,80.15,0,0,1,120,48.4V56a8,8,0,0,0,16,0V48.4A80.15,80.15,0,0,1,207.6,120H200a8,8,0,0,0,0,16h7.6A80.15,80.15,0,0,1,136,207.6ZM128,88a40,40,0,1,0,40,40A40,40,0,0,0,128,88Zm0,64a24,24,0,1,1,24-24A24,24,0,0,1,128,152Z";

// 「지도 보기」를 누른 것은 이 실행 안에서만 기억한다(저장하지 않는다). 설계 §9.4: 같은 실행 안에서는 다시 묻지 않는다.
let openedThisRun = false;
// 네이버가 키를 거절했으면(인증 실패, 한도) 이 실행 안에서는 다시 묻지 않는다. 다시 불러도 같은 답이고 이용량만 센다.
let refusedThisRun = false;

/** For tests: forget that 「지도 보기」 was pressed in this run, and the Client ID read. */
export function resetMapConsentForTest() {
  openedThisRun = false;
  refusedThisRun = false;
  clientIdOnce = null;
}

/**
 * The churches the map can draw, as the map gets them: id, name and coordinates only. Entries without coordinates
 * (a church with no address, design §9.8) or with an unusable id or name are left out.
 * @param {readonly { id?: unknown, church_id?: unknown, name?: unknown, lat?: unknown, lng?: unknown }[]} churches
 * @returns {import("../types.js").ChurchMapPoint[]}
 */
export function mapPoints(churches) {
  /** @type {import("../types.js").ChurchMapPoint[]} */
  const points = [];
  const seen = new Set();
  for (const c of churches) {
    const id = c.id ?? c.church_id;
    const at = readLatLng(c);
    if (!isId(id) || seen.has(id) || !at) continue;
    if (typeof c.name !== "string" || c.name.length === 0 || c.name.length > MAX_NAME_LENGTH) continue;
    seen.add(id);
    points.push({ id, name: c.name, lat: at.lat, lng: at.lng });
    if (points.length === MAX_CHURCHES) break;
  }
  return points;
}

/**
 * @typedef {object} ChurchMapOptions
 * @property {readonly { id?: unknown, church_id?: unknown, name?: unknown, lat?: unknown, lng?: unknown }[]} churches
 * @property {string | null} [selected] the church to mark when the map opens
 * @property {(id: string) => void} [onPick] a church's dot was pressed
 * @property {(view: { center: import("../types.js").ChurchMapLatLng, zoom: number }) => void} [onMove] the user moved the map
 * @property {boolean} [shareUserLocation] defaults to SHARE_USER_LOCATION_WITH_MAP
 * @property {number} [timeoutMs] defaults to LOAD_TIMEOUT_MS
 * @property {string} [frameSrc] defaults to MAP_DOCUMENT
 * @property {string} [configSrc] defaults to MAP_CONFIG
 * @property {boolean} [opened] the device remembers that "지도 보기" was pressed: load at once, without the notice
 * @property {boolean} [hasList] the screen has the list of churches, so the notices may point to it. Defaults to true
 * @property {{ center: import("../types.js").ChurchMapLatLng, zoom: number } | null} [view] where the map opens when no church is
 *   selected: the view the user left the finder's map at (moved, zoomed, or searched from). Defaults to the whole country
 * @property {boolean} [searchHere] open with "이 지도에서 다시 찾기" showing, for `view` (it was showing when the user left)
 * @property {() => void} [onOpenMap] "지도 보기" was pressed (the finder screen remembers it on the device)
 * @property {() => void} [onLocate] the round "위치 찾기" button on the map was pressed (the finder asks for consent)
 * @property {(view: { center: import("../types.js").ChurchMapLatLng, zoom: number }) => void} [onSearchHere]
 *   "이 지도에서 다시 찾기" was pressed: rank the churches from the map's centre
 */

/**
 * @typedef {object} ChurchMapController
 * @property {HTMLElement} root
 * @property {() => string} state "gate" | "loading" | "ready" | "offline" | "failed" | "unavailable"
 * @property {() => void} open load the map, as pressing 「지도 보기」 does
 * @property {(id: string | null) => void} select mark a church on the map (a row pressed in the list)
 * @property {(near: { position: import("../types.js").ChurchMapLatLng, nearestIds: string[], keepView?: boolean }) => void} showNearby
 *   after the device's location arrived: centre on it (when shared) or fit the nearest churches; with `keepView` only mark it
 * @property {() => void} destroy
 */

/**
 * Draw the map's gate into `slot` and return a controller. Nothing is requested from NAVER before open().
 * @param {HTMLElement} slot
 * @param {ChurchMapOptions} options
 * @returns {ChurchMapController}
 */
export function mountChurchMap(slot, options) {
  const points = mapPoints(options.churches ?? []);
  const pointIds = new Set(points.map((p) => p.id));
  const share = options.shareUserLocation ?? SHARE_USER_LOCATION_WITH_MAP;
  const timeoutMs = options.timeoutMs ?? LOAD_TIMEOUT_MS;
  const frameSrc = options.frameSrc ?? MAP_DOCUMENT;
  const configSrc = options.configSrc ?? MAP_CONFIG;
  /** @type {string | null} */
  let clientId = null;
  // Each load() takes a new number; an answer for an older one (a retry or destroy came first) is dropped.
  let attempt = 0;
  /** @type {string | null} */
  let selected = options.selected && pointIds.has(options.selected) ? options.selected : null;
  /** @type {import("../types.js").ChurchMapToFrame | null} */
  let lastView = null;
  // The view the map opens on, until it has gone to a church or to the position.
  let openView = options.view ?? null;

  const root = document.createElement("div");
  root.className = "church-map";
  root.tabIndex = -1;

  const gate = document.createElement("div");
  gate.className = "church-map-gate";
  const note = document.createElement("p");
  note.className = "church-map-note";
  note.textContent = TEXT.notice;
  const openBtn = document.createElement("button");
  openBtn.type = "button";
  openBtn.className = "confirm-btn confirm-btn--fill church-map-open";
  openBtn.textContent = TEXT.open;
  gate.append(note, openBtn);

  const status = document.createElement("div");
  status.className = "church-map-status";
  status.setAttribute("role", "status");
  const statusText = document.createElement("p");
  statusText.className = "church-map-status-text";
  statusText.tabIndex = -1;
  const retryBtn = document.createElement("button");
  retryBtn.type = "button";
  retryBtn.className = "confirm-btn confirm-btn--outline church-map-retry";
  retryBtn.textContent = TEXT.retry;
  status.append(statusText, retryBtn);

  // Over the map, in the app's document: the round 「위치 찾기」 (bottom right, clear of NAVER's logo and data notice on the
  // left) and 「이 지도에서 다시 찾기」 (top centre, after the user moved the map). Wireframe 2026-12-17, 12-18.
  const locateBtn = document.createElement("button");
  locateBtn.type = "button";
  locateBtn.className = "church-map-locate";
  locateBtn.setAttribute("aria-label", TEXT.locate);
  locateBtn.hidden = !options.onLocate;
  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("viewBox", "0 0 256 256");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svgNs, "path");
  path.setAttribute("d", CROSSHAIR_PATH);
  svg.append(path);
  locateBtn.append(svg);
  locateBtn.addEventListener("click", () => options.onLocate?.());

  const searchHereBtn = document.createElement("button");
  searchHereBtn.type = "button";
  searchHereBtn.className = "church-map-search-here";
  searchHereBtn.textContent = TEXT.searchHere;
  searchHereBtn.hidden = true;
  /** @type {{ center: import("../types.js").ChurchMapLatLng, zoom: number } | null} */
  let movedView = null;
  // Reopened on a view the user had moved to and not searched from: the button is back, for that view (it shows once the
  // map is drawn).
  if (options.searchHere && options.onSearchHere && options.view && !(options.selected && pointIds.has(options.selected))) {
    movedView = { center: { lat: options.view.center.lat, lng: options.view.center.lng }, zoom: options.view.zoom };
    searchHereBtn.hidden = false;
  }
  searchHereBtn.addEventListener("click", () => {
    const hadFocus = document.activeElement === searchHereBtn;
    searchHereBtn.hidden = true;
    if (hadFocus) (frame ?? root).focus();
    if (movedView) options.onSearchHere?.(movedView);
  });

  root.append(gate, status, locateBtn, searchHereBtn);

  // One line under the map when its background did not come (the dots and presses still work): outside the map's box,
  // so it hides nothing on the map and keeps the wireframe's layout. Polite: it comes while the user may be reading the list.
  const backgroundNote = document.createElement("p");
  backgroundNote.className = "church-map-background-note";
  backgroundNote.setAttribute("aria-live", "polite");
  let backgroundMissing = false;
  /**
   * Show the note only while the map is shown; a failed or unavailable map has its own notice. The element stays in the
   * accessibility tree and only its text changes (empty, it takes no room): a live region that appears in the same tick its
   * text is set is often not announced.
   */
  function syncBackgroundNote() {
    const text = backgroundMissing && state === "ready" ? TEXT.backgroundBlocked : "";
    if (backgroundNote.textContent !== text) backgroundNote.textContent = text;
  }

  slot.replaceChildren(root, backgroundNote);

  let state = "gate";
  /** @type {HTMLIFrameElement | null} */
  let frame = null;
  /** @type {MessagePort | null} */
  let port = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  let destroyed = false;

  /** @param {string} text @returns {string} */
  const notice = (text) => ((options.hasList ?? true) ? `${text} ${TEXT.useList}` : text);

  /** @param {string} next @param {string} [text] @param {boolean} [canRetry] */
  function show(next, text = "", canRetry = false) {
    // The pressed button (「지도 보기」, 「다시 시도」) is about to be hidden: keep keyboard focus in the slot.
    const hadFocus = root.contains(document.activeElement);
    state = next;
    root.dataset.state = next;
    gate.hidden = next !== "gate";
    status.hidden = next === "gate" || next === "ready";
    statusText.textContent = text;
    retryBtn.hidden = !canRetry;
    syncBackgroundNote();
    const active = document.activeElement;
    if (hadFocus && (!(active instanceof HTMLElement) || !root.contains(active) || active.checkVisibility?.() === false)) {
      (next === "ready" ? frame : canRetry ? retryBtn : next === "gate" ? openBtn : statusText)?.focus();
    }
  }

  /** @param {import("../types.js").ChurchMapToFrame} message */
  function post(message) {
    port?.postMessage(message);
  }

  function teardownFrame() {
    backgroundMissing = false;
    clearTimeout(timer);
    port?.close();
    port = null;
    frame?.remove();
    frame = null;
  }

  /** @param {import("../types.js").ChurchMapFromFrame} message */
  function onFrameMessage(message) {
    if (message.type === TYPES.BACKGROUND) {
      backgroundMissing = !message.ready;
      syncBackgroundNote();
    } else if (message.type === TYPES.LOADED) {
      clearTimeout(timer);
      show("ready");
    } else if (message.type === TYPES.ERROR) {
      clearTimeout(timer);
      if (message.reason === "load") {
        teardownFrame();
        show("failed", notice(TEXT.failed), true);
      } else {
        // NAVER refused the key (not registered for this site, or the quota is used up): stop the frame and do not ask
        // again in this run.
        refusedThisRun = true;
        teardownFrame();
        show("unavailable", notice(TEXT.unavailable));
      }
    } else if (message.type === TYPES.PICK) {
      if (pointIds.has(message.id)) options.onPick?.(message.id);
    } else if (message.type === TYPES.MOVED) {
      movedView = { center: message.center, zoom: message.zoom };
      if (options.onSearchHere) searchHereBtn.hidden = false;
      options.onMove?.(movedView);
    }
  }

  /** @param {MessageEvent} event */
  function onWindowMessage(event) {
    if (!frame || port || !isFrameReady(event, { frameWindow: frame.contentWindow, selfOrigin: location.origin })) return;
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = (e) => {
      const message = readFromFrame(e.data);
      if (message) onFrameMessage(message);
    };
    // The frame's origin is opaque, so no target origin can name it: the port goes to the window that just said READY
    // from this frame, and every later message, the user's location included, travels only over it.
    frame.contentWindow?.postMessage({ type: TYPES.CONNECT }, "*", [channel.port2]);
    if (clientId) post({ type: TYPES.INIT, churches: points, selected, view: openView, clientId });
    if (lastView) post(lastView);
  }

  function load() {
    if (destroyed) return;
    const mine = ++attempt;
    teardownFrame();
    openedThisRun = true;
    if (navigator.onLine === false) {
      show("offline", notice(TEXT.offline), true);
      return;
    }
    show("loading", TEXT.loading);
    readClientId(configSrc).then((read) => {
      if (mine !== attempt || destroyed) return;
      // Without the Client ID nothing is asked of NAVER: no frame, no script.
      if ("error" in read) {
        if (navigator.onLine === false) show("offline", notice(TEXT.offline), true);
        else if (read.error === "network") show("failed", notice(TEXT.failed), true);
        else show("unavailable", notice(TEXT.unavailable));
        return;
      }
      clientId = read.id;
      openFrame();
    });
  }

  function openFrame() {
    frame = document.createElement("iframe");
    frame.className = "church-map-frame";
    frame.title = TEXT.frameTitle;
    frame.setAttribute("sandbox", FRAME_SANDBOX);
    // The map never asks for the location (the app does, ADR-111 §1); the frame is not given the permission either.
    frame.setAttribute("allow", "geolocation 'none'");
    frame.referrerPolicy = "no-referrer";
    // Laid out at full size but invisible until the map has drawn (CSS on data-state): a map started in a display:none
    // frame measures a 0×0 viewport and draws its tiles and dots for that size.
    frame.src = frameSrc;
    root.append(frame);
    timer = setTimeout(() => {
      if (state !== "loading") return;
      // Stop the frame too: a map that turns up later would go on fetching the area while the slot says it failed.
      teardownFrame();
      show("failed", notice(TEXT.failed), true);
    }, timeoutMs);
  }

  function onOnline() {
    if (state === "offline") load();
  }

  openBtn.addEventListener("click", () => {
    options.onOpenMap?.();
    load();
  });
  retryBtn.addEventListener("click", load);
  window.addEventListener("message", onWindowMessage);
  window.addEventListener("online", onOnline);

  if (refusedThisRun) show("unavailable", notice(TEXT.unavailable));
  else if (openedThisRun || options.opened) load();
  else show("gate");

  return {
    root,
    state: () => state,
    open: load,
    select(id) {
      selected = id !== null && pointIds.has(id) ? id : null;
      // A frame that connects later (the map was still loading, 「다시 시도」) opens on this church and only marks the position.
      // With no church on the map (one without coordinates was picked) it opens on the view asked for, or on the position.
      if (selected !== null) openView = null;
      if (lastView?.type === TYPES.USER_LOCATION) lastView = { ...lastView, keepView: selected !== null || openView !== null };
      else if (selected !== null) lastView = null;
      // The map leaves the place the user moved it to, and 「이 지도에서 다시 찾기」 would still rank from there.
      if (selected !== null) searchHereBtn.hidden = true;
      post({ type: TYPES.SELECT, id: selected });
      // A frame still drawing has an earlier church in its queue and would open there: send it on to the position.
      if (selected === null && lastView && state !== "ready") post(lastView);
    },
    showNearby({ position, nearestIds, keepView = false }) {
      if (!keepView) {
        searchHereBtn.hidden = true;
        openView = null;
      }
      if (share) {
        const at = readLatLng(position);
        if (at) lastView = { type: TYPES.USER_LOCATION, position: at, keepView };
      } else {
        if (keepView) return;
        const ids = nearestIds.filter((id) => pointIds.has(id));
        if (ids.length > 0) lastView = { type: TYPES.FIT, ids };
      }
      if (lastView) post(lastView);
    },
    destroy() {
      destroyed = true;
      attempt++;
      teardownFrame();
      window.removeEventListener("message", onWindowMessage);
      window.removeEventListener("online", onOnline);
      root.remove();
      backgroundNote.remove();
    },
  };
}
