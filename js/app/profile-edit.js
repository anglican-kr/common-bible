// @ts-check
"use strict";

// 프로필 편집(ADR-094 §4). 휴대폰은 `/profile` 화면(홈 탭, 제목 표시줄 왼쪽의 ‹ 단추가 프로필 메뉴가 열린 홈으로 간다), 큰 화면은 상단 바의 프로필 단추
// 아래, 프로필 메뉴가 있던 자리의 팝오버다(ADR-105 §5, 설정 팝오버와 같다. 머리는 「‹ 프로필 편집 … 닫기」). 둘 다 `buildEditor`로 같은 내용을 그린다: 사진과 카메라 표시, 이름 칸, Google 계정 줄, 「이름과 사진
// 가져오기」, 「로그아웃」. 연결하지 않았으면 사진은 사람 아이콘이고 계정 줄들 대신 「Google 계정 연결」이다.
// 카메라 표시는 터치 화면에서 「사진 고르기」와 「사진 찍기」 팝오버를, 마우스 화면에서 바로 사진 고르기 창을 연다. 고른 사진은
// 「이동 및 크기 조절」 창에서 원 안에 맞춰 256×256 JPEG으로 자른다(`openCropper`).
// Cross-module dependencies: window.appHelpers, window.appOverlay (createOverlay), window.appBars (barShift),
// window.driveSync, window.openDriveDisconnectModal (bookmark.js), window.setTitle, window.hideAudioBar.

import {
  PROFILE_NAME_MAX, currentView, currentAccount, isConnected, appEntries, onProfileChange,
  importFromAccount, saveName, savePhoto, validName,
} from "./profile.js";
// profile-menu.js imports this module too. The cycle is safe: nothing here runs `makeBackButton` while the modules load.
import { makeBackButton, reopenProfileMenu, hangUnderProfileButton, dialogOver, outsidePressCloser } from "./profile-menu.js";

const { _$, el, clearNode } = window.appHelpers;

// ── BEGIN CROP_MODEL ──
// Pure: tests/unit/profile-edit.test.js slices this block.

/** 저장하는 사진의 한 변(ADR-094 §3). */
const PHOTO_SIZE = 256;
/** 가장 크게 키우는 배율. 1은 사진의 짧은 변이 원에 꼭 맞는 크기다. */
const CROP_MAX_ZOOM = 4;

/**
 * 「이동 및 크기 조절」의 자리. 사진(폭 w, 높이 h)을 한 변 `stage`의 정사각형에 그리는 배율과 왼쪽 위의 자리다. zoom 1에서 짧은 변이
 * 정사각형에 꼭 맞고, 사진은 늘 정사각형을 덮는다(빈 곳이 생기지 않게 자리를 당긴다). 자리 (x, y)는 정사각형의 왼쪽 위에서 사진의 왼쪽
 * 위까지이고 0 이하다.
 * @param {{ w: number, h: number, stage: number, zoom: number, x: number, y: number }} o
 * @returns {{ scale: number, x: number, y: number, zoom: number }}
 */
function clampCrop({ w, h, stage, zoom, x, y }) {
  const z = Math.min(CROP_MAX_ZOOM, Math.max(1, Number.isFinite(zoom) ? zoom : 1));
  const scale = (stage / Math.min(w, h)) * z;
  const minX = stage - w * scale, minY = stage - h * scale;
  return {
    scale, zoom: z,
    x: Math.min(0, Math.max(minX, Number.isFinite(x) ? x : minX / 2)),
    y: Math.min(0, Math.max(minY, Number.isFinite(y) ? y : minY / 2)),
  };
}

/**
 * 배율을 바꿀 때 정사각형 안의 한 점(px, py)이 사진의 같은 곳에 머물도록 자리를 옮긴다(두 손가락으로 벌리거나 슬라이더를 움직일 때는
 * 가운데).
 * @param {{ w: number, h: number, stage: number }} img
 * @param {{ scale: number, x: number, y: number }} from
 * @param {number} zoom @param {number} px @param {number} py
 */
function zoomAround(img, from, zoom, px, py) {
  const next = clampCrop({ ...img, zoom, x: 0, y: 0 });
  const k = next.scale / from.scale;
  return clampCrop({ ...img, zoom: next.zoom, x: px - (px - from.x) * k, y: py - (py - from.y) * k });
}
// ── END CROP_MODEL ──

/** 사진 찍기를 두는 화면: 터치가 주된 입력인 화면(ADR-094 §4). */
function canTakePhoto() {
  return !!window.matchMedia?.("(pointer: coarse)")?.matches;
}

/** 카메라 그림(카메라 표시). */
const CAMERA_PATHS = [
  "M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z",
  "M12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
];
const PERSON_PATHS = ["M12 12.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4.5 20c1.2-3.4 4-5 7.5-5s6.3 1.6 7.5 5"];
const SVG_NS = "http://www.w3.org/2000/svg";

/** @param {string[]} paths @param {string} cls */
function strokeIcon(paths, cls) {
  const svg = document.createElementNS(SVG_NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", "aria-hidden": "true", class: cls, fill: "none", stroke: "currentColor",
    "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" })) svg.setAttribute(k, v);
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

// ── 「사진 고르기」, 「사진 찍기」 ──

/** The two file inputs, made once: one picks, one opens the camera (`capture`). */
/** @type {{ pick: HTMLInputElement, take: HTMLInputElement } | null} */
let _inputs = null;
function fileInputs() {
  if (_inputs) return _inputs;
  const make = (/** @type {boolean} */ camera) => {
    const input = /** @type {HTMLInputElement} */ (el("input", { type: "file", accept: "image/*", className: "sr-only profile-photo-input", tabindex: "-1", "aria-hidden": "true" }));
    if (camera) input.setAttribute("capture", "user");
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      input.value = "";
      if (file) void openCropper(file);
    });
    document.body.appendChild(input);
    return input;
  };
  _inputs = { pick: make(false), take: make(true) };
  return _inputs;
}

/** @type {HTMLElement | null} */
let _photoMenu = null;
/** @type {ReturnType<typeof window.appOverlay.createOverlay> | null} */
let _photoMenuOverlay = null;
/** @type {HTMLElement | null} */
let _photoMenuTrigger = null;

/**
 * The camera badge's menu below it (ADR-094 §4): 「사진 고르기」, 「사진 찍기」. No scrim; a press outside closes it.
 * @param {HTMLElement} trigger @param {boolean} byKeyboard
 */
function openPhotoMenu(trigger, byKeyboard) {
  const inputs = fileInputs();
  if (!canTakePhoto()) { inputs.pick.click(); return; }
  if (!_photoMenu) {
    _photoMenu = el("div", { className: "profile-photo-menu", role: "menu", "aria-label": "사진 바꾸기", tabindex: "-1" });
    _photoMenu.hidden = true;
    const item = (/** @type {string} */ label, /** @type {string[]} */ paths, /** @type {() => void} */ run) => {
      const b = el("button", { className: "profile-photo-menu-item", type: "button", role: "menuitem" }, strokeIcon(paths, "profile-menu-icon"), label);
      b.addEventListener("click", () => { closePhotoMenu(); run(); });
      return b;
    };
    _photoMenu.append(
      item("사진 고르기", ["M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z", "M4 16l4.5-4.5 3.5 3.5 2.5-2.5L20 18", "M15.5 9.5h.01"], () => fileInputs().pick.click()),
      item("사진 찍기", CAMERA_PATHS, () => fileInputs().take.click()));
    document.body.appendChild(_photoMenu);
    _photoMenuOverlay = window.appOverlay.createOverlay({
      // Modal as the settings popover is: the overlay controller closes on a press outside only then, and the focus stays
      // in the menu until it closes.
      panel: _photoMenu, closeOnOutside: true, outsideIgnore: ".profile-edit-camera, .profile-edit-photo-btn", returnFocus: true,
      // Placed fixed under the badge: a scroll that moves the badge closes it, as the profile menu does.
      onOpen: () => document.addEventListener("scroll", onPhotoMenuScroll, { capture: true, passive: true }),
      onClose: () => document.removeEventListener("scroll", onPhotoMenuScroll, { capture: true }),
    });
  }
  _photoMenuTrigger = trigger;
  _photoMenuOverlay?.open(trigger);
  // Placed once shown, from its own width: it grows with the text size, so a fixed guess ran off a 320px screen.
  const rect = trigger.getBoundingClientRect();
  const width = _photoMenu.offsetWidth;
  _photoMenu.style.top = `${Math.round(rect.bottom + 6)}px`;
  _photoMenu.style.left = `${Math.round(Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)))}px`;
  const first = /** @type {HTMLElement | null} */ (_photoMenu.querySelector("button"));
  (byKeyboard && first ? first : _photoMenu).focus({ preventScroll: true });
}

function onPhotoMenuScroll() {
  closePhotoMenu();
}

/**
 * Leave the editor for something else (import, log out, connect): the photo menu, then the large layout's popover. One
 * `closeProfileEdit` would close only the photo menu when it is open and leave the popover under what opens next.
 */
function leaveEditor() {
  closePhotoMenu();
  closeProfileEdit();
}

function closePhotoMenu() {
  if (!_photoMenuOverlay?.isOpen) return false;
  _photoMenuOverlay.close();
  return true;
}

// ── 「이동 및 크기 조절」 ──

/** @type {{ close: () => void } | null} */
let _cropper = null;

/**
 * Opens 「이동 및 크기 조절」 for a picked file (ADR-094 §3). Drag moves the photo, the slider or two fingers or the wheel
 * zoom it; 「선택」 saves the circle as a 256×256 JPEG.
 * @param {File} file
 */
async function openCropper(file) {
  /** @type {ImageBitmap} */
  let bitmap;
  try {
    // Turned as the photo's EXIF says (a phone camera's portrait photo is stored sideways). An engine that does not know
    // the option throws; it is opened without it then.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => createImageBitmap(file));
  } catch {
    window._showSyncSnackbar?.("이 사진을 열 수 없습니다.");
    return;
  }
  const img = { w: bitmap.width, h: bitmap.height, stage: 0 };
  const canvas = /** @type {HTMLCanvasElement} */ (el("canvas", { className: "profile-crop-canvas", "aria-hidden": "true" }));
  const stage = el("div", { className: "profile-crop-stage" }, canvas, el("div", { className: "profile-crop-ring", "aria-hidden": "true" }));
  const zoom = /** @type {HTMLInputElement} */ (el("input", { type: "range", className: "profile-crop-zoom", min: "1", max: String(CROP_MAX_ZOOM), step: "0.01", value: "1", "aria-label": "크기" }));
  const cancel = el("button", { type: "button", className: "profile-crop-btn" }, "취소");
  const choose = el("button", { type: "button", className: "profile-crop-btn profile-crop-btn--primary" }, "선택");
  const panel = el("div", { className: "profile-crop", role: "dialog", "aria-modal": "true", "aria-labelledby": "profile-crop-title" },
    el("h2", { id: "profile-crop-title", className: "profile-crop-title" }, "이동 및 크기 조절"),
    stage,
    el("p", { className: "profile-crop-hint" }, "사진을 끌어 옮기고, 아래 막대로 크기를 조절합니다."),
    zoom,
    el("div", { className: "profile-crop-actions" }, cancel, choose));
  const scrim = el("div", { className: "profile-crop-scrim", "aria-hidden": "true" });
  panel.hidden = true;
  scrim.hidden = true;
  document.body.append(scrim, panel);

  let crop = { scale: 1, x: 0, y: 0, zoom: 1 };
  const draw = () => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, img.stage, img.stage);
    ctx.drawImage(bitmap, crop.x, crop.y, img.w * crop.scale, img.h * crop.scale);
  };
  const layout = () => {
    const size = Math.round(stage.getBoundingClientRect().width) || 280;
    const prev = img.stage;
    img.stage = size;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    crop = prev ? clampCrop({ ...img, zoom: crop.zoom, x: crop.x * (size / prev), y: crop.y * (size / prev) })
      : clampCrop({ ...img, zoom: 1, x: NaN, y: NaN });
    draw();
  };

  // Pointers: one drags, two pinch.
  /** @type {Map<number, { x: number, y: number }>} */
  const pointers = new Map();
  /** @type {{ dist: number, zoom: number } | null} */
  let pinch = null;
  const local = (/** @type {{ x: number, y: number }} */ p) => {
    const r = stage.getBoundingClientRect();
    return { x: p.x - r.left, y: p.y - r.top };
  };
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: local({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) };
  };
  stage.addEventListener("pointerdown", (e) => {
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) pinch = { dist: spread().dist, zoom: crop.zoom };
  });
  stage.addEventListener("pointermove", (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size >= 2 && pinch) {
      const s = spread();
      crop = zoomAround(img, crop, pinch.zoom * (s.dist / (pinch.dist || 1)), s.mid.x, s.mid.y);
    } else {
      crop = clampCrop({ ...img, zoom: crop.zoom, x: crop.x + e.clientX - prev.x, y: crop.y + e.clientY - prev.y });
    }
    zoom.value = String(crop.zoom);
    draw();
  });
  const up = (/** @type {PointerEvent} */ e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null; };
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    const p = local({ x: e.clientX, y: e.clientY });
    crop = zoomAround(img, crop, crop.zoom * Math.exp(-e.deltaY / 400), p.x, p.y);
    zoom.value = String(crop.zoom);
    draw();
  }, { passive: false });
  zoom.addEventListener("input", () => {
    crop = zoomAround(img, crop, Number(zoom.value), img.stage / 2, img.stage / 2);
    draw();
  });

  const overlay = window.appOverlay.createOverlay({
    panel, scrim, initialFocus: () => zoom,
    // 「선택」 redraws the editor (a new photo key), taking the camera the dialog opened from out of the page: focus goes to
    // the redrawn camera, so it stays inside the editor (the popover traps Tab only while focus is in it).
    returnFocusFallback: () => document.querySelector(".profile-edit-camera"),
    onOpen: () => window.addEventListener("resize", layout),
    onClose: () => {
      window.removeEventListener("resize", layout);
      // Removed once closed: each pick builds its own dialog.
      setTimeout(() => { panel.remove(); scrim.remove(); bitmap.close?.(); }, 0);
      _cropper = null;
    },
  });
  _cropper = { close: () => overlay.close() };
  cancel.addEventListener("click", () => overlay.close());
  choose.addEventListener("click", () => {
    if (savePhoto(cropToDataUrl(bitmap, img, crop))) overlay.close();
  });
  overlay.open(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  requestAnimationFrame(layout);
}

/**
 * The circle as drawn, as a 256×256 JPEG data URL (ADR-094 §3). A lower quality when the first is large.
 * @param {ImageBitmap} bitmap @param {{ w: number, h: number, stage: number }} img @param {{ scale: number, x: number, y: number }} crop
 */
function cropToDataUrl(bitmap, img, crop) {
  const out = document.createElement("canvas");
  out.width = PHOTO_SIZE;
  out.height = PHOTO_SIZE;
  const ctx = out.getContext("2d");
  if (!ctx) return "";
  const k = PHOTO_SIZE / img.stage;
  // JPEG has no transparency: a photo with some (a PNG) gets the paper colour behind it, not black.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
  ctx.drawImage(bitmap, crop.x * k, crop.y * k, img.w * crop.scale * k, img.h * crop.scale * k);
  let url = out.toDataURL("image/jpeg", 0.85);
  if (url.length > 120_000) url = out.toDataURL("image/jpeg", 0.7);
  return url;
}

// ── The editor ──

/**
 * The editor's photo circle: the photo, else the first letter (connected), else the person icon.
 * @param {HTMLElement} avatar
 */
function fillEditorAvatar(avatar) {
  clearNode(avatar);
  const view = currentView();
  avatar.classList.remove("has-photo", "has-initial");
  if (view.photo) {
    avatar.classList.add("has-photo");
    avatar.appendChild(el("img", { className: "profile-photo", src: view.photo, alt: "" }));
  } else if (isConnected() && view.initialFrom) {
    avatar.classList.add("has-initial");
    avatar.textContent = [...view.initialFrom.trim()][0]?.toLocaleUpperCase("en-US") ?? "";
  } else {
    avatar.appendChild(strokeIcon(PERSON_PATHS, "profile-person"));
  }
}

/** The name the field shows: the app's own, else the account's. */
const shownName = () => validName(appEntries().name) || validName(currentAccount()?.name);

/**
 * Builds the editor into `target` (cleared first): the phone's view and the large layout's popover share it. `idPrefix`
 * keeps the name field's id apart between the two (the popover stays in the page once built).
 * @param {HTMLElement} target @param {string} idPrefix
 */
function buildEditor(target, idPrefix) {
  clearNode(target);
  const connected = isConnected();

  // 사진과 카메라 표시
  const avatar = el("span", { className: "profile-avatar profile-avatar--xl profile-edit-avatar", "aria-hidden": "true" });
  fillEditorAvatar(avatar);
  const photoBox = el("div", { className: "profile-edit-photo" });
  if (connected) {
    const photoBtn = el("button", { type: "button", className: "profile-edit-photo-btn", "aria-label": "사진 바꾸기", "aria-haspopup": canTakePhoto() ? "menu" : "false" }, avatar);
    const camera = el("button", { type: "button", className: "profile-edit-camera", "aria-label": "사진 바꾸기", "aria-haspopup": canTakePhoto() ? "menu" : "false" },
      strokeIcon(CAMERA_PATHS, "profile-edit-camera-icon"));
    // A second press on the badge closes its menu.
    const toggle = (/** @type {Event} */ e) => { if (!closePhotoMenu()) openPhotoMenu(camera, /** @type {MouseEvent} */ (e).detail === 0); };
    photoBtn.addEventListener("click", toggle);
    camera.addEventListener("click", toggle);
    photoBox.append(photoBtn, camera);
  } else {
    photoBox.appendChild(avatar);
  }
  target.appendChild(photoBox);
  if (connected) {
    target.appendChild(el("p", { className: "profile-edit-note" },
      "바꾼 사진은 동기화하는 기기에 함께 보입니다.", el("br"), "Google 계정 사진은 바뀌지 않습니다."));
  }

  // 이름과 계정
  const card = el("div", { className: "settings-card profile-edit-card" });
  const inputId = `${idPrefix}-name-input`;
  const input = /** @type {HTMLInputElement} */ (el("input", {
    type: "text", id: inputId, className: "profile-name-input", maxlength: String(PROFILE_NAME_MAX),
    autocomplete: "nickname", enterkeyhint: "done", placeholder: validName(currentAccount()?.name) || "이름",
  }));
  input.value = shownName();
  // Saved as the field is left. The change this sends redraws nothing here but the circle and this value (refreshEditor):
  // the field is left by pressing a button of the editor, whose click a redraw would lose.
  const commit = () => { if (saveName(input.value)) input.value = shownName(); };
  input.addEventListener("change", commit);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); input.blur(); } });
  card.appendChild(el("div", { className: "settings-row profile-edit-row" },
    el("label", { className: "profile-edit-label", for: inputId },
      el("span", { className: "settings-label" }, "이름"), el("span", { className: "profile-edit-sub" }, "앱 안에서만 쓰는 이름")),
    input));
  if (connected) {
    card.appendChild(el("div", { className: "settings-row profile-edit-row" },
      el("span", { className: "settings-label" }, "Google 계정"),
      el("span", { className: "profile-edit-value" }, window.driveSync?.getUserEmail() ?? "")));
  }
  target.appendChild(card);

  if (connected) {
    const importBtn = el("button", { type: "button", className: "settings-action-btn profile-edit-action" }, "가져오기");
    importBtn.addEventListener("click", () => { leaveEditor(); importFromAccount(); });
    target.appendChild(el("div", { className: "settings-card profile-edit-card" },
      el("div", { className: "settings-row profile-edit-row" },
        el("span", { className: "profile-edit-label" },
          el("span", { className: "settings-label" }, "이름과 사진 가져오기"), el("span", { className: "profile-edit-sub" }, "Google 계정의 이름과 사진으로 바꿉니다")),
        importBtn)));
    const logout = el("button", { type: "button", className: "profile-edit-logout" }, "로그아웃");
    // 하는 일은 설정 「백업 & 동기화」의 「로그아웃」과 같다(ADR-094 §5).
    logout.addEventListener("click", () => { leaveEditor(); window.openDriveDisconnectModal?.(); });
    target.appendChild(logout);
  } else if (window.driveSync) {
    const connect = el("button", { type: "button", className: "settings-action-btn profile-edit-action" }, "연결");
    connect.addEventListener("click", () => { leaveEditor(); window.driveSync?.signIn(); });
    target.appendChild(el("div", { className: "settings-card profile-edit-card" },
      el("div", { className: "settings-row profile-edit-row" },
        el("span", { className: "profile-edit-label" },
          el("span", { className: "settings-label" }, "Google 계정 연결"), el("span", { className: "profile-edit-sub" }, "북마크와 읽기 기록을 여러 기기에서 이어 봅니다")),
        connect)));
  }
}

/**
 * What the open editor is built from, to rebuild it only when that changes: the connection, the account and the photo. A
 * name changes in place (refreshEditor). A rebuild drops the focus, an unsaved name and a press under way.
 */
function editorKey() {
  const v = currentView();
  return JSON.stringify([isConnected(), window.driveSync?.getUserEmail() ?? null, v.photo.length, v.photo.slice(-32)]);
}

/**
 * Brings a built editor up to date without rebuilding it: the circle (its first letter follows the name), the name
 * field's value (unless it is being edited) and its placeholder.
 * @param {HTMLElement} target
 */
function refreshEditor(target) {
  const avatar = /** @type {HTMLElement | null} */ (target.querySelector(".profile-edit-avatar"));
  if (avatar) fillEditorAvatar(avatar);
  const input = /** @type {HTMLInputElement | null} */ (target.querySelector(".profile-name-input"));
  if (input) {
    input.placeholder = validName(currentAccount()?.name) || "이름";
    if (document.activeElement !== input) input.value = shownName();
  }
}

/**
 * Rebuilds `target` when what it is built from changed (editorKey), else refreshes it in place.
 * @param {HTMLElement} target @param {string} idPrefix @param {string} key the key it was built with @returns {string} the key now
 */
function updateEditor(target, idPrefix, key) {
  const next = editorKey();
  if (next === key) { refreshEditor(target); return key; }
  const hadFocus = target.contains(document.activeElement);
  buildEditor(target, idPrefix);
  if (hadFocus) target.focus({ focusVisible: false });
  return next;
}

// ── The phone's `/profile` view ──

/** @type {(() => void) | null} */
let _viewRerender = null;

function renderProfileView() {
  const $app = _$("app");
  const $title = _$("page-title");
  window.setTitle("프로필 편집");
  // 들어온 화면으로 돌아가는 ‹ 단추(ADR-094 §4, ADR-092 §3, #1053). 프로필 메뉴에서 들어왔으면 메뉴가 열린 홈이다. 이름 칸은 칸을 떠날 때
  // 저장하므로(`commit`), ‹ 단추를 누르면 그 누름으로 칸을 떠나 고친 이름이 먼저 저장된다
  $title.appendChild(makeBackButton("/profile"));
  window.hideAudioBar();
  clearNode($app);
  const panel = el("div", { className: "settings-view profile-edit-view", role: "region", "aria-label": "프로필 편집", tabindex: "-1" });
  $app.appendChild(panel);
  buildEditor(panel, "profile-view");
  let key = editorKey();
  _viewRerender = () => {
    if (!panel.isConnected) { _viewRerender = null; return; }
    key = updateEditor(panel, "profile-view", key);
  };
}

// ── The large layout's popover in the profile menu's place (ADR-105 §5) ──

/** @type {HTMLElement | null} */
let _popover = null;
/** @type {HTMLElement | null} */
let _popoverBody = null;
/** @type {ReturnType<typeof window.appOverlay.createOverlay> | null} */
let _popoverOverlay = null;
let _popoverKey = "";

/** The top bar's profile button (settings-ui.js puts it in `#settings-anchor`). @returns {HTMLElement | null} */
function barButton() {
  return document.querySelector("#settings-anchor .profile-btn");
}

/** The address the popover was opened at: a redraw of the same address keeps it (`staysOnNavigate`). @type {string | null} */
let _openedAt = null;

/** @param {boolean} [focusFirst] */
function openProfileEdit(focusFirst = false) {
  const btn = barButton();
  if (!btn) return;
  if (!_popover) {
    const built = window.appHelpers.buildSidePanel({
      className: "settings-popover profile-edit-popover", title: "프로필 편집", id: "profile-edit-panel",
      onClose: () => _popoverOverlay?.close(),
    });
    const popover = built.panel;
    _popover = popover;
    _popoverBody = built.body;
    // A popover, not a right panel (ADR-105 §5): no `.side-panel` rules apply to it (its own are with the settings
    // popover's in style.css). A dialog that keeps focus in it, as the profile menu whose place it takes.
    popover.classList.remove("side-panel");
    popover.setAttribute("aria-modal", "true");
    // The head is 「‹ 프로필 편집 … 닫기」 (user decision 2026-12-24, ADR-105 §2): ‹ goes back to the menu, focus on its item
    const back = el("button", { type: "button", className: "settings-popover-back", "aria-label": "프로필 메뉴로 돌아가기" },
      window.appHelpers.headerIcon(window.appHelpers.HEADER_ICON_PATHS.back));
    back.addEventListener("click", () => {
      // Closed first, so the menu takes the profile button as where its own focus returns
      _popoverOverlay?.close();
      reopenProfileMenu(/** @type {HTMLButtonElement} */ (btn), "/profile");
    });
    built.head.prepend(back);
    // A rebuild (updateEditor) keeps focus in the editor by focusing the body it drew into.
    _popoverBody.tabIndex = -1;
    // A click in it stops here, so the photo menu's own outside click (on the document) never hears it: close the menu here
    // for any click but on the two controls that toggle it.
    popover.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!(e.target instanceof Element && e.target.closest(".profile-edit-camera, .profile-edit-photo-btn"))) closePhotoMenu();
    });
    document.body.appendChild(popover);
    // A press outside closes it. The photo menu and the crop dialog it opens are outside it in the page, and the file inputs
    // are clicked by script: none of them counts. Focus the press moved elsewhere stays there. With the photo menu open a
    // press closes only the menu, as Escape does: the menu (no aria-modal) would otherwise outlive the editor where no click
    // follows the press (iOS on text), or hand focus back to its camera inside the fading popover.
    const outside = outsidePressCloser(popover, () => { if (!closePhotoMenu()) overlay.close({ fromOutside: true }); },
      ".profile-photo-menu, .profile-photo-input, .profile-crop, .profile-crop-scrim");
    const onResize = () => {
      if (!overlay.isOpen) return;
      // Become the small layout: the profile screen takes its place
      if (!window.appHelpers.isLargeLayout() || btn.getClientRects().length === 0) {
        overlay.close();
        window.navigate?.("/profile");
        return;
      }
      hangUnderProfileButton(popover, btn);
    };
    const overlay = window.appOverlay.createOverlay({
      // Overlay lifecycle (focus trap, focus restore) is the shared controller's. Nothing dims, as the settings popover:
      // a stray press outside closes it, and the name typed so far is saved as the field is left (`commit`).
      panel: popover,
      returnFocus: btn,
      staysOnNavigate: () => _openedAt === location.pathname + location.search,
      onOpen: () => {
        _openedAt = location.pathname + location.search;
        window.addEventListener("resize", onResize);
        outside.attach();
      },
      onClose: () => {
        _openedAt = null;
        window.removeEventListener("resize", onResize);
        outside.detach();
        // The photo menu hangs outside the popover (z-index 73) and closes on a click reaching the document, which a press
        // in the popover never does (it stops there): every way out (‹, 「닫기」, a resize, a route) closes it too.
        closePhotoMenu();
      },
    });
    _popoverOverlay = overlay;
    window.addEventListener("font-size:change", () => { if (overlay.isOpen) hangUnderProfileButton(popover, btn); });
  }
  if (_popoverOverlay?.isOpen || !_popoverBody || !_popover) return;
  window.closeSettings?.();
  window.closeChapterPopover?.();
  window.closeCalendarPicker?.();
  if (document.getElementById("bookmark-drawer")?.dataset.sideMode === "popover") window.closeBookmarkDrawer?.();
  buildEditor(_popoverBody, "profile-popover");
  _popoverKey = editorKey();
  hangUnderProfileButton(_popover, btn);
  _popoverOverlay?.open(btn);
  const first = focusFirst ? /** @type {HTMLElement | null} */ (_popoverBody.querySelector("button, input, a[href]")) : null;
  (first ?? _popover).focus({ preventScroll: true });
}

/** Whether the large layout's profile editor popover is open: the panels' own Escape handlers let the key pass then. */
window.profileEditOpen = () => !!_popoverOverlay?.isOpen;
/** Open with no dialog over it (the crop dialog closes on Escape through `closeProfileEdit` first). */
const profileEditOnTop = () => !!_popoverOverlay?.isOpen && !!_popover && !dialogOver(_popover);

/**
 * Closes the topmost layer of the profile editor: the crop dialog, the photo menu, then the popover. False when none was
 * open (app.js's Escape goes on to the layer below).
 */
function closeProfileEdit() {
  if (_cropper) { _cropper.close(); return true; }
  if (closePhotoMenu()) return true;
  // The popover is the top layer while open (ADR-105 §5): a right panel under it waits for the next Escape
  if (profileEditOnTop()) { _popoverOverlay?.close(); return true; }
  return false;
}

onProfileChange(() => {
  _viewRerender?.();
  if (_popoverBody && _popoverOverlay?.isOpen) _popoverKey = updateEditor(_popoverBody, "profile-popover", _popoverKey);
});

window.openProfileEdit = openProfileEdit;
window.closeProfileEdit = closeProfileEdit;
window.renderProfileView = renderProfileView;

export { clampCrop, zoomAround, PHOTO_SIZE, CROP_MAX_ZOOM, openProfileEdit, closeProfileEdit, renderProfileView };
