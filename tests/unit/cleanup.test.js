// ── Unit tests for js/sync/cleanup.js ────────────────────────────────────────
// What a syncing device may clean up on Drive: other devices' files and sync.json (4단계 계획 작업 2, 해석 2, 3, 5, 11,
// 13, 「지우는 조건」). Pure functions over a listing and the other-file entries of the file record. The harness loads the
// real store-v2.js and drive-files.js (loadDriveFiles); cleanup.js is loaded after them in the same vm context, as
// index.html loads it. `ctx._syncFilePrefix` is "" (the production host) unless a test says otherwise.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import { loadDriveFiles, stripEsmMarker } from "./harness.js";

const CLEANUP_SOURCE = stripEsmMarker(fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../js/sync/cleanup.js"), "utf8"));

const ME = "0f8fad5b-d9cb-469f-a165-70867728950e";
const B = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const C = "16fd2706-8baf-433b-82eb-8c7fada847da";
const D = "9a4c1f2e-3b5d-4e6f-8a7b-0c1d2e3f4a5b";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 15, 9, 0, 0);
const iso = (ms) => new Date(ms).toISOString();

// Values from the vm context have that context's prototypes; compare them as JSON.
const plain = (x) => JSON.parse(JSON.stringify(x));

function load(prefix = "") {
  const page = loadDriveFiles();
  page.ctx._syncFilePrefix = prefix;
  vm.runInContext(CLEANUP_SOURCE, page.ctx, { filename: "cleanup.js" });
  return page.ctx.syncCleanup;
}

let seq = 0;
/** A listed file; `at` is its modifiedTime in ms (a string or null is passed as is). */
function file(name, at, { md5 = `md5-${name}`, version = "3", id = `id-${++seq}` } = {}) {
  return { id, name, md5, version, modifiedTime: typeof at === "number" ? iso(at) : at, createdTime: null };
}
/** The other-file entries noting each file at its listed checksum. */
function noted(files, extra = {}) {
  const others = {};
  for (const f of files) others[f.id] = { name: f.name, md5: f.md5 ?? "", ...(extra[f.id] ?? {}) };
  return others;
}
/** A device's five usual files, all at `at`. */
function deviceFiles(id, at, prefix = "") {
  return ["bookmarks", "settings", "position", "progress", "device"].map((k) => file(`${prefix}${k}-${id}.json`, at));
}
const mine = (at = NOW) => deviceFiles(ME, at);

test("serverNow is the newest modifiedTime among this host's device files and sync.json; another host's files and unknown names are left out; null with none", () => {
  const S = load();
  const files = [
    file(`bookmarks-${ME}.json`, NOW - 5 * DAY),
    file(`device-${B}.json`, NOW - 3 * DAY),
    file(`notes-${C}.json`, NOW + 5 * DAY),           // a kind this build does not read: who set its time is unknown
    file(`reading-log-${B}-2026.json`, NOW - 2 * DAY), // a suffixed file of a known kind counts
    file("sync.json", NOW - DAY),
    file(`dev-bookmarks-${ME}.json`, NOW + 10 * DAY), // another host
    file("dev-sync.json", NOW + 10 * DAY),            // another host
    file("notes-index.json", NOW + 20 * DAY),         // unknown name
    file(`settings-${B}.json`, "not a date"),         // unreadable: no time
    file(`position-${B}.json`, null),
  ];
  assert.equal(S.serverNow(files), NOW - DAY);
  assert.equal(S.serverNow(files.filter((f) => f.name !== "sync.json")), NOW - 2 * DAY);
  assert.equal(S.serverNow([]), null);
  assert.equal(S.serverNow([file("notes-index.json", NOW), file(`dev-device-${B}.json`, NOW)]), null);
  // On a dev page the dev- names count and the production ones do not.
  assert.equal(load("dev-").serverNow(files), NOW + 10 * DAY);
});

test("an unknown-kind file of a device does not raise serverNow and still keeps its device from being picked", () => {
  const S = load();
  const b = deviceFiles(B, NOW - 300 * DAY);
  const later = file(`notes-${B}.json`, NOW + 400 * DAY);
  const c = deviceFiles(C, NOW - 120 * DAY);
  const files = [...mine(), ...b, later, ...c];
  const picked = plain(S.pick({ files, others: noted(files), deviceId: ME }));
  assert.equal(picked.now, NOW);
  // B is left out for its unknown file; C is aged against Drive's time, not the unknown file's.
  assert.deepEqual(picked.devices.map((x) => x.deviceId), [C]);
});

test("a device is aged when its newest file is more than STALE_MS before serverNow: at exactly STALE_MS it stays, one second past it goes", () => {
  const S = load();
  assert.equal(S.STALE_MS, 90 * DAY);
  assert.equal(S.MAX_DEVICES, 1);
  const at = (stale) => {
    const b = deviceFiles(B, NOW - stale);
    b[0] = file(b[0].name, NOW - stale - 10 * DAY);   // an older file does not decide
    const files = [...mine(), ...b];
    return plain(S.pick({ files, others: noted(files), deviceId: ME }));
  };
  const exact = at(S.STALE_MS);
  assert.equal(exact.now, NOW);
  assert.deepEqual(exact.devices, []);
  const past = at(S.STALE_MS + 1000);
  assert.equal(past.devices.length, 1);
  assert.equal(past.devices[0].deviceId, B);
  assert.equal(past.devices[0].why, "aged");
  // Nothing of this host listed but the stale device: its own newest time is "now", so it is not aged.
  const alone = deviceFiles(B, NOW - 200 * DAY);
  assert.deepEqual(plain(S.pick({ files: alone, others: noted(alone), deviceId: ME })).devices, []);
});

test("a file whose modifiedTime is missing or unreadable keeps its device from ever being aged", () => {
  const S = load();
  for (const bad of [null, "", "yesterday"]) {
    const b = deviceFiles(B, NOW - 400 * DAY);
    b[1] = file(b[1].name, bad);
    const files = [...mine(), ...b];
    assert.deepEqual(plain(S.pick({ files, others: noted(files), deviceId: ME })).devices, [], String(bad));
  }
});

test("a device ages by its newest file whether or not it has a device file; a device with only a device file is picked with no kinds", () => {
  const S = load();
  // B: no device file, its position file is newer than 90 days. C: no device file, all old. D: only a device file, old.
  const b = deviceFiles(B, NOW - 200 * DAY).filter((f) => !f.name.startsWith("device-"));
  b[2] = file(b[2].name, NOW - 30 * DAY);
  const c = deviceFiles(C, NOW - 150 * DAY).filter((f) => !f.name.startsWith("device-"));
  const d = [file(`device-${D}.json`, NOW - 300 * DAY)];
  const files = [...mine(), ...b, ...c, ...d];
  const picked = plain(S.pick({ files, others: noted(files), deviceId: ME }));
  assert.equal(picked.devices.length, 1);
  assert.equal(picked.devices[0].deviceId, D);
  assert.deepEqual(picked.devices[0].kinds, []);
  assert.deepEqual(picked.devices[0].files.map((f) => f.name), [`device-${D}.json`]);
  // Without D, C goes (B is not aged), with its four kinds and no device file.
  const noD = files.filter((f) => !d.includes(f));
  const second = plain(S.pick({ files: noD, others: noted(noD), deviceId: ME }));
  assert.deepEqual(second.devices.map((x) => x.deviceId), [C]);
  assert.deepEqual(second.devices[0].kinds, ["bookmarks", "settings", "position", "progress"]);
  // Without D and C, nothing: B's newest file is 30 days old.
  const onlyB = noD.filter((f) => !c.includes(f));
  assert.deepEqual(plain(S.pick({ files: onlyB, others: noted(onlyB), deviceId: ME })).devices, []);
});

test("a requested device is picked whatever its age, from the request noted at the device file's listed checksum; a device file whose checksum changed since is not trusted", () => {
  const S = load();
  const b = deviceFiles(B, NOW - DAY);
  const info = b.find((f) => f.name.startsWith("device-"));
  const files = [...mine(), ...b];
  const requested = noted(files, { [info.id]: { deleteRequested: true } });
  const picked = plain(S.pick({ files, others: requested, deviceId: ME }));
  assert.equal(picked.devices.length, 1);
  assert.equal(picked.devices[0].why, "requested");
  assert.deepEqual(picked.devices[0].kinds, ["bookmarks", "settings", "position", "progress"]);
  // The device file is deleted last.
  assert.equal(picked.devices[0].files.at(-1).name, `device-${B}.json`);
  assert.equal(picked.devices[0].files.length, 5);
  // The request was noted at an older checksum: the device file was written since, so neither the request nor the
  // content is trusted.
  const stale = { ...requested, [info.id]: { name: info.name, md5: "older", deleteRequested: true } };
  assert.deepEqual(plain(S.pick({ files, others: stale, deviceId: ME })).devices, []);
  // No request noted: a device written yesterday stays.
  assert.deepEqual(plain(S.pick({ files, others: noted(files), deviceId: ME })).devices, []);
});

test("a device is left out when one of its files is of an unknown kind, noted skipped, not noted at its listed checksum, or listed with no checksum", () => {
  const S = load();
  const cases = {
    "unknown kind": (b, others) => { const f = file(`notes-${B}.json`, NOW - 300 * DAY); b.push(f); others[f.id] = { name: f.name, md5: f.md5 }; },
    "noted skipped": (b, others) => { others[b[1].id] = { ...others[b[1].id], skipped: true }; },
    "not noted": (b, others) => { delete others[b[2].id]; },
    "noted at another checksum": (b, others) => { others[b[3].id] = { name: b[3].name, md5: "older" }; },
    "noted under another name": (b, others) => { others[b[3].id] = { name: `settings-${B}.json`, md5: b[3].md5 }; },
    "no checksum": (b, others) => { b[0] = file(b[0].name, NOW - 300 * DAY, { md5: null }); others[b[0].id] = { name: b[0].name, md5: "" }; },
  };
  for (const [what, spoil] of Object.entries(cases)) {
    const b = deviceFiles(B, NOW - 300 * DAY);
    const info = b.find((f) => f.name.startsWith("device-"));
    const others = noted(b, { [info.id]: { deleteRequested: true } });
    spoil(b, others);
    const files = [...mine(), ...b];
    Object.assign(others, noted(mine()));
    assert.deepEqual(plain(S.pick({ files, others, deviceId: ME })).devices, [], what);
  }
});

test("files with a suffix and two files of one name are picked with their device", () => {
  const S = load();
  const b = deviceFiles(B, NOW - 120 * DAY);
  b.push(file(`reading-log-${B}-2025.json`, NOW - 300 * DAY));
  b.push(file(`reading-log-${B}-2026.json`, NOW - 120 * DAY));
  b.push(file(`progress-${B}-delta.json`, NOW - 120 * DAY));
  b.push(file(`bookmarks-${B}.json`, NOW - 100 * DAY));   // a second file of one name
  const files = [...mine(), ...b];
  const picked = plain(S.pick({ files, others: noted(files), deviceId: ME }));
  assert.equal(picked.devices.length, 1);
  const names = picked.devices[0].files.map((f) => f.name);
  assert.equal(names.length, b.length);
  assert.deepEqual([...names].sort(), b.map((f) => f.name).sort());
  assert.equal(names.at(-1), `device-${B}.json`);
  assert.deepEqual(picked.devices[0].kinds, ["bookmarks", "settings", "position", "progress", "reading-log"]);
});

test("each sync.json goes by its own modifiedTime: merged or skipped at its listed checksum it is picked, not noted it is not", () => {
  const S = load();
  const oldMerged = file("sync.json", NOW - 100 * DAY);
  const oldSkipped = file("sync.json", NOW - 95 * DAY);
  const young = file("sync.json", NOW - 30 * DAY);
  const oldUnnoted = file("sync.json", NOW - 200 * DAY);
  const oldNoChecksum = file("sync.json", NOW - 200 * DAY, { md5: null });
  const oldNoTime = file("sync.json", null);
  const files = [...mine(), oldMerged, oldSkipped, young, oldUnnoted, oldNoChecksum, oldNoTime];
  const others = noted([...mine(), oldMerged, oldSkipped, young, oldNoTime], { [oldSkipped.id]: { skipped: true } });
  others[oldNoChecksum.id] = { name: "sync.json", md5: "" };
  const picked = plain(S.pick({ files, others, deviceId: ME }));
  assert.deepEqual(picked.legacy.map((x) => x.files[0].id), [oldMerged.id, oldSkipped.id]);
  for (const x of picked.legacy) {
    assert.equal(x.deviceId, null);
    assert.equal(x.why, "aged");
    assert.equal(x.files.length, 1);
    assert.deepEqual(x.kinds, ["bookmarks", "settings", "position", "progress", "reading-log"]);
  }
  // sync.json is not counted in MAX_DEVICES: an aged device goes in the same pick.
  const b = deviceFiles(B, NOW - 120 * DAY);
  const withB = [...files, ...b];
  const both = plain(S.pick({ files: withB, others: { ...others, ...noted(b) }, deviceId: ME }));
  assert.deepEqual(both.devices.map((x) => x.deviceId), [B]);
  assert.equal(both.legacy.length, 2);
});

test("this device's own files, the other host's files and unknown names are never picked", () => {
  const S = load();
  const own = mine(NOW - 300 * DAY);
  const devB = deviceFiles(B, NOW - 300 * DAY, "dev-");
  const devLegacy = file("dev-sync.json", NOW - 300 * DAY);
  const notes = [file("notes-index.json", NOW - 300 * DAY), file(`note-${C}.json`, NOW - 300 * DAY)];
  const fresh = deviceFiles(D, NOW);
  const files = [...own, ...devB, devLegacy, ...notes, ...fresh];
  const info = own.find((f) => f.name.startsWith("device-"));
  const others = noted(files, { [info.id]: { deleteRequested: true } });
  const picked = plain(S.pick({ files, others, deviceId: ME }));
  assert.deepEqual(picked.devices, []);
  assert.deepEqual(picked.legacy, []);
});

test("requested devices come first, then the longest unwritten, MAX_DEVICES at most", () => {
  const S = load();
  const b = deviceFiles(B, NOW - 120 * DAY);
  const c = deviceFiles(C, NOW - 300 * DAY);
  const d = deviceFiles(D, NOW - DAY);
  const files = [...mine(), ...b, ...c, ...d];
  const dInfo = d.find((f) => f.name.startsWith("device-"));
  const withRequest = noted(files, { [dInfo.id]: { deleteRequested: true } });
  assert.deepEqual(plain(S.pick({ files, others: withRequest, deviceId: ME })).devices.map((x) => x.deviceId), [D]);
  assert.deepEqual(plain(S.pick({ files, others: noted(files), deviceId: ME })).devices.map((x) => x.deviceId), [C]);
  // The order past the first: once D's files are gone C comes, then B.
  const noD = files.filter((f) => !d.includes(f));
  assert.deepEqual(plain(S.pick({ files: noD, others: withRequest, deviceId: ME })).devices.map((x) => x.deviceId), [C]);
  const onlyB = noD.filter((f) => !c.includes(f));
  assert.deepEqual(plain(S.pick({ files: onlyB, others: withRequest, deviceId: ME })).devices.map((x) => x.deviceId), [B]);
});

test("stillHolds is false when a file's checksum or version differs, a file of the device appeared, the request is gone or the device is no longer aged; a file gone from the second listing is fine", () => {
  const S = load();
  const b = deviceFiles(B, NOW - 120 * DAY);
  const c = deviceFiles(C, NOW - DAY);
  const cInfo = c.find((f) => f.name.startsWith("device-"));
  const legacy = file("sync.json", NOW - 100 * DAY);
  const first = [...mine(), ...b, ...c, legacy];
  const others = noted(first, { [cInfo.id]: { deleteRequested: true } });
  const [requested] = S.pick({ files: first, others, deviceId: ME }).devices;
  const picked = S.pick({ files: first, others: noted(first), deviceId: ME });
  const [aged] = picked.devices;
  const [old] = picked.legacy;
  assert.equal(requested.deviceId, C);
  assert.equal(aged.deviceId, B);
  assert.ok(aged && requested && old);

  // This device uploaded its files: the second listing's newest time is later.
  const uploaded = mine(NOW + 60 * 1000);
  const second = (list) => [...uploaded, ...list];
  const replace = (list, from, to) => list.map((f) => (f === from ? to : f));
  assert.equal(S.stillHolds(first, second([...b, ...c, legacy]), aged), true);
  assert.equal(S.stillHolds(first, second([...b, ...c, legacy]), requested), true);
  assert.equal(S.stillHolds(first, second([...b, ...c, legacy]), old), true);

  // A checksum or a version differs.
  const reMd5 = { ...b[0], md5: "new" };
  assert.equal(S.stillHolds(first, second(replace(b, b[0], reMd5)), aged), false);
  const reVersion = { ...b[1], version: "4" };
  assert.equal(S.stillHolds(first, second(replace(b, b[1], reVersion)), aged), false);
  assert.equal(S.stillHolds(first, second([{ ...legacy, md5: "new" }]), old), false);
  // A file of the device appeared.
  assert.equal(S.stillHolds(first, second([...b, file(`reading-log-${B}-2026.json`, NOW)]), aged), false);
  assert.equal(S.stillHolds(first, second([...b, file(`notes-${B}.json`, NOW)]), aged), false);
  // The request is gone: the device file was written again (a reconnect clears the mark).
  assert.equal(S.stillHolds(first, second(replace(c, cInfo, { ...cInfo, md5: "cleared", version: "9" })), requested), false);
  // No longer aged: the second listing's newest time is no later than 90 days after the device's newest file.
  const shrunk = [...b, file(`device-${D}.json`, NOW - 120 * DAY + S.STALE_MS)];
  assert.equal(S.stillHolds(first, shrunk, aged), false);
  assert.equal(S.stillHolds(first, [...b], aged), false);
  assert.equal(S.stillHolds(first, [legacy], old), false);
  // A file gone from the second listing is fine (another device is deleting it); so is the whole device gone.
  assert.equal(S.stillHolds(first, second(b.slice(1)), aged), true);
  assert.equal(S.stillHolds(first, second([]), aged), true);
  assert.equal(S.stillHolds(first, second(c.filter((f) => f !== cInfo)), requested), true);
  assert.equal(S.stillHolds(first, second([]), old), true);
  // Another device's or another sync.json's change does not matter.
  assert.equal(S.stillHolds(first, second([...b, ...c.map((f) => ({ ...f, md5: "x" })), file("sync.json", NOW)]), aged), true);
});

test("stillHolds is false when a file was written again between the listings with the same checksum and version: a changed modifiedTime is a change too", () => {
  const S = load();
  const b = deviceFiles(B, NOW - 120 * DAY);
  const legacy = file("sync.json", NOW - 100 * DAY);
  const first = [...mine(), ...b, legacy];
  const picked = S.pick({ files: first, others: noted(first), deviceId: ME });
  const [aged] = picked.devices;
  const [old] = picked.legacy;
  assert.equal(aged.deviceId, B);
  assert.ok(old);
  const later = NOW + 60 * 1000;
  const uploaded = mine(later);
  const replace = (list, from, to) => list.map((f) => (f === from ? to : f));
  // The other device wrote one of its files again with the same content (a checksum and a version that did not move):
  // the newest time measured on the first listing no longer is that device's newest write.
  const rewritten = { ...b[0], modifiedTime: iso(later) };
  assert.equal(S.stillHolds(first, [...uploaded, ...replace(b, b[0], rewritten), legacy], aged), false);
  assert.equal(S.stillHolds(first, [...uploaded, ...b, { ...legacy, modifiedTime: iso(later) }], old), false);
  // The same times in the second listing still hold.
  assert.equal(S.stillHolds(first, [...uploaded, ...b, legacy], aged), true);
  assert.equal(S.stillHolds(first, [...uploaded, ...b, legacy], old), true);
});

test("two device files of one name of which only one holds deleteRequested are no request; the device is still picked once aged", () => {
  const S = load();
  const make = (age) => {
    const b = deviceFiles(B, NOW - age);
    const second = file(`device-${B}.json`, NOW - age);
    const list = [...b, second];
    const files = [...mine(), ...list];
    const info = b.find((f) => f.name.startsWith("device-"));
    return { files, others: noted(files, { [info.id]: { deleteRequested: true } }), info, second };
  };
  const young = make(DAY);
  assert.deepEqual(plain(S.pick({ files: young.files, others: young.others, deviceId: ME })).devices, []);
  const old = make(120 * DAY);
  const picked = plain(S.pick({ files: old.files, others: old.others, deviceId: ME }));
  assert.deepEqual(picked.devices.map((x) => [x.deviceId, x.why]), [[B, "aged"]]);
  assert.deepEqual(picked.devices[0].files.slice(-2).map((f) => f.id).sort(), [old.info.id, old.second.id].sort());
  // Both marked: a request.
  const both = { ...young.others, [young.second.id]: { name: young.second.name, md5: young.second.md5, deleteRequested: true } };
  assert.deepEqual(plain(S.pick({ files: young.files, others: both, deviceId: ME })).devices.map((x) => x.why), ["requested"]);
});

test("pick on a dev page takes the dev- device and dev-sync.json, never the production names; a production page the converse", () => {
  const files = [
    ...deviceFiles(ME, NOW, "dev-"), ...mine(),
    ...deviceFiles(B, NOW - 120 * DAY, "dev-"), file("dev-sync.json", NOW - 120 * DAY),
    ...deviceFiles(C, NOW - 120 * DAY), file("sync.json", NOW - 120 * DAY),
  ];
  const others = noted(files);
  const dev = plain(load("dev-").pick({ files, others, deviceId: ME }));
  assert.deepEqual(dev.devices.map((x) => x.deviceId), [B]);
  assert.ok(dev.devices[0].files.every((f) => f.name.startsWith("dev-")));
  assert.deepEqual(dev.legacy.map((x) => x.files[0].name), ["dev-sync.json"]);
  const prod = plain(load("").pick({ files, others, deviceId: ME }));
  assert.deepEqual(prod.devices.map((x) => x.deviceId), [C]);
  assert.ok(prod.devices[0].files.every((f) => !f.name.startsWith("dev-")));
  assert.deepEqual(prod.legacy.map((x) => x.files[0].name), ["sync.json"]);
});

test("aged devices of the same newest time go in device id order", () => {
  const S = load();
  // B sorts after C by id ("7c9e…" > "16fd…"); listed first, B must not win for being first.
  const files = [...mine(), ...deviceFiles(B, NOW - 120 * DAY), ...deviceFiles(C, NOW - 120 * DAY)];
  assert.deepEqual(plain(S.pick({ files, others: noted(files), deviceId: ME })).devices.map((x) => x.deviceId), [C]);
  const flipped = [...mine(), ...deviceFiles(C, NOW - 120 * DAY), ...deviceFiles(B, NOW - 120 * DAY)];
  assert.deepEqual(plain(S.pick({ files: flipped, others: noted(flipped), deviceId: ME })).devices.map((x) => x.deviceId), [C]);
});
