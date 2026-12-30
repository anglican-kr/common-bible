// ── 링크 미리보기(ADR-115): index.html의 share 블록과 og:image ─────────────────
// Run with: node --test tests/unit/share-days.test.js
//
// 웹 서버(nginx SSI)가 share 블록을 그 주소의 태그로 바꾼다. 블록의 이름, 변수, 태그가 서버 저장소의 share-preview.example.conf와
// 데이터 저장소의 build_share.py와 맞아야 한다. nginx에서의 결과는 서버 저장소의 share-preview.test.sh가 본다. 날마다의 이름과
// 독서는 share-days.data.test.js가 본다.

import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

test("share 블록 바로 뒤의 include가 그 블록을 기본값으로 쓴다", () => {
  const m = html.match(/<!--# block name="share" -->([\s\S]*?)<!--# endblock -->\s*<!--# include virtual="\/share\/\$share_page" stub="share" -->/);
  assert.ok(m, "share 블록과 include");
  // 태그 파일이 바꾸는 태그. 블록 밖에 하나 더 있으면 미리보기가 어느 것을 읽을지 알 수 없다
  for (const prop of ["og:title", "og:description", "og:url", "og:image", "og:image:width", "og:image:height"]) {
    const tag = `<meta property="${prop}"`;
    assert.equal(html.split(tag).length, 2, `${prop}은 하나`);
    assert.ok(m[1].includes(tag), `${prop}은 블록 안`);
  }
  assert.equal(html.match(/<!--#/g)?.length, 3, "SSI 명령은 셋뿐이다");
});

test("og:image는 저장소에 있는 1200×630 그림이고, 히어로의 절기마다 그림이 있다", () => {
  const url = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
  assert.ok(url);
  const card = new URL(url).pathname;
  // 전례독서의 날짜는 절기의 그림이다. 이름은 데이터 저장소의 build_share.py가 만든다
  const css = fs.readFileSync(path.join(ROOT, "css/style.css"), "utf8");
  const seasons = [...css.matchAll(/^\[data-hero="(\w+)"\]/gm)].map((m) => m[1]);
  assert.equal(seasons.length, 5);
  for (const file of [card, ...seasons.map((s) => card.replace(".png", `-${s}.png`))]) {
    const png = fs.readFileSync(path.join(ROOT, file));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630], file);
  }
  assert.match(html, /<meta property="og:image:width" content="1200">/);
  assert.match(html, /<meta property="og:image:height" content="630">/);
});
