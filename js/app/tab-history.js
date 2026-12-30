// @ts-check
// ADR-031 — 탭 히스토리(탭별 위치 복원).
//
// 탭(홈·캘린더·북마크·설정·검색)을 오가다 다시 같은 탭으로 돌아오면, 그 탭이 마지막으로
// 보던 라우트와 스크롤 위치로 복원한다(iOS 탭 관용구). 성서를 읽다 북마크·설정
// 탭으로 갔다가 홈으로 돌아오면 읽던 장·스크롤 지점으로 되돌아온다.
//
// 동작 두 축:
//  1. scrollMemory: 전체 경로(pathname+search) → scrollY. route() 가 떠나는 경로의
//     스크롤을 onRouteStart 에서 저장하고, **복원이 요청된 경우에만** onRouteEnd 에서
//     복원한다. 복원 요청은 (a) 뒤로/앞으로(popstate) (b) 탭 전환(홈·캘린더·검색·북마크·
//     설정으로 다른 탭에서 진입) 두 경우뿐 — 즉 브라우저 표준의 POP 의미론. 일반 링크
//     이동(PUSH: 다음 장·절 딥링크·resume 등)은 복원하지 않아 뷰가 정한 스크롤
//     (최상단/하이라이트 scrollIntoView)을 덮어쓰지 않는다.
//  2. lastPathForTab: 각 탭이 마지막으로 본 경로. 홈(읽기 스택)·캘린더(달 · 전례독서)·
//     검색(?q=)은 하위 경로가 가변이라 핵심. 북마크·설정은 단일 라우트라 정적 href 로
//     충분하지만, 스크롤 복원은 scrollMemory 가 경로 키로 처리한다. 홈 탭 버튼은 정적
//     href(「/」)라, tabbar.js 가 다른 탭에서 올 때 클릭을 가로채 lastPath 로 보낸다(이미
//     그 탭이면 기존대로 정적 href 로 pop-to-root). 캘린더 탭은 calendarTabDest 가 갈 곳을
//     정한다(다른 탭에서는 이 탭의 마지막 화면, 전례독서에서는 보던 독서의 날, 2026-11-30). 마지막 캘린더 보기
//     (lastCalendarView)는 저장해 앱을 다시 열어도 이어 가고, 큰 화면에서 전례독서의 날을 월간과 목록 가운데 어느 보기로
//     보일지 정한다(ADR-038 §1).
//
// 왜 history.scrollRestoration = "manual" 인가: 기본값 auto 면 popstate(뒤로/앞으로)
// 시 브라우저가 먼저 스크롤을 옮겨, onRouteStart 가 "떠나는 페이지"의 실제 scrollY 를
// 읽지 못한다(이미 대상 페이지 기준으로 이동). manual 로 끄고 우리가 직접 복원해야
// 떠나는 스크롤 저장과 도착 스크롤 복원이 모두 정확하다. SPA 커스텀 렌더의 표준.

window.tabHistory = (() => {
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";

  // ── BEGIN TABOF ── (tests/unit/tab-history.test.js 가 슬라이스해 검증)
  /**
   * 전체 경로(pathname[+search])가 어느 탭에 속하는지 분류한다(ADR-090 §2). 첫 세그먼트만 본다 — 「/」(홈)와 /settings, /profile, /stats, /churches는 홈 탭,
   * /search는 검색 탭, /calendar·/lectionary는 캘린더 탭(ADR-038 §1 · §3 — 전례독서 뷰는 날짜 탐색의 하위 화면이라
   * 캘린더 소속), 그 외(/<division>, /<book>/<chapter>, /read …)는 모두 성서 탭(읽기 스택). 북마크 탭은 없다(ADR-096 §6):
   * /bookmarks는 성서 목록 위에 목록을 여는 주소라 성서 탭이다.
   * @param {string} path
   * @returns {"home"|"bible"|"search"|"calendar"}
   */
  function tabOf(path) {
    const seg = path.replace(/^\//, "").split(/[/?#]/)[0];
    if (seg === "" || seg === "settings" || seg === "profile" || seg === "stats" || seg === "churches") return "home";
    if (seg === "search") return "search";
    if (seg === "calendar" || seg === "lectionary") return "calendar";
    return "bible";
  }

  /**
   * 캘린더의 목록 보기 주소인가. @param {string} path
   */
  function isCalendarListPath(path) {
    return /^\/calendar\/list(?:[/?#]|$)/.test(path);
  }

  /**
   * 화면이 자리를 주소로 되살리는 캘린더 주소인가 — 목록(맨 위 줄의 날짜)과 큰 화면의 월간 표(그 달의 1일이 있는 주, ADR-093 §1). 스크롤 값을
   * 기억하지 않는다. 두 화면은 주소의 날을 기준으로 줄을 새로 그려, 떠날 때의 스크롤 값이 다시 그린 화면의 같은 자리가 아니다. @param {string} path
   */
  function placesByAddress(path) {
    return /^\/calendar(?:[/?#]|$)/.test(path);
  }

  /**
   * 캘린더 탭(데스크톱은 헤더의 캘린더 단추)을 누르면 갈 곳(ADR-038 §1, 사용자 결정 2026-11-30). 다른 탭에서는 이 탭의 마지막
   * 화면(전례독서 포함)이다. 전례독서에서는 보던 독서의 날이다. 작은 화면은 그날의 줄이 맨 위인 목록이고, 큰 화면은 마지막으로 쓴
   * 보기(월간이면 그 달)라 머리의 오른쪽 단추와 같은 곳이다. 목록에서는 오늘 줄, 월간에서는 이번 달이다.
   * 2026-11-27부터 11-30까지는 어디서 누르든 오늘 줄의 목록이었다.
   * @param {string} current  지금 경로
   * @param {string} lastInTab  이 탭의 마지막 화면
   * @param {string} lastView  마지막 캘린더 보기
   * @param {boolean} large  큰 화면인가(ADR-050 §2)
   * @param {string | null} readingDate  전례독서 화면이 그린 날("YYYY-MM-DD"). 그리지 못한 화면(잘못된 날짜)이면 null이라 오늘이다
   * @param {string} today  "YYYY-MM-DD"
   * @returns {string}
   */
  function pickCalendarTabDest(current, lastInTab, lastView, large, readingDate, today) {
    if (tabOf(current) !== "calendar") return lastInTab;
    if (/^\/lectionary(?:[/?#]|$)/.test(current)) {
      // 작은 화면에는 월간이 없다(ADR-058 §1). 저장한 보기가 없을 때의 `/calendar`도 큰 화면에서는 월간이다
      const month = large && !isCalendarListPath(lastView);
      const date = readingDate ?? today;
      // 오늘 줄과 이번 달에는 날짜를 적지 않는다(calendar.js `listPathOf`, `monthPathOf`). 그 주소가 마지막 보기로 저장되어, 다음 달에 앱을
      // 다시 열어도 그때의 이번 달이 열린다
      if (month) return date.slice(0, 7) === today.slice(0, 7) ? "/calendar" : `/calendar/${date.slice(0, 7)}`;
      return date === today ? "/calendar/list" : `/calendar/list/${date}`;
    }
    return isCalendarListPath(current) ? "/calendar/list" : "/calendar";
  }
  // ── END TABOF ──

  // ── BEGIN UPDATE_RESTORE ── (tests/unit/tab-history.test.js 가 슬라이스해 검증)
  // ADR-067 §4 — 업데이트로 화면을 다시 불러오기 직전에 보던 주소, 탭마다 마지막 화면, 화면마다 기억한 스크롤을 sessionStorage에
  // 한 번 적고, 다시 불러온 화면이 읽고 지운다. 주소가 다르거나(다른 화면에서 읽음) 형식이 맞지 않으면 아무것도 되살리지 않는다.
  // 옛 버전이 적은 설정 탭(`settings`)과 북마크 탭(`bookmarks`)의 기억은 읽지 않는다(ADR-090 §3, ADR-096 §6)
  const UPDATE_RESTORE_TABS = /** @type {const} */ (["home", "bible", "search", "calendar"]);
  // Scroll entries kept in the snapshot. The addresses the reload opens or a tab returns to are always kept; the rest
  // of the room goes to the most recently used others (scrollMemory is in order of use: onRouteStart re-inserts).
  const UPDATE_RESTORE_SCROLL_MAX = 50;
  // An in-app address: one leading "/" and no second one (a "//host" address leaves the site), and no backslash or
  // control character — the URL parser reads "/\\host" as "//host" and drops tabs and newlines, so "/\t/host" is too.
  const UPDATE_RESTORE_PATH = /^\/(?![/\\])[^\\\u0000-\u001f\u007f]*$/;

  /**
   * @param {string} path  the address the reload opens
   * @param {string} shown  the screen last drawn (differs from `path` while a route is drawing or after a replaceState)
   * @param {boolean} restore  whether the reload should bring back `path`'s scroll. False while a route is drawing: the
   *   user reached that address by a link, which never restores (ADR-031 §1). False too before the page drew its first
   *   screen, unless an update reopened it to restore that address: the user has just opened it.
   * @param {Record<"home"|"bible"|"search"|"calendar", string>} lastPaths
   * @param {[string, number][]} scrollEntries  oldest use first
   * @param {boolean} [seen]  whether `path`'s screen was drawn, and its visit sent, before the reload. The reload then
   *   sends no second visit for it (ADR-067 §4). False while a route is drawing: that screen's visit is still owed,
   *   unless it is the screen an update reopened, whose visit was sent before that update.
   * @param {boolean} [first]  whether the reload is not an update: a service worker of another build taking the page for
   *   the first time (a first visit), or a page reloaded before it drew its first screen (another tab switched to a new version). The
   *   user has just opened that page, so it is not an update reopen (`reopenedForUpdate`).
   * @returns {string}
   */
  function packUpdateRestore(path, shown, restore, lastPaths, scrollEntries, seen = false, first = false) {
    const keep = new Set([path, shown, ...Object.values(lastPaths)]);
    const kept = scrollEntries.filter(([p]) => keep.has(p));
    const room = Math.max(0, UPDATE_RESTORE_SCROLL_MAX - kept.length);
    const recent = room > 0 ? scrollEntries.filter(([p]) => !keep.has(p)).slice(-room) : [];
    const chosen = new Set([...kept, ...recent]);
    const scroll = scrollEntries.filter((e) => chosen.has(e));
    return JSON.stringify({ v: 1, path, restore, seen, first, tabs: { ...lastPaths }, scroll });
  }

  /**
   * @param {string | null} raw
   * @param {string} currentPath  this page's address
   * @returns {{ restore: boolean, seen: boolean, first: boolean, tabs: Partial<Record<"home"|"bible"|"search"|"calendar", string>>, scroll: [string, number][] } | null}
   */
  function parseUpdateRestore(raw, currentPath) {
    if (raw == null) return null;
    /** @type {any} */
    let data;
    try { data = JSON.parse(raw); } catch { return null; }
    if (!data || typeof data !== "object" || data.v !== 1 || data.path !== currentPath) return null;
    /** @type {Partial<Record<"home"|"bible"|"search"|"calendar", string>>} */
    const tabs = {};
    const given = data.tabs && typeof data.tabs === "object" ? data.tabs : {};
    for (const tab of UPDATE_RESTORE_TABS) {
      const p = Object.prototype.hasOwnProperty.call(given, tab) ? given[tab] : undefined;
      if (typeof p === "string" && UPDATE_RESTORE_PATH.test(p) && tabOf(p) === tab) tabs[tab] = p;
    }
    /** @type {[string, number][]} */
    const scroll = [];
    if (Array.isArray(data.scroll)) {
      for (const e of data.scroll) {
        if (Array.isArray(e) && e.length === 2 && typeof e[0] === "string" && UPDATE_RESTORE_PATH.test(e[0])
          && typeof e[1] === "number" && Number.isFinite(e[1]) && e[1] >= 0) {
          scroll.push([e[0], e[1]]);
        }
      }
    }
    return { restore: data.restore === true, seen: data.seen === true, first: data.first === true, tabs, scroll: scroll.slice(-UPDATE_RESTORE_SCROLL_MAX) };
  }
  // ── END UPDATE_RESTORE ──

  const UPDATE_RESTORE_KEY = "bible-update-restore";

  /** @type {Map<string, number>} */
  const scrollMemory = new Map();
  // 마지막으로 본 캘린더 보기(달이나 목록). 큰 화면에서 전례독서 머리의 오른쪽 단추와 캘린더 탭이 이 보기로 간다. 앱을 다시 열어도 이어지도록 저장해 둔 값으로
  // 시작한다. 저장한 값이 없으면 이번 달이고, 작은 화면에서는 같은 주소가 오늘 줄의 목록으로 열린다(ADR-058 §1). 모듈 스크립트는 문서
  // 순서로 실행되므로 storage.js가 먼저다.
  let lastCalendarView = window.appStorage?.loadCalendarLastView() ?? "/calendar";
  /** @type {Record<"home"|"bible"|"search"|"calendar", string>} */
  const lastPathForTab = {
    // 홈 탭은 늘 홈으로 가므로(ADR-090 §3) 이 값을 쓰지 않는다. 업데이트로 다시 불러올 때 함께 적을 뿐이다
    home: "/",
    // 본 성서 화면이 없으면 비어 있고, 성서 탭은 성서 목록(`/bible`)으로 간다(tabbar.js)
    bible: "",
    search: "/search",
    // 다른 탭에서 캘린더 탭을 누르면 이 화면으로 돌아온다(ADR-038 §1). 전례독서(/lectionary/…)를 보다 다른 탭에 다녀오면 그 독서
    // 화면이다 — 홈 탭이 읽던 장으로 돌아오는 것과 같다. 전례독서는 앱을 쓰는 동안만 기억하고, 앱을 다시 열면 마지막 캘린더 보기다.
    calendar: lastCalendarView,
  };
  // 가장 최근 완료된 라우트 경로(= 지금 화면). onRouteStart 가 이 경로의 스크롤을
  // 저장하므로, 떠나기 직전 위치를 정확히 잡는다.
  let currentPath = location.pathname + location.search;
  // 다음 onRouteEnd 에서 스크롤을 복원할지(POP/탭 전환만 true). requestRestore() 가
  // popstate 핸들러와 탭 전환 직전에 세우고, onRouteEnd 가 소비한다(1회성).
  let restoreNext = false;
  // 첫 라우트는 떠나는 화면이 없다. 그때 `onRouteStart`가 기억을 적으면 업데이트 뒤 되살린 이 주소의 스크롤을 0으로 덮는다.
  let firstRoute = true;
  // 화면을 한 번이라도 다 그렸는가. 그 전에는 떠나는 화면이 없어 `window.scrollY`가 0이다. 첫 라우트가 끝나기 전에 다른 라우트가
  // 시작해도(받는 동안 누른 링크) 그 0으로 업데이트 뒤 이은 이 주소의 기억을 덮지 않는다.
  let drawn = false;
  // 라우트가 화면을 그리는 중인가(`onRouteStart`부터 `onRouteEnd`까지). 그 사이의 주소는 링크로 간 곳이라 업데이트 뒤에도 스크롤을 되살리지 않는다.
  let routing = false;
  // 마지막으로 다 그린 화면의 요소(`main#app`의 첫 자식). 다음 화면을 받는 동안 「불러오는 중」 화면이 이것을 대신한다(`onRouteStart`).
  /** @type {Element | null} */
  let shownScreen = null;
  // Counts route starts, so a restore's late next-frame scroll can tell that any route (even one to the same address)
  // has started since — `currentPath` alone misses a re-route of the same address.
  let routeStarts = 0;
  // 업데이트로 다시 불러온 화면에서 첫 라우트가 되살릴 주소. 첫 라우트가 이 주소를 다 그릴 때만 되살리고, 그 전에 다른 라우트가 시작하면
  // (받는 동안 누른 링크) 버린다. 링크로 간 곳은 되살리지 않는다(ADR-031 §1).
  /** @type {string | null} */
  let updateRestorePath = null;
  // 업데이트로 다시 불러오기 전에 이미 그려 방문을 보낸 화면의 주소. 다시 연 그 화면은 방문을 한 번 더 보내지 않는다(ADR-067 §4,
  // `takeUpdateReopen`). 사용자가 화면을 연 것이 아니기 때문이다.
  /** @type {string | null} */
  let updateSeenPath = null;
  // 이 페이지가 업데이트로 다시 불러온 페이지인가. 페이지가 열려 있는 동안 바뀌지 않는다(`reopenedForUpdate`). 서비스 워커가 페이지를
  // 처음 맡아 다시 불러온 페이지(처음 방문)는 보던 자리는 되살리지만 업데이트가 아니다. 첫 화면을 그리기 전에 다시 불러온 페이지도
  // 업데이트가 아니다. 둘 다 사용자가 방금 연 화면이다.
  let updateReopened = false;
  // 업데이트로 다시 불러오기를 요청했는가(`saveForUpdate`). 그 뒤 페이지가 바뀌기 전에 끝난 라우트는 방문을 보내지 않는다(`takeUpdateReopen`).
  let leaving = false;
  // 업데이트로 다시 불러온 화면이면 그 전의 탭 기억과 스크롤 기억을 잇고, 첫 라우트에서 이 주소의 스크롤을 되살린다(ADR-067 §4).
  // 키는 읽자마자 지워 뒤의 손으로 한 새로 고침은 아무것도 되살리지 않는다.
  {
    /** @type {string | null} */
    let raw = null;
    try {
      raw = sessionStorage.getItem(UPDATE_RESTORE_KEY);
      sessionStorage.removeItem(UPDATE_RESTORE_KEY);
    } catch { /* storage blocked: nothing to restore */ }
    const restored = parseUpdateRestore(raw, currentPath);
    if (restored) {
      updateReopened = !restored.first;
      Object.assign(lastPathForTab, restored.tabs);
      for (const [p, y] of restored.scroll) scrollMemory.set(p, y);
      if (restored.restore) updateRestorePath = currentPath;
      if (restored.seen) updateSeenPath = currentPath;
    }
  }
  // 지금 보이는 전례독서 화면이 그린 날("YYYY-MM-DD"). 거기서 캘린더 탭을 누르면 그날로 간다(ADR-038 §1). 다음 화면을 받는 동안에는 앞
  // 화면이 그대로 보이므로 그 날을 둔다. 라우트가 끝날 때 그 라우트가 그리지 않았으면 지워, 그리지 못한 화면(잘못된 날짜, 전례독서 자료를
  // 받지 못함, 그리다 던짐)에서는 오늘이다. 성무일과 탭은 표를 받지 못해도 그 사실을 적은 화면을 그려 그날이다.
  /** @type {string | null} */
  let readingDate = null;
  // 이번 라우트가 전례독서 화면을 다 그렸는가(`rememberReadingDate`). `onRouteStart`가 내리고 `onRouteEnd`가 본다
  let readingDrawn = false;

  // 다음 라우트에서 저장된 스크롤을 복원하도록 요청. 뒤로/앞으로(popstate)와 탭 전환
  // (다른 탭→홈·캘린더·검색·북마크·설정)에서만 호출 — 일반 링크 이동(PUSH)은 호출하지 않아
  // 뷰의 스크롤(최상단/하이라이트)을 보존한다.
  function requestRestore() {
    restoreNext = true;
  }

  function fullPath() {
    return location.pathname + location.search;
  }

  /** @returns {string} 지금 보이는 화면의 경로 — 마지막으로 다 그린 라우트다. 다음 화면을 받는 동안에는 주소(`fullPath`)와 다르다. */
  function shownPath() {
    return currentPath;
  }

  // route() 시작 시 호출 — 떠나는 경로(currentPath)의 스크롤을 기억한다. DOM 이 아직
  // 옛 화면이고 `manual`이라 `window.scrollY`가 떠나는 페이지 기준이다. 목록은 먼 달을 내려
  // 스크롤 값으로 위치를 되살릴 수 없어 저장하지 않는다. 뷰가 주소의 날짜 줄로 둔다(ADR-038 §1).
  // 앞의 라우트가 아직 받는 중이고 옛 화면이 이미 「불러오는 중」 화면으로 바뀌었으면 저장하지 않는다. 스크롤은 그 화면의 0이고, 떠난 자리는 앞의
  // 라우트가 시작할 때 저장했다. 저장하면 다음 장을 받는 동안 뒤로 간 사람이 읽던 자리가 아니라 맨 위로 돌아온다(#1063).
  // 다시 넣어 기억의 차례가 쓴 차례가 되게 한다(Map은 있는 키를 고쳐도 자리가 그대로다). 업데이트 때 적는 기억이 최근에 쓴 것을 남긴다.
  function onRouteStart() {
    const left = routing && !shownScreen?.isConnected;
    routing = true;
    routeStarts++;
    if (firstRoute) firstRoute = false;
    else {
      // 같은 주소를 다시 그리는 라우트(받는 동안 화면 크기가 바뀜)는 링크로 간 것이 아니라 되살리기를 그대로 둔다.
      if (updateRestorePath !== fullPath()) updateRestorePath = null;
      if (drawn && !left && !placesByAddress(currentPath)) {
        scrollMemory.delete(currentPath);
        scrollMemory.set(currentPath, pageScrollY());
      }
    }
    readingDrawn = false;
  }

  /**
   * The page's scroll position. While the bookmark drawer or the install window locks the page behind it (`position: fixed`
   * on the body, bookmark.js and install.js), `window.scrollY` reads 0 and the place before the lock is in
   * `document.body.dataset.scrollY`. An update can reload the page with such a window open: another tab's switch, data
   * this app cannot read (ADR-063 §5).
   * @returns {number}
   */
  function pageScrollY() {
    const body = document.body;
    if (body.style.position === "fixed") {
      const locked = parseInt(body.dataset.scrollY ?? "", 10);
      if (Number.isFinite(locked) && locked >= 0) return locked;
    }
    return window.scrollY || 0;
  }

  /**
   * 업데이트로 화면을 다시 불러오기 직전에 부른다(app.js의 `controllerchange`, ADR-067 §4). 다 그린 화면이면 그 주소의 지금 스크롤을
   * 기억에 넣고(주소를 고쳐 쓴 화면이면 고친 주소로), 주소, 탭마다 마지막 화면, 스크롤 기억을 sessionStorage에 적는다. 라우트가 그리는
   * 중이거나 첫 화면을 아직 그리지 않았으면 스크롤을 적지 않고, 링크로 가는 중이면 되살리지도 않게 적는다. 다시 불러오기를 막지 않도록
   * 예외를 내지 않는다.
   * @param {boolean} [first]  서비스 워커가 이 페이지를 처음 맡는 것인가(처음 방문). 업데이트가 아니라고 적는다. 첫 화면을 그리기 전이면
   *   이 값과 상관없이 업데이트가 아니라고 적는다(업데이트로 다시 연 페이지는 빼고).
   * @returns {boolean} 적었는가. 저장소가 막혔거나 가득 차 적지 못했으면 다시 불러온 페이지가 그 화면의 방문을 보낸다.
   */
  function saveForUpdate(first = false) {
    leaving = true;
    try {
      const here = fullPath();
      // 첫 화면을 그리기 전에는 스크롤이 0이다. 업데이트로 다시 연 페이지면 이어 온 이 주소의 기억을 그 0으로 덮게 된다.
      const shown = drawn && !routing;
      if (shown && !placesByAddress(here)) {
        scrollMemory.delete(here);
        scrollMemory.set(here, pageScrollY());
      }
      // 그리는 중이어도 같은 주소를 다시 그리는 중이면(동기화로 받은 설정, 화면 크기) 링크로 간 곳이 아니라 되살린다. 라우트를 시작할 때
      // 적은 이 주소의 스크롤이 기억에 있다. 뒤로 가기나 탭 전환으로 가는 중이면(`restoreNext`) 그 화면은 되살리는 화면이라 다시 연 뒤에도
      // 되살린다. 첫 화면을 그리기 전이면 업데이트로 다시 연 화면이 되살리려던 것만 잇는다. 사용자가 방금 연 화면은 처음 여는 것처럼 다시 연다.
      const restore = drawn ? !routing || currentPath === here || restoreNext : restoreNext || restoresForUpdate();
      // 방문은 화면을 다 그린 뒤에 보낸다. 업데이트로 다시 연 화면은 그리는 중이어도 업데이트 전에 이미 보냈다(`takeUpdateReopen`).
      const seen = shown || (updateSeenPath !== null && updateSeenPath === here);
      // 첫 화면을 그리기 전에 다시 불러오는 페이지는 사용자가 방금 연 페이지다(다른 탭이 새 버전으로 바꿈). 업데이트로 다시 연 페이지면
      // 그대로 업데이트로 다시 연 페이지다.
      const opened = first || (!drawn && !updateReopened);
      sessionStorage.setItem(UPDATE_RESTORE_KEY, packUpdateRestore(here, currentPath, restore, lastPathForTab, [...scrollMemory], seen, opened));
      return true;
    } catch { /* storage blocked or full: the update reloads without restoring */ }
    return false;
  }

  /**
   * 지금 그린 화면이 업데이트로 다시 연, 이미 방문을 보낸 화면인가. 처음 그린 화면에서 한 번만 참이다. 그 전에 다른 화면으로 갔으면
   * 그 화면은 사용자가 연 것이라 거짓이다. `routing.js`의 `trackPageView`가 묻고, 참이면 방문을 보내지 않는다(ADR-067 §4).
   * 업데이트로 다시 불러오기를 요청한 뒤(`saveForUpdate`)에는 늘 참이다. 그리던 라우트가 페이지가 바뀌기 전에 끝나도 그 화면의 방문은
   * 다시 불러온 페이지가 보낸다.
   * @returns {boolean}
   */
  function takeUpdateReopen() {
    const seen = updateSeenPath;
    updateSeenPath = null;
    return leaving || (seen !== null && seen === fullPath());
  }

  /**
   * 이 페이지가 업데이트로 다시 불러온 페이지인가(ADR-067 §4). 사용자가 연 것이 아니라서 시작 화면을 옅어지는 시간 없이 없애고
   * (settings-ui.js `dismissLaunchScreen`), 설치 안내의 방문으로 세지 않는다(install.js `maybeShowInstallNudge`).
   * @returns {boolean}
   */
  function reopenedForUpdate() {
    return updateReopened;
  }

  /**
   * 지금 그리는 화면이 업데이트로 다시 열어 스크롤을 되살릴 화면인가. `onRouteEnd`가 되살리기 전, 라우트가 그리는 동안에만 참이다.
   * 장 화면이 묻고, 참이면 이어읽기가 기억한 절을 지우지 않는다(routing.js, ADR-067 §4). 되살릴 스크롤이 그 절의 자리다.
   * @returns {boolean}
   */
  function restoresForUpdate() {
    return updateRestorePath !== null && updateRestorePath === fullPath();
  }

  /**
   * 라우트가 끝날 때(`onRouteEnd`) 이 주소의 기억된 스크롤을 되살릴 것인가. 뒤로 가기와 앞으로 가기, 탭 전환, 업데이트로 다시 연 화면이고
   * 그 주소의 기억이 있을 때다. 장 화면이 묻고, 참이면 주소에 남은 절(`?at=`, `?resume=1`, 강조한 절)로 옮기지 않는다(routing.js,
   * ADR-031, ADR-069 §4). 그 절로 옮기는 처리(`scrollUnderBar`)가 되살린 다음 프레임에 한 번 더 실행되어 되살린 스크롤을 덮는다.
   * @returns {boolean}
   */
  function restoresScroll() {
    const path = fullPath();
    return (restoreNext || updateRestorePath === path) && scrollMemory.has(path);
  }

  // route()가 새 경로 렌더를 마친 직후 호출(중복/리다이렉트는 route의 시퀀스 검사가
  // 거른다) — 새 경로를 해당 탭의 마지막 경로로 기록하고, **복원이 요청된 경우에만**
  // 기억된 스크롤을 복원한다. 일반 링크 이동(PUSH)에선 복원하지 않아 뷰가 정한
  // 스크롤(renderChapter 가 정한 맨 위, 하이라이트의 scrollIntoView, resume 의 scrollUnderBar)을 보존한다.
  function onRouteEnd() {
    const path = fullPath();
    currentPath = path;
    routing = false;
    drawn = true;
    shownScreen = document.getElementById("app")?.firstElementChild ?? null;
    lastPathForTab[tabOf(path)] = path;
    if (!readingDrawn) readingDate = null;
    const doRestore = restoreNext || (updateRestorePath !== null && updateRestorePath === path);
    restoreNext = false; // 1회성 소비
    updateRestorePath = null;
    if (!doRestore) return;
    const y = scrollMemory.get(path);
    if (y == null) return; // 기억 없음 → 뷰가 정한 스크롤(보통 최상단) 유지
    // `instant`: the root's `scroll-behavior: smooth` would slide from wherever the view left the page (the top, or the
    // previous screen's position under `keepScroll`) to y for ~400ms (known-issues §128).
    window.scrollTo({ top: y, behavior: "instant" });
    // 폰트·인용 등 비동기 레이아웃 이동으로 높이가 늦게 잡힐 수 있어 다음 프레임 한 번 더.
    // Skip it once another route has started (to any address, the same one included): a frame that runs late (a busy
    // page, a test's paused clock) would otherwise throw the next screen to this screen's position. Smooth, it used to be cancelled by the next view's own
    // instant scroll; instant, it would win (PR #920 CI, the calendar list jumped to the top).
    const startsAtRestore = routeStarts;
    requestAnimationFrame(() => {
      if (routeStarts !== startsAtRestore) return;
      window.scrollTo({ top: y, behavior: "instant" });
    });
  }

  /**
   * 해당 탭이 마지막으로 본 경로. tabbar.js 의 홈/검색 진입이 정적 href 대신 이 값으로
   * 라우팅해 위치를 복원한다.
   * @param {"home"|"bible"|"search"|"calendar"} tab
   * @returns {string}
   */
  function lastPath(tab) {
    return lastPathForTab[tab];
  }

  /**
   * 경로를 해당 탭의 마지막 경로로 즉시 기록한다. 보통은 onRouteEnd 가 처리하지만,
   * `_routeSeq` 검사 때문에 onRouteEnd가 실행되지 않는 경우 — 검색 verse-ref 자동 이동
   * (renderSearchResults 가 replaceState 로 챕터로 빠지며 route 재진입) — 에는 바깥
   * route 의 onRouteEnd 가 건너뛰어 `/search?q=…` 가 기록되지 않는다. 그 분기에서
   * renderSearchResults 호출 전에 미리 호출해 search 탭이 마지막 검색을 기억하게 한다.
   * (복원 시 openSearch→navigate 는 Enter 가 아니라 autoNavigate=false 라, refMatch 도
   * 자동 이동 없이 클릭 카드로 렌더 — 바운스 없음.)
   * @param {string} path
   */
  function recordPath(path) {
    lastPathForTab[tabOf(path)] = path;
  }

  // 지금 주소를 마지막 캘린더 보기로 기억한다. 캘린더 뷰가 화면을 제대로 그린 뒤 호출해, 잘못된 주소는 기억하지 않는다.
  function rememberCalendarView() {
    lastCalendarView = fullPath();
    window.appStorage?.saveCalendarLastView(lastCalendarView);
  }

  /** @returns {string} 마지막으로 본 캘린더 보기의 주소. 전례독서 머리의 오른쪽 단추가 어느 보기로 갈지 본다. */
  function getLastCalendarView() {
    return lastCalendarView;
  }

  /**
   * 전례독서 화면이 그린 날을 적는다. 그 화면을 다 그린 뒤에 부른다(lectionary.js 감사성찬례는 `commit`과 주소를 고쳐 쓴 뒤, 성무일과는 `commitOffice`의 끝).
   * @param {string} date  "YYYY-MM-DD"
   */
  function rememberReadingDate(date) {
    readingDate = date;
    readingDrawn = true;
  }

  /**
   * 그 주소를 떠날 때 기억한 스크롤(`onRouteStart`). 「오늘」이 같은 시간대의 읽던 자리로 돌아갈 때 읽는다(lectionary.js, ADR-084 §3).
   * @param {string} path @returns {number | null} 기억이 없으면 null
   */
  function scrollOf(path) {
    return scrollMemory.get(path) ?? null;
  }

  /**
   * 캘린더 탭을 누르면 갈 곳(ADR-038 §1, `pickCalendarTabDest`). 지금 보이는 화면(`currentPath`, 마지막으로 다 그린 라우트)으로 정한다. 다음
   * 화면을 받는 동안에는 주소가 먼저 바뀌어도 앞 화면이 보이기 때문이다. 홈에서 전례독서 링크를 누르고 받는 동안 탭을 누르면 다른 탭에서 누른
   * 것이라 마지막 캘린더 화면이다(코드 리뷰 2026-11-30)
   * @returns {string}
   */
  function calendarTabDest() {
    const large = window.appHelpers?.isLargeLayout() ?? false;
    const now = new Date();   // 기기의 날짜다. 전례독서와 캘린더의 오늘(lectionary.js `todayKey`)과 같다
    const today = `${String(now.getFullYear()).padStart(4, "0")}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    return pickCalendarTabDest(currentPath, lastPathForTab.calendar, lastCalendarView, large, readingDate, today);
  }

  return {
    tabOf,
    fullPath,
    shownPath,
    onRouteStart,
    onRouteEnd,
    saveForUpdate,
    takeUpdateReopen,
    reopenedForUpdate,
    restoresForUpdate,
    restoresScroll,
    requestRestore,
    lastPath,
    recordPath,
    rememberCalendarView,
    rememberReadingDate,
    scrollOf,
    lastCalendarView: getLastCalendarView,
    isCalendarListPath,
    calendarTabDest,
    // 테스트/디버그용 노출(런타임 의존 금지).
    _scrollMemory: scrollMemory,
    _lastPathForTab: lastPathForTab,
  };
})();

export {};
