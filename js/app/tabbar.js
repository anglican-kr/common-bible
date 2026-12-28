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
  if (location.pathname !== "/") {
    // 전역 <a> 인터셉터가 href="/"로 간다. 홈 탭 안의 화면(설정, 프로필, 통계)이면 고른 탭을 다시 누른 것이다(이슈 #1206)
    if (W.tabHistory?.tabOf(location.pathname) === "home") repressTab("home");
    return;
  }
  e.preventDefault();
  repressTab("home");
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
    applyCollapsed(false, true);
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
 * 성서 탭이 가는 곳(ADR-090 §3, ADR-031 §2를 대체했다). 가로챌 일이 없으면 그대로 두어 전역 <a> 인터셉터가 그 탭의 href(성서 목록 `/bible`)로 간다.
 * @param {Event} e
 */
function enterBibleTab(e) {
  // 다른 탭에서 오면 마지막으로 본 성서 화면과 그 스크롤로. 본 성서 화면이 없으면 기본 href 진행(성서 목록 `/bible`).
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
  // 이미 성서 탭이면 성서 목록으로 — iOS pop-to-root. 읽던 화면(장 · 머리말 · 장 목록)에서 눌렀다면 그 책의 구분 탭(큰 화면은 `/bible`)으로 가서 읽던 책
  // 카드에 포커스를 맞춘다(키보드/스크린 리더 사용자가 맥락에 착지). 전례시편과 송가는 「성시」 탭이다
  // (views.js bookListPath). 목록 화면(bookId 없음)에선 기본 href 로 진행한다.
  const p = W.parsePath?.();
  const bookId = p && "bookId" in p ? p.bookId : null;
  const book = bookId && W.getBooksCache?.()?.find((b) => b.id === bookId);
  if (book) {
    e.preventDefault();
    repressTab("bible");
    W.setPendingBookFocus?.(book.id);
    W.navigate(W.bookListPath(book));
  } else if (p?.view === "division") {
    // 성서 목록에서 누르면 그 구분의 맨 위로 — 다른 구분으로 옮기지 않는다
    e.preventDefault();
    repressTab("bible");
    window.scrollTo({ top: 0, behavior: "smooth" });
  } else {
    // 그 밖의 성서 화면(북마크 목록의 주소 등)은 기본 href(성서 목록 `/bible`)로 간다
    repressTab("bible");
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
  // 캘린더 탭 안에서 다시 누름(이슈 #1206)
  else repressTab("calendar");
  // 이미 그 주소면 다시 그리기만 한다 — 같은 주소가 방문 기록에 쌓이면 뒤로 가기가 같은 화면을 되풀이한다(routing.js의 링크 처리와 같다).
  if (dest === here) W.route?.();
  else W.navigate(dest);
}
document.querySelector('#tab-bar [data-tab="calendar"]')?.addEventListener("click", enterCalendarTab);
document.getElementById("header-calendar")?.addEventListener("click", enterCalendarTab);

// ── 스크롤 축소 적용 ──
/**
 * @param {boolean} v
 * @param {boolean} [wobble] 펼칠 때 다 펼친 뒤 탭 바의 오른쪽 끝과 고른 탭이 출렁인다(접힌 원형을 누르거나 맨 위로 스크롤해 펼칠 때, 이슈 #1308).
 *   화면을 옮겨 펼칠 때(`resetTabCollapse`)는 출렁이지 않는다
 */
function applyCollapsed(v, wobble = false) {
  if (v === collapsed) return;
  collapsed = v;
  $dock?.classList.toggle("collapsed", collapsed);
  // body 클래스 — 오디오 바(별도 요소)가 축소 시 dock 행으로 들어오는 CSS 트리거.
  document.body.classList.toggle("tabbar-collapsed", collapsed);
  holdIndicatorWhileUnfolding(wobble);
  // 축소 진입·해제로 .tab-item 폭이 바뀌면 슬라이딩 인디케이터 위치가 달라진다.
  // 라우트 변경이 없어 syncTabBarActive 가 호출되지 않고, reduced-motion 에선 max-width
  // transitionend 도 안 떠(트랜지션 없음) 인디케이터가 stale 위치에 남는다 → 명시적
  // 재배치(축소 중엔 CSS 가 인디케이터를 숨기므로 해제 프레임의 재배치가 실효).
  W.syncTabIndicator?.();
}
let _unfoldRun = 0;   // 펼침마다 하나씩 늘린다. 다시 접히거나 또 펼친 뒤에 끝난 옛 전환이 표시를 내보이지 않게 한다
/**
 * 접힌 탭 바가 펼쳐지는 동안 고른 탭의 원을 숨긴다(이슈 #1308). 탭의 폭(`max-width`)이 늘어나는 동안에는 성서 탭이 아직 옮겨 가는 중이라,
 * 그때 원의 자리를 정하면 원이 홈 탭 쪽에 나타났다가 끝에서 성서 탭으로 튀었다. 그래서 `#tab-dock.unfolding`으로 숨겨 두고, 폭의 전환이
 * 모두 끝나면 제자리에 놓은 다음 프레임에 클래스를 빼서 CSS의 불투명도 전환(--duration-fast)으로 나타나게 한다. 전환이 없으면(움직임 줄이기,
 * 탭 바를 접지 않는 가로) 아무것도 하지 않는다. 접을 때도 부른다: 펼치던 중에 다시 접으면 숨김을 거둔다(접힌 동안은 CSS가 숨긴다).
 * @param {boolean} [wobble] 다 펼친 뒤 출렁인다(`wobbleUnfolded`)
 */
function holdIndicatorWhileUnfolding(wobble = false) {
  const run = ++_unfoldRun;
  $dock?.classList.remove("unfolding");
  // 출렁이던 탭 바의 폭을 그만둔다(곧 다시 접히면 폭의 움직임이 접힌 원형의 폭을 덮는다)
  stopBarWobble();
  if (collapsed || !$dock || !$tabBar) return;
  const widths = widthTransitions();
  if (!widths.length) return;
  $dock.classList.add("unfolding");
  const reveal = () => {
    if (run !== _unfoldRun) return;
    W.syncTabIndicator?.();   // 다 늘어난 슬롯에 원을 놓는다(positionTabIndicator는 다음 프레임에 놓는다)
    // 원을 놓는 프레임 콜백보다 뒤에 등록되므로 같은 프레임에, 놓은 뒤에 숨김을 푼다
    requestAnimationFrame(() => {
      if (run !== _unfoldRun) return;
      $dock.classList.remove("unfolding");
      if (wobble) wobbleUnfolded();
    });
  };
  // 전환이 끊기면(다시 접힘) finished는 거절된다. 그때는 위의 run 검사가 걸러 낸다. 하나만 끊기고 나머지가 아직 돌면 그것까지 기다린다
  /** @param {Animation[]} runs */
  const settle = (runs) => Promise.allSettled(runs.map((a) => a.finished)).then(() => {
    if (run !== _unfoldRun) return;
    const left = widthTransitions();
    if (left.length) settle(left); else reveal();
  });
  settle(widths);
}
/** @type {Animation | null} */
let _barWobble = null;
/** @type {Animation | null} */
let _audioWobble = null;
// 펼친 탭 바의 오른쪽 끝이 첫 마루에서 지나치는 길이(px, 세기 1). 고른 탭의 원이 옮겨 가 닿은 뒤 처음 지나치는 길이와 같다(moveIndicator)
const UNFOLD_OVERSHOOT = 7;
/**
 * 탭 바의 오른쪽 끝을 세 주기로 출렁인다(`settleFrames`). 왼쪽 끝은 그대로다. 접힌 탭 바를 다 펼친 뒤(`wobbleUnfolded`)에 쓴다. 검색을 오갈
 * 때는 `wobbleBarEnd`가 검색 원형의 출렁임과 반대쪽으로 움직인다. 탭 바의 폭은 배치 속성(`width`)으로 움직이고, 움직이는 동안 탭은 왼쪽에 붙여(`justify-content: flex-start`)
 * 늘어난 자리가 오른쪽에만 생긴다.
 * @param {number} duration @param {number} k 세기 @param {number} p 출렁이기 시작하는 때(전체에 대한 비율). 그 전에는 움직이지 않는다
 * @returns {{ anim: Animation, frames: LiquidFrame[], w: number } | null}
 */
function wobbleBar(duration, k, p) {
  if (!$tabBar || typeof $tabBar.animate !== "function") return null;
  stopBarWobble(true);   // 펼친 뒤의 오디오 바는 아직 출렁이고 있을 수 있다. 다시 펼치거나 접을 때는 `holdIndicatorWhileUnfolding`이 그만둔다
  const w = $tabBar.getBoundingClientRect().width;
  if (!(w > 0)) return null;
  const frames = settleFrames({ c1: w, w1: w, dir: 1, o: UNFOLD_OVERSHOOT * k, k, p, ax: 0, ay: 0 });
  if (p > 0) frames.unshift({ ...frames[0], offset: 0 });
  // 탭을 왼쪽에 붙이는 것은 인라인 스타일로도 둔다(Web Animations의 불연속 속성을 그리지 않는 엔진에서도 왼쪽 끝이 그대로이게)
  $tabBar.style.justifyContent = "flex-start";
  const anim = $tabBar.animate(frames.map(({ c, offset, easing }) => ({
    width: `${c}px`, justifyContent: "flex-start", offset, ...(easing ? { easing } : {}),
  })), { duration });
  _barWobble = anim;
  anim.finished.then(() => { if (_barWobble === anim) stopBarWobble(true); }, () => {});
  return { anim, frames, w };
}
/**
 * 접힌 탭 바를 다 펼친 뒤의 출렁임(이슈 #1308, 사용자 결정 2026-12-28). 왼쪽 끝은 그대로 두고 오른쪽 끝이 고른 탭의 원이 옮겨 가 닿은 뒤와 같은
 * 세 주기로(`settleFrames`, 같은 세기와 `--tab-liquid-wobble`) 오른쪽으로 지나쳤다 돌아오기를 되풀이하며 멈추고, 같은 시간선에 고른 탭을 다시
 * 누를 때의 움직임(원과 아이콘의 출렁임, `repressTab`)이 돈다. 원은 이때 나타난다(ADR-030 §5 「전환」). 오디오 바가 보이면 같은 시간선에 양 끝이
 * 바깥으로 출렁인다.
 */
function wobbleUnfolded() {
  if (_tabIndicMQL && _tabIndicMQL.matches) return;
  const { strength: k, wobble } = liquidParams();
  const bar = wobbleBar(wobble, k, 0);
  if (!bar) return;
  const { frames, w } = bar;
  // 오디오 바(보일 때): 미니 자리에서 양옆으로 넓어지며 돌아왔으므로, 넓어진 방향 그대로 왼쪽 끝은 왼쪽으로, 오른쪽 끝은 오른쪽으로 같은 키프레임과
  // 같은 길이로 지나쳤다 돌아온다(사용자 결정 2026-12-28). 양옆에 자리(`left`, `right`)가 정해진 고정 위치 막대라 음수 여백만큼 그쪽 끝이 늘어난다
  const audio = document.getElementById("audio-bar");
  if (audio && !audio.hidden && audio.offsetWidth > 0 && typeof audio.animate === "function") {
    _audioWobble = audio.animate(frames.map(({ c, offset, easing }) => ({
      marginLeft: `${w - c}px`, marginRight: `${w - c}px`, offset, ...(easing ? { easing } : {}),
    })), { duration: wobble });
  }
  if (_curTabActive !== "search") repressTab(_curTabActive, { fadeIn: true });
}
/**
 * 탭 바와 오디오 바의 출렁임을 그만두고 탭을 붙이던 인라인 스타일을 거둔다
 * @param {boolean} [keepAudio] 오디오 바의 출렁임은 끝까지 둔다(`settleBar`. 그 순간에 그만두면 오디오 바가 튄다)
 */
function stopBarWobble(keepAudio = false) {
  _barWobble?.cancel();
  _barWobble = null;
  _barEnd = false;
  if (!keepAudio) {
    _audioWobble?.cancel();
    _audioWobble = null;
  }
  $tabBar?.style.removeProperty("justify-content");
}
let _barEnd = false;   // `_barWobble`이 검색을 오갈 때의 탭 바의 오른쪽 끝의 움직임이다(펼친 뒤의 출렁임이 아니다, 이슈 #1317)
// 검색 원형이 부풀 때 탭 바의 오른쪽 끝은 왼쪽으로 들어가고, 줄어들 때 오른쪽으로 늘어난다(사용자 결정 2026-12-28). 검색 원형의 마루에 탭 바의 끝이
// 가는 쪽이다(-1은 왼쪽)
const BAR_END_DIR = -1;

/**
 * 배치의 폭(px). 누를 때의 눌림(`transform`)은 빼고, Web Animations가 폭을 그리는 동안은 그 순간의 값이다. 숨어 있으면(큰 화면) 0이다
 * @param {HTMLElement | null} el
 */
function layoutWidth(el) {
  if (!el || !(el.offsetWidth > 0)) return 0;
  return parseFloat(getComputedStyle(el).width) || el.offsetWidth;
}

/**
 * 탭 바의 폭의 움직임을 그만두고, 그 순간 쉬는 폭에서 떨어져 있던 거리(넓으면 +)를 돌려준다. 새 움직임이 그 폭에서 이어받는다(`barEndFrames`의 `x0`).
 * 그만둔 뒤에는 쉬는 폭이라 탭의 자리를 잴 수 있다.
 * @returns {number}
 */
function releaseBarEnd() {
  const now = _barWobble ? layoutWidth($tabBar) : 0;
  if (_barWobble) stopBarWobble(true);
  return now ? now - layoutWidth($tabBar) : 0;
}

/**
 * 검색을 오갈 때 탭 바의 오른쪽 끝을 검색 원형의 출렁임과 같은 시간선에 출렁인다(이슈 #1317, ADR-030 §1 「검색 원형과 탭 바의 오른쪽 끝」). 검색 원형의
 * 마루(부풂)에 들어가고 골에 늘어난다(`BAR_END_DIR`). 폭은 배치 속성이라 iOS Safari에서 오디오 바와 같은 프레임에 그려지고, 움직이는 동안 탭은 왼쪽에 붙인다.
 * @param {{ total: number, p: number, k: number, x0: number }} a
 * @returns {{ anim: Animation, frames: LiquidFrame[] } | null}
 */
function wobbleBarEnd({ total, p, k, x0 }) {
  const w = layoutWidth($tabBar);
  if (!$tabBar || !(w > 0) || typeof $tabBar.animate !== "function") return null;
  stopBarWobble(true);
  const frames = barEndFrames({ x0, dir: BAR_END_DIR, o: UNFOLD_OVERSHOOT * k, k, p });
  $tabBar.style.justifyContent = "flex-start";
  const anim = $tabBar.animate(frames.map(({ c, offset, easing }) => ({
    width: `${w + c}px`, justifyContent: "flex-start", offset, ...(easing ? { easing } : {}),
  })), { duration: total });
  _barWobble = anim;
  _barEnd = true;
  anim.finished.then(() => { if (_barWobble === anim) stopBarWobble(true); }, () => {});
  return { anim, frames };
}

/**
 * 탭 바의 폭이 아직 출렁이고 있으면(빠르게 이어 누름) 쉬는 폭으로 되돌려 원의 자리를 잴 수 있게 하고, 보이는 폭은 그 순간에서 짧게 제자리로
 * 돌아온다(`settleSearch`와 같은 길이와 곡선). 출렁이는 폭에서 재면 탭 바가 들어간 때 탭의 칸이 좁아져 원이 몇 px 어긋난 채 남는다.
 * @returns {() => void}  자리를 잰 뒤에 부르면 돌아오는 움직임을 시작한다
 */
function settleBar() {
  if (_barWobble?.playState !== "running" || !$tabBar) return () => {};
  const bar = $tabBar;
  const now = layoutWidth(bar);
  stopBarWobble(true);
  const rest = layoutWidth(bar);
  return () => {
    if (Math.abs(now - rest) < 0.5) return;
    bar.style.justifyContent = "flex-start";
    const anim = bar.animate([now, rest].map((v) => ({ width: `${v}px`, justifyContent: "flex-start" })),
      { duration: 180, easing: "cubic-bezier(0.33, 0, 0.3, 1)" });
    _barWobble = anim;
    _barEnd = true;   // 곧 검색을 누르면 새 움직임이 이 순간의 폭에서 이어받는다(wobbleSearch)
    anim.finished.then(() => { if (_barWobble === anim) stopBarWobble(true); }, () => {});
  };
}

/**
 * 탭 바의 폭을 움직이는 Web Animations를 잠깐 떼어 쉬는 폭에서 `fn`을 실행한다(재기만 하고 움직임은 그대로 이어 간다). 탭 바가 들어간 때 재면 탭의
 * 칸과 고른 탭의 활성 원이 좁아져 원의 자리와 크기가 어긋난다. 같은 동기 구간에서 다시 붙이므로 화면에는 그려지지 않는다.
 * @template T @param {() => T} fn @returns {T}
 */
function measureAtRest(fn) {
  const effect = _barWobble?.effect;
  const target = typeof KeyframeEffect !== "undefined" && effect instanceof KeyframeEffect ? effect.target : null;
  /** @param {Element | null} t */
  const set = (t) => { try { /** @type {KeyframeEffect} */ (effect).target = t; } catch { /* target을 바꿀 수 없는 엔진: 떼지 않고 잰다 */ } };
  if (target) set(null);
  try {
    return fn();
  } finally {
    if (target) set(target);
  }
}
/** 탭들에서 돌고 있는 폭(`max-width`)의 전환. getAnimations()가 바뀐 클래스의 스타일을 먼저 계산하므로 방금 시작한 전환도 보인다 */
function widthTransitions() {
  if (!$tabBar) return [];
  return [...$tabBar.querySelectorAll(".tab-item")]
    .flatMap((el) => (typeof el.getAnimations === "function" ? el.getAnimations() : []))
    .filter((a) => typeof CSSTransition !== "undefined" && a instanceof CSSTransition && a.transitionProperty === "max-width"
      && a.playState !== "finished" && a.playState !== "idle");
}
/**
 * 고른 탭의 원이 CSS로 숨어 있어야 하는 때(접혔거나 펼치는 중). 그동안 원의 불투명도를 Web Animations로 그리면 CSS의 숨김보다 앞서 그려진다
 * @returns {boolean}
 */
function foldedNow() {
  return !!$dock && ($dock.classList.contains("collapsed") || $dock.classList.contains("unfolding"));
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
    // 맨 위에 닿아 펼칠 때도 접힌 원형을 눌러 펼칠 때처럼 출렁인다(사용자 결정 2026-12-28)
    applyCollapsed(collapseEnabled() && nextScrollCollapsed(y, lastScrollY, collapsed), true);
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
 * @returns {string | null} 표시한 탭(검색 화면에서는 null)
 */
function syncHeaderNav(active) {
  const current = active === "home" || active === "calendar" ? active : active === "search" ? null : "bible";
  for (const a of document.querySelectorAll("#header-nav [data-nav]")) {
    if (a.getAttribute("data-nav") === current) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  return current;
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
  _headCurrent = syncHeaderNav(active);
  positionHeaderIndicator(_headCurrent);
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
/**
 * 고른 탭의 표시(탭 바의 원, 큰 화면 상단 바의 둥근 직사각형)가 지금 하는 움직임. `move`는 표시의 움직임(빠르게 이어 누르면 그 자리에서
 * 이어받는다), `target`은 그 움직임이 가는 자리, `icons`는 함께 도는 움직임(새로 고른 탭의 아이콘, 직사각형의 조각)이다. `size`는
 * 이어받기를 판정할 때 쓰는 폭이다(상단 바의 직사각형은 탭마다 폭이 다르다).
 * @typedef {{ move: Animation | null, target: number, size: number, icons: Animation[] }} MoveState
 */
/** @type {MoveState} */
const TAB = { move: null, target: NaN, size: NaN, icons: [] };
/** @type {MoveState} */
const HEAD = { move: null, target: NaN, size: NaN, icons: [] };
// 출렁임의 주기마다의 진폭(첫 주기가 세기 1에서 지나침 7px), 골의 넘어감(마루의 비율), 새 아이콘의 마루와 골의 크기(이슈 #1206. PM의 기본값,
// 사용자 확인 대기). 주기의 수는 이 배열의 길이다
// ── BEGIN WOBBLE ── (tests/unit/tabbar.test.js 가 슬라이스해 검증)
const WOBBLE_DECAY = [1, 0.55, 0.3];
const WOBBLE_BACK = 0.6;
const ICON_CREST = [1.16, 1.09, 1.04];
const ICON_TROUGH = [0.95, 0.97, 0.99];     // 새로 고른 탭의 아이콘 움직임(크기, Regular와 Fill). 원의 움직임과 같은 시간선이다
// ── END WOBBLE ──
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
  const wasCollapsed = foldedNow();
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
      if (motion && active === "search" && from !== null && from !== "search") wobbleSearch(fromTab && !wasCollapsed && !foldedNow());
      return;
    }
    if (!tabIndicatorStyled(ind)) return;   // CSS 전의 배치로 위치를 정하지 않는다. `load` 이벤트에서 다시 정한다.
    const slide = _prevTabIndic !== null && _prevTabIndic !== active && motion;
    // 검색에서 탭으로 돌아오면 원이 그 탭 자리에 작게 나타나 부풀며 출렁인다(이슈 #1206). 탭 바가 이미 접혀 있으면 원은 숨어 있어야
    // 하므로 자리만 잡는다. 원의 불투명도를 Web Animations로 그리면 CSS의 숨김(`#tab-dock.collapsed .tab-indicator`)보다 앞서 그려져
    // 접힌 캡슐 안에 원이 하나 더 보인다. 나타나기 시작한 뒤에 접히면 `reposition`(`window.syncTabIndicator`)이 멈춘다
    const folded = foldedNow();
    const appear = !slide && motion && from === "search" && !folded;
    // 탭 바가 출렁이는 폭에서 탭의 자리를 재면 탭 바가 들어간 때 탭의 칸이 좁아져 원이 어긋난 채 남는다. 원이 나타나면 탭 바와 검색 원형의 새
    // 움직임이 그 순간에서 이어받고(releaseBarEnd), 다른 탭으로 옮겨 가면 둘은 짧게 제자리로 돌아온다(settleBar, settleSearch). 그 밖에(같은 프레임에
    // 한 번 더 정할 때, 리사이즈, 펼친 뒤의 출렁임 중에 옮길 때) 움직임은 그대로 두고 쉬는 폭에서 잰다(measureAtRest)
    const barX0 = appear ? releaseBarEnd() : null;
    const settleWidth = !appear && (from === "search" || (_barEnd && from !== active)) ? settleBar() : null;
    const left = measureAtRest(() => activeEl.offsetLeft + (activeEl.offsetWidth - ind.offsetWidth) / 2);
    if (!appear && from !== active) settleSearch();
    if (slide) {
      moveIndicator(ind, left, activeEl, folded);
    } else if (appear) {
      appearIndicator(ind, left, activeEl, barX0);
    } else {
      // 스냅: 움직임 없이 자리만 잡는다(처음 그릴 때, 리사이즈, 움직임 줄이기). 나타나는 것은 opacity의 전환이다.
      // 한 번의 이동에 위치를 두 번 정하는 일이 있어(같은 프레임의 syncTabBarActive 둘), 같은 곳으로 가는 움직임은 끊지 않는다
      if (!(TAB.move && Math.abs(TAB.target - left) < 1)) {
        stopIndicator(ind);
        ind.style.transform = `translate(${left}px, -50%)`;
      }
    }
    ind.classList.add("is-shown");
    _prevTabIndic = active;
    settleWidth?.();
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(apply);
  else apply();
}

/**
 * 원과 그 탭의 아이콘 움직임을 그만둔다. 원의 opacity를 Web Animations로 그리는 동안 꺼 둔 CSS 전환도 되살린다.
 * @param {HTMLElement} ind @param {MoveState} [st]
 */
function stopIndicator(ind, st = TAB) {
  st.move?.cancel();
  st.move = null;
  for (const a of st.icons) a.cancel();
  st.icons = [];
  ind.style.removeProperty("transition");
  ind.classList.remove("is-moving");
}

/**
 * 원의 움직임을 맡긴다. CSS의 전환은 Web Animations보다 앞서 그려지므로(cascade의 transition origin) 원의 opacity 전환(나타나고
 * 사라지는 것)을 그동안 끄고, 이 움직임이 끝나면 되살린다.
 * @param {HTMLElement} ind @param {Animation} main @param {Animation[]} rest @param {MoveState} [st]
 */
function trackIndicator(ind, main, rest, st = TAB) {
  ind.style.transition = "none";
  // 하나의 시간선: 같은 프레임에 만들어 함께 시작하고, 시작한 뒤에도 시작 시각을 원의 것에 맞춘다
  main.ready.then(() => { for (const a of rest) if (a.playState !== "idle") a.startTime = main.startTime; }, () => {});
  st.move = main;
  st.icons = rest;
  main.finished.then(() => {
    if (st.move !== main) return;
    st.move = null;
    ind.style.removeProperty("transition");
    // 상단 바의 직사각형은 움직임이 끝나면 세 조각 대신 둥근 직사각형 하나로 돌아온다(이슈 #1224)
    ind.classList.remove("is-moving");
  }, () => {});
}

/**
 * 지금 그려진 원의 자리, 크기, 불투명도(돌고 있는 움직임이 있으면 그 순간의 값). translate 뒤의 scale이라 m41이 가로 자리다.
 * @param {HTMLElement} ind
 */
function indicatorNow(ind) {
  const cs = getComputedStyle(ind);
  const now = new DOMMatrixReadOnly(cs.transform);
  // 탭 바가 출렁이는 동안 원이 탭의 가운데를 따라가는 몫(따로 떨어진 `translate`, appearIndicator)
  const tx = parseFloat(cs.translate) || 0;
  return { x: now.m41 + tx, sx: Math.hypot(now.a, now.b) || 1, sy: Math.hypot(now.c, now.d) || 1, op: parseFloat(cs.opacity) };
}

// ── BEGIN LIQUID ── (tests/unit/tabbar.test.js 가 슬라이스해 검증)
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
 * `fill`이 거짓이면 Regular와 Fill을 그리지 않는다(이미 고른 탭을 다시 누를 때. 아이콘이 이미 Fill이라 다시 그리면 깜박인다).
 * @param {Element} glyph @param {number} total @param {number} p @param {number} k
 * @param {{ tilt?: number, fill?: boolean }} [opts]
 * @returns {Animation[]}
 */
function animateGlyph(glyph, total, p, k, { tilt = 0, fill = true } = {}) {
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
  if (!fill) return moves;
  const crest0 = W(beats[0].f);
  for (const [cls, from, to] of /** @type {const} */ ([[".icon-fill", 0, 1], [".icon-regular", 1, 0]])) {
    const use = glyph.querySelector(cls);
    if (use) moves.push(use.animate([{ opacity: from, offset: 0 }, { opacity: from, offset: p }, { opacity: to, offset: crest0 }, { opacity: to, offset: 1 }], { duration: total }));
  }
  return moves;
}

/**
 * 표시의 한 키프레임(이슈 #1206). 휴대폰 탭 바의 원과 큰 화면 상단 바의 둥근 직사각형이 같은 키프레임으로 움직이고, 그리는 방법만 다르다
 * (`circleKeyframes`, `drawRect`). `c`는 가운데의 가로 자리, `w`는 바탕의 폭(원은 늘 같고 직사각형은 옛 탭에서 새 탭의 폭으로 바뀐다),
 * `sx`, `sy`는 그 폭과 높이에 곱하는 늘어남이다.
 * @typedef {{ c: number, w: number, sx: number, sy: number, op?: number, offset: number, easing?: string }} LiquidFrame
 */

/**
 * 옮겨 가는 움직임의 키프레임(이동과 세 주기의 출렁임). 원은 `ax`, `ay`가 1이고, 직사각형은 원보다 길어 같은 비율이면 과하므로 줄여 잡는다.
 * @param {{ c0: number, c1: number, w0: number, w1: number, sx0: number, sy0: number, op0: number, fade: boolean, k: number,
 *   p: number, o: number, ax: number, ay: number }} a
 * @returns {LiquidFrame[]}
 */
function moveFrames({ c0, c1, w0, w1, sx0, sy0, op0, fade, k, p, o, ax, ay }) {
  const s = 0.28 * k;
  const ease = "cubic-bezier(0.33, 0, 0.3, 1)";
  return [
    { c: c0, w: w0, sx: sx0, sy: sy0, offset: 0, easing: ease, ...(fade ? { op: op0 } : {}) },
    { c: c0 + (c1 - c0) * 0.7, w: w0 + (w1 - w0) * 0.7, sx: 1 + s * ax, sy: 1 - 0.3 * s * ay, offset: p * 0.6, easing: ease, ...(fade ? { op: 1 } : {}) },
    ...settleFrames({ c1, w1, dir: Math.sign(c1 - c0), o, k, p, ax, ay, fade }),
  ];
}

/**
 * 닿은 뒤의 출렁임 단계의 키프레임(오프셋 `p`부터 끝까지). 주기마다 가는 쪽(`dir`)으로 `o`만큼 지나쳤다가(마루, 가로로 좁고 세로로 높다) 반대쪽으로
 * 그 WOBBLE_BACK만큼 넘어가고(골, 그 반대), 진폭이 주기마다 줄어든다(wobbleBeats). 옮겨 갈 때(moveFrames)와 고른 탭을 다시 누를 때(`p`와 `o`가
 * 0이라 제자리에서 가로세로 비만 출렁인다, repressTab)가 같은 키프레임이다.
 * @param {{ c1: number, w1: number, dir: number, o: number, k: number, p: number, ax: number, ay: number, fade?: boolean }} a
 * @returns {LiquidFrame[]}
 */
function settleFrames({ c1, w1, dir, o, k, p, ax, ay, fade = false }) {
  const s = 0.28 * k;
  /** 출렁임 단계 안의 비율 `f`(0-1)를 전체 시간선의 오프셋으로 @param {number} f */
  const W = (f) => p + (1 - p) * f;
  /** @param {number} c @param {number} sx @param {number} sy @param {number} offset @param {string} easing */
  const at = (c, sx, sy, offset, easing) => ({ c, w: w1, sx: 1 + (sx - 1) * ax, sy: 1 + (sy - 1) * ay, offset, easing, ...(fade ? { op: 1 } : {}) });
  return [
    at(c1, 1, 1, p, SINE),
    ...wobbleBeats().map(({ f, kind, d }) => kind === "crest"
      ? at(c1 + dir * o * d, 1 - 0.45 * s * d, 1 + 0.22 * s * d, W(f), SINE)
      : at(c1 - dir * WOBBLE_BACK * o * d, 1 + 0.22 * s * d, 1 - 0.1 * s * d, W(f), SINE)),
    at(c1, 1, 1, 1, "cubic-bezier(0.33, 0, 0.3, 1)"),
  ];
}

/**
 * 검색을 오갈 때 탭 바의 오른쪽 끝의 키프레임(이슈 #1317). `c`는 쉬는 폭에서 바뀐 폭(px, 넓으면 +)이다. 이동 단계(`p`까지) 동안 `x0`(앞의 출렁임이
 * 남긴 폭)에서 쉬는 폭으로 돌아오고, 출렁임 단계에 `dir` 쪽으로 `o`만큼 지나쳤다 그 WOBBLE_BACK만큼 반대로 넘어가기를 세 주기 되풀이한다
 * (settleFrames. 접힌 탭 바를 다 펼친 뒤의 출렁임과 같은 키프레임이다). 마루와 골은 검색 원형의 마루와 골(`searchFrames`)과 같은 때다.
 * @param {{ x0: number, dir: number, o: number, k: number, p: number }} a
 * @returns {LiquidFrame[]}
 */
function barEndFrames({ x0, dir, o, k, p }) {
  const frames = settleFrames({ c1: 0, w1: 0, dir, o, k, p, ax: 0, ay: 0 });
  if (p > 0) frames.unshift({ ...frames[0], c: x0, offset: 0, easing: "cubic-bezier(0.33, 0, 0.3, 1)" });
  return frames;
}

// 검색 원형의 출렁임(이슈 #1206). 유리와 그림자가 함께 움직이므로 탭의 원보다 작게 움직인다(마루에서 가로 6%, 세로 3.5%)
const SEARCH_CREST = [0.06, 0.035];
const SEARCH_TROUGH = [-0.03, -0.015];

/**
 * 검색 원형의 크기(`scale`에서 1을 뺀 가로 `x`와 세로 `y`)의 키프레임. `from`(앞의 출렁임이 남긴 크기)에서 시작하고, `press`면 이동 단계 동안
 * 조금 눌렸다가(탭에서 검색으로), 아니면 그 동안 제자리로 돌아와 그대로 있다가(검색에서 탭으로) 출렁임 단계에 세 주기로 부풀었다 줄었다 한다.
 * @param {{ from: number[], p: number, k: number, press: boolean }} a
 * @returns {Array<{ x: number, y: number, offset: number, easing: string }>}
 */
function searchFrames({ from, p, k, press }) {
  const n = WOBBLE_DECAY.length;
  /** @param {number} f */
  const W = (f) => p + (1 - p) * f;
  /** @param {number} x @param {number} y @param {number} offset */
  const at = (x, y, offset) => ({ x, y, offset, easing: SINE });
  const head = press
    ? [at(from[0], from[1], 0), at(-0.03 * k, -0.03 * k, p), at(-0.05 * k, -0.05 * k, W(0.12 / n))]
    : [at(from[0], from[1], 0), at(0, 0, p)];
  const beats = wobbleBeats().map(({ f, kind, d }) => {
    const [x, y] = kind === "crest" ? SEARCH_CREST : SEARCH_TROUGH;
    return at(x * d * k, y * d * k, W(f));
  });
  return [...head, ...beats, at(0, 0, 1)];
}

/**
 * `cubic-bezier(...)` 곡선(그 밖은 linear)의 진행 `t`(0-1)에서의 값. 키프레임 사이의 값을 Web Animations와 같게 셈할 때 쓴다
 * @param {string | undefined} easing @param {number} t
 */
function easeAt(easing, t) {
  const m = /cubic-bezier\(([^)]+)\)/.exec(easing || "");
  if (!m) return t;
  const [x1, y1, x2, y2] = m[1].split(",").map(Number);
  /** @param {number} a @param {number} b @param {number} u */
  const bez = (a, b, u) => 3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u;
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (bez(x1, x2, mid) < t) lo = mid; else hi = mid;
  }
  return bez(y1, y2, (lo + hi) / 2);
}

/**
 * 키프레임 `frames`의 `c`가 오프셋 `offset`에서 갖는 값(키프레임마다의 곡선은 그 키프레임에서 다음 키프레임까지 쓴다)
 * @param {LiquidFrame[]} frames @param {number} offset
 */
function frameValueAt(frames, offset) {
  for (let i = 0; i < frames.length - 1; i++) {
    const a = frames[i], b = frames[i + 1];
    if (offset <= b.offset) {
      const span = b.offset - a.offset;
      return a.c + (b.c - a.c) * (span > 0 ? easeAt(a.easing, (offset - a.offset) / span) : 1);
    }
  }
  return frames[frames.length - 1].c;
}

/**
 * 탭 바의 폭이 `x`만큼 바뀔 때 왼쪽에서 `i`번째 탭(`n`개 가운데)의 가운데가 옮겨 가는 거리. 움직이는 동안 탭은 왼쪽에 붙고(`justify-content:
 * flex-start`) 칸의 폭은 늘 같으며, 칸은 쉬는 폭 `s0`에서 줄어들 수 있지만 `basis`(`max-width`)보다 넓어지지 않는다.
 * @param {number} x @param {number} i @param {number} n @param {number} s0 @param {number} basis
 */
function tabShift(x, i, n, s0, basis) {
  return (i + 0.5) * (Math.min(basis, s0 + x / n) - s0);
}
// ── END LIQUID ──

/**
 * 탭이 아닌 화면(검색)으로 갈 때 사라지는 움직임의 키프레임: 검색 쪽(오른쪽)으로 `shift`만큼 쏠리며 가운데 키프레임에서 가로로 늘어났다가
 * 절반 크기로 줄어들며 옅어진다. 쏠림과 늘어남의 한계는 그리는 쪽이 정한다.
 * @param {{ c0: number, w: number, sx0: number, sy0: number, op0: number, k: number, shift: number, midShift: number, stretch: number, ay: number }} a
 * @returns {LiquidFrame[]}
 */
function leaveFrames({ c0, w, sx0, sy0, op0, k, shift, midShift, stretch, ay }) {
  return [
    { c: c0, w, sx: sx0, sy: sy0, op: op0, offset: 0 },
    { c: c0 + midShift, w, sx: stretch, sy: 1 - 0.06 * k * ay, op: op0, offset: 0.35, easing: "cubic-bezier(0.4, 0, 0.8, 1)" },
    { c: c0 + shift, w, sx: 0.5, sy: 0.5, op: 0, offset: 1 },
  ];
}

/**
 * 탭이 아닌 화면(검색)에서 돌아올 때 나타나는 움직임의 키프레임: 이동 단계 동안 `start`(작고 옅은 표시, 또는 사라지던 그 순간의 표시)에서
 * 그 탭의 표시가 되고, 출렁임 단계에 세 주기 동안 가로 `gx`, 세로 `gy`만큼 부풀었다 줄었다 하며 진폭을 줄인다.
 * @param {{ start: { c: number, w: number, sx: number, sy: number, op: number }, c1: number, w1: number, p: number, gx: number, gy: number }} a
 * @returns {LiquidFrame[]}
 */
function appearFrames({ start, c1, w1, p, gx, gy }) {
  /** @param {number} f */
  const W = (f) => p + (1 - p) * f;
  return [
    { ...start, offset: 0, easing: "cubic-bezier(0.33, 0, 0.3, 1)" },
    { c: c1, w: w1, sx: 1, sy: 1, op: 1, offset: p, easing: SINE },
    ...wobbleBeats().map(({ f, kind, d }) => kind === "crest"
      ? { c: c1, w: w1, sx: 1 + gx * d, sy: 1 + gy * d, op: 1, offset: W(f), easing: SINE }
      : { c: c1, w: w1, sx: 1 - 0.5 * gx * d, sy: 1 - 0.5 * gy * d, op: 1, offset: W(f), easing: SINE }),
    { c: c1, w: w1, sx: 1, sy: 1, op: 1, offset: 1 },
  ];
}

/**
 * 원(탭 바의 `.tab-indicator`)의 Web Animations 키프레임. 원은 가운데를 기준으로 `scale`로 늘어나고, 세로로는 탭 바의 안쪽 높이(`tall`)를
 * 넘지 않는다.
 * @param {LiquidFrame[]} frames @param {number} tall
 */
function circleKeyframes(frames, tall = Infinity) {
  return frames.map(({ c, w, sx, sy, op, offset, easing }) => ({
    transform: `translate(${c - w / 2}px, -50%) scale(${sx}, ${Math.min(sy, tall)})`,
    ...(op === undefined ? {} : { opacity: op }), offset, ...(easing ? { easing } : {}),
  }));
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
  // 탭 바의 폭이 출렁이는 중이면 지금과 쉬는 폭 가운데 좁은 쪽으로 잰다(이동 단계 동안 쉬는 폭으로 돌아온다)
  const right = box ? Math.min(box.clientWidth, measureAtRest(() => box.clientWidth)) - 2 : Infinity;
  // 쏠린 자리에서 원의 오른쪽 끝이 탭 바의 안쪽(반원의 끝에서 2px 안)을 넘지 않게. 가로로 늘어나는 것도 그 안에서다
  const shift = Math.max(0, Math.min(10 * k, right - x0 - w * 1.5 / 2));
  // 가운데 키프레임에서는 원이 아직 다 크다(가로 1 이상). 끝 탭에서는 그 크기로 쏠리면 오른쪽 끝을 넘으므로, 남은 자리만큼만 쏠린다
  const midShift = Math.min(shift * 0.4, Math.max(0, right - x0 - w));
  const stretch = Math.max(1, Math.min(1 + 0.1 * k, (2 * (right - x0 - midShift)) / w - 1));
  const frames = leaveFrames({ c0: x0 + w / 2, w, sx0, sy0, op0, k, shift, midShift, stretch, ay: 1 });
  const main = ind.animate(circleKeyframes(frames), { duration: travel, easing: "cubic-bezier(0.3, 0, 0.6, 1)" });
  trackIndicator(ind, main, []);
}

/**
 * 검색에서 탭으로 돌아올 때 원이 그 탭 자리에 나타나는 움직임(이슈 #1206): 이동 단계 동안 작은 원이 부풀어 그 탭의 원이 되고, 닿은 순간부터
 * 탭 사이를 옮길 때와 같은 세 주기로 부풀었다 줄었다 하며 진폭을 줄이고, 그 탭의 아이콘도 탭 사이를 옮길 때와 같게 움직인다. 같은 시간선이다.
 * 사라지는 움직임이 돌고 있었으면 그 순간의 자리와 크기에서 이어받는다. 끝 탭에서도 탭 바의 안쪽을 넘지 않는다. `barX0`가 있으면(검색에서 돌아올 때)
 * 같은 시간선에 검색 원형이 부풀었다 줄어들고 탭 바의 오른쪽 끝이 그 반대로 출렁인다(이슈 #1317). 탭 바는 `barX0`의 폭에서 이어받는다.
 * @param {HTMLElement} ind @param {number} x1 @param {HTMLElement} tab @param {number | null} [barX0]
 */
function appearIndicator(ind, x1, tab, barX0 = null) {
  const { strength: k, travel, wobble } = liquidParams();
  const cur = indicatorNow(ind);
  const w = ind.offsetWidth;
  const start = cur.op < 0.05
    ? { c: x1 + w / 2, w, sx: 0.5, sy: 0.5, op: 0 }
    : { c: cur.x + w / 2, w, sx: cur.sx, sy: cur.sy, op: cur.op };
  stopIndicator(ind);
  ind.style.transform = `translate(${x1}px, -50%)`;
  TAB.target = x1;
  if (typeof ind.animate !== "function") return;
  const box = ind.offsetParent instanceof HTMLElement ? ind.offsetParent : null;
  const total = travel + wobble;
  const p = travel / total;
  // 검색 원형과 탭 바의 오른쪽 끝이 출렁인다(이슈 #1317). 탭 바가 들어가 탭의 칸이 좁아지는 동안 원은 따로 떨어진 `translate`로 그 탭의 가운데를
  // 따라간다. 탭의 쉬는 폭은 탭 바가 움직이기 전에 잰다(이어받는 움직임은 그 순간의 폭에서 시작한다)
  const tabs = $tabBar ? [...$tabBar.querySelectorAll(".tab-item:not([hidden])")] : [];
  const i = tabs.indexOf(tab);
  const s0 = tab.getBoundingClientRect().width;
  const basis = parseFloat(getComputedStyle(tab).maxWidth) || Infinity;
  const boxW = box ? box.clientWidth : Infinity;   // 쉬는 안쪽 폭. 탭 바가 움직이기 시작하면 첫 키프레임(쉬는 폭 + x0)이 바로 그려진다
  const bar = barX0 !== null ? wobbleBarEnd({ total, p, k, x0: barX0 }) : null;
  const searchMoves = barX0 !== null ? wobbleSearchButton({ total, p, k, press: false }) : [];
  const barFrames = bar && i >= 0 ? bar.frames : null;
  /** @param {number} x */
  const shiftAt = (x) => tabShift(x, i, tabs.length, s0, basis);
  // 가로로 부풀 때 탭 바의 안쪽(반원의 끝에서 1px 안)을 넘지 않고, 세로로는 탭 바의 안쪽 높이를 넘지 않는다(원은 탭 바보다 4px 작다).
  // 탭 바가 출렁이면 가장 들어간 때의 안쪽으로 잰다
  let room = box ? Math.min(x1, boxW - (x1 + w)) : Infinity;
  if (box && barFrames) for (const { c } of barFrames) room = Math.min(room, x1 + shiftAt(c), boxW + c - (x1 + w + shiftAt(c)));
  const gx = w > 0 ? Math.max(0, Math.min(0.08 * k, (2 * (room - 1)) / w)) : 0;
  const tall = box && w > 0 ? box.clientHeight / w : Infinity;
  const gy = Math.max(0, Math.min(0.05 * k, tall - 1));
  const main = ind.animate(circleKeyframes(appearFrames({ start, c1: x1 + w / 2, w1: w, p, gx, gy })), { duration: total });
  const glyph = tab.querySelector(".tab-icon");
  const rest = glyph ? animateGlyph(glyph, total, p, k) : [];
  if (barFrames) {
    // 칸이 좁아질 때만 옮겨 가므로(`tabShift`) 키프레임 사이에서도 맞게 촘촘히(48칸과 탭 바의 키프레임마다) 셈해 곧게 잇는다
    const offsets = [...new Set([...barFrames.map((f) => f.offset), ...Array.from({ length: 49 }, (_, j) => j / 48)])].sort((a, b) => a - b);
    rest.push(ind.animate(offsets.map((offset) => ({ translate: `${shiftAt(frameValueAt(barFrames, offset))}px 0px`, offset })), { duration: total }));
  }
  trackIndicator(ind, main, rest);
  const together = [...(bar ? [bar.anim] : []), ...searchMoves];
  if (together.length) main.ready.then(() => { for (const a of together) if (a.playState !== "idle") a.startTime = main.startTime; }, () => {});
}

/** @type {Animation[]} */
let _searchMoves = [];
const SEARCH_TILT = 12;   // 돋보기가 첫 마루에서 왼쪽으로 기우는 각도(도)

/**
 * 검색 원형의 출렁임(이슈 #1206, #1317). 가운데를 기준으로 탭과 같은 세 주기로 부풀었다 줄었다 하며 진폭을 줄인다(`searchFrames`). 앞의 출렁임이
 * 남아 있으면 그 순간의 크기에서 이어받는다. 누를 때의 눌림(CSS `transform`의 전환)과 겹치지 않게 따로 떨어진 `scale` 속성으로 그린다.
 * - 탭에서 검색으로(`press`): 이동 단계 동안 조금 눌리고, 돋보기는 같은 박자로 커졌다 돌아오며 왼쪽으로 기울었다 흔들리며 서고 Fill은 탭과 같은 때
 *   들어온다.
 * - 검색에서 탭으로: 이동 단계에는 그대로이고, 돋보기는 움직이지 않는다(PM의 기본값). 돋보기가 출렁이고 있었으면 그 순간에서 짧게 제자리로 돌아오고,
 *   Fill은 CSS의 전환으로 빠진다.
 * @param {{ total: number, p: number, k: number, press: boolean }} a
 * @returns {Animation[]} 검색 원형의 움직임이 맨 앞이다
 */
function wobbleSearchButton({ total, p, k, press }) {
  if (!$searchBtn || typeof $searchBtn.animate !== "function") return [];
  const glyph = $searchBtn.querySelector(".tab-search-icon");
  const s = getComputedStyle($searchBtn).scale;
  const [sx, sy = sx] = !s || s === "none" ? [1] : s.split(" ").map(Number);
  const glyphNow = !press && glyph ? getComputedStyle(glyph).transform : "none";
  for (const a of _searchMoves) a.cancel();
  const moves = [$searchBtn.animate(searchFrames({ from: [sx - 1, sy - 1], p, k, press })
    .map(({ x, y, offset, easing }) => ({ scale: `${1 + x} ${1 + y}`, offset, easing })), { duration: total })];
  if (glyph && press) moves.push(...animateGlyph(glyph, total, p, k, { tilt: SEARCH_TILT }));
  else if (glyph && glyphNow !== "none") {
    moves.push(glyph.animate([{ transform: glyphNow }, { transform: "none" }], { duration: 180, easing: "cubic-bezier(0.33, 0, 0.3, 1)" }));
  }
  _searchMoves = moves;
  return moves;
}

/**
 * 탭에서 검색으로 갈 때 검색 원형과 돋보기의 움직임(`wobbleSearchButton`, 이슈 #1206). 원이 사라지는 움직임과 같은 프레임에 시작하고 같은 길이다.
 * 펼친 탭 바에서 누르면(`withBar`) 같은 시간선에 탭 바의 오른쪽 끝이 검색 원형이 부풀 때 들어가고 줄어들 때 늘어난다(`wobbleBarEnd`, 이슈 #1317).
 * @param {boolean} withBar
 */
function wobbleSearch(withBar) {
  const { strength: k, travel, wobble } = liquidParams();
  const total = travel + wobble;
  const p = travel / total;
  const [main, ...rest] = wobbleSearchButton({ total, p, k, press: true });
  if (!main) return;
  // 펼친 뒤의 출렁임이 돌고 있으면(접힌 원형을 눌러 펼친 바로 뒤) 탭 바는 그 움직임을 둔다. 새로 시작하면 탭 바와 오디오 바가 그 순간의 자리에서
  // 튄다. 검색에서 돌아온 탭의 출렁임이 아직 돌고 있으면 그 순간의 폭에서 이어받는다
  const bar = withBar && !(_barWobble && !_barEnd) ? wobbleBarEnd({ total, p, k, x0: releaseBarEnd() }) : null;
  if (bar) rest.push(bar.anim);
  main.ready.then(() => { for (const a of rest) if (a.playState !== "idle") a.startTime = main.startTime; }, () => {});
}

/**
 * 탭으로 옮겨 가거나 접힌 탭 바로 돌아올 때 검색 원형이 아직 출렁이고 있으면(빠르게 이어 누름) 그 순간의 크기와 기울기에서 짧게 제자리로 돌아온다. 그만두기만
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
  TAB.target = x1;
  if (Math.abs(x1 - x0) < 0.5 || typeof ind.animate !== "function") return;
  const dir = Math.sign(x1 - x0);
  const w = ind.offsetWidth;
  const box = ind.offsetParent instanceof HTMLElement ? ind.offsetParent : null;
  // 탭 바의 폭이 출렁이는 중이면(펼친 뒤의 출렁임) 지금과 쉬는 폭 가운데 좁은 쪽으로 잰다
  const room = dir > 0 ? (box ? Math.min(box.clientWidth, measureAtRest(() => box.clientWidth)) : Infinity) - (x1 + w) : x1;
  // 끝 탭에서는 탭 바의 반원 안에 남게, 원이 좁아진 폭의 절반만큼만 더 간다
  const o = Math.max(0, Math.min(7 * k, room - 2 + w * 0.45 * 0.28 * k / 4));
  // 세로로 늘어날 때도 탭 바의 안쪽 높이를 넘지 않는다(원은 탭 바보다 4px 작다)
  const tall = box && w > 0 ? box.clientHeight / w : Infinity;
  const total = travel + wobble;
  const p = travel / total;
  // 나타나는 중에 다른 탭을 누르면 옅은 원이 진해지며 간다. 접힌 탭 바에서는 원이 CSS로 숨어 있어야 하므로 불투명도는 그리지 않는다
  const fade = op0 < 0.99 && !folded;
  const frames = moveFrames({ c0: x0 + w / 2, c1: x1 + w / 2, w0: w, w1: w, sx0, sy0, op0, fade, k, p, o, ax: 1, ay: 1 });
  const main = ind.animate(circleKeyframes(frames, tall), { duration: total });
  // 새 아이콘은 이동하는 동안 그대로이고, 닿으면 원의 마루와 골에 맞춰 움직인다(animateGlyph)
  const glyph = tab.querySelector(".tab-icon");
  trackIndicator(ind, main, glyph ? animateGlyph(glyph, total, p, k) : []);
}

// ── 큰 화면 상단 바의 고른 탭(이슈 #1206, 사용자 결정 2026-12-25) ──
// 고른 탭 뒤의 둥근 직사각형 하나가 탭 바의 원과 같은 키프레임(moveFrames, leaveFrames, appearFrames)과 같은 아이콘 움직임(animateGlyph)으로
// 옮겨 다닌다. 다른 것은 그리는 방법이다. 탭마다 폭이 달라 이동하는 동안 폭이 옛 탭에서 새 탭의 폭으로 바뀌고, scale로 가로세로 비를 바꾸면
// 모서리의 반경도 일그러지므로 세 조각으로 그린다(drawRect). 아이콘만 움직이고 이름의 글자는 움직이지 않는다(글자가 커졌다 줄면 읽기 어렵다).
const $headNav = document.getElementById("header-nav");
/** @type {HTMLElement | null} */
const $headInd = $headNav?.querySelector(".header-nav-indicator") ?? null;
/** @type {HTMLElement | null} */
const $hniM = $headInd?.querySelector(".hni-m") ?? null;
/** @type {HTMLElement | null} */
const $hniR = $headInd?.querySelector(".hni-r") ?? null;
/** @type {string | null} */
let _headCurrent = null;    // 상단 바에서 고른 탭(검색 화면에서는 null)
/** @type {string | null} */
let _headPlacedFor = null;  // 직사각형의 자리를 마지막으로 정한 곳(탭 이름이나 "none", 아직 없으면 null)
/** @type {string | null} */
let _headShownOn = null;    // 직사각형이 지금 서 있는 탭(없으면 null). 옮겨 가는 움직임의 판정
// 직사각형은 원보다 길어 원과 같은 비율로 늘이면 과하다. 가로로 늘어나는 길이는 같은 높이의 원의 절반쯤이 되게, 세로는 원의 30%로 줄인다
// (PM의 권고, 값은 세션이 정함). 세로의 늘어남은 모서리도 같은 비율로 줄이는 균일한 scale이라 모서리가 둥근 채로 남는다
const RECT_AY = 0.3;

/**
 * 상단 바의 탭 `link`의 자리와 크기(#header-nav의 안쪽 기준). offsetLeft와 offsetWidth는 정수로 반올림되어 직사각형이 탭에서 반 픽셀
 * 어긋나므로 소수까지 잰다.
 * @param {HTMLElement} link
 */
function tabBox(link) {
  const r = link.getBoundingClientRect();
  const nav = /** @type {HTMLElement} */ ($headNav).getBoundingClientRect();
  return { x: r.left - nav.left - /** @type {HTMLElement} */ ($headNav).clientLeft, w: r.width, h: r.height };
}

/** 모서리 조각의 폭(= 반경, --radius-lg) */
function rectRadius() {
  return $headInd?.querySelector(".hni-l") instanceof HTMLElement ? /** @type {HTMLElement} */ ($headInd.querySelector(".hni-l")).offsetWidth : 12;
}

/**
 * 키프레임 하나를 세 조각의 transform으로 바꾼다. 바깥(.header-nav-indicator)은 왼쪽 가운데를 기준으로 가로세로 같은 비율(`sy`)로 줄이고 늘인다.
 * 그 안의 폭(`iw`)은 보이는 폭을 그 비율로 나눈 값이라, 모서리 조각은 반경이 그대로인 채 옮겨지고 가운데 조각만 가로로 늘어난다.
 * 가운데 조각은 이음매가 비지 않게 모서리와 1px씩 겹친다(겹쳐도 묶음의 불투명도라 진해지지 않는다). 가운데 조각은 자리를 정할 때(`placeRect`)
 * 새 탭의 가운데 폭(`base`)으로 놓고 그 비율만큼만 늘인다. 1px를 수십 배로 늘이면 배율이 정수가 아닌 화면에서 가장자리의 반 픽셀까지 함께 늘어날 수
 * 있다(이슈 #1224).
 * @param {Pick<LiquidFrame, "c" | "w" | "sx" | "sy">} f @param {number} R @param {number} base
 */
function rectParts({ c, w, sx, sy }, R, base) {
  const shown = w * sx;
  const iw = shown / sy;
  return {
    box: `translate(${c - shown / 2}px, -50%) scale(${sy})`,
    mid: `translateX(${R - 1}px) scaleX(${Math.max(0, iw - 2 * R + 2) / base})`,
    right: `translateX(${iw - R}px)`,
  };
}

/** 가운데 조각의 놓인 폭(`placeRect`가 정한다. 0이면 1로) */
function midBase() {
  return Math.max(1, parseFloat($hniM?.style.width ?? "") || 1);
}

/**
 * 직사각형을 움직임 없이 `x`에서 폭 `w`, 높이 `h`로 세운다.
 * @param {number} x @param {number} w @param {number} h
 */
function placeRect(x, w, h) {
  if (!$headInd || !$hniM || !$hniR) return;
  const R = rectRadius();
  const base = Math.max(1, w - 2 * R + 2);
  const parts = rectParts({ c: x + w / 2, w, sx: 1, sy: 1 }, R, base);
  // 바깥 요소와 묶음도 탭과 같은 크기다. 쉬는 동안의 둥근 직사각형(.hni-whole)이 이 크기로 그려지고, 묶음의 불투명도가 실제 크기의 상자에 걸린다
  $headInd.style.width = `${w}px`;
  $headInd.style.height = `${h}px`;
  $hniM.style.width = `${base}px`;
  $headInd.style.transform = parts.box;
  $hniM.style.transform = parts.mid;
  $hniR.style.transform = parts.right;
  HEAD.target = x;
  HEAD.size = w;
}

/**
 * 지금 그려진 직사각형(돌고 있는 움직임이 있으면 그 순간의 값)을 키프레임의 값으로: 가운데, 안의 폭, 비율, 불투명도.
 * @returns {{ c: number, w: number, sx: number, sy: number, op: number }}
 */
function rectNow() {
  if (!$headInd || !$hniR) return { c: 0, w: 0, sx: 1, sy: 1, op: 0 };
  const cs = getComputedStyle($headInd);
  const box = new DOMMatrixReadOnly(cs.transform);
  const u = Math.hypot(box.a, box.b) || 1;
  const iw = new DOMMatrixReadOnly(getComputedStyle($hniR).transform).m41 + rectRadius();
  return { c: box.m41 + (u * iw) / 2, w: iw, sx: u, sy: u, op: parseFloat(cs.opacity) };
}

/**
 * 키프레임을 세 조각의 움직임으로 그린다. 세 움직임은 같은 길이와 같은 오프셋 틀이라 하나의 시간선이다.
 * @param {LiquidFrame[]} frames @param {KeyframeAnimationOptions} opts
 * @returns {Animation[]} 바깥, 가운데, 오른쪽 모서리의 움직임
 */
function drawRect(frames, opts) {
  if (!$headInd || !$hniM || !$hniR) return [];
  const R = rectRadius();
  const base = midBase();
  const parts = frames.map((f) => ({ f, p: rectParts(f, R, base) }));
  // 움직이는 동안은 세 조각으로 그린다(쉬는 동안의 둥근 직사각형 하나는 숨는다). 끝나거나 멈추면 trackIndicator와 stopIndicator가 되돌린다
  $headInd.classList.add("is-moving");
  /** @param {(x: { f: LiquidFrame, p: ReturnType<typeof rectParts> }) => Keyframe} pick */
  const kf = (pick) => parts.map((x) => ({ ...pick(x), offset: x.f.offset, ...(x.f.easing ? { easing: x.f.easing } : {}) }));
  return [
    $headInd.animate(kf(({ f, p }) => ({ transform: p.box, ...(f.op === undefined ? {} : { opacity: f.op }) })), opts),
    $hniM.animate(kf(({ p }) => ({ transform: p.mid })), opts),
    $hniR.animate(kf(({ p }) => ({ transform: p.right })), opts),
  ];
}

/**
 * 상단 바의 고른 탭을 정한다(탭 바의 positionTabIndicator와 같은 규칙). 다른 탭으로 옮기면 옮겨 가고, 검색 화면으로 가면 사라지고, 검색에서
 * 돌아오면 그 탭에 나타난다. 처음 그릴 때, 창 크기가 바뀔 때, 움직임 줄이기에서는 움직임 없이 선다. 휴대폰처럼 상단 바가 숨은 배치에서는
 * 자리만 기억하고, 큰 화면이 되면 `reposition`이 세운다.
 * @param {string | null} current
 */
function positionHeaderIndicator(current) {
  if (!$headNav || !$headInd) return;
  const link = current ? $headNav.querySelector(`.header-nav-link[data-nav="${current}"]`) : null;
  const apply = () => {
    if (!$headInd) return;
    const from = _headPlacedFor;
    const here = current ?? "none";
    _headPlacedFor = here;
    const motion = !(_tabIndicMQL && _tabIndicMQL.matches);
    const laidOut = $headNav.offsetWidth > 0 && tabIndicatorStyled($headInd);
    if (!(link instanceof HTMLElement)) {
      if (motion && laidOut && _headShownOn !== null && from !== here) leaveRect();
      else if (from !== here) stopIndicator($headInd, HEAD);
      $headInd.classList.remove("is-shown");
      _headShownOn = null;
      return;
    }
    if (!laidOut) {
      stopIndicator($headInd, HEAD);
      $headInd.classList.add("is-shown");
      _headShownOn = current;
      return;
    }
    const { x: x1, w: w1, h } = tabBox(link);
    const slide = motion && _headShownOn !== null && _headShownOn !== current;
    const appear = motion && !slide && from === "none";
    if (slide) moveRect(link);
    else if (appear) appearRect(link);
    else if (!(HEAD.move && Math.abs(HEAD.target - x1) < 1 && Math.abs(HEAD.size - w1) < 1)) {
      stopIndicator($headInd, HEAD);
      placeRect(x1, w1, h);
    }
    $headInd.classList.add("is-shown");
    _headShownOn = current;
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(apply);
  else apply();
}

/**
 * 직사각형을 `link`로 옮긴다(이동과 세 주기의 출렁임, 탭 바의 원과 같은 키프레임). 이동하는 동안 폭이 옛 탭의 폭에서 새 탭의 폭으로 바뀐다.
 * 새 탭의 아이콘은 탭 바와 같이 움직이고 이름의 글자는 그대로다.
 * @param {HTMLElement} link
 */
function moveRect(link) {
  if (!$headInd) return;
  const { strength: k, travel, wobble } = liquidParams();
  const cur = rectNow();
  stopIndicator($headInd, HEAD);
  const { x: x1, w: w1, h } = tabBox(link);
  placeRect(x1, w1, h);
  const c1 = x1 + w1 / 2;
  if ((Math.abs(c1 - cur.c) < 0.5 && Math.abs(w1 - cur.w * cur.sx) < 0.5) || typeof $headInd.animate !== "function") return;
  const total = travel + wobble;
  const p = travel / total;
  // 가로로 늘어나는 길이가 같은 높이의 원의 절반쯤이 되게
  const ax = w1 > 0 ? (0.5 * h) / w1 : 0;
  const frames = moveFrames({ c0: cur.c, c1, w0: cur.w, w1, sx0: cur.sx, sy0: cur.sy, op0: cur.op, fade: cur.op < 0.99, k, p, o: 7 * k, ax, ay: RECT_AY });
  const [main, ...rest] = drawRect(frames, { duration: total });
  if (!main) return;
  const glyph = link.querySelector("svg");
  trackIndicator($headInd, main, [...rest, ...(glyph ? animateGlyph(glyph, total, p, k) : [])], HEAD);
}

/** 검색 화면으로 갈 때 직사각형이 검색 창 쪽(오른쪽)으로 쏠리며 절반 크기로 줄어들어 사라진다(탭 바의 원과 같다). */
function leaveRect() {
  if (!$headInd) return;
  const { strength: k, travel } = liquidParams();
  const cur = rectNow();
  stopIndicator($headInd, HEAD);
  if (typeof $headInd.animate !== "function" || cur.op < 0.05 || cur.w <= 0) return;
  const ax = (0.5 * $headInd.offsetHeight) / cur.w;
  const frames = leaveFrames({ c0: cur.c, w: cur.w, sx0: cur.sx, sy0: cur.sy, op0: cur.op, k, shift: 10 * k, midShift: 4 * k, stretch: 1 + 0.1 * k * ax, ay: RECT_AY });
  const [main, ...rest] = drawRect(frames, { duration: travel, easing: "cubic-bezier(0.3, 0, 0.6, 1)" });
  if (main) trackIndicator($headInd, main, rest, HEAD);
}

/**
 * 검색에서 돌아올 때 직사각형이 `link` 자리에 절반 크기로 옅게 나타나 부풀며 세 주기로 출렁인다(탭 바의 원과 같다). 사라지는 움직임이
 * 돌고 있었으면 그 순간의 자리와 크기에서 이어받는다.
 * @param {HTMLElement} link
 */
function appearRect(link) {
  if (!$headInd) return;
  const { strength: k, travel, wobble } = liquidParams();
  const cur = rectNow();
  stopIndicator($headInd, HEAD);
  const { x: x1, w: w1, h } = tabBox(link);
  placeRect(x1, w1, h);
  if (typeof $headInd.animate !== "function" || w1 <= 0) return;
  const c1 = x1 + w1 / 2;
  const start = cur.op < 0.05 ? { c: c1, w: w1, sx: 0.5, sy: 0.5, op: 0 } : cur;
  const total = travel + wobble;
  const p = travel / total;
  const ax = (0.5 * h) / w1;
  const frames = appearFrames({ start, c1, w1, p, gx: 0.08 * k * ax, gy: 0.05 * k * RECT_AY });
  const [main, ...rest] = drawRect(frames, { duration: total });
  if (!main) return;
  const glyph = link.querySelector("svg");
  trackIndicator($headInd, main, [...rest, ...(glyph ? animateGlyph(glyph, total, p, k) : [])], HEAD);
}

// 글자 크기를 바꾸거나 상단 바가 좁아져(.tight, 이름을 숨기고 아이콘만) 탭의 폭이 바뀌면 창 크기는 그대로라 resize가 오지 않는다. 탭의 크기를
// 지켜보다가 바뀌면 직사각형을 움직임 없이 다시 세운다. 옮겨 가는 중이면 그 움직임이 새 자리로 끝나므로 건드리지 않는다
if (typeof ResizeObserver === "function" && $headNav) {
  const watchTabs = new ResizeObserver(() => {
    if (HEAD.move || !_headShownOn || !$headNav.offsetWidth) return;
    const link = $headNav.querySelector(`.header-nav-link[data-nav="${_headShownOn}"]`);
    if (!(link instanceof HTMLElement)) return;
    const { x, w, h } = tabBox(link);
    placeRect(x, w, h);
  });
  for (const a of $headNav.querySelectorAll(".header-nav-link")) watchTabs.observe(a);
}

// ── 고른 탭을 다시 누를 때(이슈 #1206, 2026-12-27) ──
// 고른 탭을 다시 누르면 그 탭의 표시(탭 바의 원, 큰 화면 상단 바의 둥근 직사각형)와 아이콘이 탭을 옮겨 닿은 뒤의 출렁임 단계와 같은 키프레임,
// 같은 세기, 같은 길이로 움직인다(settleFrames, animateGlyph, 이동 단계 없이). 표시는 좌우로 옮겨 가지 않고 가로세로 비만 출렁인다. 어느 화면에서
// 누르든 같은 움직임이다(아이콘은 사용자 결정, 표시는 PM 결정)
/** @type {WeakSet<Animation>} */
const _repressAnims = new WeakSet();

/**
 * 고른 탭 `tab`을 다시 누른 움직임을 탭 바의 원과 상단 바의 직사각형 가운데 보이는 쪽에 그린다. 탭을 옮기는 움직임이 아직 돌고 있으면 끊지 않고
 * 그대로 둔다. 다시 누르는 움직임이 돌고 있으면 처음부터 다시 한다. 움직임 줄이기에서는 없다.
 * @param {string} tab
 * @param {{ fadeIn?: boolean }} [opts] `fadeIn`이면 원이 숨어 있다가 첫 마루까지 나타난다(접힌 탭 바를 다 펼친 뒤, `wobbleUnfolded`)
 */
function repressTab(tab, { fadeIn = false } = {}) {
  if (_tabIndicMQL && _tabIndicMQL.matches) return;
  const { strength: k, wobble } = liquidParams();
  // 아이콘은 탭을 옮겨 닿은 뒤의 출렁임 단계만 한다(이동 단계 없음, p = 0). 이미 Fill이므로 Regular와 Fill은 그리지 않는다
  /** @param {Element | null} glyph */
  const settle = (glyph) => (glyph ? animateGlyph(glyph, wobble, 0, k, { fill: false }) : []);
  // 탭 바의 원: 그 탭에 서 있고(접힌 탭 바가 아니고) 옮겨 가는 중이 아닐 때
  const ind = $tabBar?.querySelector(".tab-indicator");
  const item = $tabBar?.querySelector(`.tab-item[data-tab="${tab}"]`);
  if (ind instanceof HTMLElement && item && _prevTabIndic === tab && ind.classList.contains("is-shown") && !collapsed
      && (!TAB.move || _repressAnims.has(TAB.move)) && typeof ind.animate === "function" && ind.offsetWidth > 0) {
    // 원은 쉬고 있으므로(옮겨 가는 중이 아니다) 지금 그려진 가로 자리가 그 탭의 자리다
    const { x } = indicatorNow(ind);
    stopIndicator(ind);
    ind.style.transform = `translate(${x}px, -50%)`;
    // 화면이 바뀌는 경우(장에서 목록으로 등) 곧이어 위치를 다시 정하는데, 같은 자리로 가는 움직임은 끊지 않으므로(positionTabIndicator) 자리를 적어 둔다
    TAB.target = x;
    const w = ind.offsetWidth;
    const box = ind.offsetParent instanceof HTMLElement ? ind.offsetParent : null;
    const tall = box && w > 0 ? box.clientHeight / w : Infinity;
    const frames = settleFrames({ c1: x + w / 2, w1: w, dir: 0, o: 0, k, p: 0, ax: 1, ay: 1, fade: fadeIn });
    if (fadeIn) frames[0] = { ...frames[0], op: 0 };
    const main = ind.animate(circleKeyframes(frames, tall), { duration: wobble });
    _repressAnims.add(main);
    trackIndicator(ind, main, settle(item.querySelector(".tab-icon")));
  }
  // 큰 화면 상단 바의 직사각형
  const link = $headNav?.querySelector(`.header-nav-link[data-nav="${tab}"]`);
  if ($headInd && link instanceof HTMLElement && _headShownOn === tab && $headNav && $headNav.offsetWidth > 0
      && (!HEAD.move || _repressAnims.has(HEAD.move)) && typeof $headInd.animate === "function") {
    stopIndicator($headInd, HEAD);
    const { x, w, h } = tabBox(link);
    placeRect(x, w, h);
    // 직사각형은 옮겨 갈 때(moveRect)와 같은 비율로 줄여 잡는다(가로는 같은 높이의 원의 절반쯤, 세로는 RECT_AY)
    const frames = settleFrames({ c1: x + w / 2, w1: w, dir: 0, o: 0, k, p: 0, ax: w > 0 ? (0.5 * h) / w : 0, ay: RECT_AY });
    const [main, ...rest] = drawRect(frames, { duration: wobble });
    if (main) {
      _repressAnims.add(main);
      trackIndicator($headInd, main, [...rest, ...settle(link.querySelector("svg"))], HEAD);
    }
  }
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
    measureAtRest(sizeTabIndicator);   // 탭 바가 들어간 때 재면 좁아진 활성 원을 잰다
    positionTabIndicator(_curTabActive);
    _headShownOn = _headCurrent;   // 상단 바도 같은 탭이라 움직임 없이 다시 선다(배치가 바뀌어 탭의 폭이 달라졌을 수 있다)
    positionHeaderIndicator(_headCurrent);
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
      // bars.js moves the bars by a class and two lengths on <html> (`applyViewportShift`), also with no event of the window:
      // 0.6s after the keyboard's field loses focus, which is after a notice that field's save put up.
      barWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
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
