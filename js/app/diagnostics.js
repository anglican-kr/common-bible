// @ts-check
"use strict";

// 진단 정보(ADR-077 §4, §5). 설정 「디버그 모드」의 「보내기」가 재생 기록, 동기화 기록, 화면 진단 정보를 한 텍스트 파일로 묶어 기기의
// 공유 창에 넘긴다. 받는 곳은 help@anglican.kr이고, 운영자 서버는 받지 않는다. settings-ui.js가 「보내기」를 누를 때 import()로
// 불러온다. Leaf module: no imports, nothing runs at load; the clock, the logs and the browser come in as arguments.

/** 진단 정보를 받는 곳(ADR-077 §4). 바꾸면 ⓘ 설명, 확인 창, 개인정보처리방침을 함께 고친다. */
export const HELP_ADDRESS = "help@anglican.kr";

/** 보고서의 첫 줄과 공유 글의 첫머리. 받는 쪽은 이것과 파일 이름으로 진단 메일을 나눈다(ADR-077 §7). */
export const REPORT_TITLE = "Via Media 진단 정보";

/** 공유 창에 파일과 함께 넘기는 글. 메일 앱은 본문에 넣는다. */
export const SHARE_TEXT = `${REPORT_TITLE}입니다. ${HELP_ADDRESS}로 보내 주세요.`;

/** @param {number} n */
const pad = (n) => String(n).padStart(2, "0");

/**
 * 만든 때를 기기의 시각으로(「2026-12-11 18:05」).
 * @param {Date} d
 */
export function reportTime(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 파일 이름에는 앱 이름과 만든 때만 쓴다(ADR-077 §4). 「Via-Media-진단-20261211-1805.txt」
 * @param {Date} d
 */
export function reportFileName(d) {
  return `Via-Media-진단-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.txt`;
}

// Text the app did not choose can reach a log: an error's message, a server's reply. Before the report leaves the device,
// addresses and token-shaped values are masked once more (ADR-077 §5). Google's access tokens start "ya29." and its
// refresh tokens "1//".
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const GOOGLE_TOKEN = /\b(?:ya29\.|1\/\/)[\w.~+/=-]+/g;
const BEARER = /(Bearer\s+)[\w.~+/=-]+/gi;
const URL_TOKEN = /([?&#](?:access_token|refresh_token|id_token|token|code)=)[^&#\s]+/gi;

/**
 * 이메일 주소와 토큰 모양의 값을 가린다.
 * @param {string} text
 */
export function scrubReport(text) {
  return text
    .replace(EMAIL, "[이메일]")
    .replace(GOOGLE_TOKEN, "[토큰]")
    .replace(BEARER, "$1[토큰]")
    .replace(URL_TOKEN, "$1[토큰]");
}

/**
 * 세 기록을 재생 기록, 동기화 기록, 화면 진단 정보의 차례로 한 글에 담는다(ADR-077 §4). 머리에는 빌드, 만든 때, 기기를 적는다.
 * dev 호스트에서 「드라이브 확인」을 했으면(drive-check.js) 그 결과를 맨 끝 절에 담는다. 하지 않았으면 그 절이 없다.
 * @param {{ now: Date, build: string, device: string, standalone: boolean, play: string, sync: string, screen: string, drive?: string }} parts
 *   build: 앱과 데이터의 빌드 한 줄(helpers.js `versionFooter`의 `label`). 빈 기록은 「(없음)」이다.
 */
export function buildReport({ now, build, device, standalone, play, sync, screen, drive = "" }) {
  /** @param {string} log */
  const body = (log) => log.trim() || "(없음)";
  return scrubReport([
    REPORT_TITLE,
    `빌드 ${build}`,
    `만든 때 ${reportTime(now)}`,
    `기기 ${device}${standalone ? ", 홈 화면 앱" : ""}`,
    "",
    "== 재생 기록 ==",
    body(play),
    "",
    "== 동기화 기록 ==",
    body(sync),
    "",
    "== 화면 진단 정보 ==",
    body(screen),
    "",
    ...(drive.trim() ? ["== 드라이브 확인 ==", drive.trim(), ""] : []),
  ].join("\n"));
}

/**
 * 공유 창으로 넘기고, 공유 창이 없으면 복사한다(ADR-077 §4). 「동의하고 보내기」를 누른 그 자리에서 부른다. 공유 창은 누른 직후에만
 * 열 수 있어, 글은 미리 만들어 둔다.
 * - "shared": 공유 창에서 보낼 곳을 골랐다
 * - "cancelled": 공유 창을 닫았다
 * - "copied": 파일을 공유할 수 없어 글을 복사했다
 * - "manual": 복사도 거절되었다. 사용자가 손으로 복사한다
 * @param {string} text
 * @param {string} fileName
 * @param {{ navigator: Pick<Navigator, "share" | "canShare" | "clipboard">, File?: typeof File }} env
 * @returns {Promise<"shared" | "cancelled" | "copied" | "manual">}
 */
export async function sendReport(text, fileName, env) {
  const nav = env.navigator;
  /** @type {ShareData | null} */
  let data = null;
  try {
    if (env.File) data = { files: [new env.File([text], fileName, { type: "text/plain" })], title: REPORT_TITLE, text: SHARE_TEXT };
  } catch { /* no File constructor: copy */ }
  if (data && typeof nav.share === "function" && typeof nav.canShare === "function" && nav.canShare(data)) {
    try {
      await nav.share(data);
      return "shared";
    } catch (e) {
      // A DOMException; not every engine makes it an Error, so read the name only.
      if (/** @type {{ name?: unknown } | null} */ (e)?.name === "AbortError") return "cancelled";
      // Refused (the gesture ran out) or failed: copy instead.
    }
  }
  try {
    await nav.clipboard.writeText(text);
    return "copied";
  } catch {
    return "manual";
  }
}
