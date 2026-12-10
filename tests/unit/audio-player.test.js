// ── Unit tests for js/app/audio-player.js ────────────────────────────────────
// Run with: node --test tests/unit/audio-player.test.js
//
// audio-player.js builds the player DOM at module top level (window.appHelpers, #audio-bar), so the player UI is e2e's
// job (tests/e2e/test_audio.py). What IS unit-testable is three blocks: AUDIO_BOOKS, which books get an audio bar at all,
// PLAYER_LABELS, the bar's time readout and the name a screen reader reads for its open button, and AUDIO_ERROR_NOTICE,
// which notice the audio bar shows when a chapter's mp3 fails to load (ADR-016 D4, known-issues §26). Each block is sliced out (BEGIN/END markers, as in tab-history.test.js) and run in a vm; for AUDIO_ERROR_NOTICE
// the vm's Cache Storage, fetch, navigator and timers are stubs, so each case states what the device has saved and how
// the network answers, and checks which requests were sent.
//
// Coverage:
//   - 전례시편과 송가는 오디오 바를 보이지 않는다(2026-11-19, ADR-016 D4). 다른 책과 책 목록에 없는 책은 보인다
//   - 바의 시간 표시(「3:50」)와 플레이어 열기 단추의 이름(「플레이어 열기, 창세기 2장, 1분 23초 지남」, 설계 continuous-audio §4)
//   - 안내 문구 둘(사용자 결정 2026-11-07)과 오디오 목록의 키(머리말은 0장)
//   - 오프라인 안내는 세 조건이 모두 맞을 때만 보인다: 목록에 있는 장, 이 기기에 없는 mp3, 서버에 연결할 수 없음
//   - 오프라인 판단: navigator.onLine이 거짓이면 서버에 묻지 않는다. 참이면 HEAD 요청이 실패하거나
//     기다리는 시간을 넘길 때 오프라인이다. 서버가 응답하면 404여도 연결된 것이다
//   - 목록에 없는 장과 저장된 장은 네트워크에 묻지 않는다
//   - 목록은 Cache Storage의 사본을 먼저 읽고, 사본이 없을 때만 받는다. 읽지 못하면 「준비 중」이다
//   - 장을 떠나면(플레이어의 신호 중단) 기다리던 요청을 멈춘다
//   - 기다리는 시간과 플레이어의 신호는 목록의 본문을 다 읽을 때까지 지킨다(본문이 멈춘 목록, PR #520 리뷰)

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_PATH = path.resolve(__dirname, "../../js/app/audio-player.js");
const SOURCE = fs.readFileSync(SRC_PATH, "utf8");

function extractBlock(name) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = SOURCE.indexOf(begin);
  const endIdx = SOURCE.indexOf(end);
  if (startIdx < 0 || endIdx < 0) {
    throw new Error(`marker block ${name} not found in js/app/audio-player.js`);
  }
  return SOURCE.slice(startIdx, endIdx + end.length);
}

const BLOCK = extractBlock("AUDIO_ERROR_NOTICE");

const MANIFEST_URL = "/data/audio-manifest-v2.json";
const GEN_1 = "/data/audio/gen-1.mp3";
const TOB_1 = "/data/audio/tob-1.mp3";
const MANIFEST = { format: 1, entries: { "audio/gen-1.mp3": "sha256:a", "audio/sir-0.mp3": "sha256:b" } };

/** A Response-like answer: status and a JSON body. */
const response = (status, body = MANIFEST) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// ── Network stubs: (url, init) => Promise<Response-like> ──

/** Every request fails as fetch does with no connection. */
const offline = async () => { throw new TypeError("Failed to fetch"); };
/** The manifest downloads; every other request (the HEAD probe) fails. */
const manifestOnly = async (url) => {
  if (url === MANIFEST_URL) return response(200);
  throw new TypeError("Failed to fetch");
};
/** The server answers every request with this status. */
const answers = (status) => async () => response(status);
/** No answer until the request is aborted (a Wi-Fi with no internet). */
const hangs = (url, init) => new Promise((_, reject) => {
  init.signal.addEventListener("abort", () => reject(new Error("AbortError")));
});
/** The manifest's headers arrive, then its body stalls until the request is aborted; every other request fails. */
const manifestBodyStalls = async (url, init) => {
  if (url !== MANIFEST_URL) throw new TypeError("Failed to fetch");
  return {
    ok: true, status: 200,
    json: () => new Promise((_, reject) => {
      init.signal.addEventListener("abort", () => reject(new Error("AbortError")));
    }),
  };
};

/**
 * Run the block in a fresh vm.
 * @param {{ saved?: Map<string, object> | null, onLine?: boolean, network?: Function }} device
 *   saved: what Cache Storage holds, by URL (the manifest copy sw.js keeps, saved mp3s); null = no Cache Storage at all
 */
function load({ saved = new Map([[MANIFEST_URL, response(200)]]), onLine = true, network = offline } = {}) {
  /** @type {{ url: string, method: string, init: any }[]} */
  const requests = [];
  /** @type {{ fn: Function, ms: number, cleared?: boolean }[]} */
  const timers = [];
  const ctx = {
    navigator: { onLine },
    AbortController,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; },
    fetch: (url, init = {}) => {
      requests.push({ url, method: init.method || "GET", init });
      return network(url, init);
    },
    module: { exports: {} },
  };
  if (saved) ctx.caches = { match: async (url) => saved.get(url) };
  vm.createContext(ctx);
  vm.runInContext(`${BLOCK}\nmodule.exports = { AUDIO_NOTICE_TEXT, audioManifestKey, audioErrorNotice };`, ctx);
  return { ...ctx.module.exports, requests, timers };
}

/** The notice for a chapter whose mp3 failed to load, with the player's signal not aborted. */
function noticeFor(device, src, key) {
  const { audioErrorNotice } = device;
  return audioErrorNotice(src, key, new AbortController().signal);
}

/** Let pending promise callbacks run (the stubs answer in microtasks). */
const settle = () => new Promise((resolve) => setImmediate(resolve));

// ── 오디오 바를 보이는 책 ──

test("전례시편과 송가는 오디오 바를 보이지 않는다(2026-11-19, ADR-016 D4)", () => {
  const ctx = { module: { exports: {} } };
  vm.createContext(ctx);
  vm.runInContext(`${extractBlock("AUDIO_BOOKS")}\nmodule.exports = { bookHasAudio };`, ctx);
  const { bookHasAudio } = ctx.module.exports;
  // books.json의 해당 항목(공개 CI는 data/ 서브모듈을 받지 않는다)
  const books = [
    { id: "gen", division: "old_testament" },
    { id: "ps", division: "old_testament" },
    { id: "tob", division: "deuterocanon" },
    { id: "lps", division: "liturgical" },
    { id: "cant", division: "liturgical" },
  ];
  assert.equal(bookHasAudio("lps", books), false, "전례시편");
  assert.equal(bookHasAudio("cant", books), false, "송가");
  assert.equal(bookHasAudio("ps", books), true, "공동번역 시편은 녹음이 있다");
  assert.equal(bookHasAudio("tob", books), true, "토비트는 녹음이 없어도 오디오 바를 두고 「준비 중」 안내를 보인다");
  assert.equal(bookHasAudio("gen", null), true, "책 목록이 아직 없으면 전처럼 보인다");
  assert.equal(bookHasAudio("xyz", books), true, "책 목록에 없는 책도 전처럼 보인다");
});

// ── 바의 시간과 읽는 이름 ──

test("바의 시간 표시와 플레이어 열기 단추의 이름(설계 continuous-audio §4)", () => {
  const ctx = { module: { exports: {} } };
  vm.createContext(ctx);
  vm.runInContext(`${extractBlock("PLAYER_LABELS")}\nmodule.exports = { formatTime, elapsedSpeech, openLabel };`, ctx);
  const { formatTime, elapsedSpeech, openLabel } = ctx.module.exports;
  assert.equal(formatTime(230), "3:50");
  assert.equal(formatTime(NaN), "0:00", "길이를 아직 모른다");
  assert.equal(elapsedSpeech(83), "1분 23초");
  assert.equal(elapsedSpeech(23), "23초", "1분이 안 되면 초만");
  assert.equal(elapsedSpeech(NaN), "0초");
  assert.equal(elapsedSpeech(0), "0초");
  assert.equal(openLabel("창세기 2장", 83), "플레이어 열기, 창세기 2장, 1분 23초 지남");
  assert.equal(openLabel(null, 0), "플레이어 열기, 0초 지남", "목록에 없는 책은 이름을 뺀다");
});

// ── 문구와 키 ──

test("안내 문구: 오프라인 안내와 준비 중 안내(사용자 결정 2026-11-07)", () => {
  const { AUDIO_NOTICE_TEXT } = load();
  assert.equal(AUDIO_NOTICE_TEXT.offline, "인터넷에 연결하면 들을 수 있습니다.");
  assert.equal(AUDIO_NOTICE_TEXT.unavailable, "오디오 파일을 준비 중입니다.");
});

test("오디오 목록의 키: audio/<책>-<장>.mp3, 머리말은 0장", () => {
  const { audioManifestKey } = load();
  assert.equal(audioManifestKey("gen", 1), "audio/gen-1.mp3");
  assert.equal(audioManifestKey("sir", 0), "audio/sir-0.mp3");
});

// ── 오프라인(navigator.onLine이 거짓) ──

test("오프라인에서 목록에 있고 저장되지 않은 장은 오프라인 안내, 서버에 묻지 않는다", async () => {
  const device = load({ onLine: false });
  assert.equal(await noticeFor(device, GEN_1, "audio/gen-1.mp3"), "offline");
  assert.deepStrictEqual(device.requests, [], "목록은 Cache Storage의 사본을 읽고, 오프라인 판단에 요청을 보내지 않는다");
});

test("목록에 없는 장(토비트 1장)은 오프라인이어도 준비 중 안내, 네트워크에 묻지 않는다", async () => {
  const device = load({ onLine: false, network: answers(200) });
  assert.equal(await noticeFor(device, TOB_1, "audio/tob-1.mp3"), "unavailable");
  assert.deepStrictEqual(device.requests, []);
});

test("이 기기에 저장된 mp3가 재생되지 않으면 오프라인이어도 준비 중 안내", async () => {
  const saved = new Map([[MANIFEST_URL, response(200)], [GEN_1, response(200)]]);
  const device = load({ saved, onLine: false });
  assert.equal(await noticeFor(device, GEN_1, "audio/gen-1.mp3"), "unavailable");
  assert.deepStrictEqual(device.requests, []);
});

// ── 온라인으로 보이는 기기(navigator.onLine이 참): 서버에 묻는다 ──

test("인터넷이 없는 와이파이: onLine이 참이어도 HEAD 요청이 실패하면 오프라인 안내", async () => {
  const device = load({ onLine: true, network: offline });
  assert.equal(await noticeFor(device, GEN_1, "audio/gen-1.mp3"), "offline");
  assert.equal(device.requests.length, 1);
  assert.equal(device.requests[0].url, GEN_1);
  assert.equal(device.requests[0].method, "HEAD", "HEAD는 서비스 워커를 거치지 않는다(sw.js는 GET만 처리한다)");
  assert.equal(device.requests[0].init.cache, "no-store", "브라우저 HTTP 캐시가 대신 응답하지 않게 한다");
});

test("서버가 응답하면 404여도 연결된 것이라 준비 중 안내", async () => {
  for (const status of [404, 200, 503]) {
    const device = load({ onLine: true, network: answers(status) });
    assert.equal(await noticeFor(device, GEN_1, "audio/gen-1.mp3"), "unavailable", `HEAD ${status}`);
  }
});

test("서버가 기다리는 시간(5초) 안에 응답하지 않으면 오프라인 안내", async () => {
  const device = load({ onLine: true, network: hangs });
  let notice = null;
  noticeFor(device, GEN_1, "audio/gen-1.mp3").then((n) => { notice = n; });
  await settle();
  assert.equal(device.requests.length, 1, "HEAD 요청을 보내고 기다린다");
  assert.equal(notice, null, "응답이 없는 동안은 정하지 않는다");
  const timer = device.timers.find((t) => !t.cleared);
  assert.equal(timer.ms, 5000);
  timer.fn();
  await settle();
  assert.equal(notice, "offline");
});

// ── 목록 읽기 ──

test("Cache Storage에 목록 사본이 없으면 네트워크에서 받아 판단한다", async () => {
  const device = load({ saved: new Map(), onLine: true, network: manifestOnly });
  assert.equal(await noticeFor(device, GEN_1, "audio/gen-1.mp3"), "offline");
  assert.deepStrictEqual(device.requests.map((r) => `${r.method} ${r.url}`), [`GET ${MANIFEST_URL}`, `HEAD ${GEN_1}`]);
});

test("Cache Storage가 없는 환경에서도 목록을 받아 판단한다", async () => {
  const device = load({ saved: null, onLine: true, network: manifestOnly });
  assert.equal(await noticeFor(device, GEN_1, "audio/gen-1.mp3"), "offline");
});

test("목록을 읽지 못하면 준비 중 안내, 서버에 HEAD 요청을 보내지 않는다", async () => {
  const device = load({ saved: new Map(), onLine: true, network: offline });
  assert.equal(await noticeFor(device, GEN_1, "audio/gen-1.mp3"), "unavailable");
  assert.deepStrictEqual(device.requests.map((r) => r.method), ["GET"]);
});

test("목록을 받다가 본문이 멈추면 기다리는 시간(5초) 뒤 준비 중 안내, HEAD 요청은 보내지 않는다", async () => {
  // PR #520 리뷰: 응답 머리가 오면 타이머를 지워, 본문이 멈추면 안내가 나오지 않았다.
  const device = load({ saved: new Map(), onLine: true, network: manifestBodyStalls });
  let notice = null;
  noticeFor(device, GEN_1, "audio/gen-1.mp3").then((n) => { notice = n; });
  await settle();
  assert.equal(notice, null, "본문을 받는 동안은 정하지 않는다");
  const timer = device.timers.find((t) => !t.cleared);
  assert.ok(timer, "본문을 다 읽을 때까지 기다리는 시간의 타이머가 남아 있다");
  assert.equal(timer.ms, 5000);
  timer.fn();
  await settle();
  assert.equal(notice, "unavailable", "목록을 읽지 못했으므로 준비 중 안내");
  assert.deepStrictEqual(device.requests.map((r) => r.method), ["GET"]);
});

test("목록 형식이 잘못되면(entries 없음, JSON이 아님) 준비 중 안내", async () => {
  const broken = [
    response(200, { format: 1 }),
    response(200, null),
    { ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected token <"); } },
  ];
  for (const copy of broken) {
    const device = load({ saved: new Map([[MANIFEST_URL, copy]]), onLine: false });
    assert.equal(await noticeFor(device, GEN_1, "audio/gen-1.mp3"), "unavailable");
  }
});

// ── 장을 떠날 때 ──

test("장을 떠나면(플레이어의 신호 중단) 기다리던 HEAD 요청을 멈추고 확인을 끝낸다", async () => {
  const device = load({ onLine: true, network: hangs });
  const player = new AbortController();
  let settled = false;
  device.audioErrorNotice(GEN_1, "audio/gen-1.mp3", player.signal).then(() => { settled = true; });
  await settle();
  assert.equal(device.requests.length, 1);
  player.abort();
  await settle();
  assert.equal(device.requests[0].init.signal.aborted, true, "요청이 취소된다");
  assert.equal(settled, true, "확인이 끝나서 화면 코드가 신호를 보고 안내를 버린다");
  assert.ok(device.timers.every((t) => t.cleared), "기다리는 시간의 타이머도 지운다");
});

test("장을 떠나면 받고 있던 목록의 본문 읽기도 멈추고 확인을 끝낸다", async () => {
  // PR #520 리뷰: 응답 머리가 오면 플레이어의 신호를 떼어, 장을 떠나도 본문 읽기가 남았다.
  const device = load({ saved: new Map(), onLine: true, network: manifestBodyStalls });
  const player = new AbortController();
  let settled = false;
  device.audioErrorNotice(GEN_1, "audio/gen-1.mp3", player.signal).then(() => { settled = true; });
  await settle();
  assert.equal(settled, false, "본문을 받는 동안은 끝나지 않는다");
  player.abort();
  await settle();
  assert.equal(device.requests[0].init.signal.aborted, true, "목록 요청이 취소된다");
  assert.equal(settled, true);
  assert.ok(device.timers.every((t) => t.cleared), "기다리는 시간의 타이머도 지운다");
});
