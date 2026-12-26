// @ts-check
// ── The map document's side of the messages with the church finder ──────────
// ADR-111 §4, design docs/design/church-finder.md §4.5. The map (js/map/map.html) runs NAVER's script in a sandboxed
// frame of its own, so the app and the map only exchange the messages below. Each side checks what it receives: this
// file holds the map document's checks, js/app/church-map.js the app's (each side reads only the messages sent to it;
// tests/unit/church-map.test.js holds the two message tables equal).
//
// Classic script: the map document loads it with <script src>. The frame's origin is opaque (no allow-same-origin),
// so a module request from it would be a CORS request our server does not answer. It sets globalThis.churchMapProtocol
// and nothing else.
//
// How the two sides connect:
//   1. The app puts the frame in the page. The frame's address carries nothing about the user (NAVER's auth request
//      sends that address, design §4.4).
//   2. The map document posts READY to its parent.
//   3. The app answers READY from its own frame with CONNECT, transferring one end of a MessageChannel. Every later
//      message travels over that port, never through window.postMessage: the frame's origin is opaque ("null"), so
//      the app cannot name it as a target origin, and a port stays with the document that received it.
//   4. The app sends INIT over the port, with the Client ID it read from the data (the public repository does not
//      hold it). Only then does the map load NAVER's script.
//
// No list of sites: the map accepts its parent only from the origin of its own URL. A sandboxed document's origin is
// opaque ("null"), but its URL is the address the browser fetched it from, which the parent cannot change, so
// new URL(location.href).origin is the site that served this document. The app and the map are one site, so moving
// the app to another domain needs no change here.
(() => {
  /** Message types. App → map: CONNECT (window), INIT, SELECT, FIT, USER_LOCATION. Map → app: READY (window), LOADED, BACKGROUND, PICK, MOVED, ERROR. */
  const TYPES = Object.freeze({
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

  /** Upper bounds that keep a malformed or hostile message from making the map do unbounded work. */
  const MAX_CHURCHES = 1000;
  const MAX_NAME_LENGTH = 80;
  const ID_PATTERN = /^[0-9a-z]{1,32}$/;
  // A NAVER Cloud Platform Client ID: letters and digits (the one issued is 10 lowercase characters).
  const CLIENT_ID_PATTERN = /^[0-9A-Za-z]{1,64}$/;

  /** @param {unknown} v @returns {v is Record<string, unknown>} */
  function isRecord(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
  }

  /** @param {unknown} v @returns {v is string} */
  function isId(v) {
    return typeof v === "string" && ID_PATTERN.test(v);
  }

  /** @param {unknown} v @param {number} limit @returns {v is number} */
  function isCoordinate(v, limit) {
    return typeof v === "number" && Number.isFinite(v) && v >= -limit && v <= limit;
  }

  /**
   * A {lat, lng} with numbers in range, copied so nothing else on the object travels further; null otherwise.
   * @param {unknown} v
   * @returns {{ lat: number, lng: number } | null}
   */
  function readLatLng(v) {
    if (!isRecord(v) || !isCoordinate(v.lat, 90) || !isCoordinate(v.lng, 180)) return null;
    return { lat: v.lat, lng: v.lng };
  }

  /**
   * Where the map opens: a centre and a zoom level NAVER's map has, or null.
   * @param {unknown} v
   * @returns {{ center: { lat: number, lng: number }, zoom: number } | null}
   */
  function readView(v) {
    if (!isRecord(v) || typeof v.zoom !== "number" || !Number.isInteger(v.zoom) || v.zoom < 0 || v.zoom > 21) return null;
    const center = readLatLng(v.center);
    return center ? { center, zoom: v.zoom } : null;
  }

  /**
   * A church as the map draws it, or null: id, name and coordinates, all it needs to draw a dot and tell the app
   * which one was pressed.
   * @param {unknown} v
   * @returns {import("../types.js").ChurchMapPoint | null}
   */
  function readChurch(v) {
    if (!isRecord(v) || !isId(v.id)) return null;
    if (typeof v.name !== "string" || v.name.length === 0 || v.name.length > MAX_NAME_LENGTH) return null;
    const at = readLatLng(v);
    return at ? { id: v.id, name: v.name, lat: at.lat, lng: at.lng } : null;
  }

  /**
   * Check a message the map document received over the port. Returns a clean copy (only the known fields) or null.
   * @param {unknown} data
   * @returns {import("../types.js").ChurchMapToFrame | null}
   */
  function readToFrame(data) {
    if (!isRecord(data)) return null;
    switch (data.type) {
      case TYPES.INIT: {
        if (!Array.isArray(data.churches) || data.churches.length > MAX_CHURCHES) return null;
        const churches = [];
        const seen = new Set();
        for (const raw of data.churches) {
          const c = readChurch(raw);
          if (!c || seen.has(c.id)) return null;
          seen.add(c.id);
          churches.push(c);
        }
        const selected = data.selected ?? null;
        if (selected !== null && !(isId(selected) && seen.has(selected))) return null;
        if (typeof data.clientId !== "string" || !CLIENT_ID_PATTERN.test(data.clientId)) return null;
        const view = data.view == null ? null : readView(data.view);
        if (data.view != null && !view) return null;
        return { type: TYPES.INIT, churches, selected, view, clientId: data.clientId };
      }
      case TYPES.SELECT:
        if (data.id !== null && !isId(data.id)) return null;
        return { type: TYPES.SELECT, id: data.id };
      case TYPES.FIT: {
        if (!Array.isArray(data.ids) || data.ids.length === 0 || data.ids.length > MAX_CHURCHES || !data.ids.every(isId)) return null;
        return { type: TYPES.FIT, ids: [...new Set(data.ids)] };
      }
      case TYPES.USER_LOCATION: {
        if (data.position === null) return { type: TYPES.USER_LOCATION, position: null };
        const position = readLatLng(data.position);
        return position ? { type: TYPES.USER_LOCATION, position, keepView: data.keepView === true } : null;
      }
      default:
        return null;
    }
  }

  /**
   * Whether the map document should accept a window message as its parent's CONNECT: it comes from the parent
   * window, from the origin the map document itself was served from (a sandboxed frame keeps its URL, and the app and
   * the map are one site). `selfOrigin` is new URL(location.href).origin, never a value the parent sent.
   * @param {{ source: unknown, origin: string, data: unknown }} event
   * @param {{ parent: unknown, selfOrigin: string }} frame
   */
  function isParentConnect(event, frame) {
    return event.source === frame.parent && event.source !== null && event.origin === frame.selfOrigin &&
      isRecord(event.data) && event.data.type === TYPES.CONNECT;
  }

  globalThis.churchMapProtocol = Object.freeze({
    TYPES, MAX_CHURCHES, readToFrame, isParentConnect,
  });
})();
