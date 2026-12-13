# Op-log / per-device sync designs as benchmarks for a Drive appDataFolder PWA

Research date: 2026-12-12. Sources were read from shallow clones; none of their code was run. Commits read: IDBSideSync 8177d69, actualbudget/actual ffcd266, pubkey/rxdb 5c194ad, super-productivity 9d20c19 (docs only), remotestorage.js 3e53b64. "(inference)" marks reasoning no source states. Line numbers refer to those commits. Saved by the controller from the research agent's report (the agent could not write files).

IDBSideSync was abandoned in 2021, so its part is short; most space goes to maintained projects.

## 0. Summary table

| Candidate | Last activity | Transport | Remote unit | Change detection | Conflict rule | Deletes | Compaction | Fit |
|---|---|---|---|---|---|---|---|---|
| IDBSideSync | last commit 2021-04-25; never on npm | Drive visible folder, `drive.file`, deprecated gapi.auth2 | one immutable file per field change | files.list per client, `createdTime >` cursor (client sets createdTime to the op's HLC) | per-field LWW by HLC | none (soft-delete flag) | none | ideas only |
| Actual Budget | v26.12.0, 2026-12-01 | own relay server (HTTP + protobuf) | message {dataset,row,column,value} + HLC | `since` + merkle trie diff | per-cell LWW by HLC | `tombstone=1` message; hard delete only on "reset sync" | DB snapshot every 7 days; reset truncates | data model, HLC, tombstones, deferral of unknown schema |
| RxDB replication-google-drive | commit 2026-12-11; 17.6.0 (2026-10-05); beta | Drive v3 list/read + **v2 If-Match**; supports appDataFolder | one JSON file per document + shared `transaction.json` lock + `rxdb-wal.json` | files.list `modifiedTime >= cp`, ordered, same-millisecond tie list | lock + WAL; default keeps Drive state | `_deleted` flag | none | closest maintained Drive code; whole documents only |
| Super Productivity | v20.3.2, 2026-12-06 | Dropbox, OneDrive, WebDAV, local; **no Google Drive** | v2 monolith (default) or v3 split ops+snapshot (opt-in); per-client files planned, not started | provider CAS (Dropbox rev, OneDrive/WebDAV ETag) | vector clocks; LWW per entity → field level | op types | snapshot + bounded ops tail | migration discipline and old-client fencing |
| remoteStorage.js | v2.0.0-beta.10 (2026-08-14); googledrive.ts commit 2026-12-10 | remoteStorage, Dropbox, Google Drive (v2, full `drive` scope) | one file per path | walks folders, compares per-file ETags | v2 If-Match on update; 412 → conflict, remote wins | file delete | none | shows v2 If-Match from browsers; listing cost grows |
| Automerge (automerge-repo) | 2026-12-04 | adapters; no Drive adapter found | `[docId,"incremental",hash]` + `[docId,"snapshot",heads]` | load chunks and merge | CRDT | CRDT | lock-free concurrent compaction (content-addressed keys) | storage-key idea transfers |
| Yjs | 2026-12-09; 13.6.33 | any; no Drive provider found | binary updates, diff against a state vector | state vectors | CRDT | deleted content not GC'd by mergeUpdates | re-encode | text-oriented, overkill |
| Loro | 2026-12-11; 1.20.0 | any; none found | update or snapshot export | version vectors | CRDT | CRDT | (shallow) snapshot | overkill |
| TinyBase MergeableStore | 2026-11-12; 10.1.0 | WebSocket, BroadcastChannel, custom; no file/Drive synchronizer | per-cell HLC + hash | live messages | LWW per cell | not checked | whole-content persisters | needs a reliable message transport |
| Evolu | 2026-11-21 | own relay | HLC messages (Actual lineage) | relay | LWW | — | — | not examined in depth |

Bottom line (inference): no maintained project does per-device, field-level LWW, append-only sync over Drive appDataFolder. RxDB has the Drive mechanics (v2 If-Match, list cursor with ties, batch endpoint, appDataFolder). Actual has the data model (HLC messages, tombstones, merkle diff, unknown-schema deferral). Super Productivity has migration discipline and the per-client plan. Automerge has lock-free compaction.

## 1-5. IDBSideSync (short)

- Interception: a Proxy over IDBObjectStore intercepts only add/put (lib/src/IDBObjectStoreProxy.ts:6-186); delete/clear not recorded; put becomes a "hacky" partial merge (:156-165).
- Oplog entry `{clientId, hlcTime, store, objectKey, prop, value}` (types/common/main.d.ts:131-138), one entry per property (IDBObjectStoreProxy.ts:201-274).
- HLC `<ISO>_<counter 4 hex>_<node16>` (HLTime.ts:8, :88-100); throws if a remote time is >60 s ahead (HLClock.ts:9, :122-137); the clock is not persisted (db.ts:91).
- LWW: skip only if candidate < existing, so equal times re-apply idempotently (db.ts:359-627, :495).
- Drive: one visible folder found-or-created by name (racy, GoogleDrivePlugin.ts:246-284); deliberately not appDataFolder (README.md:79). File `<ISO millis> <counter> clientId:<id>.oplogmsg.json`, one entry per file (utils.ts:21-44); upload = list-by-name then multipart POST with client-set createdTime (:554-601, :665-667); download = per client `name contains … and createdTime > cursor`, pageSize 25, one GET per op (:514-550). No Changes API; gapi.auth2 is deprecated (https://developers.google.com/identity/sign-in/web/deprecation-and-sunset).
- Sync (sync.ts:7-77): own entries uploaded one at a time; remote applies not awaited (:62). Deletes unsupported (README.md:122-148). Strict `>` millisecond cursor can skip ops (inference).
- Cost ≈ 1 + 2M + ⌈(N−1)/10⌉ + (N−1) + Σ⌈R_i/25⌉ + R requests (N=4, M=5, R=15 → ~33). A 4-field log entry = 4 files → ~8,000 files/year at 2,000 entries; no compaction.
- Maturity: 25 stars, 34 open issues (#22 no counters, #25/#33 clock skew, #30 no multi-node test, #4 integrity); Drive plugin tests are `it.todo`.

## 6. Actual Budget

- Message `{dataset,row,column,value}` in an envelope `{timestamp,isEncrypted,content}` (packages/crdt/src/proto/sync.proto:10-35). Values tagged `0:`/`N:`/`S:` (loot-core/src/server/sync/serialization.ts:1-55).
- Forward compatibility: unknown tags become UnknownFormatValue; messages for unknown tables/columns/formats are deferred to `messages_pending` (newest per cell) and replayed after a migration (sync/index.ts:95-183).
- HLC `ISO-XXXX-NODE16` (packages/crdt/src/crdt/timestamp.ts:21-23, :109-115), send/recv :195-292, maxDrift 5 min (:83-86, server also rejects, sync-simple.ts:17-18); clock and merkle persisted in the same transaction as messages (sync/index.ts:542-551).
- Apply (sync/index.ts:410-571): drop exact duplicates, flag `old` when a later timestamp exists for the cell, sort, apply non-old as one-column upserts, record all.
- Merkle (merkle.ts): key = minutes since epoch in base 3; node hash = XOR of murmurhash(timestamp) — order-independent; duplicates must be filtered first; diff() returns the first differing minute; prune keeps 2 newest children.
- Sync loop (sync/index.ts:1005-1200): upload since lastSynced (≤4 MiB batches), server returns newer messages + merkle, client re-syncs from diffTime, gives up after 10 identical diffs or 100 passes.
- Deletes: `{column:'tombstone', value:1}` (loot-core/src/server/db/index.ts:272-282); hard delete only on reset sync (sync/reset.ts:52-64). Snapshot zip on reset and at most every 7 days (cloud-storage.ts:30, :389-410); docs: log grows until reset (packages/docs/docs/getting-started/sync.md:64-86).
- Transfers to Drive (inference): message shape, persisted HLC with drift limit, per-cell LWW with dedup/`old`, tombstones, unknown-schema deferral — as is. Relay server → per-device files; merkle diff → per-peer cursors; reset sync → automatic per-device compaction.

## 7. Other maintained implementations

### 7.1 RxDB replication-google-drive
https://rxdb.info/replication-google-drive.html, src/plugins/replication-google-drive/. Beta since 17.0.0.
- Layout `<folder>/docs/<primaryKey>.json`, `signaling/`, shared `transaction.json` and `rxdb-wal.json` (init.ts:86-108); `space: 'appDataFolder'` with `drive.appdata`.
- Pull (downstream.ts:38-120): `modifiedTime >= cp`, orderBy `modifiedTime asc,name asc`, overfetch and drop same-millisecond ids; `/batch/drive/v3` (document-handling.ts:61-92).
- Push: lock by reading transaction.json via v2 and `PUT /upload/drive/v2/files/<id>` with `If-Match: <etag>`; 412 → retry with backoff (transaction.ts:26-114, google-drive-helper.ts:270-311); stale lock expires after 10 s using the server Date header (:116-160); WAL written with If-Match, applied, emptied, unlocked (transaction.ts:207-227).
- Conflicts: default handler keeps the master (Drive) state. Deletes: `_deleted` flag.
- Relevance: **Drive v2 If-Match is used in production code today**, which qualifies drive-api.md §1. Unverified: RxDB reads the ETag from response headers (google-drive-helper.ts:374-417), which a browser can read only if exposed by CORS; its tests use a mock.

### 7.2 Super Productivity
docs/sync-and-op-log/*, docs/long-term-plans/multi-client-file-sync-reliability.md. No Google Drive provider.
- Ops with vector clocks pruned to ≤20 entries; LWW moving to field level.
- v2 monolith `sync-data.json` (default, full state + 500 ops each upload) vs v3 split `sync-ops.json` + snapshot (opt-in); both use provider CAS (operation-log-architecture.md:776-830).
- Fencing: v3 migration leaves a v3 tombstone in the legacy file "so clients that do not understand the split format stop instead of recreating an independent v2 history" (:821-824).
- Per-client files ("Level 3", not started): `clients/<id>/{manifest.json, ops/<ts>-<seq>.jsonl, snapshot.json}`; readers fetch manifests by exact path; new clients bootstrap from a peer snapshot; GC deletes own batches once all peers' vector clocks passed them; "the correct long-term solution" (:152-270).

### 7.3 remoteStorage.js
src/googledrive.ts, src/sync.ts. Google Drive and Dropbox backends confirmed; Drive v2, full `drive` scope.
- Folder walk with per-child etags; Drive folders have no revision ("FIXME", googledrive.ts:534), so every sync lists every folder (inference).
- `If-Match` on the v2 resumable-session request (:340-375); 412 → conflict (:250-258); deletes check ETag client-side (not atomic, :290-303); conflict keeps the remote value (sync.ts:655-690). The etag is read from the JSON body, so no CORS header issue.

### 7.4 CRDT engines
No Google Drive or cloud-file adapter found for any (not proof of absence).
- Automerge storage keys and safe concurrent compaction: https://automerge.org/docs/reference/under-the-hood/storage/
- Yjs diff against a state vector; updates commutative, associative, idempotent; mergeUpdates does not GC deleted content: https://docs.yjs.dev/api/document-updates
- Loro update/snapshot export; TinyBase per-cell HLC + hash, synchronizers need a reliable message transport.
- For record data (inference): an engine adds weight without benefit; borrow content-addressed compaction and diff-against-version-vector ideas.

## 8. Benchmark against this app's features (inference)

Assumptions: appDataFolder; one writer per file; changes detected by `changes.list`; download only when headRevisionId/md5Checksum changed; creates with generateIds.

| Feature | Technique | Drive files | Bytes per typical sync |
|---|---|---|---|
| Reading log (append-only, ~2,000/yr) | per-device append-only log, union merge, deletes as tombstones | `log/<deviceId>/<yyyy>-<nnn>.jsonl`: sealed chunks + one open chunk rewritten only by its owner | upload rewrites the open chunk (≤~50 KB); download only changed peer chunks |
| Chapter/verse counts (per device) | G-counter (sum over devices), or derive from the log | `counts/<deviceId>.json`, tens of KB | one PATCH on change |
| Bookmarks and folders | Actual-style per-field LWW with HLC, tombstone field, dedup/`old`, unknown-field deferral; rule needed for folder delete vs. concurrent move | `ops/<deviceId>/<hlcStart>-<seq>.jsonl` (immutable batches) + `snap/<deviceId>.json` | one small batch; a new device reads one snapshot + later batches |
| Settings | per-key LWW register | in the op stream or `settings/<deviceId>.json` `{key:{v,hlc}}`, <2 KB | ~1-2 KB on change |
| Last-read position | LWW register, not logged | `pos/<deviceId>.json` (~100 B), readers take max HLC | ~100 B |

Compaction/GC: each device writes `ack/<deviceId>.json` = `{peer: lastSeq}`; a device compacts its batches into its snapshot and deletes them after all live peers acknowledged; long-silent devices bootstrap from a snapshot; tombstones purged after all acks or kept.

Old sync.json-only builds: (a) dual-write for a transition, treating sync.json as one more peer input; (b) fence like SP's v3 tombstone — only works if old builds validate a format/version field (not checked); (c) dual-write first, then fence.

One-time migration: the first new-format device converts sync.json deterministically into its snapshot (HLCs from per-item modified times, tombstones, a fixed "migration" node id), so concurrent migrations converge; keep `sync.legacy-<date>.json` as a recovery point.

Request count, N=4, steady state: 1 changes.list + 0-6 GETs + 1-3 uploads ≈ 3-10 requests, a few KB (today: the whole sync.json down and up; IDBSideSync: ~33 requests for 20 field changes).

## Sources

- https://github.com/clintharris/IDBSideSync
- https://github.com/actualbudget/actual and https://archive.jlongster.com/using-crdts-in-the-wild
- https://rxdb.info/replication-google-drive.html, https://github.com/pubkey/rxdb/tree/master/src/plugins/replication-google-drive
- https://github.com/johannesjo/super-productivity (docs/sync-and-op-log, docs/long-term-plans/multi-client-file-sync-reliability.md)
- https://github.com/remotestorage/remotestorage.js
- https://automerge.org/docs/reference/under-the-hood/storage/, https://docs.yjs.dev/api/document-updates, https://github.com/loro-dev/loro, https://tinybase.org/guides/synchronization/
- https://developers.google.com/identity/oauth2/web/guides/migration-to-gis
- https://developers.google.com/workspace/drive/api/reference/rest/v3/files

## Not verified

- Whether browser fetch can read the ETag on Drive v2 responses (RxDB relies on the header; the v2 JSON body `etag` is the safer source).
- Whether v2 If-Match covers a resumable upload's content PUT or only the session start.
- TinyBase delete handling.
- How this app's old builds react to an unknown sync.json shape (needed for fencing).
