// @ts-check
"use strict";

// 프로필의 이름과 사진(ADR-094). 두 가지를 다룬다.
//   - Google 계정의 이름과 사진(§2): state-machine.js가 계정을 정할 때마다 사용자 정보의 이름과 사진 주소를 넘긴다
//     (`onAccountInfo`). 사진은 주소가 바뀌었을 때만 256×256으로 한 번 받아, 이름과 함께 사용자 자료 DB(`bible-user-data`)의
//     `meta` 저장소, 키 `google-profile`에 둔다. 로그아웃하면 지운다(`forgetAccount`).
//   - 앱 안의 이름과 사진(§3): 동기화 문서의 `profile` 필드(store-v2.js `loadProfile`, `saveProfileEntry`). 값이 없으면 계정의
//     것을 따른다.
// 보이는 것(단추의 원, 메뉴 머리, 인사말)은 `profileView`와 `greetingName`이 정한다. 바뀌면 window에 `app-profile-change`를 보낸다.
// Cross-module dependencies: window.syncStoreV2, window.syncAccounts, window.readingLog (USER_DATA_DB), globalThis.bibleIdb,
// window.driveSync, window._showSyncSnackbar.

/** @typedef {import("../types.js").AccountProfileInfo} AccountProfileInfo */

// ── BEGIN PROFILE_VIEW ──
// Pure: tests/unit/profile.test.js slices this block.

/** 이름 칸의 최대 글자 수(ADR-094 §4). */
const PROFILE_NAME_MAX = 30;
/** 사진(data URL)의 최대 길이. 256×256 JPEG은 30-40KB다. 드라이브 파일의 상한(drive-files.js `PROFILE_PHOTO_MAX`)과 같다. */
const PROFILE_PHOTO_MAX = 200_000;
const PHOTO_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * 보일 수 있는 이름: 글자이고 앞뒤 빈칸을 지운 뒤 비지 않았으면 그 글, 아니면 빈 글(ADR-094 §6 「화면에 보일 때도 값을 확인한다」).
 * @param {unknown} v @returns {string}
 */
function validName(v) {
  if (typeof v !== "string") return "";
  const t = v.trim();
  return t && t.length <= 200 ? t : "";
}

/**
 * 보일 수 있는 사진: JPEG, PNG, WebP의 data URL이고 상한 안이면 그 글, 아니면 빈 글.
 * @param {unknown} v @returns {string}
 */
function validPhoto(v) {
  return typeof v === "string" && v.length <= PROFILE_PHOTO_MAX && PHOTO_RE.test(v) ? v : "";
}

/**
 * 이름 칸에 적은 글을 저장할 값으로: 앞뒤 빈칸을 지우고 30자까지, 비었으면 null(계정의 이름을 따른다).
 * @param {string} text @returns {string | null}
 */
function nameToSave(text) {
  const t = [...String(text ?? "").trim()].slice(0, PROFILE_NAME_MAX).join("").trim();
  return t || null;
}

/**
 * 계정의 사진 주소를 256×256 정사각형으로 받는 주소로(ADR-094 §2). Google 사진 호스트(`lh3.googleusercontent.com`)의 https
 * 주소만 받는다. 다른 주소는 null이고, 사진을 받지 않는다. 주소 끝의 크기 표기(`=s96-c`)는 바꾸고, 없으면 붙인다.
 * @param {unknown} url @returns {string | null}
 */
function sizedPictureUrl(url) {
  if (typeof url !== "string") return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" || u.hostname !== "lh3.googleusercontent.com") return null;
  const path = u.pathname.replace(/=[a-zA-Z0-9-]*$/, "");
  return `${u.origin}${path}=s256-c`;
}

/**
 * 보이는 프로필(ADR-094 §3 표). `account`는 이 기기가 둔 계정의 이름과 사진, `app`은 앱 안의 이름과 사진이다.
 * - photo: 원에 보일 사진. 연결하지 않았으면 빈 글(사람 아이콘)
 * - initialFrom: 사진이 없을 때 원의 첫 글자를 딸 글. 연결하지 않았으면 빈 글
 * - title, subtitle: 메뉴 머리의 두 줄. 연결하지 않았으면 title은 앱 안의 이름(없으면 빈 글)이다
 * @param {{ connected: boolean, email: string | null, account: { name?: unknown, photo?: unknown } | null,
 *   app: { name?: unknown, photo?: unknown } }} o
 * @returns {{ photo: string, initialFrom: string, title: string, subtitle: string }}
 */
function profileView({ connected, email, account, app }) {
  const appName = validName(app.name);
  if (!connected) return { photo: "", initialFrom: "", title: appName, subtitle: "" };
  const name = appName || validName(account?.name);
  const mail = typeof email === "string" ? email : "";
  return {
    photo: validPhoto(app.photo) || validPhoto(account?.photo),
    initialFrom: name || mail,
    title: name || mail,
    subtitle: name ? mail : "",
  };
}

/**
 * `profile` 범위를 받았는가(ADR-094 §1). 토큰 응답의 범위(`scope`, 빈칸으로 나눈 낱말)에 `profile`이나
 * `https://www.googleapis.com/auth/userinfo.profile`이 있으면 받은 것이다. 범위를 모르면(응답에 없었거나 적어 두기 전의 기록) 이름이
 * 있는지로 정한다. 사진은 보지 않는다: Google의 사용자 정보는 `profile` 없이 받은 토큰에도 사진 주소를 준다(#1026).
 * @param {{ scope?: string | null, name?: unknown }} o @returns {boolean}
 */
function profileGranted({ scope, name }) {
  if (typeof scope === "string" && scope.trim()) {
    return scope.split(/\s+/).some((s) => s === "profile" || s === "https://www.googleapis.com/auth/userinfo.profile");
  }
  return validName(name) !== "";
}

/**
 * 인사말의 이름(ADR-094 §7): 앱 안의 이름, 없으면 계정의 이름, 둘 다 없으면 빈 글. 세례명은 home.js가 먼저 본다. 이메일은 쓰지 않는다.
 * @param {{ account: { name?: unknown } | null, app: { name?: unknown } }} o @returns {string}
 */
function greetingName({ account, app }) {
  return validName(app.name) || validName(account?.name);
}
// ── END PROFILE_VIEW ──

const ACCOUNT_KEY = "google-profile";
const META_STORE = "meta";
// 「이름과 사진 가져오기」가 동의 화면으로 간 동안의 표시(ADR-094 §4). 탭 하나의 일이라 sessionStorage다.
const IMPORT_PENDING_KEY = "bible-profile-import";
// The flag holds when it was set; past this it is dropped unread, so a sign-in later in the tab (an hourly refresh after a
// return whose account could not be settled) does not report on an import long gone.
const IMPORT_PENDING_MS = 10 * 60_000;
const CHANGE_EVENT = "app-profile-change";

/**
 * 이 기기가 둔 계정의 이름과 사진. hash는 accounts.js의 계정 해시로, 지금 기억한 계정의 것만 보인다. hasProfile은 `profile` 범위를
 * 받았는가(`profileGranted`)이고, v는 2다. 3.0.0.6이 적은 기록(v 없음)은 이름이나 사진이 있으면 hasProfile을 참으로 적었으므로,
 * 읽을 때 이름이 있는지로 다시 정한다(#1026).
 * @typedef {{ v: 2, hash: string, name: string | null, picture: string | null, photo: string | null, hasProfile: boolean }} AccountRecord
 */
const RECORD_V = 2;

/** @type {AccountRecord | null} */
let _account = null;
// Raised by forgetAccount: an update that started before a sign-out must not write the forgotten record back.
let _generation = 0;
// The photo fetch running for an address, so two account notices (sign-in, then a refresh) fetch it once.
/** @type {string | null} */
let _fetching = null;

function changed() {
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** @param {() => void} fn */
function onProfileChange(fn) {
  window.addEventListener(CHANGE_EVENT, fn);
}

/** The DB spec (reading-log.js), or null when the sync layer did not load or the page has no IndexedDB. */
function dbSpec() {
  const RL = window.readingLog;
  return RL && RL.hasIndexedDB() && globalThis.bibleIdb ? RL.USER_DATA_DB : null;
}

/** @param {unknown} x @returns {AccountRecord | null} */
function asRecord(x) {
  if (!x || typeof x !== "object") return null;
  const r = /** @type {Record<string, unknown>} */ (x);
  if (typeof r.hash !== "string") return null;
  const str = (/** @type {unknown} */ v) => (typeof v === "string" ? v : null);
  const name = str(r.name);
  const hasProfile = r.v === RECORD_V ? r.hasProfile === true : profileGranted({ scope: null, name });
  return { v: RECORD_V, hash: r.hash, name, picture: str(r.picture), photo: str(r.photo), hasProfile };
}

/** @returns {Promise<AccountRecord | null>} */
async function readRecord() {
  const spec = dbSpec();
  if (!spec) return null;
  const I = globalThis.bibleIdb;
  try {
    return asRecord(await I.withStore(spec, META_STORE, "readonly", (store) => I.request(store.get(ACCOUNT_KEY))));
  } catch { return null; }
}

/** @param {AccountRecord | null} record */
async function writeRecord(record) {
  const spec = dbSpec();
  if (!spec) return;
  const I = globalThis.bibleIdb;
  try {
    await I.withStore(spec, META_STORE, "readwrite", async (store) => {
      if (record) store.put(record, ACCOUNT_KEY); else store.delete(ACCOUNT_KEY);
    });
  } catch { /* kept in memory for this page; fetched again next time */ }
}

/** The account record if it is the remembered account's. @returns {AccountRecord | null} */
function currentAccount() {
  if (!_account) return null;
  const remembered = window.syncAccounts?.rememberedHash?.() ?? null;
  return remembered === null || remembered === _account.hash ? _account : null;
}

/** The app's own entries, as stored (store-v2.js). */
function appEntries() {
  const p = window.syncStoreV2?.loadProfile?.() ?? {};
  return { name: p.name?.v ?? null, photo: p.photo?.v ?? null };
}

/**
 * Whether the profile shows as connected (ADR-094 §3): signed in now, or sync turned on with an account remembered — a
 * start offline, or the moments before the saved sign-in is renewed, still show the account's photo and name kept on
 * this device (§2). Signing out turns sync off and forgets the email, so it reads as not connected at once. A saved
 * sign-in that Google no longer takes (NEEDS_CONSENT) or that failed (ERROR) reads as not connected, so the menu offers
 * 「Google 계정 연결」 again.
 */
function isConnected() {
  const sync = window.driveSync;
  if (!sync) return false;
  if (sync.isAuthenticated()) return true;
  const state = sync.getStatus();
  if (state === "NEEDS_CONSENT" || state === "ERROR") return false;
  let on = false;
  try { on = localStorage.getItem("bible-drive-sync") === "1"; } catch { /* none */ }
  return on && !!sync.getUserEmail();
}

/** What the profile shows now (ADR-094 §3). */
function currentView() {
  const connected = isConnected();
  return profileView({
    connected,
    email: connected ? (window.driveSync?.getUserEmail() ?? "") : null,
    account: currentAccount(),
    app: appEntries(),
  });
}

/** 인사말의 이름(세례명을 뺀 것). */
function currentGreetingName() {
  return greetingName({ account: currentAccount(), app: appEntries() });
}

/** @param {Blob} blob @returns {Promise<string>} */
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * The account's photo as a data URL, fetched once from Google (ADR-094 §2). Null when it could not be fetched or is no
 * image this app shows.
 * @param {string} picture @returns {Promise<string | null>}
 */
async function fetchPhoto(picture) {
  const url = sizedPictureUrl(picture);
  if (!url) return null;
  try {
    const res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!/^image\/(?:jpeg|png|webp)$/.test(blob.type) || blob.size > PROFILE_PHOTO_MAX * 0.7) return null;
    return validPhoto(await blobToDataUrl(blob)) || null;
  } catch { return null; }
}

/**
 * The record for the account `info` names, its photo fetched when its address changed or `force` (「이름과 사진 가져오기」).
 * @param {AccountProfileInfo} info @param {boolean} force
 */
async function updateAccount(info, force) {
  const gen = _generation;
  if (!_account) {
    const stored = await readRecord();
    if (gen !== _generation) return;
    if (!_account) _account = stored;
  }
  const prev = _account && _account.hash === info.hash ? _account : null;
  const granted = profileGranted(info);
  // With `profile` granted, userinfo says what the account has now (a missing value is none). Without it the name is not
  // given at all, and the picture may or may not be (#1026): what an earlier consent brought is kept, and a picture given
  // anyway is taken.
  const name = granted ? info.name : (info.name ?? prev?.name ?? null);
  const picture = granted ? info.picture : (info.picture ?? prev?.picture ?? null);
  /** @type {AccountRecord} */
  const next = {
    v: RECORD_V, hash: info.hash, name, picture,
    photo: prev && prev.picture === picture ? prev.photo : null,
    // With no scope in the response (a refresh answer without one), a grant this account's record already holds stands:
    // a nameless account would otherwise lose it and be sent to the consent screen at every 「가져오기」.
    hasProfile: granted || (!info.scope && (prev?.hasProfile === true || profileGranted({ scope: null, name }))),
  };
  _account = next;
  await writeRecord(next);
  if (gen !== _generation) { await writeRecord(null); return; }
  changed();
  if (picture && (force || !next.photo) && _fetching !== picture) {
    _fetching = picture;
    const photo = await fetchPhoto(picture);
    _fetching = null;
    // Another account may have come meanwhile, or the user signed out.
    if (_account !== next || gen !== _generation) return;
    if (photo || force) {
      _account = { ...next, photo: photo ?? next.photo };
      await writeRecord(_account);
      changed();
    }
  }
}

/** @param {string} msg */
function snackbar(msg) {
  window._showSyncSnackbar?.(msg);
}

/** The app's name and photo follow the account's again (ADR-094 §4 「이름과 사진 가져오기」). */
function followAccount() {
  const S = window.syncStoreV2;
  const a = S.saveProfileEntry("name", null);
  const b = S.saveProfileEntry("photo", null);
  if (a !== "saved" || b !== "saved") {
    snackbar("저장하지 못했습니다. 저장 공간을 확인해 주세요.");
    return false;
  }
  window.driveSync?.scheduleUpload("profile");
  return true;
}

/** @param {AccountProfileInfo} info */
function onAccountInfo(info) {
  let pending = false;
  try {
    const at = Number(sessionStorage.getItem(IMPORT_PENDING_KEY));
    pending = Number.isFinite(at) && at > 0 && Date.now() - at >= 0 && Date.now() - at < IMPORT_PENDING_MS;
    if (sessionStorage.getItem(IMPORT_PENDING_KEY) !== null && !pending) sessionStorage.removeItem(IMPORT_PENDING_KEY);
  } catch { /* none */ }
  if (pending) {
    try { sessionStorage.removeItem(IMPORT_PENDING_KEY); } catch { /* none */ }
    // Back from the consent screen: followed only when `profile` was granted this time. Declined (or an organisation's
    // policy) leaves the app's own name and photo as they were.
    if (profileGranted(info)) {
      if (followAccount()) snackbar("Google 계정의 이름과 사진으로 바꿨습니다.");
    } else {
      snackbar("Google 계정의 이름과 사진을 받지 못했습니다.");
    }
  }
  void updateAccount(info, false);
}

/**
 * 「이름과 사진 가져오기」(ADR-094 §4). 계정의 이름과 사진을 이미 받았으면 앱 안의 이름과 사진을 계정의 것으로 되돌리고 사진을 다시
 * 받는다. 받지 못했으면(`profile` 범위가 없는 토큰) 동의 화면으로 가고, 돌아와 받은 뒤 되돌린다.
 */
function importFromAccount() {
  const account = currentAccount();
  if (account?.hasProfile) {
    if (followAccount()) snackbar("Google 계정의 이름과 사진으로 바꿨습니다.");
    if (account.picture) {
      // The account's photo fetched again. `profile` was granted (hasProfile), so the record keeps saying so.
      void updateAccount({ hash: account.hash, email: null, name: account.name, picture: account.picture, scope: "profile" }, true);
    }
    changed();
    return;
  }
  try { sessionStorage.setItem(IMPORT_PENDING_KEY, String(Date.now())); } catch { /* the import then waits for the next press */ }
  window.driveSync?.signIn();
}

/**
 * 이름 칸의 글을 저장한다(ADR-094 §4). 비우면 계정의 이름을 따른다. 저장한 값이 그대로면 쓰지 않는다.
 * @param {string} text @returns {boolean} whether it was saved (or nothing to save)
 */
function saveName(text) {
  const value = nameToSave(text);
  const now = appEntries().name;
  if ((now ?? null) === value) return true;
  // 정하지 않은 채로 계정의 이름을 그대로 둔 것은 정한 것이 아니다: 계정의 이름이 바뀌면 따라간다.
  if (now === null && value !== null && value === validName(currentAccount()?.name)) return true;
  const outcome = window.syncStoreV2.saveProfileEntry("name", value);
  if (outcome !== "saved") {
    snackbar("이름을 저장하지 못했습니다. 저장 공간을 확인해 주세요.");
    return false;
  }
  window.driveSync?.scheduleUpload("profile");
  changed();
  return true;
}

/**
 * 「이동 및 크기 조절」에서 자른 사진을 저장한다(ADR-094 §3).
 * @param {string} dataUrl @returns {boolean}
 */
function savePhoto(dataUrl) {
  if (!validPhoto(dataUrl)) {
    snackbar("사진을 저장하지 못했습니다.");
    return false;
  }
  const outcome = window.syncStoreV2.saveProfileEntry("photo", dataUrl);
  if (outcome !== "saved") {
    snackbar(outcome === "full" ? "저장 공간이 부족해 사진을 저장하지 못했습니다." : "사진을 저장하지 못했습니다.");
    return false;
  }
  window.driveSync?.scheduleUpload("profile");
  changed();
  return true;
}

/** Sign-out: the account's name and photo leave this device (ADR-094 §2, §5). The app's own stay (ADR-082 §1). */
async function forgetAccount() {
  _generation++;
  _account = null;
  try { sessionStorage.removeItem(IMPORT_PENDING_KEY); } catch { /* none */ }
  await writeRecord(null);
  changed();
}

window.appProfile = {
  onAccountInfo,
  refresh: changed,
  forgetAccount,
};

// The account record kept from an earlier visit, then what state-machine.js settled before this module ran.
void readRecord().then((record) => {
  if (!_account && record) { _account = record; changed(); }
  const pending = window._pendingAccountInfo;
  if (pending) {
    delete window._pendingAccountInfo;
    onAccountInfo(pending);
  }
});

export {
  PROFILE_NAME_MAX, validName, validPhoto, nameToSave, sizedPictureUrl, profileView, greetingName,
  currentView, currentGreetingName, currentAccount, isConnected, appEntries, onProfileChange,
  importFromAccount, saveName, savePhoto,
};
