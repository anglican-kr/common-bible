// ── js/app/profile.js: 보이는 프로필(ADR-094 §3, §7) ──
// Run with: node --test tests/unit/profile.test.js
//
// Runs the PROFILE_VIEW block in node:vm (the module itself reaches for window, the DB and the sync layer). Same
// BEGIN/END marker slice approach as home.test.js.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/profile.js"), "utf8");
const DRIVE_FILES = fs.readFileSync(path.resolve(__dirname, "../../js/sync/drive-files.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = { Object, Array, Number, String, Math, JSON, URL, RegExp };
vm.createContext(ctx);
vm.runInContext(`${extractBlock("PROFILE_VIEW", SOURCE)}
  this.fns = { PROFILE_NAME_MAX, PROFILE_PHOTO_MAX, validName, validPhoto, nameToSave, sizedPictureUrl, profileView, greetingName,
    profileGranted };`,
ctx, { filename: "profile.js" });
const F = ctx.fns;
const plain = (v) => JSON.parse(JSON.stringify(v));

const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
const GPHOTO = "data:image/png;base64,iVBORw0KGgo=";

test("validPhoto: JPEG, PNG and WebP data URLs within the limit only", () => {
  assert.equal(F.validPhoto(PHOTO), PHOTO);
  assert.equal(F.validPhoto(GPHOTO), GPHOTO);
  assert.equal(F.validPhoto("data:image/webp;base64,UklGR=="), "data:image/webp;base64,UklGR==");
  for (const bad of ["data:image/svg+xml;base64,PHN2Zz4=", "https://lh3.googleusercontent.com/a/x", "data:text/html;base64,PGI+",
    "data:image/jpeg;base64,<script>", null, 3, `data:image/jpeg;base64,${"A".repeat(F.PROFILE_PHOTO_MAX)}`]) {
    assert.equal(F.validPhoto(bad), "", String(bad).slice(0, 40));
  }
});

test("the photo limit is the profile file's (drive-files.js PROFILE_PHOTO_MAX)", () => {
  const m = /const PROFILE_PHOTO_MAX = ([\d_]+);/.exec(DRIVE_FILES);
  assert.ok(m);
  assert.equal(Number(m[1].replaceAll("_", "")), F.PROFILE_PHOTO_MAX);
});

test("validName and nameToSave: trimmed; empty follows the account's (null); at most 30 characters", () => {
  assert.equal(F.validName("  요셉 "), "요셉");
  assert.equal(F.validName("   "), "");
  assert.equal(F.validName(5), "");
  assert.equal(F.nameToSave("  요셉  "), "요셉");
  assert.equal(F.nameToSave("   "), null);
  assert.equal(F.nameToSave("가".repeat(40)), "가".repeat(30));
  assert.equal([...F.nameToSave("😀".repeat(31))].length, 30, "글자 단위로 자른다");
});

test("sizedPictureUrl: the Google photo host only, its size note replaced by =s256-c", () => {
  assert.equal(F.sizedPictureUrl("https://lh3.googleusercontent.com/a/ACg8oc=s96-c"), "https://lh3.googleusercontent.com/a/ACg8oc=s256-c");
  assert.equal(F.sizedPictureUrl("https://lh3.googleusercontent.com/a/ACg8oc"), "https://lh3.googleusercontent.com/a/ACg8oc=s256-c");
  assert.equal(F.sizedPictureUrl("https://lh3.googleusercontent.com/a-/AOh14G=s96-c?x=1"), "https://lh3.googleusercontent.com/a-/AOh14G=s256-c");
  for (const bad of ["http://lh3.googleusercontent.com/a/x", "https://evil.example/a/x", "https://lh3.googleusercontent.com.evil.example/a",
    "javascript:alert(1)", "", null]) {
    assert.equal(F.sizedPictureUrl(bad), null, String(bad));
  }
});

test("profileView: not connected shows the person icon and the app's name only", () => {
  assert.deepEqual(plain(F.profileView({ connected: false, email: null, account: { name: "홍길동", photo: GPHOTO }, app: { name: "요셉", photo: PHOTO } })),
    { photo: "", initialFrom: "", title: "요셉", subtitle: "" }, "연결하지 않으면 사진을 보이지 않는다");
  assert.deepEqual(plain(F.profileView({ connected: false, email: null, account: null, app: {} })),
    { photo: "", initialFrom: "", title: "", subtitle: "" });
});

test("profileView: connected, the app's over the account's, the email last (ADR-094 §3)", () => {
  const mail = "a@example.com";
  // Before consenting to `profile`: the email's first letter, the email on one line.
  assert.deepEqual(plain(F.profileView({ connected: true, email: mail, account: null, app: {} })),
    { photo: "", initialFrom: mail, title: mail, subtitle: "" });
  // The account's name and photo.
  assert.deepEqual(plain(F.profileView({ connected: true, email: mail, account: { name: "홍길동", photo: GPHOTO }, app: {} })),
    { photo: GPHOTO, initialFrom: "홍길동", title: "홍길동", subtitle: mail });
  // The app's own.
  assert.deepEqual(plain(F.profileView({ connected: true, email: mail, account: { name: "홍길동", photo: GPHOTO }, app: { name: "요셉", photo: PHOTO } })),
    { photo: PHOTO, initialFrom: "요셉", title: "요셉", subtitle: mail });
  // A broken stored photo falls back to the account's; a name set without a photo keeps the account's photo.
  assert.equal(F.profileView({ connected: true, email: mail, account: { photo: GPHOTO }, app: { photo: "data:image/svg+xml;base64,AA==" } }).photo, GPHOTO);
  assert.equal(F.profileView({ connected: true, email: mail, account: { photo: GPHOTO }, app: { name: "요셉" } }).photo, GPHOTO);
});

test("greetingName: the app's name, then the account's; never the email", () => {
  assert.equal(F.greetingName({ account: { name: "홍길동" }, app: { name: "요셉" } }), "요셉");
  assert.equal(F.greetingName({ account: { name: "홍길동" }, app: { name: null } }), "홍길동");
  assert.equal(F.greetingName({ account: null, app: {} }), "");
});

// #1026: Google's userinfo gives the picture to a token granted without `profile`, so the picture does not tell.
test("profileGranted: the token response's scope decides; with no scope, a name does", () => {
  const G = (scope, name) => F.profileGranted({ scope, name });
  assert.equal(G("https://www.googleapis.com/auth/drive.appdata email profile", null), true);
  assert.equal(G("https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/drive.appdata", null), true,
    "URL 표기도 받는다");
  assert.equal(G("https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.email", "홍길동"), false,
    "범위가 있으면 이름이 와도 범위를 따른다");
  assert.equal(G("https://www.googleapis.com/auth/drive.appdata email profileX", null), false, "낱말 전체로 본다");
  assert.equal(G("", "홍길동"), true, "범위가 없으면 이름으로");
  assert.equal(G(null, "홍길동"), true);
  assert.equal(G(null, null), false, "사진만 있고 이름이 없으면 받지 않은 것");
  assert.equal(G(undefined, "  "), false);
});
