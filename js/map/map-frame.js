// @ts-check
// ── The map document's script (js/map/map.html) ─────────────────────────────
// ADR-111 §4, design docs/design/church-finder.md §4.4-§4.6. Classic script (see church-map-protocol.js for why).
// It waits for the app's CONNECT and INIT, then loads NAVER's Maps JavaScript API v3 and draws the churches it was
// given. It never asks for the device's location: the "me" dot is drawn only from coordinates the app sends.
//
// What reaches NAVER once the script loads (design §5.4): the device's IP address and browser, the Client ID and this
// document's address (the auth request), and the area and zoom level on screen (the tile requests). The log host is
// blocked by this document's CSP.
(() => {
  const protocol = globalThis.churchMapProtocol;
  const { TYPES } = protocol;

  const NAVER_MAPS_SCRIPT = "https://oapi.map.naver.com/openapi/v3/maps.js";

  // The first view: the whole of South Korea (design §9.4: every church shows as a dot).
  const KOREA_BOUNDS = { south: 33.0, west: 124.5, north: 38.7, east: 130.0 };
  const FIT_MARGIN = { top: 40, right: 40, bottom: 40, left: 40 };
  // The closest a fit may zoom: one church alone would otherwise fill the screen with a few streets.
  const FIT_MAX_ZOOM = 15;
  // A church picked: close enough to read the streets around it (PM 기본값 2026-12-27; 13 showed a whole district).
  const SELECT_MIN_ZOOM = 15;
  // Where the map goes when it shows the user's location: a few streets around it, so the nearby churches stand apart.
  const USER_LOCATION_ZOOM = 14;

  const selfOrigin = new URL(location.href).origin;
  /** @type {MessagePort | null} */
  let port = null;
  let started = false;
  /** @type {any} */
  let map = null;
  /** @type {Map<string, { marker: any, church: import("../types.js").ChurchMapPoint }>} */
  const markers = new Map();
  /** @type {any} */
  let meMarker = null;
  /** @type {string | null} */
  let selectedId = null;
  /** @type {import("../types.js").ChurchMapToFrame[]} */
  const pending = [];
  // Set around moves this script makes, so the idle that follows is not reported as the user's.
  let programmaticMove = false;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let programmaticTimer;
  const PROGRAMMATIC_MOVE_MS = 1000;
  // How long the map's background may take after the map is made (PM 기본값 2026-12-26). The background is ready once NAVER's
  // loader has the style metadata and initialises the map (`isReady`, the `init` event) or the tiles have loaded
  // (`tilesloaded`). A browser's tracking protection that lists pstatic.net (Disconnect's list, Edge "strict", Firefox's
  // strict mode and private windows) blocks the metadata (a JSONP script) and the tiles from nrbe.pstatic.net: the dots draw
  // on an empty map, with no logo or data notice. In a sandboxed frame NAVER cannot fall back to the copy of the metadata it
  // keeps in the browser's storage, so `init` never comes (3.10.6, static reading).
  const BACKGROUND_WAIT_MS = 6000;
  let userMoved = false;
  // The zoom now is the one select() went to, not one the user chose.
  let zoomedForChurch = false;

  /** @param {import("../types.js").ChurchMapFromFrame} message */
  function send(message) {
    if (port) port.postMessage(message);
  }

  /** @param {"auth" | "load"} reason */
  function fail(reason) {
    send({ type: TYPES.ERROR, reason });
  }

  /** @returns {any} */
  function naverMaps() {
    return /** @type {any} */ (window).naver?.maps ?? null;
  }

  /** @param {{ lat: number, lng: number }} at */
  function latLng(at) {
    return new (naverMaps().LatLng)(at.lat, at.lng);
  }

  /** @param {string} className @param {string} [label] */
  function dotIcon(className, label) {
    const el = document.createElement("div");
    el.className = className;
    if (label) el.title = label;
    const size = className.includes("is-selected") ? 26 : className === "me-dot" ? 16 : 18;
    return { content: el, size: new (naverMaps().Size)(size, size), anchor: new (naverMaps().Point)(size / 2, size / 2) };
  }

  /** @param {import("../types.js").ChurchMapPoint} church */
  function churchIcon(church) {
    return dotIcon(church.id === selectedId ? "church-dot is-selected" : "church-dot", church.name);
  }

  /** @param {() => void} move */
  function moveMap(move) {
    programmaticMove = true;
    move();
    // A move to where the map already is may fire no idle; do not let the flag hide the user's next zoom.
    clearTimeout(programmaticTimer);
    programmaticTimer = setTimeout(() => { programmaticMove = false; }, PROGRAMMATIC_MOVE_MS);
  }

  /** @param {string | null} id */
  function select(id) {
    const before = selectedId;
    selectedId = id !== null && markers.has(id) ? id : null;
    for (const changed of new Set([before, selectedId])) {
      if (changed === null) continue;
      const entry = markers.get(changed);
      if (!entry) continue;
      entry.marker.setIcon(churchIcon(entry.church));
      entry.marker.setZIndex(changed === selectedId ? 1000 : 0);
    }
    const entry = selectedId === null ? null : markers.get(selectedId);
    if (entry) {
      moveMap(() => {
        if (map.getZoom() < SELECT_MIN_ZOOM) {
          map.setZoom(SELECT_MIN_ZOOM, false);
          zoomedForChurch = true;
        }
        map.panTo(latLng(entry.church));
      });
    }
  }

  /** @param {{ lat: number, lng: number }[]} points */
  function fitPoints(points) {
    if (points.length === 0) return;
    const maps = naverMaps();
    const bounds = new maps.LatLngBounds(latLng(points[0]), latLng(points[0]));
    for (const p of points) bounds.extend(latLng(p));
    moveMap(() => map.fitBounds(bounds, { ...FIT_MARGIN, maxZoom: FIT_MAX_ZOOM }));
  }

  /**
   * @param {import("../types.js").ChurchMapLatLng | null} position
   * @param {boolean} keepView  only draw the mark: the map stays where it is (on the church the user picked)
   */
  function showUserLocation(position, keepView) {
    if (meMarker) { meMarker.setMap(null); meMarker = null; }
    if (!position) return;
    meMarker = new (naverMaps().Marker)({ position: latLng(position), map, icon: dotIcon("me-dot"), clickable: false, zIndex: 900 });
    if (keepView) return;
    moveMap(() => {
      // A zoom the user chose is kept when it is closer; the one select() went to is not theirs
      if (map.getZoom() < USER_LOCATION_ZOOM || zoomedForChurch) map.setZoom(USER_LOCATION_ZOOM, false);
      zoomedForChurch = false;
      map.setCenter(latLng(position));
    });
  }

  /** @param {Extract<import("../types.js").ChurchMapToFrame, { type: "church-map:init" }>} init */
  function draw(init) {
    const maps = naverMaps();
    const korea = new maps.LatLngBounds(new maps.LatLng(KOREA_BOUNDS.south, KOREA_BOUNDS.west),
      new maps.LatLng(KOREA_BOUNDS.north, KOREA_BOUNDS.east));
    /** @type {Record<string, unknown>} */
    const options = {
      // 네이버의 로고와 지도 자료의 저작권 표시는 켜 둔다(약관 제7조 10항, 설계 §4.3). 확대 단추는 손가락과 휠로 갈음한다.
      // 축척은 끈다. 오른쪽 아래는 앱의 둥근 「위치 찾기」 단추 자리다(와이어프레임 2026-12-18).
      logoControl: true,
      mapDataControl: true,
      scaleControl: false,
      zoomControl: false,
      mapTypeControl: false,
    };
    options.bounds = korea;
    // 로고와 저작권 표시를 왼쪽 아래에 둔다. 오른쪽 아래의 앱 단추(「위치 찾기」)가 가리지 않게 자리를 못 박는다.
    if (maps.Position) {
      options.logoControlOptions = { position: maps.Position.BOTTOM_LEFT };
      options.mapDataControlOptions = { position: maps.Position.BOTTOM_LEFT };
    }
    programmaticMove = true;
    map = new maps.Map("map", options);
    for (const church of init.churches) {
      const marker = new maps.Marker({ position: latLng(church), map, title: church.name, icon: churchIcon(church) });
      markers.set(church.id, { marker, church });
      maps.Event.addListener(marker, "click", () => send({ type: TYPES.PICK, id: church.id }));
    }
    if (init.selected) select(init.selected);
    else if (init.view) {
      const { center, zoom } = init.view;
      moveMap(() => {
        map.setZoom(zoom, false);
        map.setCenter(latLng(center));
      });
    }
    maps.Event.addListener(map, "dragend", () => { userMoved = true; });
    maps.Event.addListener(map, "pinchend", () => { userMoved = true; });
    maps.Event.addListener(map, "zoom_changed", () => {
      if (programmaticMove) return;
      userMoved = true;
      zoomedForChurch = false;
    });
    maps.Event.addListener(map, "idle", () => {
      const moved = userMoved;
      programmaticMove = false;
      userMoved = false;
      if (!moved) return;
      const c = map.getCenter();
      send({ type: TYPES.MOVED, center: { lat: c.lat(), lng: c.lng() }, zoom: Math.round(map.getZoom()) });
    });
    send({ type: TYPES.LOADED });
    watchBackground(maps);
    for (const message of pending.splice(0)) handle(message);
  }

  /**
   * Tell the app when the map's background has not come within BACKGROUND_WAIT_MS, and again if it comes later.
   * @param {any} maps
   */
  function watchBackground(maps) {
    let ready = false;
    let warned = false;
    const timer = setTimeout(() => {
      if (ready) return;
      warned = true;
      send({ type: TYPES.BACKGROUND, ready: false });
    }, BACKGROUND_WAIT_MS);
    const done = () => {
      if (ready) return;
      ready = true;
      clearTimeout(timer);
      if (warned) send({ type: TYPES.BACKGROUND, ready: true });
    };
    // initMap may already have run inside the constructor, when the loader had the metadata first.
    if (map.isReady === true) { done(); return; }
    maps.Event.addListener(map, "init", done);
    maps.Event.addListener(map, "tilesloaded", done);
  }

  /** @param {import("../types.js").ChurchMapToFrame} message */
  function handle(message) {
    if (message.type === TYPES.INIT) {
      start(message);
      return;
    }
    if (!map) {
      pending.push(message);
      return;
    }
    if (message.type === TYPES.SELECT) select(message.id);
    else if (message.type === TYPES.FIT) {
      fitPoints(message.ids.flatMap((id) => {
        const entry = markers.get(id);
        return entry ? [entry.church] : [];
      }));
    } else if (message.type === TYPES.USER_LOCATION) showUserLocation(message.position, message.keepView === true);
  }

  /** @param {Extract<import("../types.js").ChurchMapToFrame, { type: "church-map:init" }>} init */
  function start(init) {
    if (started) return;
    started = true;
    // NAVER calls this when the Client ID is refused for this site, or the quota is used up (설계 §4.11의 8). It comes
    // after the map was created, since the map's creation sends the auth request.
    /** @type {any} */ (window).navermap_authFailure = () => fail("auth");
    const script = document.createElement("script");
    // No `callback` parameter: in a document that has finished loading, NAVER's loader calls it synchronously while
    // maps.js is still running, before it sets window.naver.maps (3.10.6: the loader is built ahead of that
    // assignment). The element's load event fires once the whole script has run.
    // 네이버 클라우드 플랫폼 Maps의 Client ID(ADR-111 §4). 공개 저장소에 두지 않고 앱이 데이터 파일에서 읽어 INIT으로 넘긴다.
    // 브라우저가 이 주소로 스크립트를 받고 스크립트가 인증 요청에 다시 실으므로, 배포된 사이트에서는 누구나 볼 수 있는 값이다.
    script.src = `${NAVER_MAPS_SCRIPT}?ncpKeyId=${encodeURIComponent(init.clientId)}`;
    script.onload = () => {
      if (!naverMaps()) {
        fail("load");
        return;
      }
      try {
        draw(init);
      } catch (e) {
        console.error("church-map: could not draw the map", e);
        fail("load");
      }
    };
    script.onerror = () => fail("load");
    document.head.appendChild(script);
  }

  window.addEventListener("message", (event) => {
    if (port || !protocol.isParentConnect(event, { parent: window.parent, selfOrigin })) return;
    const [received] = event.ports;
    if (!received) return;
    port = received;
    port.onmessage = (e) => {
      const message = protocol.readToFrame(e.data);
      if (message) handle(message);
    };
  });

  // The parent is the app, on the site this document was served from. READY carries nothing but its type.
  if (window.parent !== window) window.parent.postMessage({ type: TYPES.READY }, selfOrigin);
})();
