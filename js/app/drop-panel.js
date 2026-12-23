// @ts-check
"use strict";

// ── 상단 바 아래로 내려오는 패널(ADR-058 §3, ADR-062 §6) ──
// 작은 화면의 월간 달력(calendar.js)과 모든 화면의 장 고르기 패널(views.js, ADR-099 §3)이 함께 쓴다. 패널은 상단 바의 첫째 줄(#app-header) 바로 아래에서 화면 폭으로 펼쳐지고, 그
// 아래의 화면(#app)을 패널 맨 아래 구분선의 위 끝까지 밀어 낸다. 첫째 줄과 패널이 맨 위 층이고 밀려난 화면이 그 아래 층이다. 전례독서의 탭 줄(상단 바의
// 둘째 줄, #lect-tabs-slot)도 아래 층이라 화면과 같은 길이만큼 밀려난다(사용자 결정 2026-11-30. 그전에는 패널이 탭 줄 아래로 내려왔다). 탭 줄이 없는
// 화면에서는 첫째 줄의 아래 끝이 상단 바의 아래 끝이다. 뒤를 막지 않아 밀려난 화면은 그대로 스크롤하고 누를 수 있다(사용자 결정 2026-11-28).
// 밀기는 옮기기(transform)라 문서의 배치, 스크롤 값, 스크롤 고정은 그대로다. 그래서 맨 위 줄은 여전히 배치에서 상단 바 바로 아래에 있는 줄이고, 화면에서는
// 그 줄이 패널(전례독서는 밀려난 탭 줄) 바로 아래에 보인다. 줄의 자리를 화면에서 잴 때(getBoundingClientRect)는 밀어 낸 길이가 더해져 있으므로 `pushedBy`를 더해 견준다. 움직임은
// CSS의 전환(transition)이 패널이 펼쳐지고 접히는 것과 같은 시간과 속도로 맡는다(CSS `html.drop-push`).
// 패널은 상단 바 뒤에 둔다. 패널은 Tab을 가두지 않아 문서의 차례대로 가므로 상단 바, 패널, 화면의 차례여야 한다. 제목 칸(#page-title)에는 두지 않는다. 그 칸에
// `container-type`이 있으면 고정 위치(position: fixed)가 화면이 아니라 그 칸을 기준으로 잡힌다(2026-11-28까지 달력이 그랬다).
// IIFE + window 이름 공간은 helpers.js와 같다(ADR-018). 끝의 export는 ESM 표시다(ADR-019).

(() => {
  const { LARGE_LAYOUT_QUERY } = window.appHelpers;
  const { barBottom, barShift, onBarResize } = window.appBars;

  /** 패널이 화면을 밀어 낸 길이를 CSS에 알리는 변수. 값은 `dropLength`다. */
  const DROP_HEIGHT_VAR = "--drop-h";
  /** 화면을 밀어 낸 동안 문서 뿌리에 붙는 클래스. */
  const PUSH_CLASS = "drop-push";
  /** 큰 화면의 팝오버와 제목 사이, 팝오버와 화면 가장자리 사이(px). 작은 화면에서는 패널의 아래 끝과 화면 아래 끝 사이다. */
  const POPOVER_GAP = 8;
  /** 패널이 접히는 움직임의 시간보다 조금 길게. 움직임이 끝났다는 알림이 오지 않아도(탭이 뒤로 간 때) 이때 숨긴다. */
  // 큰 화면의 장 고르기 패널은 팝오버처럼 0.4초에 사라진다(--popover-out-duration, ADR-099 §3). 그보다 길어야 움직임을 자르지 않는다
  const CLOSE_FALLBACK_MS = 450;

  /** @type {HTMLElement | null} */
  let backing = null;

  /** 패널이 내려오는 자리: 상단 바 첫째 줄의 아래 끝(px). 그 아래의 탭 줄은 화면과 함께 밀려난다. */
  function rowBottom() {
    return document.getElementById("app-header")?.getBoundingClientRect().bottom ?? barBottom();
  }

  /**
   * 패널을 상단 바 바로 뒤에 넣는다. 처음이면 밀려난 화면을 덮는 바탕도 만든다. 화면이 밀려나면 상단 바에 가려져 있던 줄이 상단 바 아래로 나온다. 패널이
   * 그 자리를 덮지만, 좁은 패널의 양옆(가로 화면), 펼치는 동안 패널의 자르기보다 화면의 옮기기가 앞서는 프레임(아이폰 Safari는 옮기기를 합성 스레드에서
   * 움직인다, pitfalls §44)에는 그 줄이 비친다. 바탕은 화면과 같은 옮기기로 움직여 아래 끝이 늘 밀려난 화면의 위 끝에 있다. 쉴 때는 높이가 0이다(CSS).
   * @param {HTMLElement} panel
   */
  function mount(panel) {
    const bar = document.getElementById("sticky-group");
    if (!backing) {
      backing = document.createElement("div");
      backing.className = "drop-backing";
      backing.setAttribute("aria-hidden", "true");
      if (bar) bar.after(backing);
      else document.body.append(backing);
    }
    backing.after(panel);
  }

  /**
   * 화면을 밀어 낼 길이(px): 첫째 줄의 아래 끝에서 패널 맨 아래 구분선(CSS `.drop-panel::after`)의 위 끝까지. 화면(탭 줄이 있으면 탭 줄)의 맨 위 1px은 구분선 밑에 들어간다.
   * 두 끝을 맞닿게만 두면 브라우저가 소수 자리의 두 끝을 따로 화면의 점에 맞춰 한 점까지 벌어지고, 그 틈으로 상단 바에 가려져 있던 줄의 글자가
   * 비쳤다(사용자 보고 2026-11-28). 패널의 위 끝은 첫째 줄의 아래 끝을 내림한 자리라(`place`) 이 길이는 패널의 높이와 같지 않다. 패널은 옮기지
   * 않으므로(자르기만 움직인다) 펼치는 중에도 다 펼친 패널의 아래 끝을 잰다.
   * @param {HTMLElement} panel
   */
  function dropLength(panel) {
    const line = parseFloat(getComputedStyle(panel, "::after").height) || 0;
    return Math.max(panel.getBoundingClientRect().bottom - line - rowBottom(), 0);
  }

  /**
   * 패널의 자리와 높이 제한을 잡는다. 작은 화면에서는 상단 바 첫째 줄 바로 아래, 큰 화면에서는 패널을 연 단추(`trigger`) 아래 가운데의 팝오버다.
   * `full`이면 큰 화면에서도 상단 바(큰 화면은 제목 줄까지) 바로 아래의 창 폭 패널이다. 장 고르기 패널이 그렇다(ADR-099 §3).
   * @param {HTMLElement} panel
   * @param {HTMLElement | null} trigger
   * @param {number} [maxHeight]  패널이 이보다 높아지지 않는다(px). 화면이 낮으면 그보다 낮다.
   * @param {{ full?: boolean }} [opts]
   */
  function place(panel, trigger, maxHeight = Infinity, opts = {}) {
    if (opts.full || !window.matchMedia(LARGE_LAYOUT_QUERY).matches) {
      // 패널은 내림으로 잰다. 올림하면 상단 바의 아래 끝(예: 60.6px)과 패널 사이에 1px이 안 되는 틈이 생겨 패널이 내려오는 동안 선처럼 보였다(사용자
      // 보고 2026-11-27). 패널이 상단 바를 1px 안쪽으로 덮는 것은 보이지 않는다
      // iOS가 보이는 영역을 내린 동안(known-issues §88)은 상단 바가 그만큼 내려가 있다. 그 길이를 빼고 자리를 잡으면 CSS가 패널과 바탕을
      // 상단 바와 같은 길이(--vv-shift)만큼 옮겨, 스크롤해 그 길이가 바뀌어도 패널이 상단 바를 따라간다
      const top = Math.floor(Math.max(rowBottom() - barShift(), 0));
      panel.style.left = "";
      panel.style.top = `${top}px`;
      // 화면에 고정한 그라디언트(이슈 #1049)를 패널의 자리에 맞춰 그리는 데 쓴다(css/style.css `--drop-panel-bg`). CSS는 `top`을 읽을 수 없다
      panel.style.setProperty("--drop-top", `${top}px`);
      // 바탕은 내림하지 않는다. 바탕의 아래 끝(위 끝과 밀어 낸 길이)이 밀려난 화면의 위 끝(상단 바의 아래 끝과 같은 길이)과 같아야, 패널의 높이가
      // 바뀌어 화면이 따라가는 동안 둘 사이로 상단 바에 가려져 있던 줄이 비치지 않는다. 바탕의 위 끝은 상단 바 뒤라 보이지 않는다. 탭 줄이 있으면
      // 바탕은 탭 줄 밑에서 시작한다. 밀려나는 탭 줄은 상단 바 묶음 안이라 바탕보다 위에 그려진다
      if (backing) {
        const backingTop = Math.max(barBottom() - barShift(), 0);
        backing.style.top = `${backingTop}px`;
        backing.style.setProperty("--drop-top", `${backingTop}px`);
      }
      // 화면이 낮으면 패널이 화면 아래까지 온다. 홈 표시줄의 자리는 비운다
      const room = Math.max(window.innerHeight - top - POPOVER_GAP, 0);
      panel.style.maxHeight = `min(${Math.min(room, maxHeight)}px, calc(${room}px - env(safe-area-inset-bottom, 0px)))`;
      // 밀어 낸 길이는 상단 바의 아래 끝의 소수 자리에 따라 달라진다(`dropLength`). 상단 바만 바뀌면(다시 그리거나 창 크기가 바뀔 때) 패널의 크기는
      // 그대로라 ResizeObserver가 부르지 않으므로 여기서도 다시 잰다
      if (document.documentElement.classList.contains(PUSH_CLASS)) {
        document.documentElement.style.setProperty(DROP_HEIGHT_VAR, `${dropLength(panel)}px`);
      }
      return;
    }
    if (!trigger) return;
    const r = trigger.getBoundingClientRect();
    const half = panel.offsetWidth / 2;
    const center = Math.min(Math.max(r.left + r.width / 2, half + POPOVER_GAP), window.innerWidth - half - POPOVER_GAP);
    // 패널을 여는 단추는 상단 바 안에 있다. 작은 화면처럼 상단 바가 내려간 길이를 빼고, CSS가 그만큼 옮긴다
    const top = Math.round(r.bottom - barShift() + POPOVER_GAP);
    panel.style.top = `${top}px`;
    panel.style.left = `${Math.round(center)}px`;
    panel.style.maxHeight = `${Math.min(Math.max(window.innerHeight - top - POPOVER_GAP, 0), maxHeight)}px`;
  }

  /** 자리와 높이 제한을 지운다. 다음에 열 때 다시 잰다. @param {HTMLElement} panel */
  function clearPlace(panel) {
    panel.style.top = "";
    panel.style.removeProperty("--drop-top");
    panel.style.left = "";
    panel.style.maxHeight = "";
  }

  /** 패널이 지금 화면을 밀어 낸 길이(px). 움직이는 중에는 그 순간의 값이다. */
  function pushedBy() {
    const app = document.getElementById("app");
    const t = app ? getComputedStyle(app).transform : "none";
    return t && t !== "none" ? new DOMMatrixReadOnly(t).m42 : 0;
  }

  /** 화면을 밀어 내거나 되돌리는 중인가. 그동안은 `pushedBy`가 중간값이다. */
  function pushMoving() {
    const app = document.getElementById("app");
    return (app?.getAnimations?.() ?? []).some((a) => "transitionProperty" in a && a.playState === "running");
  }

  /** 화면, 탭 줄, 그 위를 덮는 바탕이 움직이는 중이면 끝으로 보낸다. 패널의 높이가 바뀌거나 패널이 숨을 때 화면이 움직이지 않고 따라가게 한다. */
  function finishPushMotion() {
    for (const node of [document.getElementById("app"), document.getElementById("lect-tabs-slot"), backing]) {
      for (const a of node?.getAnimations?.() ?? []) if ("transitionProperty" in a) a.finish();
    }
  }

  /**
   * 밀려난 화면의 주석 툴팁을 닫는다. 툴팁은 창에 고정된 자리라 스크롤만 따라가고, 화면을 옮기기로 밀거나 올리면 어절에서 떨어져 남는다(패널을 열면
   * 패널 밑에 가리고, 닫으면 엉뚱한 줄 위에 뜬다. 코드 리뷰 2026-11-28). 아이콘을 누르는 것은 툴팁 바깥을 누르는 것이기도 해 citations.js의 바깥
   * 누르기 처리도 닫지만, 패널의 높이가 바뀌거나 라우터가 패널을 숨길 때처럼 누르지 않고 화면이 움직이기도 한다. 포커스는 옮기지 않는다(패널이나 아이콘이 받는다).
   */
  function dropNoteTooltip() {
    window.appCitations?.hideNoteTooltip();
  }

  /**
   * 패널이 화면을 밀어 내거나(`panel`) 제자리로 올린다(null). 올리는 움직임이 끝나거나 패널이 숨으면 `settle`이 정리한다.
   * @param {HTMLElement | null} panel
   */
  function push(panel) {
    const root = document.documentElement;
    if (panel) root.style.setProperty(DROP_HEIGHT_VAR, `${dropLength(panel)}px`);
    root.classList.toggle(PUSH_CLASS, !!panel);
    dropNoteTooltip();
  }

  /** 패널이 숨었다(접힌 뒤, 움직임 없이 닫을 때, 라우터가 다른 화면으로 가며 패널을 바로 숨길 때). 화면을 움직임 없이 제자리에 두어, 새 화면이 올라가는 움직임을 이어받지 않는다. */
  function settle() {
    const root = document.documentElement;
    // 움직임 없이 닫으면(움직임을 줄인 설정, 경계를 넘을 때) `push(null)`을 거치지 않고 여기서 화면이 올라간다
    const pushed = root.classList.contains(PUSH_CLASS);
    root.classList.remove(PUSH_CLASS);
    finishPushMotion();
    root.style.removeProperty(DROP_HEIGHT_VAR);
    if (pushed) dropNoteTooltip();
  }

  /**
   * 패널이 숨으면 화면을 제자리에 두고, 패널의 높이가 바뀌면 밀려난 화면이 패널이 펼쳐질 때와 같은 움직임으로 따라가게 한다(CSS `html.drop-push`의 전환,
   * 사용자 결정 2026-11-28). 패널이 줄어 화면이 올라가는 동안 패널과 화면 사이는 화면과 같이 움직이는 바탕(`.drop-backing`, 높이는 새 길이)이 덮는다.
   * 패널이 열린 채 상단 바의 크기만 바뀌면(이어 읽기 배너나 구분 탭이 나타날 때, 글자 크기나 상태 표시줄의 높이가 바뀔 때, 글꼴이 늦게 들어올 때) 창
   * 크기는 그대로라 패널의 창 크기 처리가 부르지 않는다. 그때 `replace`로 패널의 자리와 밀어 낸 길이를 다시 잡는다(known-issues §83, §98). 패널마다 따로
   * 상단 바를 지켜보던 것을 여기로 모아, 새 패널도 이 함수를 부르면 상단 바를 따라간다.
   * @param {HTMLElement} panel
   * @param {() => boolean} isOpen
   * @param {() => void} replace  패널의 자리를 다시 잡는 함수. 패널이 열린 동안에만 부른다
   */
  function track(panel, isOpen, replace) {
    onBarResize(() => {
      if (isOpen()) replace();
    });
    new MutationObserver(() => {
      if (!panel.hidden) return;
      // 밀기는 패널들이 함께 쓴다. 이 패널이 접히는 사이 다른 패널이 열려 화면을 밀었으면(장 고르기 패널이 접히는 동안 캘린더로 가 달력을 연 때) 그 밀기를 풀지 않는다
      const other = [...document.querySelectorAll(".drop-panel:not([hidden]):not(.drop-closing)")].some((p) => p !== panel);
      if (!other) settle();
    }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    if (typeof ResizeObserver !== "function") return;
    new ResizeObserver(() => {
      const root = document.documentElement;
      if (!isOpen() || !root.classList.contains(PUSH_CLASS)) return;
      // 1px이 안 되는 차이도 따라간다. 화면의 위 끝이 패널의 아래 끝에서 떨어지면 그 틈이 비친다
      const h = dropLength(panel);
      if (Math.abs(h - (parseFloat(root.style.getPropertyValue(DROP_HEIGHT_VAR)) || 0)) < 0.01) return;
      root.style.setProperty(DROP_HEIGHT_VAR, `${h}px`);
      dropNoteTooltip();
    }).observe(panel);
  }

  /**
   * 패널을 위로 접으며 닫는다. 밀려난 화면도 함께 올라간다. 패널 자신의 움직임이 끝나면 `finalizeHide`로 숨긴다. 돌려주는 함수는 접는 중에 다시 열 때
   * 접기를 멈춘다.
   * @param {HTMLElement} panel
   * @param {string} closingClass  접히는 동안 패널에 붙는 클래스(CSS가 움직임을 준다)
   * @param {() => void} finalizeHide
   * @returns {() => void}
   */
  function foldUp(panel, closingClass, finalizeHide) {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const cancel = () => {
      clearTimeout(timer);
      panel.removeEventListener("animationend", done);
      panel.classList.remove(closingClass);
    };
    /** @param {Event} [e] */
    function done(e) {
      // 안의 내용이 올라가는 움직임의 끝도 패널로 올라온다. 패널 자신의 움직임이 끝날 때 숨긴다
      if (e instanceof Event && e.target !== panel) return;
      cancel();
      finalizeHide();
    }
    panel.classList.add(closingClass);
    push(null);
    panel.addEventListener("animationend", done);
    timer = setTimeout(done, CLOSE_FALLBACK_MS);
    return cancel;
  }

  window.appDropPanel = {
    POPOVER_GAP, mount, place, clearPlace, dropLength, pushedBy, pushMoving, finishPushMotion, push, settle, track, foldUp,
  };
})();

export {};
