// Unit tests for css/style.css's color tokens (ADR-088, DESIGN.md §2): every season's background in both themes keeps the
// text on it readable, and the pages that carry their own copy of the tokens carry the same values.
// Run with: node --test tests/unit/style.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const CSS = read("css/style.css").replace(/\/\*[\s\S]*?\*\//g, "");
const SEASONS = ["advent", "christmas", "lent", "easter", "ordinary"];

/** The source without its at-rule blocks: a fallback inside @media or @supports is not the token's usual value. */
function topLevel(source) {
  let out = "", i = 0;
  while (i < source.length) {
    if (source[i] !== "@") { out += source[i++]; continue; }
    let depth = 0;
    for (; i < source.length; i++) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}" && --depth === 0) { i++; break; }
      else if (source[i] === ";" && depth === 0) { i++; break; }
    }
  }
  return out;
}
/** The custom properties a rule with exactly this selector sets, all such rules together. */
function tokens(source, selector) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const m of source.matchAll(/(?<=^|[{}])\s*([^{}]+?)\s*\{([^{}]*)\}/g)) {
    if (m[1] !== selector) continue;
    for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  }
  return out;
}
const TOP = topLevel(CSS);
const LIGHT = tokens(TOP, ":root");
const DARK = { ...LIGHT, ...tokens(TOP, '[data-theme="dark"]') };
/** The tokens of a theme in a season; no season is 「절기에 맞춰 바탕색 적용」 off. */
function palette(dark, season) {
  const t = { ...(dark ? DARK : LIGHT) };
  if (season) Object.assign(t, tokens(TOP, `${dark ? '[data-theme="dark"]' : ""}[data-season="${season}"]`));
  return t;
}
/** A token's color, following var(). */
function hex(t, name) {
  let v = t[name];
  for (let i = 0; i < 5 && /^var\(/.test(v ?? ""); i++) v = t[v.match(/^var\((--[\w-]+)\)$/)[1]];
  assert.match(v ?? "", /^#[0-9a-f]{6}$/i, `${name}: ${v}`);
  return v;
}
const luminance = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
/** WCAG contrast of two colors. */
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const mix = (a, b, share) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * share + parseInt(b.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, "0")).join("")}`;

const CASES = [false, true].flatMap((dark) => [null, ...SEASONS].map((season) => ({ dark, season, name: `${dark ? "다크" : "라이트"} ${season ?? "종이"}` })));

test("다섯 절기와 종이의 바탕, 카드 위에서 글자가 4.5:1 이상이다", async (t) => {
  for (const { dark, season, name } of CASES) {
    await t.test(name, () => {
      const p = palette(dark, season);
      for (const text of ["--text", "--text-secondary", "--text-tertiary", "--rubric", "--danger-text", "--accent"]) {
        for (const ground of ["--bg", "--bg-card"]) {
          const c = contrast(hex(p, text), hex(p, ground));
          assert.ok(c >= 4.5, `${text} on ${ground}: ${c.toFixed(2)}`);
        }
      }
      // --bg is also the text on the accent fill (DESIGN.md §2)
      assert.ok(contrast(hex(p, "--bg"), hex(p, "--accent")) >= 4.5, "--bg on --accent");
      assert.ok(contrast(hex(p, "--on-solid"), hex(p, "--solid")) >= 4.5, "--on-solid on --solid");
    });
  }
});

test("캘린더의 날짜 칸, 시작 화면의 십자가도 읽힌다", async (t) => {
  for (const { dark, season, name } of CASES) {
    await t.test(name, () => {
      const p = palette(dark, season);
      const share = Number(p["--cal-date-bg"].match(/^color-mix\(in srgb, var\(--text\) (\d+)%, var\(--bg\)\)$/)[1]) / 100;
      const cell = mix(hex(p, "--text"), hex(p, "--bg"), share);
      assert.ok(contrast(hex(p, "--text-secondary"), cell) >= 4.5, "날짜 칸의 보조 글자");
      assert.notEqual(cell, hex(p, "--bg"));
      assert.ok(contrast(hex(p, "--launch-cross"), hex(p, "--home-top")) >= 7, "시작 화면의 십자가");
    });
  }
});

test("다크의 떠 있는 층은 절기의 바탕보다 조금 밝고, 그 위의 글자와 아이콘이 4.5:1 이상이다", () => {
  const [, white, alpha] = DARK["--glass-bg"].match(/^color-mix\(in srgb, color-mix\(in srgb, #ffffff (\d+)%, var\(--bg\)\) (\d+)%, transparent\)$/).map(Number);
  for (const season of [null, ...SEASONS]) {
    const p = palette(true, season);
    const layer = mix("#ffffff", hex(p, "--bg"), white / 100);
    // Over the page: the layer lets a little of --bg through
    const shown = mix(layer, hex(p, "--bg"), alpha / 100);
    assert.ok(luminance(shown) > luminance(hex(p, "--bg")), `${season}: ${shown}`);
    for (const text of ["--text", "--text-secondary"]) {
      const c = contrast(hex(p, text), shown);
      assert.ok(c >= 4.5, `${text}, ${season ?? "종이"}: ${c.toFixed(2)}`);
    }
  }
  // 고르지 않은 탭과 검색 원형의 아이콘은 같은 색이다(ADR-088 §6)
  const color = (selector) => CSS.match(new RegExp(`(?<=^|[{}])\\s*${selector} \\{[^{}]*?[;{\\s]color:\\s*([^;]+);`))?.[1];
  assert.equal(color("\\.tab-item"), "var(--text-secondary)");
  assert.equal(color("#tab-search"), "var(--text-secondary)");
});

test("라이트의 떠 있는 층도 절기의 바탕에서 만들어 바탕보다 조금 밝고, 그 위의 아이콘이 4.5:1 이상이다", () => {
  // 바탕(--bg)에 흰색을 섞은 색의 반투명(사용자 결정 2026-12-25, 이슈 #1201). 다크와 같은 식이다
  const [, white, alpha] = LIGHT["--glass-bg"].match(/^color-mix\(in srgb, color-mix\(in srgb, #ffffff (\d+)%, var\(--bg\)\) (\d+)%, transparent\)$/).map(Number);
  for (const season of [null, ...SEASONS]) {
    const p = palette(false, season);
    const shown = mix(mix("#ffffff", hex(p, "--bg"), white / 100), hex(p, "--bg"), alpha / 100);
    assert.ok(luminance(shown) > luminance(hex(p, "--bg")), `${season}: ${shown}`);
    for (const text of ["--text", "--text-secondary"]) {
      const c = contrast(hex(p, text), shown);
      assert.ok(c >= 4.5, `${text}, ${season ?? "종이"}: ${c.toFixed(2)}`);
    }
  }
});

test("고른 탭의 원은 두 테마가 같은 식(본문 색을 옅게 깐 것)이고, 그 위의 고른 아이콘이 4.5:1 이상이다", () => {
  // ADR-088 §6: 루브릭이 아니라 본문 색. 유리 위에 깔려 유리의 색조를 물려받는다
  for (const dark of [false, true]) {
    const t = dark ? DARK : LIGHT;
    const share = Number(t["--selected-tint"].match(/^color-mix\(in srgb, var\(--text\) (\d+)%, transparent\)$/)[1]) / 100;
    const [, white, alpha] = t["--glass-bg"].match(/#ffffff (\d+)%, var\(--bg\)\) (\d+)%/).map(Number);
    for (const season of [null, ...SEASONS]) {
      const p = palette(dark, season);
      const glass = mix(mix("#ffffff", hex(p, "--bg"), white / 100), hex(p, "--bg"), alpha / 100);
      const circle = mix(hex(p, "--text"), glass, share);
      const c = contrast(hex(p, "--text"), circle);
      assert.ok(c >= 4.5, `${dark ? "다크" : "라이트"} ${season ?? "종이"}: ${c.toFixed(2)}`);
      assert.notEqual(circle, glass);
    }
  }
  assert.equal(LIGHT["--selected-tint"], DARK["--selected-tint"]);
});

test("검색어 강조 위의 글자도 4.5:1 이상이다", () => {
  const rule = (selector) => {
    const body = [...CSS.matchAll(/(?<=^|[{}])\s*([^{}]+?)\s*\{([^{}]*)\}/g)].find((m) => m[1] === selector)?.[2] ?? "";
    const [r, g, b, a] = body.match(/background:\s*rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/).slice(1).map(Number);
    return { tint: `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`, share: a, body };
  };
  assert.match(rule("mark.search-highlight").body, /color: var\(--text\)/);
  for (const { dark, season, name } of CASES) {
    const { tint, share } = rule(`${dark ? '[data-theme="dark"] ' : ""}mark.search-highlight`);
    const p = palette(dark, season);
    const c = contrast(hex(p, "--text"), mix(tint, hex(p, "--bg"), share));
    assert.ok(c >= 4.5, `${name}: ${c.toFixed(2)}`);
  }
});

test("바탕의 값은 디자인 문서의 표와 같다", () => {
  const doc = read("DESIGN.md");
  for (const { dark, season } of CASES.filter((c) => c.season)) {
    const p = palette(dark, season);
    for (const name of ["--bg", "--home-top"]) assert.ok(doc.includes(`\`${hex(p, name)}\``), `DESIGN.md에 ${season} ${name} ${hex(p, name)}가 없다`);
  }
});

test("index.html, privacy.html, js/licenses.html이 따로 가진 색은 style.css와 같다", () => {
  for (const [file, names] of [["index.html", ["--paper", "--bg-card", "--text", "--text-secondary", "--accent", "--border"]], ["privacy.html", ["--text", "--border", "--accent"]],
    ["js/licenses.html", ["--text", "--border", "--accent"]]]) {
    const html = read(file);
    const style = html.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [selector, main] of [[":root", LIGHT], ['[data-theme="dark"]', DARK]]) {
      const own = tokens(style, selector);
      for (const n of names) assert.equal(own[n], main[n], `${file} ${selector} ${n}`);
      if (file !== "index.html") assert.equal(own["--bg"], main["--paper"], `${file} ${selector} --bg`);
    }
    const metas = [...html.matchAll(/<meta name="theme-color" content="([^"]+)" media="\(prefers-color-scheme: (light|dark)\)">/g)].map((m) => [m[2], m[1]]);
    assert.deepEqual(metas, [["light", LIGHT["--paper"]], ["dark", DARK["--paper"]]], file);
  }
});

test("테마색 네 가지는 남아 있지 않다(ADR-088 §5)", () => {
  for (const file of ["css/style.css", "index.html", "privacy.html"]) {
    assert.doesNotMatch(read(file), /data-color-scheme|--theme\b/, file);
  }
});

test("루브릭 색은 읽는 글의 표지와 지시문에만 쓴다(ADR-088 §5, §6)", () => {
  const users = [...CSS.matchAll(/(?<=^|[{}])\s*([^{}]+?)\s*\{([^{}]*)\}/g)].filter((m) => /var\(--rubric\)/.test(m[2])).map((m) => m[1].replace(/\s+/g, " "));
  assert.ok(users.length > 5);
  for (const sel of users) assert.doesNotMatch(sel, /tab-|header-nav|audio|btn|badge|notice|switch|bookmark/, sel);
});

// pitfalls §47: `html:has(…)`이나 `body:has(…)`가 하나라도 있으면, 화면 어디의 글자가 바뀌어도 브라우저가 문서 전체의 스타일을 다시 계산한다.
// 상태는 <html>의 클래스로 알리거나, 형제 요소의 `:has(~ …)`로 고른다. 상태를 나타내는 클래스가 앞에 있는 선택자(`html.drop-push:has(…)`)는
// 그 상태인 동안에만 다시 계산하므로 보지 않는다. <html>의 속성(`lang`, `data-theme`, `data-season`, `data-display-mode`)과 `os-*`, `launch-done`,
// 설정이 정하는 `key-shortcuts-off`와 <body>의 `cites-shown`은 어느 화면에서나 있어, 앞에 있어도 막는다.
const ROOT_HAS = /(?:^|[\s,(])(?:html|body|:root|:(?:is|where)\((?:[^()]*[\s,])?(?:html|body|:root)(?:\s*,[^()]*)?\))(?:\[[^\]]*\]|\.(?:os-[\w-]+|launch-done|key-shortcuts-off|cites-shown)(?![\w-])|:[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?)*?:has\(/;
test("<html>과 <body>에 바로 붙인 :has()가 없다(pitfalls §47)", () => {
  const selectors = [...CSS.matchAll(/(?<=^|[{};])\s*([^{};@]+?)\s*\{/g)].map((m) => m[1].replace(/\s+/g, " "));
  assert.ok(selectors.some((sel) => sel.startsWith("html.cal-scroll-view")), "선택자를 읽지 못했다");
  const rooted = selectors.filter((sel) => ROOT_HAS.test(sel));
  assert.deepEqual(rooted, []);
  for (const sel of ["html:has(.a)", "body:has(.a) .b", "html:not(:is(.a, .b)):has(.c)", 'html[data-theme="dark"]:has(.a)', "html[lang]:has(.a)", "html.os-ios:has(.a)", "html.launch-done:not(.b):has(.a)",
    "body.cites-shown:has(.a) .b", "html.key-shortcuts-off:has(.a)", ":is(html, body):has(.a)", ":where(html):has(.a)"]) assert.match(sel, ROOT_HAS);
  for (const sel of ["html.drop-push:has(.a)", "html #app:has(~ .a)", 'html[data-theme="dark"] #app:has(.a)', "body.cites-shown .a:has(+ .b)", ":where(#sticky-group):has(~ .a)"]) assert.doesNotMatch(sel, ROOT_HAS);
});

test("글자가 있는 단추, 쓰거나 고르는 칸, 세그먼트의 바탕은 모서리가 --radius-md 하나다(DESIGN.md §5)", () => {
  const CONTROLS = [".confirm-btn", ".profile-connect-btn", ".profile-menu-edit", ".settings-action-btn", ".profile-edit-logout", ".profile-crop-btn", ".bm-action-btn", ".stats-retry", ".stats-save-btn",
    ".search-pick-btn", ".search-example-btn", ".search-local-pick-btn", ".book-filter-apply", "#install-modal-body .install-cta", ".church-action", ".church-more", ".home-prayer", ".home-church-btn",
    ".state-action > a", ".audio-sheet-speed", ".audio-timer-choice", ".btn-group",
    ".sheet-close", ".scope-clear-btn", ".book-filter-reset", ".search-recents-clear",   // 이 줄의 넷은 마우스를 올리면 바탕이 보인다
    ".settings-select", ".profile-name-input", ".reminder-time", ".bm-form-input", ".bm-folder-combobox-btn", ".title-pick-chip", ".cal-picker-chip"];
  const radius = (/** @type {string} */ name) => [...TOP.matchAll(/(?<=^|[{}])\s*([^{}]+?)\s*\{([^{}]*)\}/g)]
    .filter((m) => m[1].split(",").some((s) => s.trim() === name)).flatMap((m) => [...m[2].matchAll(/border-radius:\s*([^;]+);/g)].map((d) => d[1].trim()));
  for (const name of CONTROLS) assert.deepEqual([name, radius(name)], [name, ["var(--radius-md)"]]);
  // 고른 칸은 바탕의 반경에서 안쪽 여백(2px)을 뺀 값이라 두 모서리의 간격이 고르다
  assert.deepEqual([LIGHT["--radius-md"], LIGHT["--radius"]], ["10px", "8px"]);
  assert.deepEqual(radius(".toolbar-btn"), ["var(--radius)"]);
});

test("고르는 탭은 고른 칸이 바탕보다 밝고, 그 테두리가 칸이나 바탕과 3:1 이상이며, 두 글자가 4.5:1 이상이다", async (t) => {
  for (const { dark, season, name } of CASES) await t.test(name, () => {
    const p = palette(dark, season), text = hex(p, "--text"), card = hex(p, "--bg-card");
    const share = (/** @type {string} */ token) => Number(p[token].match(/var\(--text\) (\d+)%/)?.[1] ?? 0) / 100;
    const track = mix(text, hex(p, "--bg"), share("--segment-track")), on = mix(text, card, share("--segment-on")), edge = mix(text, card, share("--segment-edge"));
    assert.ok(luminance(on) > luminance(track), `${on} ${track}`);
    assert.ok(Math.max(contrast(edge, on), contrast(edge, track)) >= 3, `${edge} ${on} ${track}`);
    assert.ok(contrast(text, on) >= 4.5 && contrast(hex(p, "--text-secondary"), track) >= 4.5);
  });
});
