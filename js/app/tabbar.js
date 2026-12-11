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

/** @type {Window & typeof globalThis & Record<string, any>} */
const W = /** @type {any} */ (window);
const { isModifiedClick } = window.appHelpers;
const { bottomBarsTop } = window.appBars;

let collapsed = false; // ADR-030 P3: 스크롤 축소(탭 바 홈 원형) 상태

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

// ADR-030 P4: 스크롤 축소 상태에서 홈 탭 = 홈 이동이 아니라 "펼치기" — 탭바 복원 +
// 오디오 미니를 원래 floating 위치로 되돌린다(읽던 위치 유지). preventDefault 로
// 전역 <a> 인터셉터(defaultPrevented 면 네비 안 함)를 막는다. 펼친 뒤 다시 아래로
// 스크롤하면 정상적으로 재축소. 축소 상태가 아니면 평소대로 홈으로 이동.
$home?.addEventListener("click", (e) => {
  // 수정 키 클릭(새 탭 · 새 창)은 이 화면에서 펼치지도 옮기지도 않는다 — 전역 <a> 인터셉터와 같은 조건(helpers.js).
  if (isModifiedClick(e)) return;
  if (collapsed) {
    e.preventDefault();
    applyCollapsed(false);
    return;
  }
  enterHomeTab(e);
});
// 데스크톱 상단 바의 「성서」 탭(#header-home, ADR-043 §3)도 같은 곳으로 간다. 탭 바가 없어 펼칠 것은 없다.
document.getElementById("header-home")?.addEventListener("click", (e) => {
  if (isModifiedClick(e)) return;
  enterHomeTab(e);
});

/**
 * 홈 탭과 데스크톱 「성서」 탭이 가는 곳. 가로챌 일이 없으면 그대로 두어 전역 <a> 인터셉터가 href="/"로 간다.
 * @param {Event} e
 */
function enterHomeTab(e) {
  // ADR-031: 다른 탭(북마크·설정·검색)에서 홈으로 올 땐 마지막 읽던 위치로 복원.
  // 복원 대상이 루트뿐이면(아직 읽은 적 없음) 가로채지 않고 기본 href 진행.
  const th = W.tabHistory;
  if (th && th.tabOf(th.fullPath()) !== "home") {
    const dest = th.lastPath("home");
    if (dest && dest !== "/") {
      e.preventDefault();
      th.requestRestore(); // 탭 전환(POP 의미론) → 읽던 스크롤 복원
      W.navigate(dest);
    }
    return;
  }
  // ADR-031 개정: 이미 홈 스택이면 성서 목록으로 — iOS pop-to-root. 읽던 화면(장·
  // 머리말·장 목록)에서 눌렀다면 그 책의 구분 탭으로 가서 읽던 책 카드에 포커스를
  // 맞춘다(키보드/스크린 리더 사용자가 맥락에
  // 착지). 구분 탭이 없는 책(전례시편 · 송가)은 성서 목록 첫 화면으로(views.js bookListPath).
  // 목록·구분 화면(bookId 없음)에선 기본 href="/" 로 진행해 최상단.
  const p = W.parsePath?.();
  const bookId = p && "bookId" in p ? p.bookId : null;
  const book = bookId && W.getBooksCache?.()?.find((b) => b.id === bookId);
  if (book) {
    e.preventDefault();
    W.setPendingBookFocus?.(book.id);
    W.navigate(W.bookListPath(book));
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

// ADR-031: 북마크·설정 탭은 정적 href 로 충분하지만(단일 라우트), 다른 탭에서 전환해
// 들어올 땐 스크롤 복원을 요청한다. 같은 탭 재탭(=pop-to-root)이면 요청하지 않아 최상단.
// preventDefault 안 함 — 전역 <a> 인터셉터가 href 로 navigate, requestRestore 는 플래그만.
// 수정 키 클릭은 인터셉터가 가로채지 않아(새 탭) 이 화면은 그대로다 — 요청하지 않는다.
/** @param {Event} e @param {"bookmarks"|"settings"} targetTab */
function restoreOnTabSwitch(e, targetTab) {
  if (isModifiedClick(e)) return;
  const th = W.tabHistory;
  if (th && th.tabOf(th.fullPath()) !== targetTab) th.requestRestore();
}
document
  .querySelector('#tab-bar [data-tab="bookmarks"]')
  ?.addEventListener("click", (e) => restoreOnTabSwitch(e, "bookmarks"));
document
  .querySelector('#tab-bar [data-tab="settings"]')
  ?.addEventListener("click", (e) => restoreOnTabSwitch(e, "settings"));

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
 * 데스크톱 상단 바의 목적지 탭에 지금 있는 곳을 표시한다(ADR-043 §3). 캘린더와 전례독서는 「캘린더」, 그 밖의 화면은 「성서」다.
 * 검색 결과, 그리고 데스크톱에서 성서 목록 위에 패널이나 팝오버로 여는 /bookmarks 와 /settings 도 「성서」다.
 * @param {string} active  syncTabBarActive 가 정한 탭 바의 탭
 */
function syncHeaderNav(active) {
  const current = active === "calendar" ? "calendar" : "home";
  for (const a of document.querySelectorAll("#header-nav [data-nav]")) {
    if (a.getAttribute("data-nav") === current) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}
// ── END HEADER_NAV ──

function syncTabBarActive() {
  if (!$tabBar) return;
  const seg = location.pathname.replace(/^\//, "").split("/")[0];
  const active = seg === "search" ? "search"
    : seg === "bookmarks" ? "bookmarks"
    : seg === "settings" ? "settings"
    : seg === "calendar" || seg === "lectionary" ? "calendar"
    : "home";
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
  if (!(activeEl instanceof HTMLElement)) {
    ind.classList.remove("is-shown");
    _prevTabIndic = null; // 다음 표시는 스냅(검색 등에서 돌아올 때 stale 위치서 미끄러짐 방지)
    return;
  }
  const apply = () => {
    if (!tabIndicatorStyled(ind)) return;   // CSS 전의 배치로 위치를 정하지 않는다. `load` 이벤트에서 다시 정한다.
    const left = activeEl.offsetLeft + (activeEl.offsetWidth - ind.offsetWidth) / 2;
    const slide = _prevTabIndic !== null && _prevTabIndic !== active && !(_tabIndicMQL && _tabIndicMQL.matches);
    if (slide) {
      ind.style.transform = `translate(${left}px, -50%)`;
    } else {
      // 스냅: transition 잠시 끄고 위치 → reflow 커밋 → 복원(미끄러짐 없이 fade-in).
      const prev = ind.style.transition;
      ind.style.transition = "none";
      ind.style.transform = `translate(${left}px, -50%)`;
      void ind.offsetWidth;
      ind.style.transition = prev;
    }
    ind.classList.add("is-shown");
    _prevTabIndic = active;
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(apply);
  else apply();
}

// space-between 슬롯 위치는 폭 의존 → 리사이즈/회전 시 재배치(스냅, 디바운스).
// 라우트 변경이 아니므로 syncTabBarActive 가 호출되지 않는다.
if (typeof window !== "undefined" && window.addEventListener) {
  /** @type {ReturnType<typeof setTimeout> | null} */
  let _tabIndicTimer = null;
  const reposition = () => {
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

// ── 상단 바와 하단 막대를 보이는 화면에 붙잡기(known-issues §88) ──
// iOS 26의 Safari와 홈 화면 앱은 이따금 보이는 영역(visual viewport)만 스크롤하고, 고정 위치와 고정되는 상단 바가 기준으로 삼는
// 영역(layout viewport)은 그대로 둔다. 그러면 상단 바와 탭 바가 본문과 함께 올라가고 화면 아래가 빈다(사용자 보고 2026-11-30,
// 성서 목록을 끝까지 내린 아이폰 화면에서 142pt). 키보드를 띄웠다 내린 뒤에 생긴다는 보고가 많다(WebKit 297779, Apple 포럼 800125).
// 그 차이(visualViewport.offsetTop)만큼 상단 바의 고정 자리(top)를 내리고 하단 막대를 옮겨(translate) 화면에 붙잡는다. 어긋나지
// 않은 동안은 아무것도 하지 않는다.
// 아이폰 홈 화면 앱은 기준 영역이 보이는 화면보다 상태 표시줄 높이만큼 긴 상태로 열리기도 한다(known-issues §93, 2026-12-03에 받은
// 화면 진단: innerHeight 812, 고정 위치의 기준 영역과 100vh 874). 그동안 화면 아래의 막대는 그 차이(62pt)만큼 화면 밖에 놓이고,
// 보이는 영역은 그 차이 안에서 오르내린다. 그래서 하단 막대는 내려간 길이에서 그 차이를 뺀 만큼 옮긴다(`bottomShift`).
// ── BEGIN VIEWPORT ── (tests/unit/tabbar.test.js 가 슬라이스해 검증)
const NO_KEYBOARD_INPUTS = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image", "hidden"]);
/**
 * Whether focus on `el` brings up the keyboard (or the select picker), during which iOS rightly scrolls the visual viewport
 * inside the layout viewport to keep the field in view.
 * @param {{ tagName: string, type?: string, isContentEditable?: boolean } | null | undefined} el
 */
function isTextEntry(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName === "INPUT") return !NO_KEYBOARD_INPUTS.has(String(el.type || "text").toLowerCase());
  return false;
}
/**
 * How far (px) the visible page sits below the layout viewport that fixed and sticky boxes are laid out against, when that is
 * the bug and not pinch zoom or the keyboard: the bars are moved down by this much.
 * @param {{ offsetTop: number, scale: number } | null | undefined} vv  window.visualViewport
 * @param {boolean} editing  a field that brings up the keyboard has focus (or just lost it)
 * @returns {number}
 */
function viewportShift(vv, editing) {
  if (!vv || editing) return 0;
  // Pinch zoom pans the visual viewport over a still layout viewport by design.
  if (Math.abs(vv.scale - 1) > 0.01) return 0;
  return vv.offsetTop >= 1 ? vv.offsetTop : 0;
}
/**
 * How much taller (px) the rectangle that fixed boxes are laid out against is than the window, when that is the iOS home
 * screen app state below and the bars at the bottom sit this far under the visible page. 0 everywhere else: the state was
 * measured only there, and a browser's own bars or a keyboard may open the same gap for other reasons.
 * @param {{ scale: number } | null | undefined} vv  window.visualViewport
 * @param {number} fixedHeight  height of a `position: fixed; top: 0; bottom: 0` box
 * @param {number} innerHeight  window.innerHeight
 * @param {boolean} standalone  the iOS home screen app (`navigator.standalone`)
 * @param {boolean} editing  a field that brings up the keyboard has focus (or just lost it)
 * @returns {number}
 */
function layoutSurplus(vv, fixedHeight, innerHeight, standalone, editing) {
  if (!standalone || editing) return 0;
  // iOS reports the zoomed (smaller) height as innerHeight during pinch zoom.
  if (vv && Math.abs(vv.scale - 1) > 0.01) return 0;
  if (!(fixedHeight > 0) || !(innerHeight > 0)) return 0;
  const surplus = fixedHeight - innerHeight;
  // The surplus is the status bar, which is under 100px (pre-fetch.js `launchShift`); anything else is not this state.
  return surplus >= 1 && surplus < 100 ? surplus : 0;
}
/**
 * How far (px) the bars at the bottom move to sit at the bottom of the visible page: down with the top bar (`shift`), and up
 * by the surplus. Negative moves them up.
 * @param {number} shift  viewportShift()
 * @param {number} surplus  layoutSurplus()
 * @returns {number}
 */
function bottomShift(shift, surplus) {
  return shift - surplus;
}
// ── END VIEWPORT ──

// The keyboard takes a moment to slide away after the field loses focus, and iOS scrolls the visual viewport back meanwhile.
// That offset is real, so wait for it to settle before reading any leftover offset as the bug.
const KEYBOARD_SETTLE_MS = 600;
let _keyboardSettleUntil = 0;
let _viewportFrame = 0;
let _viewportShift = 0;
let _bottomShift = 0;
// Laid out against the same rectangle as the position: fixed bars (top: 0; bottom: 0), so its box is that rectangle.
const _fixedProbe = document.createElement("div");
_fixedProbe.setAttribute("aria-hidden", "true");
_fixedProbe.style.cssText = "position:fixed;top:0;bottom:0;left:0;width:0;visibility:hidden;pointer-events:none";
document.body.appendChild(_fixedProbe);
function applyViewportShift() {
  _viewportFrame = 0;
  const editing = isTextEntry(/** @type {HTMLElement | null} */ (document.activeElement))
    || performance.now() < _keyboardSettleUntil;
  const vv = window.visualViewport;
  const shift = viewportShift(vv, editing);
  const standalone = /** @type {Navigator & { standalone?: boolean }} */ (navigator).standalone === true;
  const surplus = layoutSurplus(vv, _fixedProbe.getBoundingClientRect().height, window.innerHeight, standalone, editing);
  const bottom = bottomShift(shift, surplus);
  if (shift === _viewportShift && bottom === _bottomShift) return;
  _viewportShift = shift;
  _bottomShift = bottom;
  const root = document.documentElement;
  const on = shift !== 0 || bottom !== 0;
  // Both are set while either is: the rules under html.vv-shifted read both, and bars.js `barShift` reads --vv-shift.
  if (on) {
    root.style.setProperty("--vv-shift", `${shift}px`);
    root.style.setProperty("--vv-bottom-shift", `${bottom}px`);
  } else {
    root.style.removeProperty("--vv-shift");
    root.style.removeProperty("--vv-bottom-shift");
  }
  root.classList.toggle("vv-shifted", on);
}
// A rAF requested from a scroll event runs in the same frame (scroll steps come before animation frame callbacks).
function scheduleViewportShift() {
  if (!_viewportFrame) _viewportFrame = requestAnimationFrame(applyViewportShift);
}
if (window.visualViewport) {
  window.visualViewport.addEventListener("scroll", scheduleViewportShift, { passive: true });
  window.visualViewport.addEventListener("resize", scheduleViewportShift, { passive: true });
  window.addEventListener("scroll", scheduleViewportShift, { passive: true });
  window.addEventListener("resize", scheduleViewportShift, { passive: true });
  document.addEventListener("focusin", scheduleViewportShift);
  document.addEventListener("focusout", (e) => {
    if (!isTextEntry(/** @type {HTMLElement | null} */ (e.target))) return;
    _keyboardSettleUntil = performance.now() + KEYBOARD_SETTLE_MS;
    setTimeout(scheduleViewportShift, KEYBOARD_SETTLE_MS);
  });
  scheduleViewportShift();
}

// ── 화면 진단 기록(known-issues §93, dev 호스트만) ──
// 아이폰 홈 화면 앱에서 업데이트 직후 탭 바가 상태 표시줄 높이만큼 아래로 밀렸다(사용자 보고 2026-12-02). 원인을 정하려면 그때의
// 기기 값이 필요해 진단 단추로 먼저 받기로 했다(사용자 결정 2026-12-02). 앱을 연 때부터 화면 높이, 보이는 영역, 고정 위치의
// 기준 영역, 붙잡은 길이가 바뀔 때마다 한 줄씩 적어 두고, 설정의 「화면 진단 정보 복사」(settings-ui.js)가 그때의 값과 함께 복사한다.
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

if (window.appHelpers.isDevHost(location.hostname)) {
  const probe = _fixedProbe;
  // The status-bar height (env(safe-area-inset-top)) read off a box of its own on every line: a zero-width box at the left
  // edge, out of the way of the point read at the top.
  const safeProbe = document.createElement("div");
  safeProbe.setAttribute("aria-hidden", "true");
  safeProbe.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top)";
  document.body.appendChild(safeProbe);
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
    const box = probe.getBoundingClientRect();
    return {
      t: Math.round(performance.now()), ev,
      inner: window.innerHeight, client: document.documentElement.clientHeight,
      vvH: vv ? r1(vv.height) : -1, vvTop: vv ? r1(vv.offsetTop) : -1, scale: vv ? Math.round(vv.scale * 100) / 100 : 1,
      fixedTop: r1(box.top), fixedH: r1(box.height), shift: _viewportShift, bottom: _bottomShift,
      hidden: document.visibilityState === "hidden", scrollY: Math.round(window.scrollY),
      safeTop: r1(parseFloat(getComputedStyle(safeProbe).paddingTop) || 0), top: topAt(box),
    };
  };
  /** @type {DiagEntry[]} */
  const diagLog = [];
  pushDiag(diagLog, sample("start"));
  // Sampled in an animation frame requested after the shift's own (scheduleViewportShift), so `shift` is the applied one.
  // Events that arrive before the frame runs share its line, named together: frames stop while the page is hidden, so
  // "hidden" and "visible" (the return from the background) land in one frame and neither name may be lost.
  let diagFrame = 0;
  /** @type {string[]} */
  let diagEvents = [];
  /** @param {string} ev */
  const record = (ev) => {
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
  new MutationObserver(onDom).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(onDom).observe(document.body, { childList: true });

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
    /** The numbers now and the log since the app was opened, as text to paste into a report. */
    report() {
      pushDiag(diagLog, sample("report"));
      const root = document.documentElement;
      const vv = window.visualViewport;
      const nav = /** @type {PerformanceNavigationTiming | undefined} */ (performance.getEntriesByType("navigation")[0]);
      const fixed = probe.getBoundingClientRect();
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
        units: { vh: lengthOf("100vh"), svh: lengthOf("100svh"), lvh: lengthOf("100lvh"), dvh: lengthOf("100dvh") },
        safeArea: safeArea(),
        fixed: { top: r1(fixed.top), height: r1(fixed.height) },
        vvShifted: root.classList.contains("vv-shifted"),
        vvShift: root.style.getPropertyValue("--vv-shift") || null,
        vvBottomShift: root.style.getPropertyValue("--vv-bottom-shift") || null,
        tabDock: barOf("#tab-dock"),
        stickyGroup: barOf("#sticky-group"),
        audioBar: barOf("#audio-bar"),
        // 상태 표시줄 자리의 색을 찾는 자리(known-issues §126): 그 자리의 요소들과, 그 자리를 덮는 고정 요소 전부
        topSample: {
          ...point,
          top: topAt(fixed),
          hits: document.elementsFromPoint(point.x, point.y).slice(0, 6).map(nameOf),
          pinned: pinnedAt(point),
        },
      };
      const { label } = window.appHelpers.versionFooter(W.appVersion, W.appBuild, location.hostname);
      return `화면 진단 ${label}\n${JSON.stringify(now, null, 1)}\n변화 기록(앱을 연 때부터):\n${diagLog.map(diagLine).join("\n")}\n`;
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
