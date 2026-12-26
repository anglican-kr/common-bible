// @ts-check
// ── Sync Debug Log ────────────────────────────────────────────────────────────
// In-memory ring buffers only — never persisted to storage.
//
// Two-tier structure:
//   recent  (200 entries) — all events; oldest dropped first
//   errors  (20 entries)  — ERROR-class events only; survives normal activity
//
// Coalescing: consecutive LOCAL_CHANGE entries with the same (changeKind, changeId, reason)
// are merged into one entry with a repeat count, preventing high-frequency saves
// (font-size drag, a run of bookmark edits) from filling the buffer before a failure.

/** @typedef {import("../types.js").SyncLogEntry}     SyncLogEntry */
/** @typedef {import("../types.js").SyncLogMaskField} SyncLogMaskField */

/** @type {Array<SyncLogEntry & { ts: number; _count?: number; _lastTs?: number }>} */
const _recent = [];
/** @type {Array<SyncLogEntry & { ts: number; _count?: number; _lastTs?: number }>} */
const _errors = [];
const RECENT_CAP = 200;
const ERROR_CAP = 20;
// The same list as js/drive-sync.js (drive-sync.test.js compares them).
const _PROD_HOSTS = ["bible.anglican.kr", "viamedia.anglican.kr"];
const _consoleEnabled = !_PROD_HOSTS.includes(location.hostname);

// Deterministic session-stable fingerprint (djb2 hash) for tokens.
// Same token always maps to the same 8-char hex — useful for spotting
// "did the token change?" across entries without exposing the value.
/**
 * @param {string} str
 * @returns {string}
 */
function _fingerprint(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = (Math.imul(h, 33) ^ str.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0");
}

// ── Public: mask(field, value) ────────────────────────────────────────────────
// Single entry point for all masking. Raw values must never reach log() directly.
/**
 * @param {SyncLogMaskField} field
 * @param {unknown} value
 * @returns {string | null | undefined}
 */
function mask(field, value) {
  if (value == null) return /** @type {null | undefined} */ (value);
  const s = String(value);
  switch (field) {
    case "token":
      return `[token:${_fingerprint(s)}]`;
    case "email":
      // Not even the first letter and the domain: a small domain names the person (ADR-077 §5).
      return "[email]";
    case "fileId":
      return ".." + s.slice(-8);
    case "payload":
      // value should be the raw JSON string — only expose size
      return `payload(${s.length}B)`;
    default:
      return s;
  }
}

// ── Public: log(entry) ───────────────────────────────────────────────────────
// entry = { kind: 'TRANSITION'|'ACTION'|'NETWORK'|'ERROR', ...fields }
// All sensitive fields must be pre-masked by the caller via mask().
/**
 * @param {SyncLogEntry} entry
 */
function log(entry) {
  const ts = Date.now();
  const isLocalChange = entry.kind === "ACTION" && entry.event === "LOCAL_CHANGE";

  // Coalesce consecutive LOCAL_CHANGE entries with same (changeKind, changeId, reason). The reason keeps a sync asked
  // for on leaving a chapter apart from the edits before it.
  if (isLocalChange && _recent.length > 0) {
    const prev = _recent[_recent.length - 1];
    if (
      prev.event === "LOCAL_CHANGE" &&
      prev.changeKind === entry.changeKind &&
      prev.changeId === entry.changeId &&
      prev.reason === entry.reason
    ) {
      prev._count = (prev._count ?? 1) + 1;
      prev._lastTs = ts;
      return;
    }
  }

  const item = { ts, ...entry };
  if (_consoleEnabled) {
    console.debug("[sync]", entry.event ?? entry.kind, entry);
  }

  if (_recent.length >= RECENT_CAP) _recent.shift();
  _recent.push(item);

  if (entry.kind === "ERROR") {
    if (_errors.length >= ERROR_CAP) _errors.shift();
    _errors.push(item);
  }
}

// ── Internal: format one entry for dump ──────────────────────────────────────
/**
 * @param {SyncLogEntry & { ts: number; _count?: number; _lastTs?: number }} e
 * @param {number} baseTs
 * @returns {string}
 */
function _format(e, baseTs) {
  const elapsed = (((e.ts - baseTs) / 1000).toFixed(3)).padStart(7);
  const parts = [`[+${elapsed}s]`, e.event ?? e.kind];
  if (e.from)       parts.push(`${e.from}→${e.to ?? "?"}`);
  if (e.state)      parts.push(`state:${e.state}`);
  if (e.at)         parts.push(`at:${e.at}`);            // where a stopped sync cycle stopped (SYNC_ABORTED)
  // What a cleanup deleted or held (CLEANUP, CLEANUP_HELD in cycle.js): "device" or "sync.json", never a file name or id.
  if (e.what)       parts.push(`what:${e.what}`);
  if (e.reason)     parts.push(`reason:${e.reason}`);
  if (e.status != null) parts.push(`http:${e.status}`); // 0 = network error / unreadable body — shown too
  if (e.ok !== undefined) parts.push(`ok:${e.ok}`);
  if (e.elapsedMs != null) parts.push(`elapsed:${e.elapsedMs}ms`);
  if (e.throttleMs != null) parts.push(`throttle:${e.throttleMs}ms`);
  // The per-device files (cycle.js): a file by its feature and whether it is this device's own, the files listed and the
  // files merged. The masked file id (`fileId`) stays out: no Drive file id goes into the copied text (ADR-077 §5).
  if (e.file)       parts.push(`file:${e.file}`);
  if (e.own !== undefined) parts.push(`own:${e.own}`);
  if (e.files != null)   parts.push(`files:${e.files}`);
  if (e.sources != null) parts.push(`sources:${e.sources}`);
  // A receive-only cycle's change list (ADR-081 §2): whether anything changed; missing when the answer was not read.
  if (e.changed != null) parts.push(`changed:${e.changed}`);
  if (e.pages != null)   parts.push(`pages:${e.pages}`);   // the change-list pages read in one check
  if (e.changeKind) parts.push(`kind:${e.changeKind}`);
  if (e.changeId)   parts.push(`id:${e.changeId}`);
  if (e._count)     parts.push(`(×${e._count} in ${(e._lastTs ?? e.ts) - e.ts}ms)`);
  return parts.join(" ");
}

// ── Public: dump() ────────────────────────────────────────────────────────────
/** @returns {string} */
function dump() {
  const baseTs = _recent[0]?.ts ?? Date.now();
  const lines = [
    "=== Sync Debug Log ===",
    `Recent: ${_recent.length}/${RECENT_CAP}  Errors: ${_errors.length}/${ERROR_CAP}`,
    `Generated: ${new Date().toISOString()}`,
    "",
    "--- Recent (oldest first) ---",
    ..._recent.map((e) => _format(e, baseTs)),
    "",
    "--- Errors ---",
    ...(_errors.length ? _errors.map((e) => _format(e, baseTs)) : ["(none)"]),
  ];
  return lines.join("\n");
}

window.syncDebugLog = { log, mask, dump };

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
