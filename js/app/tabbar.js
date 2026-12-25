// @ts-check
// ADR-030 — 모바일 탭 바(아이콘 전용 탭과 따로 떨어진 검색 원형), 스크롤 축소. 검색 입력은 ADR-048.
//
// 검색 원형은 입력창으로 바뀌지 않는다(ADR-048 §1, ADR-030 §3의 하단 입력 모핑을 대체). 휴대폰의 검색 입력창은 검색 화면
// 위쪽의 입력창 하나(search.js `buildInPageSearchInput`)다. 검색 원형은 검색 화면이 아닌 곳에서는 검색 화면으로 가고,
// 검색 화면에서는 그 입력창으로 포커스를 옮긴다(ADR-048 §2).

const $dock = document.getElementById("tab-dock");
const $searchBtn = document.getElementById("tab-search");
/** @type {HTMLElement | null} */
const $home = document.querySelector('#tab-bar [data-tab="home"]');
/** @type {HTMLElement | null} */
const $bible = document.querySelector('#tab-bar [data-tab="bible"]');

/** @type {Window & typeof globalThis & Record<string, any>} */
const W = /** @type {any} */ (window);
const { isModifiedClick } = window.appHelpers;
const { bottomBarsTop, barShift, bottomBarShift, fixedBox } = window.appBars;

let collapsed = false; // ADR-030 P3: 스크롤 축소(탭 바가 성서 탭 원형 하나로 접힘) 상태(ADR-090 §1)

// ── BEGIN SCROLL ── (tests/unit/tabbar.test.js 가 슬라이스해 검증)
// 스크롤 축소: 아래로 스크롤하면 탭 바를 홈 원형으로 접고, 맨 위로 올라오면 복구한다.
// 읽는 중간에 위로 스크롤해도 유지(깜빡임 방지) — 최상단(또는 홈 탭)에서만 복구.
const SCROLL_COLLAPSE_AT = 64; // 이만큼 아래로 내려가야 접힘(헤더 높이 근처)
const SCROLL_TOP_EPS = 4; // 최상단 판정 여유
/**
 * @param {number} y 현재 scrollY
 * @param {number} lastY 직전 scrollY
 * @param {boolean} collapsed 현재 접힘 여부
 * @returns {boolean} 다음 접힘 여부
 */
function nextScrollCollapsed(y, lastY, collapsed) {
  if (y <= SCROLL_TOP_EPS) return false; // 최상단 → 복구
  if (y > lastY && y > SCROLL_COLLAPSE_AT) return true; // 아래로 + 임계 초과 → 접힘
  return collapsed; // 그 외(중간에서 위로 등) 유지
}
// ── END SCROLL ──

// 검색 원형(ADR-048 §2): 검색 화면이 아닌 곳에서는 검색 화면으로 가기만 한다. 마지막 검색(검색어, 결과, 스크롤 위치)이
// 있으면 그 화면이다(ADR-031). 입력창에 포커스를 주지 않아 키보드가 뜨지 않는다. 검색 화면에서는 위쪽 입력창으로 포커스를
// 옮긴다. iOS는 누른 동작과 같은 실행 흐름에서 포커스를 줄 때만 키보드를 띄우므로(ADR-030 §6) 바로 준다. 결과를 내려 보던
// 중이면 맨 위로 올린 뒤 옮긴다(입력창은 검색 화면 맨 위에 있다).
$searchBtn?.addEventListener("click", (e) => {
  e.preventDefault();
  if (W.parsePath?.().view === "search") {
    // Already on the search tab: never navigate again (that would push a duplicate history entry). While the view
    // is still drawing, the bar is not there yet and the press does nothing.
    const input = document.getElementById("search-inpage-input");
    if (input instanceof HTMLInputElement) {
      // `instant`: html sets scroll-behavior: smooth, so a plain scrollTo would still be animating when focus and the
      // keyboard arrive (as lectionary.js, calendar.js and search.js scroll to the top).
      window.scrollTo({ top: 0, behavior: "instant" });
      input.focus({ preventScroll: true });
    }
    return;
  }
  W.tabHistory?.requestRestore(); // 탭 전환 → 마지막 검색 결과 스크롤 복원
  W.navigate(W.tabHistory?.lastPath("search") || "/search");
});

// 홈 탭(ADR-090 §3)은 어디서 누르든 홈(「/」)이다. 홈 탭 안의 설정 화면은 기억하지 않는다. 이미 홈이면 맨 위로 올린다.
// 수정 키 클릭(새 탭 · 새 창)은 이 화면에서 옮기지 않는다 — 전역 <a> 인터셉터와 같은 조건(helpers.js).
/** @param {MouseEvent} e */
function enterHomeTab(e) {
  if (isModifiedClick(e)) return;
  if (location.pathname !== "/") return;   // 전역 <a> 인터셉터가 href="/"로 간다
  e.preventDefault();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
$home?.addEventListener("click", enterHomeTab);
document.getElementById("header-home")?.addEventListener("click", enterHomeTab);

// ADR-030 P4: 스크롤 축소 상태에서 남은 성서 탭 원형 = 이동이 아니라 "펼치기" — 탭바 복원 + 오디오 미니를 원래 floating 위치로
// 되돌린다(읽던 위치 유지). 탭 바가 접히는 화면은 장과 머리말뿐이고 둘 다 성서 탭이라 남는 원형은 늘 지금 탭이다(ADR-090 §1).
// preventDefault 로 전역 <a> 인터셉터(defaultPrevented 면 네비 안 함)를 막는다. 펼친 뒤 다시 아래로 스크롤하면 정상적으로 재축소.
$bible?.addEventListener("click", (e) => {
  if (isModifiedClick(e)) return;
  if (collapsed) {
    e.preventDefault();
    applyCollapsed(false);
    return;
  }
  enterBibleTab(e);
});
// 큰 화면 상단 바의 「성서」 탭(#header-bible, ADR-043 §3)도 같은 곳으로 간다. 탭 바가 없어 펼칠 것은 없다.
document.getElementById("header-bible")?.addEventListener("click", (e) => {
  if (isModifiedClick(e)) return;
  enterBibleTab(e);
});

/**
 * 성서 탭이 가는 곳(ADR-090 §3, ADR-031 §2를 대체했다). 가로챌 일이 없으면 그대로 두어 전역 <a> 인터셉터가 그 탭의 href(성서 목록의 첫 구분)로 간다.
 * @param {Event} e
 */
function enterBibleTab(e) {
  // 다른 탭에서 오면 마지막으로 본 성서 화면과 그 스크롤로. 본 성서 화면이 없으면 기본 href 진행(성서 목록의 첫 구분).
  const th = W.tabHistory;
  if (th && th.tabOf(th.fullPath()) !== "bible") {
    const dest = th.lastPath("bible");
    if (dest) {
      e.preventDefault();
      th.requestRestore(); // 탭 전환(POP 의미론) → 읽던 스크롤 복원
      W.navigate(dest);
    }
    return;
  }
  // 이미 성서 탭이면 성서 목록으로 — iOS pop-to-root. 읽던 화면(장 · 머리말 · 장 목록)에서 눌렀다면 그 책의 구분 탭으로 가서 읽던 책
  // 카드에 포커스를 맞춘다(키보드/스크린 리더 사용자가 맥락에 착지). 구분 탭이 없는 책(전례시편 · 송가)은 성서 목록의 첫 구분으로
  // (views.js bookListPath). 목록 화면(bookId 없음)에선 기본 href 로 진행한다.
  const p = W.parsePath?.();
  const bookId = p && "bookId" in p ? p.bookId : null;
  const book = bookId && W.getBooksCache?.()?.find((b) => b.id === bookId);
  if (book) {
    e.preventDefault();
    W.setPendingBookFocus?.(book.id);
    W.navigate(W.bookListPath(book));
  } else if (p?.view === "division") {
    // 성서 목록에서 누르면 그 구분의 맨 위로 — 다른 구분으로 옮기지 않는다
    e.preventDefault();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

// ADR-038 §1: 캘린더 탭. 다른 탭에서 오면 마지막으로 보던 캘린더 화면(전례독서 /lectionary/… 포함)으로, 전례독서에서 누르면 보던
// 독서의 날로, 목록에서는 오늘 줄로, 큰 화면의 월간에서는 이번 달로 간다(사용자 결정 2026-11-30, 갈 곳은 tab-history.js
// calendarTabDest). 2026-11-27부터 11-30까지는 어디서 누르든 오늘 줄의 목록이었다.
// 데스크톱 상단 바의 「캘린더」 탭(#header-calendar — 탭 바가 없는 넓은 화면의 입구, ADR-043)도 이 처리기를 단다 —
// 탭과 같은 곳으로 간다(사용자 결정 2026-10-15 · PR #348 리뷰; 그전엔 정적 href 뿐이라 늘 이번 달이었다).
// 가로 모드의 스크롤 축소(.collapsed)에서는 탭이 다 보여 이 탭도 눌린다 — 같은 동작이고, 라우트가
// 바뀌면 축소가 풀린다(syncTabBarActive → resetTabCollapse).
/** @param {Event} e */
function enterCalendarTab(e) {
  // 수정 키 클릭은 이 화면을 옮기지 않으므로 복원도 요청하지 않는다 — 요청이 남으면 다음 링크
  // 이동(PUSH)이 뷰가 정한 스크롤 대신 옛 위치로 튄다(전역 <a> 인터셉터와 같은 조건, helpers.js).
  if (isModifiedClick(e)) return;
  const th = W.tabHistory;
  const dest = th?.calendarTabDest();
  if (!th || !dest) return;   // 모듈이 아직 없을 때만 정적 href로 간다
  e.preventDefault();
  const here = th.fullPath();
  // 다른 탭에서 오면 뒤로 가기처럼 그 화면의 스크롤을 복원한다(POP 의미론). 목록은 스크롤 값을 저장하지 않아 주소의 날짜 줄로 간다.
  // 캘린더 탭 안에서 누르면 복원하지 않는다. 오늘 줄이나 이번 달, 독서의 날로 가는 것이라 뷰가 정한 자리에서 시작한다. 갈 곳처럼 지금 보이는
  // 화면으로 가린다(다음 화면을 받는 동안에는 주소가 먼저 바뀐다)
  if (th.tabOf(th.shownPath()) !== "calendar") th.requestRestore();
  // 이미 그 주소면 다시 그리기만 한다 — 같은 주소가 방문 기록에 쌓이면 뒤로 가기가 같은 화면을 되풀이한다(routing.js의 링크 처리와 같다).
  if (dest === here) W.route?.();
  else W.navigate(dest);
}
document.querySelector('#tab-bar [data-tab="calendar"]')?.addEventListener("click", enterCalendarTab);
document.getElementById("header-calendar")?.addEventListener("click", enterCalendarTab);

// ── 스크롤 축소 적용 ──
/** @param {boolean} v */
function applyCollapsed(v) {
  if (v === collapsed) return;
  collapsed = v;
  $dock?.classList.toggle("collapsed", collapsed);
  // body 클래스 — 오디오 바(별도 요소)가 축소 시 dock 행으로 들어오는 CSS 트리거.
  document.body.classList.toggle("tabbar-collapsed", collapsed);
  // 축소 진입·해제로 .tab-item 폭이 바뀌면 슬라이딩 인디케이터 위치가 달라진다.
  // 라우트 변경이 없어 syncTabBarActive 가 호출되지 않고, reduced-motion 에선 max-width
  // transitionend 도 안 떠(트랜지션 없음) 인디케이터가 stale 위치에 남는다 → 명시적
  // 재배치(축소 중엔 CSS 가 인디케이터를 숨기므로 해제 프레임의 재배치가 실효).
  W.syncTabIndicator?.();
}
// 스크롤 축소는 (1) 오디오 북 설정이 켜져 있고(미니 오디오 전제) (2) 읽기 화면
// (본문 chapter·프롤로그)일 때만. 책 목록·장 선택·검색·북마크·설정 화면에선 축소 안 함.
function collapseEnabled() {
  if (!W.appStorage?.loadAudioShow?.()) return false;
  const view = W.parsePath?.().view;
  return view === "chapter" || view === "prologue";
}
let lastScrollY = 0;
let scrollRAF = 0;
function onScroll() {
  if (scrollRAF) return;
  scrollRAF = requestAnimationFrame(() => {
    scrollRAF = 0;
    const y = window.scrollY || 0;
    // 축소 비대상 화면이면 항상 펼친 상태 유지.
    applyCollapsed(collapseEnabled() && nextScrollCollapsed(y, lastScrollY, collapsed));
    lastScrollY = y;
  });
}
window.addEventListener("scroll", onScroll, { passive: true });
// 라우트 변경 시 호출(syncTabBarActive). 무조건 0 으로 리셋하면 뒤로가기의 스크롤
// 복원(중간 위치)에서 lastScrollY 가 어긋나 방향을 오판하거나 읽던 중 펼쳐진 채 남는다.
// → rAF 로 브라우저 스크롤 복원 뒤 실제 scrollY 기준으로 재동기화(방향 오판 방지) +
// 복원 위치가 임계 초과면 그대로 축소 유지. 새 뷰(최상단)면 자연히 펼침.
W.resetTabCollapse = () => {
  requestAnimationFrame(() => {
    const y = window.scrollY || 0;
    lastScrollY = y;
    applyCollapsed(collapseEnabled() && y > SCROLL_COLLAPSE_AT);
  });
};


// Moved from views.js (ADR-034 PR3) to consolidate all tab-bar logic
// here. route() calls syncTabBarActive on every navigation via the
// W.syncTabBarActive facade — kept a facade because tabbar <-> views is
// a dependency cycle (this module already calls W.route / W.navigate / W.parsePath).
const $tabBar = document.getElementById("tab-bar");

// ── Tab bar active state (ADR-029, ADR-030) ──
// The global <a> click interceptor (further below) already SPA-navigates the
// tab links; this only reflects the current route in the bar's active highlight.
// Reading routes (/, /<division>, /<book>/<chapter>, …) all map to the home tab.
// ADR-030: 검색은 탭에서 분리된 #tab-search 버튼 — seg==="search" 일 때 별도로 활성.
// ADR-038 §1 · §3: /calendar·/lectionary 는 캘린더 탭 소속 — 홈 다음 두 번째 탭(A2).
// ── BEGIN HEADER_NAV ── (tests/unit/tabbar.test.js 가 슬라이스해 검증)
/**
 * 큰 화면 상단 바의 목적지 탭에 지금 있는 곳을 표시한다(ADR-043 §3, ADR-090 §1). 홈과 설정은 「홈」, 캘린더와 전례독서는 「캘린더」, 성서 화면은
 * 「성서」다. 검색 화면에서는 어느 탭도 표시하지 않는다: 검색은 성서 본문, 성시, 전례일을 함께 찾고, 상단 바 가운데의 검색 창이 그 화면이다
 * (ADR-097 §1). 북마크는 탭이 아니라 성서 탭의 목록이다(ADR-096 §6).
 * @param {string} active  syncTabBarActive 가 정한 탭 바의 탭
 */
function syncHeaderNav(active) {
  const current = active === "home" || active === "calendar" ? active : active === "search" ? null : "bible";
  for (const a of document.querySelectorAll("#header-nav [data-nav]")) {
    if (a.getAttribute("data-nav") === current) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}
// ── END HEADER_NAV ──

function syncTabBarActive() {
  if (!$tabBar) return;
  // 탭은 주소로 정한다(ADR-090 §2, tab-history.js `tabOf`). 검색은 탭이 아니라 따로 떨어진 원형이다(ADR-030)
  const active = W.tabHistory?.tabOf(location.pathname) ?? "home";
  for (const a of $tabBar.querySelectorAll(".tab-item")) {
    const on = a.getAttribute("data-tab") === active;
    a.classList.toggle("active", on);
    if (on) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  syncHeaderNav(active);
  if ($searchBtn) {
    const on = active === "search";
    $searchBtn.classList.toggle("active", on);
    if (on) $searchBtn.setAttribute("aria-current", "page");
    else $searchBtn.removeAttribute("aria-current");
  }
  // ADR-030 P3: 라우트 변경 시 스크롤 축소 복구(새 뷰는 최상단에서 시작).
  window.resetTabCollapse?.();
  // ADR-030 후속⁵: 공유 슬라이딩 인디케이터를 활성 탭으로 이동(없으면 숨김).
  _curTabActive = active;
  positionTabIndicator(active);
}

// ── ADR-030 후속⁵: 슬라이딩 인디케이터 ──
// 단일 absolute 요소를 활성 탭의 실측 위치(offsetLeft/Width; space-between 60px 슬롯이라 비선형)로 translateX.
// 탭 사이 이동일 때만 슬라이드(CSS transition), 처음 표시/리사이즈/감속선호는 스냅.
// 축소(.collapsed) 중 숨김은 CSS(특이도)가 담당.
/** @type {string | null} */
let _prevTabIndic = null;   // 인디케이터가 현재 떠 있는 탭(없으면 null) — 슬라이드 판정
let _curTabActive = "home"; // 리사이즈 재배치용 현재 활성 탭
/** @type {string | null} */
let _placedFor = null;      // 원의 자리를 마지막으로 정한 곳(탭 이름이나 "search", 아직 없으면 null). 검색에서 오고 가는 움직임의 판정
/** @type {Animation | null} */
let _indicMove = null;   // 고른 탭의 원이 옮겨 가는 움직임(빠르게 이어 누르면 그 자리에서 이어받는다)
let _indicTarget = NaN;  // 그 움직임이 가는 자리
/** @type {Animation[]} */
let _iconMoves = [];
// 출렁임의 주기마다의 진폭(첫 주기가 세기 1에서 지나침 7px), 골의 넘어감(마루의 비율), 새 아이콘의 마루와 골의 크기(이슈 #1206. PM의 기본값,
// 사용자 확인 대기). 주기의 수는 이 배열의 길이다
const WOBBLE_DECAY = [1, 0.55, 0.3];
const WOBBLE_BACK = 0.6;
const ICON_CREST = [1.16, 1.09, 1.04];
const ICON_TROUGH = [0.95, 0.97, 0.99];     // 새로 고른 탭의 아이콘 움직임(크기, Regular와 Fill). 원의 움직임과 같은 시간선이다
const _tabIndicMQL = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

// 인디케이터 지름 = 탭 슬롯의 활성 원(.tab-icon-wrap — 56px, 좁은 폭에서 슬롯이 줄면 그만큼 작다 — DESIGN.md §7).
// 탭 바가 쉬고 있을 때만 잰다: 축소와 그 복귀 중엔 슬롯이 애니메이트되어, 그 폭을 따라가면 펼칠 때
// 작은 원이 커지며 나타난다(CSS 가 「탭 바 폭 / 탭 수」를 따라가던 때 — PR #348 리뷰). 그래서 라우트마다 호출하는
// `syncTabBarActive`는 재지 않고, 처음 로드와 `reposition`(리사이즈, 회전, 축소가 풀릴 때의 max-width `transitionend`, `load`)만 잰다.
function sizeTabIndicator() {
  if (!$tabBar || !$dock) return;
  if ($dock.classList.contains("collapsed")) return;
  const ind = $tabBar.querySelector(".tab-indicator");
  const wrap = $tabBar.querySelector(".tab-item:not([hidden]) .tab-icon-wrap");
  if (!(ind instanceof HTMLElement) || !(wrap instanceof HTMLElement)) return;
  if (!tabIndicatorStyled(ind)) return;
  const d = wrap.offsetWidth;
  if (d > 0) ind.style.width = `${d}px`;   // 0 = 숨은 dock(데스크톱) — CSS 기본 56px 그대로
}

// `style.css`가 적용됐는지 본다(`.tab-indicator`는 `style.css`가 적용돼야 `position:absolute`다).
// Safari(WebKit)는 `defer` 스크립트와 모듈 스크립트를 스타일시트가 오기 전에도 실행한다(Chromium은 기다린다). CSS가
// 없으면 아이콘 SVG가 줄 너비만큼 커져 활성 원을 재면 화면 너비가 나오고, 그 값을 쓰면 화면만 한 원이 리사이즈 전까지
// 탭 바 뒤에 남았다(2026-11-02, pitfalls §41). 그동안은 크기를 재지도 위치를 정하지도 않고, 아래 `load` 이벤트에서 다시 한다.
/** @param {HTMLElement} ind */
function tabIndicatorStyled(ind) {
  return getComputedStyle(ind).position === "absolute";
}

/** @param {string} active */
function positionTabIndicator(active) {
  if (!$tabBar) return;
  const ind = $tabBar.querySelector(".tab-indicator");
  if (!(ind instanceof HTMLElement)) return;
  const activeEl = active && active !== "search"
    ? $tabBar.querySelector(`.tab-item[data-tab="${active}"]:not([aria-disabled="true"])`)
    : null;
  // Read now: syncTabBarActive's resetTabCollapse unfolds the bar in an earlier frame callback than `apply`
  const wasCollapsed = !!$dock?.classList.contains("collapsed");
  const apply = () => {
    const from = _placedFor;
    _placedFor = active;
    const motion = !(_tabIndicMQL && _tabIndicMQL.matches);
    if (!(activeEl instanceof HTMLElement)) {
      // 검색(탭이 아닌 곳): 원은 사라진다. 탭에서 검색으로 오면 원이 검색 쪽으로 쏠리며 줄어들어 사라지고, 같은 박자에 검색 원형이
      // 출렁인다(이슈 #1206). 접힌 탭 바에서는 원이 숨어 있어 사라지는 움직임이 없다
      const fromTab = from !== null && from !== "search" && from !== active;
      if (motion && fromTab && !wasCollapsed && _prevTabIndic !== null && tabIndicatorStyled(ind)) leaveIndicator(ind);
      else if (from !== active) stopIndicator(ind);
      ind.classList.remove("is-shown");
      _prevTabIndic = null; // 다음 표시는 미끄러지지 않는다(검색 등에서 돌아올 때 옛 자리에서 미끄러지지 않게)
      if (motion && active === "search" && from !== null && from !== "search") wobbleSearch();
      return;
    }
    if (!tabIndicatorStyled(ind)) return;   // CSS 전의 배치로 위치를 정하지 않는다. `load` 이벤트에서 다시 정한다.
    const left = activeEl.offsetLeft + (activeEl.offsetWidth - ind.offsetWidth) / 2;
    const slide = _prevTabIndic !== null && _prevTabIndic !== active && motion;
    // 검색에서 탭으로 돌아오면 원이 그 탭 자리에 작게 나타나 부풀며 출렁인다(이슈 #1206). 탭 바가 이미 접혀 있으면 원은 숨어 있어야
    // 하므로 자리만 잡는다. 원의 불투명도를 Web Animations로 그리면 CSS의 숨김(`#tab-dock.collapsed .tab-indicator`)보다 앞서 그려져
    // 접힌 캡슐 안에 원이 하나 더 보인다. 나타나기 시작한 뒤에 접히면 `reposition`(`window.syncTabIndicator`)이 멈춘다
    const folded = !!$dock?.classList.contains("collapsed");
    const appear = !slide && motion && from === "search" && !folded;
    if (from === "search") settleSearch();
    if (slide) {
      moveIndicator(ind, left, activeEl, folded);
    } else if (appear) {
      appearIndicator(ind, left, activeEl);
    } else {
      // 스냅: 움직임 없이 자리만 잡는다(처음 그릴 때, 리사이즈, 움직임 줄이기). 나타나는 것은 opacity의 전환이다.
      // 한 번의 이동에 위치를 두 번 정하는 일이 있어(같은 프레임의 syncTabBarActive 둘), 같은 곳으로 가는 움직임은 끊지 않는다
      if (!(_indicMove && Math.abs(_indicTarget - left) < 1)) {
        stopIndicator(ind);
        ind.style.transform = `translate(${left}px, -50%)`;
      }
    }
    ind.classList.add("is-shown");
    _prevTabIndic = active;
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(apply);
  else apply();
}

/**
 * 원과 그 탭의 아이콘 움직임을 그만둔다. 원의 opacity를 Web Animations로 그리는 동안 꺼 둔 CSS 전환도 되살린다.
 * @param {HTMLElement} ind
 */
function stopIndicator(ind) {
  _indicMove?.cancel();
  _indicMove = null;
  for (const a of _iconMoves) a.cancel();
  _iconMoves = [];
  ind.style.removeProperty("transition");
}

/**
 * 원의 움직임을 맡긴다. CSS의 전환은 Web Animations보다 앞서 그려지므로(cascade의 transition origin) 원의 opacity 전환(나타나고
 * 사라지는 것)을 그동안 끄고, 이 움직임이 끝나면 되살린다.
 * @param {HTMLElement} ind @param {Animation} main @param {Animation[]} rest
 */
function trackIndicator(ind, main, rest) {
  ind.style.transition = "none";
  // 하나의 시간선: 같은 프레임에 만들어 함께 시작하고, 시작한 뒤에도 시작 시각을 원의 것에 맞춘다
  main.ready.then(() => { for (const a of rest) if (a.playState !== "idle") a.startTime = main.startTime; }, () => {});
  _indicMove = main;
  _iconMoves = rest;
  main.finished.then(() => {
    if (_indicMove !== main) return;
    _indicMove = null;
    ind.style.removeProperty("transition");
  }, () => {});
}

/**
 * 지금 그려진 원의 자리, 크기, 불투명도(돌고 있는 움직임이 있으면 그 순간의 값). translate 뒤의 scale이라 m41이 가로 자리다.
 * @param {HTMLElement} ind
 */
function indicatorNow(ind) {
  const cs = getComputedStyle(ind);
  const now = new DOMMatrixReadOnly(cs.transform);
  return { x: now.m41, sx: Math.hypot(now.a, now.b) || 1, sy: Math.hypot(now.c, now.d) || 1, op: parseFloat(cs.opacity) };
}

/**
 * 출렁임의 마루와 골(이슈 #1206). 같은 길이의 주기 WOBBLE_DECAY.length번이고, 주기마다 마루가 먼저 오고 골이 뒤에 온다. 첫 마루는 닿을 때의
 * 눌림이 들어가게 주기의 0.35에, 그 뒤의 마루는 0.25에, 골은 0.75에 둔다. `f`는 출렁임 단계 안의 비율(0-1)이고 `d`는 그 주기의 진폭이다.
 * @returns {Array<{ f: number, kind: "crest" | "trough", c: number, d: number }>}
 */
function wobbleBeats() {
  const n = WOBBLE_DECAY.length;
  /** @type {Array<{ f: number, kind: "crest" | "trough", c: number, d: number }>} */
  const beats = [];
  for (let c = 0; c < n; c++) {
    beats.push({ f: (c + (c === 0 ? 0.35 : 0.25)) / n, kind: "crest", c, d: WOBBLE_DECAY[c] });
    beats.push({ f: (c + 0.75) / n, kind: "trough", c, d: WOBBLE_DECAY[c] });
  }
  return beats;
}

// 마루와 골은 움직임이 멈추는 때라 그 사이를 사인 곡선처럼 잇는다(ease-in-out)
const SINE = "cubic-bezier(0.37, 0, 0.63, 1)";

/**
 * 새로 고른 아이콘(`glyph`, 탭의 `.tab-icon`이나 검색 원형의 `.tab-search-icon`)의 움직임: 이동 단계(`p`까지)에는 그대로이고, 닿으면 조금
 * 눌렸다가 원의 마루마다 커지고 골마다 작아지며 주기마다 줄어들고, 원과 함께 멈춘다. Fill은 출렁임이 시작될 때 들어오기 시작해 첫 마루(아이콘이
 * 가장 클 때)에 다 들어온다(CSS의 전환보다 앞서 그린다). `tilt`를 주면 마루마다 왼쪽으로 그만큼(도) 기울고 골마다 반대쪽으로 조금 돌아온다.
 * @param {Element} glyph @param {number} total @param {number} p @param {number} k @param {number} [tilt]
 * @returns {Animation[]}
 */
function animateGlyph(glyph, total, p, k, tilt = 0) {
  const beats = wobbleBeats();
  const n = WOBBLE_DECAY.length;
  /** @param {number} f */
  const W = (f) => p + (1 - p) * f;
  /** @param {number} v @param {number} offset @param {number} [deg] */
  const sc = (v, offset, deg = 0) => ({ transform: `scale(${1 + (v - 1) * k})${deg ? ` rotate(${deg * k}deg)` : ""}`, offset, easing: SINE });
  const beatsIcon = beats.map(({ f, kind, c, d }) => kind === "crest"
    ? sc(ICON_CREST[c], W(f), -tilt * d)
    : sc(ICON_TROUGH[c], W(f), tilt * WOBBLE_BACK * 0.7 * d));
  /** @type {Animation[]} */
  const moves = [glyph.animate([sc(1, 0), sc(1, p), sc(0.88, W(0.12 / n)), ...beatsIcon, sc(1, 1)], { duration: total })];
  const crest0 = W(beats[0].f);
  for (const [cls, from, to] of /** @type {const} */ ([[".icon-fill", 0, 1], [".icon-regular", 1, 0]])) {
    const use = glyph.querySelector(cls);
    if (use) moves.push(use.animate([{ opacity: from, offset: 0 }, { opacity: from, offset: p }, { opacity: to, offset: crest0 }, { opacity: to, offset: 1 }], { duration: total }));
  }
  return moves;
}

/**
 * 탭에서 검색으로 갈 때 원이 사라지는 움직임(이슈 #1206): 검색 쪽(오른쪽)으로 조금 쏠려 가로로 늘어났다가 줄어들며 옅어진다. 길이는 이동
 * 단계(`--tab-liquid-travel`)라, 원이 사라질 때 검색 원형의 출렁임이 시작된다. 끝 탭에서도 탭 바의 안쪽을 넘지 않는다. 원의 틈을 건너가는
 * 움직임은 없다.
 * @param {HTMLElement} ind
 */
function leaveIndicator(ind) {
  const { strength: k, travel } = liquidParams();
  const { x: x0, sx: sx0, sy: sy0, op: op0 } = indicatorNow(ind);
  stopIndicator(ind);
  if (typeof ind.animate !== "function" || op0 < 0.05) return;
  const w = ind.offsetWidth;
  const box = ind.offsetParent instanceof HTMLElement ? ind.offsetParent : null;
  const right = box ? box.clientWidth - 2 : Infinity;
  const end = 0.5;
  // 쏠린 자리에서 원의 오른쪽 끝이 탭 바의 안쪽(반원의 끝에서 2px 안)을 넘지 않게. 가로로 늘어나는 것도 그 안에서다
  const shift = Math.max(0, Math.min(10 * k, right - x0 - w * (1 + end) / 2));
  // 가운데 키프레임에서는 원이 아직 다 크다(가로 1 이상). 끝 탭에서는 그 크기로 쏠리면 오른쪽 끝을 넘으므로, 남은 자리만큼만 쏠린다
  const mid = x0 + Math.min(shift * 0.4, Math.max(0, right - x0 - w));
  const stretch = Math.max(1, Math.min(1 + 0.1 * k, (2 * (right - mid)) / w - 1));
  /** @param {number} x @param {number} sx @param {number} sy @param {number} op @param {number} offset */
  const at = (x, sx, sy, op, offset) => ({ transform: `translate(${x}px, -50%) scale(${sx}, ${sy})`, opacity: op, offset });
  const main = ind.animate([
    at(x0, sx0, sy0, op0, 0),
    { ...at(mid, stretch, 1 - 0.06 * k, op0, 0.35), easing: "cubic-bezier(0.4, 0, 0.8, 1)" },
    at(x0 + shift, end, end, 0, 1),
  ], { duration: travel, easing: "cubic-bezier(0.3, 0, 0.6, 1)" });
  trackIndicator(ind, main, []);
}

/**
 * 검색에서 탭으로 돌아올 때 원이 그 탭 자리에 나타나는 움직임(이슈 #1206): 이동 단계 동안 작은 원이 부풀어 그 탭의 원이 되고, 닿은 순간부터
 * 탭 사이를 옮길 때와 같은 세 주기로 부풀었다 줄었다 하며 진폭을 줄이고, 그 탭의 아이콘도 탭 사이를 옮길 때와 같게 움직인다. 같은 시간선이다.
 * 사라지는 움직임이 돌고 있었으면 그 순간의 자리와 크기에서 이어받는다. 끝 탭에서도 탭 바의 안쪽을 넘지 않는다.
 * @param {HTMLElement} ind @param {number} x1 @param {HTMLElement} tab
 */
function appearIndicator(ind, x1, tab) {
  const { strength: k, travel, wobble } = liquidParams();
  const cur = indicatorNow(ind);
  const start = cur.op < 0.05 ? { x: x1, sx: 0.5, sy: 0.5, op: 0 } : cur;
  stopIndicator(ind);
  ind.style.transform = `translate(${x1}px, -50%)`;
  _indicTarget = x1;
  if (typeof ind.animate !== "function") return;
  const w = ind.offsetWidth;
  const box = ind.offsetParent instanceof HTMLElement ? ind.offsetParent : null;
  // 가로로 부풀 때 탭 바의 안쪽(반원의 끝에서 1px 안)을 넘지 않고, 세로로는 탭 바의 안쪽 높이를 넘지 않는다(원은 탭 바보다 4px 작다)
  const room = box ? Math.min(x1, box.clientWidth - (x1 + w)) : Infinity;
  const gx = w > 0 ? Math.max(0, Math.min(0.08 * k, (2 * (room - 1)) / w)) : 0;
  const tall = box && w > 0 ? box.clientHeight / w : Infinity;
  const gy = Math.max(0, Math.min(0.05 * k, tall - 1));
  const total = travel + wobble;
  const p = travel / total;
  /** @param {number} f */
  const W = (f) => p + (1 - p) * f;
  /** @param {number} x @param {number} sx @param {number} sy @param {number} op @param {number} offset */
  const at = (x, sx, sy, op, offset) => ({ transform: `translate(${x}px, -50%) scale(${sx}, ${sy})`, opacity: op, offset, easing: SINE });
  const ring = wobbleBeats().map(({ f, kind, d }) => kind === "crest"
    ? at(x1, 1 + gx * d, 1 + gy * d, 1, W(f))
    : at(x1, 1 - 0.5 * gx * d, 1 - 0.5 * gy * d, 1, W(f)));
  const main = ind.animate([
    { ...at(start.x, start.sx, start.sy, start.op, 0), easing: "cubic-bezier(0.33, 0, 0.3, 1)" },
    at(x1, 1, 1, 1, p),
    ...ring,
    at(x1, 1, 1, 1, 1),
  ], { duration: total });
  const glyph = tab.querySelector(".tab-icon");
  trackIndicator(ind, main, glyph ? animateGlyph(glyph, total, p, k) : []);
}

/** @type {Animation[]} */
let _searchMoves = [];
// 검색 원형의 출렁임(이슈 #1206). 유리와 그림자가 함께 움직이므로 탭의 원보다 작게 움직인다(마루에서 가로 6%, 세로 3.5%)
const SEARCH_CREST = [0.06, 0.035];
const SEARCH_TROUGH = [-0.03, -0.015];
const SEARCH_TILT = 12;   // 돋보기가 첫 마루에서 왼쪽으로 기우는 각도(도)

/**
 * 탭에서 검색으로 갈 때 검색 원형과 돋보기의 움직임(이슈 #1206). 원이 사라지는 이동 단계 동안 검색 원형이 조금 눌렸다가, 그 뒤 탭과 같은
 * 세 주기로 부풀었다 줄었다 하며 진폭을 줄인다. 돋보기는 같은 박자로 커졌다 돌아오며 왼쪽으로 기울었다 흔들리며 서고, Fill은 탭과 같은 때
 * 들어온다. 원이 사라지는 움직임과 같은 프레임에 시작하고 같은 길이다. 누를 때의 눌림(CSS `transform`의 전환)과 겹치지 않게 검색 원형은
 * 따로 떨어진 `scale` 속성으로 움직인다.
 */
function wobbleSearch() {
  if (!$searchBtn || typeof $searchBtn.animate !== "function") return;
  for (const a of _searchMoves) a.cancel();
  const { strength: k, travel, wobble } = liquidParams();
  const total = travel + wobble;
  const p = travel / total;
  const n = WOBBLE_DECAY.length;
  /** @param {number} f */
  const W = (f) => p + (1 - p) * f;
  /** @param {number} x @param {number} y @param {number} offset */
  const sc = (x, y, offset) => ({ scale: `${1 + x * k} ${1 + y * k}`, offset, easing: SINE });
  const beats = wobbleBeats().map(({ f, kind, d }) => {
    const [x, y] = kind === "crest" ? SEARCH_CREST : SEARCH_TROUGH;
    return sc(x * d, y * d, W(f));
  });
  const moves = [$searchBtn.animate([sc(0, 0, 0), sc(-0.03, -0.03, p), sc(-0.05, -0.05, W(0.12 / n)), ...beats, sc(0, 0, 1)], { duration: total })];
  const glyph = $searchBtn.querySelector(".tab-search-icon");
  if (glyph) moves.push(...animateGlyph(glyph, total, p, k, SEARCH_TILT));
  const [main, ...rest] = moves;
  main.ready.then(() => { for (const a of rest) if (a.playState !== "idle") a.startTime = main.startTime; }, () => {});
  _searchMoves = moves;
}

/**
 * 검색에서 탭으로 돌아올 때 검색 원형이 아직 출렁이고 있으면(빠르게 이어 누름) 그 순간의 크기와 기울기에서 짧게 제자리로 돌아온다. 그만두기만
 * 하면 그 자리로 튄다. Fill은 CSS의 전환으로 빠진다.
 */
function settleSearch() {
  const running = _searchMoves.filter((a) => a.playState === "running");
  _searchMoves = [];
  if (!running.length || !$searchBtn) {
    for (const a of running) a.cancel();
    return;
  }
  const glyph = $searchBtn.querySelector(".tab-search-icon");
  const btnScale = getComputedStyle($searchBtn).scale;
  const glyphTransform = glyph ? getComputedStyle(glyph).transform : "none";
  for (const a of running) a.cancel();
  const opts = { duration: 180, easing: "cubic-bezier(0.33, 0, 0.3, 1)" };
  if (btnScale && btnScale !== "none") _searchMoves.push($searchBtn.animate([{ scale: btnScale }, { scale: "1 1" }], opts));
  if (glyph && glyphTransform !== "none") _searchMoves.push(glyph.animate([{ transform: glyphTransform }, { transform: "none" }], opts));
}

/** @param {string} raw @param {number} fallback @returns {number} a CSS time in ms */
function cssMs(raw, fallback) {
  const t = raw.trim();
  const n = parseFloat(t);
  const ms = /ms$/.test(t) ? n : /s$/.test(t) ? n * 1000 : n;
  return Number.isFinite(ms) && ms > 0 ? ms : fallback;
}

/**
 * 출렁임의 세기와 두 단계의 길이(CSS `--tab-liquid-strength`, `--tab-liquid-travel`, `--tab-liquid-wobble`, ADR-030 §1 「활성 표시」). 값을
 * 읽지 못하면 세기 1, 이동 220ms, 출렁임 720ms다.
 * @returns {{ strength: number, travel: number, wobble: number }}
 */
function liquidParams() {
  const cs = getComputedStyle(document.documentElement);
  const strength = parseFloat(cs.getPropertyValue("--tab-liquid-strength"));
  return {
    strength: Number.isFinite(strength) && strength >= 0 ? strength : 1,
    travel: cssMs(cs.getPropertyValue("--tab-liquid-travel"), 220),
    wobble: cssMs(cs.getPropertyValue("--tab-liquid-wobble"), 720),
  };
}

/**
 * 고른 탭의 원을 `x1`로 옮기고 새로 고른 탭(`tab`)의 아이콘과 함께 출렁이게 한다(이슈 #1206). 두 단계다.
 * - 이동(`travel`): 원이 가는 쪽으로 늘어났다가(가로로 길고 세로로 눌림) 닿으면서 둥글게 돌아온다. 지나침과 흔들림은 없고, 새 아이콘은
 *   움직이지 않는다. 옛 탭의 Fill은 CSS의 전환으로 이 동안 빠진다.
 * - 출렁임(`wobble`): 원이 닿은 순간부터 같은 길이의 주기 셋 동안 가는 쪽으로 지나쳤다 반대쪽으로 넘어가기를 되풀이하며 주기마다 진폭이
 *   줄어들고(100%, 55%, 30%), 새 아이콘이 그 마루와 골에 맞춰 커지고 작아지며 함께 멈춘다. 새 탭의 Fill은 첫 마루까지 들어온다.
 * 원과 아이콘(크기, Regular와 Fill)의 움직임은 같은 길이와 같은 오프셋 틀의 키프레임이고 시작 시각을 맞춰 하나의 시간선처럼 돈다.
 * 키프레임이 출발점과 도착점에 따라 달라 Web Animations로 그린다. 앞의 움직임이 아직 돌고 있으면 원은 그 순간의 자리와 크기에서 이어받고,
 * 앞 탭의 아이콘 움직임은 그만둔다(마지막으로 고른 탭만 출렁인다). 끝 탭에서는 지나침이 탭 바의 반원 안에 남게 줄이고, 세로로 늘어날
 * 때도 탭 바의 안쪽 높이를 넘지 않는다. `transform`과 `opacity`만 움직인다.
 * @param {HTMLElement} ind @param {number} x1 @param {HTMLElement} tab @param {boolean} [folded] 탭 바가 접혀 있다(불투명도는 그리지 않는다)
 */
function moveIndicator(ind, x1, tab, folded = false) {
  const { strength: k, travel, wobble } = liquidParams();
  // 지금 그려진 자리, 크기, 불투명도(돌고 있는 움직임이 있으면 그 순간의 값. 나타나는 중이었으면 옅을 수 있다)
  const { x: x0, sx: sx0, sy: sy0, op: op0 } = indicatorNow(ind);
  // 앞의 움직임과 앞 탭의 아이콘 움직임(크기, Regular와 Fill)을 그만둔다
  stopIndicator(ind);
  ind.style.transform = `translate(${x1}px, -50%)`;
  _indicTarget = x1;
  if (Math.abs(x1 - x0) < 0.5 || typeof ind.animate !== "function") return;
  const dir = Math.sign(x1 - x0);
  const s = 0.28 * k;
  const w = ind.offsetWidth;
  const box = ind.offsetParent instanceof HTMLElement ? ind.offsetParent : null;
  const room = dir > 0 ? (box ? box.clientWidth : Infinity) - (x1 + w) : x1;
  // 끝 탭에서는 탭 바의 반원 안에 남게, 원이 좁아진 폭의 절반만큼만 더 간다
  const o = Math.max(0, Math.min(7 * k, room - 2 + w * 0.45 * s / 4));
  // 세로로 늘어날 때도 탭 바의 안쪽 높이를 넘지 않는다(원은 탭 바보다 4px 작다)
  const tall = box && w > 0 ? box.clientHeight / w : Infinity;
  const total = travel + wobble;
  const p = travel / total;
  /** 출렁임 단계 안의 비율 `f`(0-1)를 전체 시간선의 오프셋으로 @param {number} f */
  const W = (f) => p + (1 - p) * f;
  const ease = "cubic-bezier(0.33, 0, 0.3, 1)";
  // 나타나는 중에 다른 탭을 누르면 옅은 원이 진해지며 간다. 접힌 탭 바에서는 원이 CSS로 숨어 있어야 하므로 불투명도는 그리지 않는다
  const fade = op0 < 0.99 && !folded;
  /** @param {number} x @param {number} sx @param {number} sy @param {number} offset @param {number} [op] */
  const at = (x, sx, sy, offset, op = 1) => ({ transform: `translate(${x}px, -50%) scale(${sx}, ${Math.min(sy, tall)})`,
    ...(fade ? { opacity: op } : {}), offset, easing: ease });
  // 출렁임: 주기마다 가는 쪽으로 지나쳤다가(마루) 반대쪽으로 그 WOBBLE_BACK만큼 넘어가고(골), 진폭이 주기마다 줄어든다(wobbleBeats)
  const ring = wobbleBeats().map(({ f, kind, d }) => kind === "crest"
    ? { ...at(x1 + dir * o * d, 1 - 0.45 * s * d, 1 + 0.22 * s * d, W(f)), easing: SINE }
    : { ...at(x1 - dir * WOBBLE_BACK * o * d, 1 + 0.22 * s * d, 1 - 0.1 * s * d, W(f)), easing: SINE });
  const main = ind.animate([
    at(x0, sx0, sy0, 0, op0),
    at(x0 + (x1 - x0) * 0.7, 1 + s, 1 - 0.3 * s, p * 0.6),
    { ...at(x1, 1, 1, p), easing: SINE },
    ...ring,
    at(x1, 1, 1, 1),
  ], { duration: total });
  // 새 아이콘은 이동하는 동안 그대로이고, 닿으면 원의 마루와 골에 맞춰 움직인다(animateGlyph)
  const glyph = tab.querySelector(".tab-icon");
  trackIndicator(ind, main, glyph ? animateGlyph(glyph, total, p, k) : []);
}

// space-between 슬롯 위치는 폭 의존 → 리사이즈/회전 시 재배치(스냅, 디바운스).
// 라우트 변경이 아니므로 syncTabBarActive 가 호출되지 않는다.
if (typeof window !== "undefined" && window.addEventListener) {
  /** @type {ReturnType<typeof setTimeout> | null} */
  let _tabIndicTimer = null;
  const reposition = () => {
    // 접힌 탭 바에서는 원이 CSS로 숨는다. 원의 불투명도를 그리는 움직임(검색에서 돌아올 때 나타나는 원)이 돌고 있으면 그 숨김보다 앞서
    // 그려지므로 여기서 멈춘다. 검색에서 돌아온 장이 읽던 위치에서 열리면 원이 나타나기 시작한 뒤에 접힌다
    const ind = $tabBar?.querySelector(".tab-indicator");
    if ($dock?.classList.contains("collapsed") && ind instanceof HTMLElement) stopIndicator(ind);
    _prevTabIndic = _curTabActive; // 같은 탭 → 슬라이드 없이 스냅
    sizeTabIndicator();
    positionTabIndicator(_curTabActive);
  };
  window.addEventListener("resize", () => {
    if (_tabIndicTimer) clearTimeout(_tabIndicTimer);
    _tabIndicTimer = setTimeout(reposition, 120);
  });
  window.addEventListener("orientationchange", reposition);
  // 스타일시트가 오기 전에 건너뛴 처음 로드의 측정과 배치를 페이지를 다 받은 뒤 다시 한다(`tabIndicatorStyled`).
  // `load` 이벤트는 문서의 스타일시트를 모두 받은 뒤에 일어난다.
  if (document.readyState !== "complete") window.addEventListener("load", reposition, { once: true });
  // 축소 복귀 시 .tab-item max-width가 ~0.25s 동안 애니메이트되므로,
  // syncTabBarActive 의 즉시 rAF 측정은 중간값(좁은 폭)을 읽어 인디케이터가 어긋난다.
  // → max-width transitionend 에서 활성 탭 실측으로 재배치(같은 탭이라 스냅). 한 번의
  // 축소 복귀가 여러 탭의 transitionend를 내지만 모두 같은 활성 탭 스냅이라 무해(저비용).
  if ($tabBar) {
    $tabBar.addEventListener("transitionend", (e) => {
      if (e.propertyName !== "max-width") return;
      const t = e.target;
      if (!(t instanceof HTMLElement) || !t.classList.contains("tab-item")) return;
      reposition();
    });
  }
  // tabbar.js 가 스크롤 축소 해제 후 재배치를 요청할 수 있도록 노출(필요 시).
  window.syncTabIndicator = reposition;
}

// ── ADR-030 개정(가로 dock 오디오): 탭바 실폭을 CSS 변수로 노출 ──
// 가로 모드에서 미니 오디오는 '전체 탭바' 우측에 붙는다(css `#audio-bar` left calc).
// 탭 슬롯은 --dock-control(60px) px 고정이라 폭은 '보이는 탭 수'에만 의존 — 노트 탭이
// hidden 이라 현재 4개(홈·캘린더·북마크·설정 — 캘린더는 ADR-038 A2). 개수를 세어 :root 에
// --tab-bar-w 를 심으면 노트가 켜져 5개가 돼도(다음 로드) 자동으로 left 가 맞는다. 측정이 아니라 개수 기반이라
// 축소(.collapsed로 탭바가 60px로 줄어드는) 상태와 무관하게 항상 풀폭.
function publishTabBarWidth() {
  if (!$tabBar || typeof document === "undefined") return;
  const n = $tabBar.querySelectorAll(".tab-item:not([hidden])").length;
  document.documentElement.style.setProperty(
    "--tab-bar-w",
    `calc(${n} * var(--dock-control))`
  );
}
publishTabBarWidth();
sizeTabIndicator();

// ── 하단 알림의 자리(2026-11-21) ──
// 스낵바(업데이트하는 중이라는 안내도)는 #notice-stack 한 열에 쌓인다(app.js, drive-sync.js). 그 열을 화면 아래의 막대(탭 독,
// 오디오 바, 절 선택과 북마크 선택 바와 그 카운트 칩, 이어 읽기 알약) 가운데 가장 위의 것보다 위에 둔다. 예전에는
// 토스트가 화면 아래 1rem에 떠 탭 바를 가렸다. 막대의 자리는 화면 방향, 스크롤 축소, 오디오 재생, 선택 모드에 따라
// 여러 가지라, 그 경우를 CSS로 모두 적지 않고 보이는 막대를 잰다(bars.js `bottomBarsTop`, 막대 목록도 그곳에 있다).
// ── BEGIN NOTICE ──
const NOTICE_GAP = 8; // --space-2
/**
 * Distance from the viewport bottom to put the notice stack at: just above the highest bottom bar. On the small layout
 * the resume pill floats above the dock row in portrait and sits in it in landscape, so the stack clears it either way.
 * @param {number} barsTop  where the bottom bars start covering the page (bars.js `bottomBarsTop`)
 * @param {number} viewportH
 * @returns {number | null} px, or null when no bar is down there (CSS keeps its 1rem default)
 */
function noticeBottom(barsTop, viewportH) {
  return barsTop >= viewportH ? null : Math.round(viewportH - barsTop) + NOTICE_GAP;
}
// ── END NOTICE ──

const $notices = document.getElementById("notice-stack");
let _noticeFrame = 0;
function measureNotices() {
  if (!$notices?.childElementCount) return;
  const px = noticeBottom(bottomBarsTop(), window.innerHeight);
  if (px === null) $notices.style.removeProperty("--notice-bottom");
  else $notices.style.setProperty("--notice-bottom", `${px}px`);
}
function placeNotices() {
  if (!$notices || _noticeFrame) return;
  _noticeFrame = requestAnimationFrame(() => {
    _noticeFrame = 0;
    measureNotices();
  });
}
if ($notices) {
  // The bars move when the body's mode classes (tabbar-collapsed, verse-select-active, bm-select-active) or a bar's
  // `hidden` change, when a bar is inserted or removed (the resume pill), and when the page scrolls (the
  // desktop audio bar is sticky), and slide there by transition or animation, so measure again when one ends. Only
  // while a notice is up.
  const barWatch = new MutationObserver(placeNotices);
  const onMove = () => placeNotices();
  const scrollOpts = { capture: true, passive: true };
  let watching = false;
  const watch = () => {
    if ($notices.childElementCount) {
      if (watching) return;
      watching = true;
      // The first notice after an empty spell: place the stack now, before it paints, without sliding from where the
      // bars were last time.
      $notices.style.transition = "none";
      measureNotices();
      void $notices.offsetHeight;
      $notices.style.removeProperty("transition");
      barWatch.observe(document.body, {
        attributes: true, childList: true, subtree: true, attributeFilter: ["class", "hidden"],
      });
      window.addEventListener("resize", onMove);
      document.addEventListener("scroll", onMove, scrollOpts);
      document.addEventListener("transitionend", onMove);
      document.addEventListener("animationend", onMove);
    } else {
      watching = false;
      barWatch.disconnect();
      window.removeEventListener("resize", onMove);
      document.removeEventListener("scroll", onMove, scrollOpts);
      document.removeEventListener("transitionend", onMove);
      document.removeEventListener("animationend", onMove);
    }
  };
  new MutationObserver(watch).observe($notices, { childList: true });
  watch(); // a snackbar drive-sync.js showed before this module ran
}

// ── 화면 진단 기록(known-issues §93, 설정 「디버그 모드」를 켠 동안. ADR-077 §3) ──
// 아이폰 홈 화면 앱에서 업데이트 직후 탭 바가 상태 표시줄 높이만큼 아래로 밀렸다(사용자 보고 2026-12-02). 원인을 정하려면 그때의
// 기기 값이 필요해 진단 단추로 먼저 받기로 했다(사용자 결정 2026-12-02). 앱을 연 때나 「디버그 모드」를 켠 때부터 화면 높이, 보이는 영역,
// 고정 위치의 기준 영역, 붙잡은 길이가 바뀔 때마다 한 줄씩 적어 두고, 설정 「디버그 모드」의 「보내기」(settings-ui.js)가 그때의 값과 함께 진단 정보에 담는다.
// 상태 표시줄 자리가 흐려지고 앱을 끌 때까지 남는 일(known-issues §126, 2026-12-11)을 위해 상태 표시줄 높이와, iOS가 상태 표시줄 자리에 칠할
// 색을 찾는 자리(고정 위치 기준 영역의 맨 위 가운데)에 있는 요소도 적는다. 창이 열리고 닫혀 그 요소가 바뀔 때도 한 줄을 적는다.
// ── BEGIN VIEWPORT_DIAG ── (tests/unit/tabbar.test.js 가 슬라이스해 검증)
/**
 * @typedef {{ t: number, ev: string, inner: number, client: number, vvH: number, vvTop: number, scale: number,
 *   fixedTop: number, fixedH: number, shift: number, bottom: number, hidden: boolean, scrollY: number,
 *   safeTop: number, top: string }} DiagEntry
 */
const DIAG_LOG_MAX = 60;
const DIAG_LOG_HEAD = 10;
/**
 * How far below the top edge of the fixed-position area WebKit looks for the element whose background it paints under
 * the status bar (PageColorSampler::fixedContainerSampleRectMargin). It looks at the middle of that edge.
 */
const DIAG_TOP_INSET = 4;
/**
 * The numbers whose change is worth a line, and whether the page was hidden (a reload in the background starts hidden and
 * says nothing else). Scrolling alone changes only `scrollY`, unless it changes the element at the top too.
 * @param {DiagEntry} e
 */
function diagSignature(e) {
  return [e.inner, e.client, e.vvH, e.vvTop, e.scale, e.fixedTop, e.fixedH, e.shift, e.bottom, e.hidden, e.safeTop, e.top].join(",");
}
/**
 * A short name for an element in the log: its tag, id and first class (`div#sticky-group`, `div.drop-backing`).
 * @param {string} tagName @param {string} id @param {string} classes  the `class` attribute
 */
function diagName(tagName, id, classes) {
  const first = classes.trim().split(/\s+/)[0];
  return tagName.toLowerCase() + (id ? `#${id}` : "") + (first ? `.${first}` : "");
}
/**
 * What the log says is at the top: the nearest fixed or sticky element at or above the element hit there — the kind of
 * element WebKit takes the status bar's colour from — or `none(<the element hit>)` when there is none, `none` when
 * nothing was hit (the point is off the page).
 * @param {string | null} pinned  name of that fixed or sticky element
 * @param {string | null} hit  name of the element hit
 */
function diagTop(pinned, hit) {
  if (pinned) return pinned;
  return hit ? `none(${hit})` : "none";
}
/**
 * Append `entry` unless its numbers repeat the last line's. Past `max` lines, drop the oldest after the first `head` (the
 * moments right after load, when an update's reload has gone wrong) so the latest ones stay too.
 * @param {DiagEntry[]} log
 * @param {DiagEntry} entry
 */
function pushDiag(log, entry, max = DIAG_LOG_MAX, head = DIAG_LOG_HEAD) {
  const last = log[log.length - 1];
  if (last && diagSignature(last) === diagSignature(entry)) return log;
  log.push(entry);
  if (log.length > max) log.splice(head, log.length - max);
  return log;
}
/** @param {DiagEntry} e */
function diagLine(e) {
  const zoom = e.scale === 1 ? "" : ` ×${e.scale}`;
  return `${e.t}ms ${e.ev}${e.hidden ? " (hidden)" : ""}: inner ${e.inner} client ${e.client} vv ${e.vvH}@${e.vvTop}${zoom}`
    + ` fixed ${e.fixedTop}+${e.fixedH} shift ${e.shift} bottom ${e.bottom} y ${e.scrollY} safe ${e.safeTop} top ${e.top}`;
}
// ── END VIEWPORT_DIAG ──

// 화면 진단 기록. 탭 바와 오디오 바가 제자리를 벗어난 일(known-issues §93)과 상태 표시줄 자리가 흐려진 일(§126)을 보려고 dev에만
// 넣었고, 운영에서도 쓰도록 설정 「디버그 모드」를 켠 동안에만 잰다(ADR-077 §3). 스크롤할 때마다 화면을 재므로 끈 동안에는 재지 않는다.
// 기록은 메모리에만 두고, 끄면 버린다. 설정의 「보내기」가 진단 정보에 담는다(ADR-077 §4).
{
  let diagOn = window.appStorage?.loadDebug?.() ?? false;
  // The status-bar height (env(safe-area-inset-top)) read off a box of its own on every line: a zero-width box at the left
  // edge, out of the way of the point read at the top. Made at the first sample, so a page that never measures has none.
  /** @type {HTMLDivElement | null} */
  let safeProbe = null;
  const probe = () => {
    if (safeProbe) return safeProbe;
    safeProbe = document.createElement("div");
    safeProbe.setAttribute("aria-hidden", "true");
    safeProbe.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top)";
    document.body.appendChild(safeProbe);
    return safeProbe;
  };
  /** @param {number} n */
  const r1 = (n) => Math.round(n * 10) / 10;
  /** @param {Element} el */
  const nameOf = (el) => diagName(el.tagName, el.id, el.getAttribute("class") ?? "");
  /** The nearest fixed or sticky element at or above `el`. @param {Element | null} el */
  const pinnedOf = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const { position } = getComputedStyle(n);
      if (position === "fixed" || position === "sticky") return n;
    }
    return null;
  };
  /** The point WebKit reads at the top (DIAG_TOP_INSET), in the page's coordinates. @param {DOMRect} fixedBox */
  const topPoint = (fixedBox) => ({ x: r1(document.documentElement.clientWidth / 2), y: r1(fixedBox.top + DIAG_TOP_INSET) });
  /**
   * The log's `top`. `elementFromPoint` passes over what lets touches through (`pointer-events: none`: the launch screen,
   * the drop-down panel's backing) where WebKit does not; the report lists those too (`pinnedAt`).
   * @param {DOMRect} fixedBox
   */
  const topAt = (fixedBox) => {
    const { x, y } = topPoint(fixedBox);
    const hit = document.elementFromPoint(x, y);
    const pinned = pinnedOf(hit);
    return diagTop(pinned && nameOf(pinned), hit && nameOf(hit));
  };
  /** @param {string} ev @returns {DiagEntry} */
  const sample = (ev) => {
    const vv = window.visualViewport;
    const box = fixedBox();
    return {
      t: Math.round(performance.now()), ev,
      inner: window.innerHeight, client: document.documentElement.clientHeight,
      vvH: vv ? r1(vv.height) : -1, vvTop: vv ? r1(vv.offsetTop) : -1, scale: vv ? Math.round(vv.scale * 100) / 100 : 1,
      fixedTop: r1(box.top), fixedH: r1(box.height), shift: barShift(), bottom: bottomBarShift(),
      hidden: document.visibilityState === "hidden", scrollY: Math.round(window.scrollY),
      safeTop: r1(parseFloat(getComputedStyle(probe()).paddingTop) || 0), top: topAt(box),
    };
  };
  /** @type {DiagEntry[]} */
  const diagLog = [];
  if (diagOn) pushDiag(diagLog, sample("start"));
  // Sampled in an animation frame requested after the shift's own (bars.js `scheduleViewportShift`: bars.js runs first, so its
  // listeners come first), so `shift` and `bottom` are the applied ones.
  // Events that arrive before the frame runs share its line, named together: frames stop while the page is hidden, so
  // "hidden" and "visible" (the return from the background) land in one frame and neither name may be lost.
  let diagFrame = 0;
  /** @type {string[]} */
  let diagEvents = [];
  /** @param {string} ev */
  const record = (ev) => {
    if (!diagOn) return;
    if (!diagEvents.includes(ev)) diagEvents.push(ev);
    if (diagFrame) return;
    diagFrame = requestAnimationFrame(() => {
      diagFrame = 0;
      const evs = diagEvents.join("+");
      diagEvents = [];
      pushDiag(diagLog, sample(evs));
    });
  };
  window.visualViewport?.addEventListener("resize", () => record("vv-resize"), { passive: true });
  window.visualViewport?.addEventListener("scroll", () => record("vv-scroll"), { passive: true });
  for (const ev of ["resize", "scroll", "orientationchange", "pageshow", "load"]) {
    window.addEventListener(ev, () => record(ev), { passive: true });
  }
  document.addEventListener("visibilitychange", () => record(document.visibilityState));
  document.addEventListener("focusin", () => record("focusin"));
  document.addEventListener("focusout", () => record("focusout"));
  for (const ms of [1000, 3000]) setTimeout(() => record(`${ms / 1000}s`), ms);
  // Overlays open and close by their `hidden` attribute, and the launch screen and the drop-down panel's backing come and
  // go as children of <body>. Either can change the element at the top without any viewport event. A line is written
  // only when a number or the element at the top changes (pushDiag).
  const onDom = () => record("dom");
  const hiddenWatch = new MutationObserver(onDom);
  const childWatch = new MutationObserver(onDom);
  const watchDom = () => {
    hiddenWatch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
    childWatch.observe(document.body, { childList: true });
  };
  if (diagOn) watchDom();
  // 상태 표시줄 자리의 색이 될 수 있는 값(이슈 #1024). 보고서는 설정 화면에서 만들므로, 홈을 마지막으로 그린 때의 값을 따로 남긴다.
  /** @returns {Record<string, unknown>} */
  const statusColors = () => {
    const root = document.documentElement;
    const group = document.getElementById("sticky-group");
    return {
      themeColor: [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute("content")),
      htmlBackground: getComputedStyle(root).backgroundColor,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
      stickyGroupHeight: group ? r1(group.getBoundingClientRect().height) : null,
      stickyGroupBackground: group ? getComputedStyle(group).backgroundColor : null,
      safeTop: r1(parseFloat(getComputedStyle(probe()).paddingTop) || 0),
      top: topAt(fixedBox()),
    };
  };
  /** The values the last time the home was shown (`home-view` added), measured in the frame after. @type {Record<string, unknown> | null} */
  let lastHome = null;
  const noteHome = () => {
    if (!diagOn || !document.documentElement.classList.contains("home-view")) return;
    requestAnimationFrame(() => {
      if (document.documentElement.classList.contains("home-view")) lastHome = { at: Math.round(performance.now()), ...statusColors() };
    });
  };
  // Also on `launch-done`: the launch screen leaving changes the html background and the top element.
  new MutationObserver(noteHome).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  noteHome();
  // 「디버그 모드」 on starts the log from that moment; off stops measuring and drops what was kept (ADR-077 §3).
  /** @param {boolean} on */
  const follow = (on) => {
    if (on === diagOn) return;
    diagOn = on;
    diagLog.length = 0;
    cancelAnimationFrame(diagFrame);
    diagFrame = 0;
    diagEvents = [];
    lastHome = null;
    if (on) {
      pushDiag(diagLog, sample("on"));
      watchDom();
    } else {
      hiddenWatch.disconnect();
      childWatch.disconnect();
    }
  };
  window.appStorage?.watchDebug?.(follow);
  // A page restored from the back-forward cache heard no storage event while it was there (audio-engine.js does the same).
  window.addEventListener("pageshow", (e) => { if (e.persisted) follow(window.appStorage?.loadDebug?.() ?? false); });

  /** @param {string} height a CSS length */
  const lengthOf = (height) => {
    const box = document.createElement("div");
    box.style.cssText = `position:absolute;top:0;left:0;width:0;visibility:hidden;height:${height}`;
    document.body.appendChild(box);
    const h = r1(box.getBoundingClientRect().height);
    box.remove();
    return h;
  };
  const safeArea = () => {
    const box = document.createElement("div");
    box.style.cssText = "position:absolute;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right)"
      + " env(safe-area-inset-bottom) env(safe-area-inset-left)";
    document.body.appendChild(box);
    const cs = getComputedStyle(box);
    const inset = { top: parseFloat(cs.paddingTop), right: parseFloat(cs.paddingRight), bottom: parseFloat(cs.paddingBottom), left: parseFloat(cs.paddingLeft) };
    box.remove();
    return inset;
  };
  /** @param {string} selector */
  const barOf = (selector) => {
    const bar = document.querySelector(selector);
    if (!(bar instanceof HTMLElement) || bar.hidden) return null;
    const box = bar.getBoundingClientRect();
    const cs = getComputedStyle(bar);
    return { top: r1(box.top), bottom: r1(box.bottom), height: r1(box.height), display: cs.display, position: cs.position, cssBottom: cs.bottom, translate: cs.translate };
  };
  /**
   * Every fixed or sticky element whose box holds the point, in document order, those that let touches through included:
   * the candidates WebKit chooses from when it looks for the status bar's colour. Read only when the report is made — it
   * goes over the whole page.
   * @param {{ x: number, y: number }} point
   */
  const pinnedAt = ({ x, y }) => {
    /** @type {Record<string, string | number>[]} */
    const out = [];
    for (const el of document.body.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed" && cs.position !== "sticky") continue;
      const b = el.getBoundingClientRect();
      if (x < b.left || x >= b.right || y < b.top || y >= b.bottom) continue;
      out.push({
        el: nameOf(el), position: cs.position, z: cs.zIndex, events: cs.pointerEvents, opacity: cs.opacity,
        visibility: cs.visibility, background: cs.backgroundColor, top: r1(b.top), height: r1(b.height), width: r1(b.width),
      });
    }
    return out;
  };

  W.viewportDiag = {
    /** The numbers now and the log since the app was opened or 「디버그 모드」 turned on, as text for the report. */
    report() {
      if (diagOn) pushDiag(diagLog, sample("report"));
      const root = document.documentElement;
      const vv = window.visualViewport;
      const nav = /** @type {PerformanceNavigationTiming | undefined} */ (performance.getEntriesByType("navigation")[0]);
      const fixed = fixedBox();
      const point = topPoint(fixed);
      const now = {
        at: new Date().toISOString(),
        path: location.pathname,
        ua: navigator.userAgent,
        standalone: /** @type {any} */ (navigator).standalone ?? null,
        displayMode: root.dataset.displayMode ?? null,
        displayModeQuery: matchMedia("(display-mode: standalone)").matches,
        navigation: nav?.type ?? null,
        sinceLoad: Math.round(performance.now()),
        screen: `${screen.width}x${screen.height}`,
        dpr: window.devicePixelRatio,
        orientation: screen.orientation?.type ?? null,
        inner: `${window.innerWidth}x${window.innerHeight}`,
        client: `${root.clientWidth}x${root.clientHeight}`,
        visualViewport: vv ? { width: r1(vv.width), height: r1(vv.height), offsetTop: r1(vv.offsetTop), pageTop: r1(vv.pageTop), scale: vv.scale } : null,
        scrollY: Math.round(window.scrollY),
        scrollHeight: document.scrollingElement?.scrollHeight ?? null,
        // dev에서 흐린 방식으로 열려 한 번 다시 불러왔으면 그 기록(ADR-087). 다시 불러오기 전의 값이다. 지금의 안전 영역과 견준다.
        statusBarReload: window.appBars?.statusBarReloadNote?.() ?? null,
        units: { vh: lengthOf("100vh"), svh: lengthOf("100svh"), lvh: lengthOf("100lvh"), dvh: lengthOf("100dvh") },
        safeArea: safeArea(),
        fixed: { top: r1(fixed.top), height: r1(fixed.height) },
        vvShifted: root.classList.contains("vv-shifted"),
        vvShift: root.style.getPropertyValue("--vv-shift") || null,
        vvBottomShift: root.style.getPropertyValue("--vv-bottom-shift") || null,
        tabDock: barOf("#tab-dock"),
        stickyGroup: barOf("#sticky-group"),
        audioBar: barOf("#audio-bar"),
        // 상태 표시줄 자리의 색이 될 수 있는 값(이슈 #1024): 지금과, 홈을 마지막으로 그린 때(`lastHome`, 디버그 모드를 켠 동안만)
        homeView: root.classList.contains("home-view"),
        statusColors: statusColors(),
        lastHome,
        // 상태 표시줄 자리의 색을 찾는 자리(known-issues §126): 그 자리의 요소들과, 그 자리를 덮는 고정 요소 전부
        topSample: {
          ...point,
          top: topAt(fixed),
          hits: document.elementsFromPoint(point.x, point.y).slice(0, 6).map(nameOf),
          pinned: pinnedAt(point),
        },
      };
      const { label } = window.appHelpers.versionFooter(W.appVersion, W.appBuild, location.hostname);
      return `화면 진단 ${label}\n${JSON.stringify(now, null, 1)}\n변화 기록(앱을 연 때나 디버그 모드를 켠 때부터):\n${diagLog.map(diagLine).join("\n")}\n`;
    },
  };
}

// route() (views) calls this on each navigation (facade, see cycle note).
W.syncTabBarActive = syncTabBarActive;
// The tab bar's home tab, for search.js's focus fallback (`focusFunnelOrHome`): the tab bar is the one place that knows
// its markup. A facade, not an import: tabbar.js loads after search.js, and an import would run it before search.js
// (and before the modules it reads when its listeners fire). Callers read it when they focus, never at load (pitfalls §16).
W.tabBarHome = () => $home;
export {};
