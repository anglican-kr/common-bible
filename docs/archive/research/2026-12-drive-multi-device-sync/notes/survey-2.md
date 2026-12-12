# Survey round 2: maintained projects that sync multiple devices through Google Drive

Researched 2026-12-12 (shallow clones made that day; GitHub links pin the clone's commit). Extends cases.md, benchmark.md and drive-api.md without repeating them. "(inference)" marks reasoning no source states. Saved by the controller from the research agent's report (condensed; the agent could not write files).

| Repo | Commit | Stars | Last push |
|---|---|---|---|
| AndBible/and-bible | `current-stable` 7e73c11; `develop` f4207df (KMP rewrite) | ~845 | 2026-12-06 |
| floccusaddon/floccus | `develop` 1751c42 | ~8.8k | 2026-12-11 |
| chmouel/liseur | `main` 90e5995 | ~270 | 2026-12-12 |
| foobnix/LibreraReader | `master` afebb7d | ~5.1k | 2026-12-11 |
| prof18/feed-flow | `main` 9d51b0e | ~1.4k | 2026-12-11 |
| jobobby04/TachiyomiSY (Komikku shares code) | `master` 6bbcebf | ~4.2k | 2026-12-11 |
| cs0x7f/cstimer | `master` 94ac040 | ~800 | 2026-12-08 |
| kwaroran/Risuai | `main` (one file via API) | ~1.9k | 2026-12-11 |
| Glagan/SyncDex | `master` | ~50 | 2022 (dormant) |

`AB-S` = https://github.com/AndBible/and-bible/blob/7e73c11/app/src/main/java/net/bible/service/cloudsync/ ; `AB-D` = https://github.com/AndBible/and-bible/blob/f4207df/sharedLogic/src/commonMain/kotlin/net/bible/service/cloudsync/

## 1. AndBible (Bible app: bookmarks, notes, StudyPads, reading plans, workspaces, reading progress)

Closest match to this app's domain. Drive v3 only (`files.create/list/get/delete`), scope `drive.appdata` (`AB-S googledrive/GoogleDriveCloudAdapter.kt#L123-L125`). Never overwrites a file, so needs no conditional writes.

- Layout: one folder per category (BOOKMARKS, WORKSPACES, READINGPLANS, MYDOCUMENTS, AI_SETTINGS, PROGRESS; `AB-S SyncUtilities.kt#L41-L135`) at `appDataFolder/<package>-sync-<category>/`; `initial.sqlite3.gz` uploaded once by the creating device (`AB-S CloudSync.kt#L56`, `#L275-L293`); a subfolder per device named by ANDROID_ID or a random UUID (`#L248-L259`); patches `<n>.<schemaVersion>.sqlite3.gz` with a per-device counter (`#L551-L570`).
- A patch is a SQLite DB with the full current rows of every entity changed since the last patch plus `LogEntry(tableName, entityId1, entityId2, UPSERT|DELETE, lastUpdated ms, sourceDevice)` rows maintained by triggers (`AB-S SyncUtilities.kt#L186-L231`, `#L255-L381`). DELETE log rows are tombstones, never pruned (inference). Entity IDs are random UUIDs. Reading progress `ChapterReadHistory` stores one UUID row per read event and merges by union — the same shape as this app's reading log.
- Sync pass (`AB-S CloudSync.kt#L379-L451`): upload a patch `count+1` if own changes are newer than `lastPatchWritten`; list device folders and `files.list … createdTime > '<lastSynchronized>'` (pageSize 1000, paged; no Changes API, no generateIds); skip patches recorded in `SyncStatus(device, n)`; on a numbering gap throw `PatchFilesSkipped`, reset the watermark and relist (`#L502-L528`); newer schema disables the category for this app version; apply in createdTime order, one transaction each, per-row LWW on device-clock `lastUpdated` (whole row replaced, no field merge; `AB-S SyncUtilities.kt#L282-L342`); delete children breaking foreign keys (`develop` also restores children whose parent's delete lost to a newer edit).
- First sync of a new device: fetch (replace local), create new (delete the cloud folder, upload own DB), or disable (`AB-S CloudSync.kt#L156-L273`); `develop` adds merge with crash recovery.
- No compaction: a new device downloads every patch ever written.
- Maintainer-filed issues (Dec 2026): #4299 device-clock watermark vs server createdTime misses patches; #4294 patch times not following numbers breaks the gap check; #4298 re-join reuses the device id and restarts numbering at 1, others skip by folder name; #4300 a lost patch is a permanent gap; #4301 device folders never pruned; #4075 iOS joined a replaced cloud and overwrote local data. Inference (not filed): the new watermark is read after building the patch, so an edit made in between is never sent; a lost create response duplicates a patch (harmless, dedup by (device, n)).

## 2. floccus (browser bookmark sync)

- One shared `bookmarks.xbel` in visible Drive (`drive.file`), not appDataFolder (https://github.com/floccusaddon/floccus/blob/1751c42/src/lib/adapters/GoogleDrive.ts#L23, `#L85-L90`). Same-name duplicates deleted at sync start, newest kept.
- Lock in `appProperties.locked` (15-minute expiry, refreshed every 2 minutes) — check-then-set, racy (#1087). CONSIDERATIONS.md#L16: "It's impossible to express safe operations, because there are no compare-and-set primitives."
- Three-way tree merge against a cached base with CREATE/UPDATE/MOVE/REMOVE/REORDER plans, local wins (`src/lib/strategies/Default.ts`); no tombstones. Known issues: #1087, #2077, #1980. Lesson: a full tree merge needs many precedence rules and is still only eventually consistent on a shared file.

## 3. Liseur (Android EPUB reader) — most rigorous v3-only design found

ADR (status "proposed", code on `main`): https://github.com/chmouel/liseur/blob/90e5995/docs/adr/0078-google-drive-sync.md ; wire spec `docs/DRIVE_SYNC.md`.

- "Each device writes only its own files in `appDataFolder` … nothing relies on Drive compare-and-swap. Drive v3 has no conditional content update, which rules out a shared `library.json`" (#L53-L58).
- Flat files with `appProperties` (kind, deviceId, seq, batchId, schemaVersion): `device-<id>-manifest.json` (updated only by its owner), immutable `device-<id>-seq-<%010d>.json` deltas, snapshot parts ≤4 MiB (#L672-L690).
- HLC `wallMs-counter-deviceId`; per-version fingerprint (SHA-256 of canonical JSON) and ancestor list; concurrent edits of mutable records become explicit conflict/`resolve` records (#L60-L70, #L280-L330). Reading position keyed `workKey/deviceId`; reading sessions append-only with deterministic UUIDs; deletes are `del` records (GC reserved via manifest `appliedVector`).
- Idempotent upload: one batch in flight, frozen into an outbox in the same transaction that allocates its sequence; retry finds it by `appProperties has {key='batchId' …}` (#L742-L755).
- Compaction: after 20 deltas or 2 MiB write a snapshot; prune one generation late (snapshot k → manifest → delete k-2 and covered deltas); a reader hitting 404 re-reads the manifest (#L780-L808).
- Change feed: first connection stores the start page token and reads manifests/snapshots/deltas; then `changes.list` (includeRemoved), apply each device's deltas contiguously, commit the token after DB writes, full rescan on token expiry, daily manifest re-list as a safety net (#L810-L876).
- Device identity: per-install UUID, deliberately not a backed-up id (#L15-L20) — exactly AndBible #4298.

## 4. Others

- **Librera Reader:** visible Drive mirror (`drive.file`); per-device files `profile.<name>/device.<Build.MODEL>/app-Progress.json` etc., merged on read; newest record wins, timestamps >24 h in the future ignored (`SharedBooks.java#L70-L93`); `changes.list` only to skip a no-op sync ("the feed lags files.list"). Two devices of the same model collide (inference).
- **FeedFlow:** one shared SQLite in appDataFolder; download-merge-upload every time; Dropbox uses a real revision check, Drive an unconditional update (loses changes when syncs overlap, inference); duplicates renamed `.orphan-<id>`.
- **TachiyomiSY/Komikku:** one protobuf in appDataFolder with last-writer device in `appProperties`; last writer overwrites without merging; deletes inferred from absence via device clock; issues #1168, Komikku #1538/#1321.
- **cstimer:** each upload creates a new file, keep the 10 newest (whole-state replace). **Risuai:** newest timestamped snapshot wins. **SyncDex:** dormant. **Obsidian NSync / Google Drive Sync Plus:** file-level three-way sync.
- Excluded: backup-only tools (most of ~170 `gh search code appDataFolder` hits); Aegis, Tasks.org, Orgzly have no multi-device Drive sync; KOReader uses its own server, Dropbox or WebDAV.

## 5. Comparison

| Project | Files | Writers per file | Change discovery | Concurrency without CAS | Deletes | Compaction |
|---|---|---|---|---|---|---|
| AndBible | snapshot + per-device numbered patches | one | createdTime > device-clock watermark + gap check | correct; per-row LWW | tombstones, kept | none |
| Liseur | per-device manifest + deltas + snapshots | one | changes.list + daily re-list, contiguous seq | correct; HLC + conflict records | `del` records | snapshots, lagged pruning |
| Librera | per-device JSON | one (same model collides) | full listing | file-level LWW, 24 h cap | per file | n/a |
| floccus | one XBEL | all | download every sync | racy lock + 3-way merge | inferred | n/a |
| FeedFlow | one SQLite | all | download every sync | LWW on Drive | rows | n/a |
| TachiyomiSY | one protobuf | all | download every sync | none | inferred from absence | n/a |
| cstimer / Risuai / SyncDex | snapshots / one file | all | newest by time | whole-state LWW | n/a | keep N |

## 6. Synthesis

1. Two families: (a) one shared file with download-merge-upload (floccus, FeedFlow, TachiyomiSY, SyncDex, Risuai, and Joplin/KeeWeb from round 1) — all lose changes when syncs overlap on Drive, and their locks are racy; (b) single-writer files merged on read (AndBible, Liseur, Librera) — the only family correct on Drive v3 without conditional writes.
2. In family (b) the bugs are in bookkeeping, not merging: finding every file exactly once (device-clock cursors, numbering restarts, identity by folder name, permanent gaps, unbounded growth). Liseur avoids each with an install-scoped id, a sequence frozen with the outbox, batch-id retry lookup, contiguous application with snapshot fallback, changes.list plus a full re-list, and lagged pruning.
3. Correct designs share: one writer per file; immutable deltas with a per-device sequence; per-record versions (timestamp or HLC); tombstones; UUID entity ids; an explicit first-join choice (fetch, merge, replace).
4. Clocks: every project ordering by wall time added a guard (Librera's 24 h cap, AndBible #4299, Liseur's HLC). Use per-device sequence numbers to discover files; use time only to resolve conflicts.

Implications for this app (inference): bookmarks as per-device op/patch files with UUID keys, tombstones and per-field LWW on an HLC (move = edit of `parentId`, explicit orphan/deleted-folder rule); reading log as append-only UUID events merged by union, counts derived from them; last-read position one key per device; settings per-key LWW; discovery by changes.list + contiguous per-device sequence + periodic full re-list, never `createdTime > local clock`; idempotent retries by a pre-chosen batch id; per-device snapshot + manifest compaction with lagged pruning; a random per-install device id that a backup restore does not copy.

## Not verified

AndBible's unpublished fixes for #4294/#4298; whether Liseur's Drive sync is in a released build; Risuai line numbers (unpinned); TachiyomiSY's older lock; Obsidian plugin sources.
