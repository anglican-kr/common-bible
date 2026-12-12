# Multi-device sync through Google Drive and other basic file storage: prior art

Researched 2026-12-12. Each factual claim carries a source URL. Lines marked **(inference)** are my own reasoning and do not come from a source. The "Not verified" list at the end gives what I could not confirm.

Context: an offline-first PWA syncs 2–4 devices through the user's Google Drive `appDataFolder`. Drive gives this client no usable ETag/If-Match, so concurrent whole-file uploads are last-writer-wins (LWW).

---

## 1. Is there a best practice?

**Short answer: no. There is no recognised best practice, from Google or the literature, for multi-device sync through Google Drive, or through basic file storage in general, without compare-and-swap.** Practitioners decide case by case. Still, the evidence below agrees on one point. Projects that took the problem seriously and studied it reach the same answer: **each file has exactly one writer** (per-device files, usually an append-only op log or a per-device state snapshot), and merging happens on read.

### 1.1 What Google itself says

- The `appDataFolder` guide describes the folder only as a hidden, app-private store for "application-specific data" such as configuration files. It says nothing about syncing between devices, conflicts or concurrent writes. It does say that files there cannot be shared, moved between spaces or trashed. https://developers.google.com/workspace/drive/api/guides/appdata
- Google supplies building blocks but no recipe:
  - `changes.list` accepts `spaces=appDataFolder` ("Supported values are 'drive' and 'appDataFolder'") and `includeRemoved`. https://developers.google.com/workspace/drive/api/reference/rest/v3/changes/list
  - The changes guide covers `getStartPageToken`, then `changes.list`, then storing `newStartPageToken`. It notes that `changes.watch` notifications "don't contain details about the changes". It gives no polling interval. https://developers.google.com/workspace/drive/api/guides/manage-changes
  - `files.generateIds` supports `space=appDataFolder`, so IDs can be pre-allocated for `create`. https://developers.google.com/workspace/drive/api/reference/rest/v3/files/generateIds
- The old **Drive Android API** offered conflict-resolution options through `ExecutionOptions`. https://developers.google.com/android/reference/com/google/android/gms/drive/package-summary It was deprecated on 2018-12-06 and turned down; Google's page lists the shutdown dates. https://developers.google.com/workspace/drive/api/guides/android-api-deprecation?hl=it
  - Google's farewell post recommends only a `SyncAdapter` plus the REST API, and "detect changes to files through the Changes collection". It gives no conflict guidance. https://cloud.google.com/blog/products/application-development/sync-google-drive-files-to-apps-using-the-drive-rest-api-bidding-farewell-to-the-drive-android-api
- **Conditional writes are undocumented.** A public Google developer forum question asks whether the Drive v3 media `PATCH` honours `If-Match`. It has no substantive answer; the only reply says such behaviour is not "cleanly documented compared to metadata patches". https://discuss.google.dev/t/drive-api-v3-supported-if-match-contract-for-media-only-file-replacement/410305
  - The same page lists a related thread titled "Atomic conditional updates in appDataFolder". I could see only its title.
  - The newer Drive **MCP** `update_file` tool does describe an etag precondition (FAILED_PRECONDITION). That is a different surface from REST v3. https://developers.google.com/workspace/drive/api/reference/mcp/tools_list/update_file
- Google's own use of Drive app data sidesteps multi-writer sync:
  - Android Auto Backup stores "a backup dataset … for each device". "Only the most recent backup is stored." It backs up about once a day while the device is idle. Restore happens at install. https://developer.android.com/identity/data/autobackup
  - That is per-device single-writer storage with restore, not sync.

### 1.2 What the local-first / sync literature treats as standard

- **Ink & Switch, "Local-first software" (Kleppmann, Wiggins, van Hardenberg, McGranaghan, Onward! 2019), §3.1.3.**
  - Of Dropbox, Google Drive and OneDrive, it says the weakest point "is the lack of real-time collaboration: if the same file is edited on two different devices, the result is a conflict that needs to be merged manually". Syncing files in any format means an "inability to perform format-specific merges".
  - It proposes CRDTs, which "can sync their state via any communication channel (e.g. via a server, over a peer-to-peer connection, by Bluetooth between local devices, or even on a USB stick)".
  - Its prototypes tried "a 'sneakernet' implementation of copying files around with Dropbox and USB keys" before settling on Hypercore P2P.
  - It does **not** give a recipe for file-storage sync.
  - https://inkandswitch.com/local-first/ (PDF: https://inkandswitch.com/essay/local-first/local-first.pdf)
- **Nikita Prokopov (tonsky), "Local, first, forever".** Written after Kleppmann's Local-First Conf talk. It sets out the three designs that the per-device pattern grows from:
  1. One shared state file, with CRDT-merging of the provider's "conflicted copies". The drawbacks: conflict file names differ between providers, some providers don't report conflicts, and it needs a state-based CRDT.
  2. **One file per client**: "each client only writes to its own [file], so no conflicts on the Dropbox level". Clients read and merge the others.
  3. A per-client **append-only operation log split into chunks**, with each reader remembering its read position.
  - https://tonsky.me/blog/crdt-filesync/
- **CRDT-over-files experiments:**
  - **crdt-over-fs** (Automerge, pluggable FS: `MakeDir/ReadDir/WriteFile/ReadFile`; S3 demo; Dropbox/Drive planned). It says it "has no tests and lots of bugs". https://github.com/3timeslazy/crdt-over-fs
  - **IDBSideSync** (one immutable Drive file per op; described in §2.8 below). https://github.com/clintharris/IDBSideSync
  - Both are experimental. I found no production Automerge or Yjs adapter for Drive `appDataFolder` **(not found, which is not proof of absence)**.
- **Actual Budget (James Long, "Using CRDTs in the wild")** is the best-known write-up of the op-log approach:
  - A hybrid-logical-clock (HLC) timestamped message log.
  - Per-field LWW.
  - Deletes are tombstone messages.
  - A Merkle tree to find where two logs diverge.
  - A relay server of "300 lines of code [that] simply passes messages around".
  - It needs a server, but the server only stores and relays messages. The same message design ports to per-device files. https://archive.jlongster.com/using-crdts-in-the-wild

### 1.3 Do practitioners converge?

- **There is no convergence on one product pattern.** Section 2 shows six different designs in use: lock files, file-per-item plus mtime, whole-file state merge, a single op-log file with CAS, per-device op files, and raw OS mirroring.
- **They do converge on a decision rule** **(inference, but backed by Super Productivity's own audit)**:
  - Where the store has an atomic conditional write, apps use one shared file plus CAS plus a retry/merge loop. Super Productivity says "Dropbox and OneDrive can enforce API compare-and-swap (CAS), while WebDAV/Nextcloud is atomic only when the server supplies strong ETags".
  - Where it doesn't, the shared-file approach is "best-effort" and fragile. Super Productivity's own plan calls per-client files "the correct long-term solution", with "zero write conflicts by design". https://github.com/johannesjo/super-productivity/blob/master/docs/sync-and-op-log/README.md , https://github.com/johannesjo/super-productivity/blob/master/docs/long-term-plans/multi-client-file-sync-reliability.md
- **Google Drive is the worst case among the common targets** because:
  - It has no documented content CAS (§1.1).
  - It allows "files of same name co-existing in the same folder" (Remotely Save docs). https://github.com/remotely-save/remotely-save/blob/master/docs/remote_services/googledrive/README.md
  - MDSync describes it as: "Drive has no conditional writes, so two devices writing the same new object at once can leave two files with one name". https://community.obsidian.md/plugins/mdsync
  - Listings are eventually consistent (RxDB: "Changes take time to propagate and appear in listings"). https://rxdb.info/replication-google-drive.html

---

## 2. Case studies

### 2.1 Joplin (notes; Dropbox, OneDrive, WebDAV/Nextcloud, S3, file system)

- **Stored:** one file per item, in a flat directory of ID-named `.md` files, plus `.resource/` for attachments, `info.json` for target settings, and `locks/` and `temp/` folders.
  - Sources: the sync spec (`info.json`) https://joplinapp.org/help/dev/spec/sync/ and forum descriptions of the layout https://discourse.joplinapp.org/t/question-about-syncing-directory-structure/6939 , https://discourse.joplinapp.org/t/sync-target-upgrade-and-webdav-api/10870
  - The exact current layout comes from user reports, not an official listing.
- **Detecting remote changes:** for targets without a delta API, `basicDelta` lists the whole remote directory and compares each item's `updated_time` with a saved context timestamp.
  - It keeps `filesAtTimestamp` so same-millisecond edits aren't skipped.
  - An "enhanced" mode treats any timestamp mismatch, in either direction, as a change.
  - Code comments warn about filesystem timestamp precision and about clock skew: if the context timestamp is ahead of now, "it is likely that nothing will be synced".
  - https://raw.githubusercontent.com/laurent22/joplin/dev/packages/lib/file-api.ts
- **Sync frequency:** after any local change ("uploaded to the sync target within a few seconds"), plus a poll "every few minutes". https://joplinapp.org/help/dev/spec/sync/ , https://joplinapp.org/help/apps/sync/
- **Concurrent writes:**
  - Per item, it detects a conflict when the remote `updated_time` is newer than the local `sync_time`. https://github.com/laurent22/joplin/blob/dev/packages/lib/Synchronizer.ts
  - On a conflict, it copies the local version into a "Conflict" notebook and takes the remote version. https://joplinapp.org/help/apps/conflict
  - A lock protocol uses one JSON lock file per client, `<lockType>_<clientType>_<clientId>.json`. SYNC locks can coexist; an EXCLUSIVE lock is only for target upgrades.
  - Locks are refreshed every X seconds and expire after Y. "Only the oldest lock amongst the active ones is the valid one". After acquiring, a client re-runs the check to catch races. https://joplinapp.org/help/dev/spec/sync_lock
  - The source comment says "Sync locks are disabled (the lock above does nothing)" in some configurations. https://github.com/laurent22/joplin/blob/dev/packages/lib/Synchronizer.ts
- **Deletions:**
  - "If a note is deleted, it is also deleted from the server, and eventually deleted from each device". https://joplinapp.org/help/dev/spec/sync/
  - `basicDelta` infers a remote deletion when a local ID is missing from the full listing.
  - A fail-safe aborts if 90% or more of items would be deleted, for example when "a network drive gets disconnected and returns an empty dir". https://raw.githubusercontent.com/laurent22/joplin/dev/packages/lib/file-api.ts
- **Failure modes reported:**
  - "Cannot acquire sync lock: either the lock could be written but not read back…" on Nextcloud. https://discourse.joplinapp.org/t/cannot-aquire-sync-lock/10878
  - A `desktop.ini` file in the lock folder breaking sync. https://github.com/laurent22/joplin/issues/3381
  - An older note version silently overwriting a newer one over OneDrive. https://discourse.joplinapp.org/t/old-version-of-note-overrites-newer-one-between-pcs-using-onedrive/38031
  - Threads titled "Massive conflicts" and "Thousands of Conflicts". https://discourse.joplinapp.org/t/massive-conflicts/35331 , https://discourse.joplinapp.org/t/thousands-of-conflicts-any-solution/39084

### 2.2 Remotely Save (Obsidian plugin; S3, Dropbox, OneDrive, WebDAV; Google Drive as a PRO feature)

- **Stored:** the vault mirrored one file per note, in a visible folder at the root of Drive. It uses the `drive.file` scope, not `appDataFolder`. https://github.com/remotely-save/remotely-save/blob/master/docs/remote_services/googledrive/README.md
- **Detecting remote changes, and deletions:**
  - v2 compared four timestamps per file (local and remote mtime, local and remote deletion time) and "respect[ed] the max timestamp". It uploaded a remote deletion history on each sync. https://raw.githubusercontent.com/remotely-save/remotely-save/master/docs/sync_algorithm/v2/README.md
  - v3 has "no remote meta data any more". It classifies each side against a **local record of the previous successful sync** (unchanged, modified, created or deleted), using decision tables derived from rclone bisync and similar tools. Upgrading "needs all clients to be updated". https://raw.githubusercontent.com/remotely-save/remotely-save/master/docs/sync_algorithm/v3/design.md , https://raw.githubusercontent.com/remotely-save/remotely-save/master/docs/sync_algorithm/v3/intro.md
- **Concurrent writes:** it detects conflicts and lets you choose "keep newer" or "keep larger". PRO adds merging of small Markdown files. https://github.com/remotely-save/remotely-save
- **Sync frequency:** every N minutes, on save, or manually. Auto modes "fail silently". https://github.com/remotely-save/remotely-save
- **Failure modes (Google Drive specific):**
  - "Google Drive Pro syncing creates copies of same files rather applying edits". https://github.com/remotely-save/remotely-save/issues/1065
  - Notes duplicated after editing on iPhone and opening on Windows. https://github.com/remotely-save/remotely-save/issues/1144
  - "dup.dup.dup multiplying files". https://github.com/remotely-save/remotely-save/issues/1074
  - A proposed fix deletes the old remote file before uploading. https://github.com/remotely-save/remotely-save/pull/1157 A downstream review warned that this pattern risks losing newer remote data if the upload then fails. https://github.com/trvny/trvny/pull/458

### 2.3 Obsidian Google Drive (RichardX366/Obsidian-Google-Drive)

- **Stored:** the vault mirrored file by file in Drive.
- **Detecting changes:** local changes are tracked through the Obsidian API. It pulls once when the vault opens. Pushes are manual, or "one minute after the most recent local file change", and every push pulls first.
- **Concurrent writes:** "automatically resolve it with local file prioritization". It has no manual conflict resolution.
- **Deletions:** "cloud file creation/modification will overwrite local deletion".
- **Stated limits:** "We suggest only editing Obsidian notes on one device at a time". "Closing the app or losing connection while syncing could lead to data corruption".
- Source for this case: https://github.com/RichardX366/Obsidian-Google-Drive

### 2.4 MDSync (Obsidian plugin, supports Google Drive)

- **Stored:** vault files. Files of 256 KB or more are stored in parts. An encrypted remote file list, `manifest.json.enc`, is what devices compare against.
- **Concurrent writes:**
  - It states plainly: "Best effort: Drive has no conditional writes, so two devices writing the same new object at once can leave two files with one name".
  - Two devices starting at once can each create the vault key, and then "files encrypted by one become unreadable to the other". Its advice is to set up the first device alone.
  - Conflicts offer keep local, accept remote, keep both, or a three-way merge. Autosync merges `.md` files itself.
  - While a conflict is open, that vault stops pushing and pulling.
- **Deletions:** kept in history and restorable until history expires.
- **Sync frequency:** an interval-based compare/pull/push, or a push after the vault has been idle (the idle push never pulls).
- Source for this case: https://community.obsidian.md/plugins/mdsync

### 2.5 KeePass, KeePassXC and KeeWeb (one database file, state-based merge)

- **Stored:** one encrypted `.kdbx` file holding the whole database.
- **Merge semantics (KeePass):**
  - Synchronisation is "performed on entry level". The newer copy is chosen by each object's last-modification time.
  - The losing version is kept as a history entry, so nothing is lost.
  - Both files are updated with the merged result.
  - https://keepass.info/help/v2/sync.html
- **Deletions:**
  - KDBX carries a `DeletedObjects` list of UUIDs and deletion times: tombstones.
  - kdbxweb's `merge()` copies remote tombstones the local side lacks (`if (rem.uuid && rem.deletionTime && !objectMap.deleted.has(...))`). It matches objects by UUID and throws on duplicates.
  - `getLocalEditState()` keeps "editing state tombstones (for successful merge)" until a successful push.
  - https://raw.githubusercontent.com/keeweb/kdbxweb/master/lib/format/kdbx.ts
- **Concurrent writes (KeeWeb on Google Drive):**
  - `save()` first fetches `headRevisionId` and returns `revConflict` if it differs from the rev last seen. It then uploads. The check and the write are separate requests. https://github.com/keeweb/keeweb/blob/master/app/scripts/storage/impl/storage-gdrive.js
  - On `revConflict`, `syncFile` reloads, calls `file.mergeOrUpdate`, and saves again, with up to 3 load attempts. https://github.com/keeweb/keeweb/blob/master/app/scripts/models/app-model.js
  - The KeeWeb FAQ: "Changes will be loaded and merged by all peers once you save them or auto-save happens." https://github.com/keeweb/keeweb/wiki/FAQ
  - **(inference)** Because the merge is idempotent and keyed by UUID, with tombstones, a write lost in the window between check and write is re-merged and re-uploaded the next time the losing device syncs. A whole-file LWW loss is therefore temporary, as long as that device keeps its local copy and syncs again.
- **KeePassXC:**
  - Merge is manual ("Merge from Database").
  - Maintainers refused to add cloud APIs. One reported that Drive creates a conflict file when the copies differ and that he had "never had an instance where data is simply missing". The reporter, in contrast, lost passwords: "Since these services operate on files as primitives, it can only choose one or the other."
  - https://github.com/keepassxreboot/keepassxc/issues/3396
- **Failure modes on Android** (ctrl.blog test of KeePass apps):
  - KeePassDroid, KPass and AuthPass "just overwrote my remote changes with no questions asked".
  - KeePassDX warns but lets a save overwrite.
  - Keepass2Android offers merge, but it "often crashes", and the merge and overwrite buttons sit close together.
  - Quick-unlock skips reloading the file.
  - Delayed background sync means a stale vault can be edited.
  - https://www.ctrl.blog/entry/keepass-file-conflicts-android/

### 2.6 Super Productivity (tasks; Dropbox, WebDAV/Nextcloud, OneDrive, local file; no Google Drive)

- **Stored:**
  - v2: one file, `sync-data.json`, holding the full state plus 500 recent ops.
  - v3 "split" format (opt-in): `sync-ops.json`, a snapshot and a state file.
  - https://super-productivity.com/docs/reference/sync-integration-comparison/ , https://github.com/johannesjo/super-productivity/blob/master/docs/long-term-plans/multi-client-file-sync-reliability.md
- **Concurrent writes:**
  - An op log with vector clocks and entity-level LWW.
  - Uploads are conditional on a revision. On a mismatch, the app re-downloads and retries up to twice, and it "never force-overwrites".
  - The README is explicit: "Dropbox and OneDrive can enforce API compare-and-swap (CAS), while WebDAV/Nextcloud is atomic only when the server supplies strong ETags; weak or missing ETags fall back to a best-effort check. LocalFile likewise has a best-effort read/check/write race and is single-writer/backup-only." https://github.com/johannesjo/super-productivity/blob/master/docs/sync-and-op-log/README.md
- **Their own reliability audit** (most relevant to this project): https://github.com/johannesjo/super-productivity/blob/master/docs/long-term-plans/multi-client-file-sync-reliability.md
  - The single-file model "works reasonably well for 2 clients" but "gets fragile with 3+ clients or short sync intervals".
  - Atomic rename "only makes the write atomic, not the read-compare-write sequence". A writer inside another client's check→write window "can have its update lost — recoverable only if that client's local op-log still holds the ops and re-uploads them".
  - Its proposal, "Level 3", is per-client files: `clients/<id>/manifest.json` plus immutable `ops/<timestamp>-<seq>.jsonl` batches plus a snapshot.
    - "No two clients ever write the same file".
    - GC: a client deletes its own batches "once all peers' vector clocks show they've advanced past them".
    - New devices bootstrap from any peer's snapshot.
    - Directory listing is needed only to discover peers.
  - The recommendation calls Level 3 "the correct long-term solution". Level 3 is **not started**, and Level 2 (the split files) shipped as opt-in.
- **Deletions:** handled inside the op log as ops (see the contributor model docs). I did not verify the exact tombstone GC.
- **Failure confirmed in the wild:** a commit to "prevent recurring task duplication across clients" (cited in the same audit document).

### 2.7 RxDB Google Drive replication (library; supports `appDataFolder`)

- **Stored:** "Each RxDB document corresponds to one JSON file in the docs subfolder" (`[primaryKey].json`), plus a `signaling/` folder for WebRTC handshakes. `space: 'appDataFolder'` is supported with the `drive.appdata` scope.
- **Detecting remote changes:**
  - "The replication relies on the modifiedTime of files in Google Drive".
  - "Google Drive does not provide real-time events for file changes", so peers send a RESYNC signal over WebRTC, and otherwise each device "periodically polls the Drive API".
  - The page does not mention the Changes API.
- **Concurrent writes:**
  - A `transaction` file acts as a lock: "If the transaction file is locked by another device, the write retries until the lock is released or times out" (default timeout 10 s).
  - Conflicting document versions go to RxDB's conflict handler, with the client doing the merge.
  - "Changes take time to propagate and appear in listings (eventual consistency)". It backs off on 429 errors.
- **Deletions:** not described on the page (RxDB normally uses a `_deleted` flag; **not verified for this plugin**).
- **(inference)** A lock file on storage without atomic create-if-absent cannot fully exclude two writers. With Drive's duplicate-name behaviour, two devices can each create a `transaction` file.
- Source for this case: https://rxdb.info/replication-google-drive.html

### 2.8 IDBSideSync (experimental IndexedDB CRDT sync over Google Drive)

- **Stored:** **one immutable Drive file per oplog message**, named `<HLC time> <counter> clientId:<id>.oplogmsg.json`, plus a `<clientId>.clientinfo.json` file per client. https://github.com/clintharris/IDBSideSync/blob/HEAD/plugins/googledrive/src/utils.ts
- **Detecting remote changes:** `files.list` with `name contains 'clientId:<id>.oplogmsg.json'` and `createdTime > '<last seen>'`, run per remote client.
  - The newest uploaded time is tracked locally, because `orderBy` "doesn't work for users that have > ~1M files". https://github.com/clintharris/IDBSideSync/blob/HEAD/plugins/googledrive/src/GoogleDrivePlugin.ts
- **Concurrent writes:**
  - None at the file level, because every file is new and written by one client.
  - Per store, record and property, the HLC decides: an entry applies only if newer, so re-applying is a no-op.
  - https://github.com/clintharris/IDBSideSync
- **Deletions:** "IDBSideSync doesn't support the deletion of things". It recommends soft-delete flags. https://github.com/clintharris/IDBSideSync
- **Status:** "experimental". It uses a visible Drive folder, not `appDataFolder`.
- **(inference)** Filtering on server `createdTime` combined with eventually consistent listings can miss a file that becomes visible after a later one has advanced the cursor. A safety overlap window, or the Changes API, avoids this.

### 2.9 "Local, first, forever" design (tonsky, CRDT over Dropbox/iCloud)

See §1.2.

- **Stored:** v1 is one state file, with conflicted copies CRDT-merged. v2 is one file per client. v3 is a per-client append-only op log in chunks.
- **Detecting changes:** watch the synced folder and track a read position per peer.
- **Concurrent writes:** none at the file level in v2 and v3; semantic conflicts are resolved by the CRDT (Automerge for text).
- **Why:** "use something widely available that will probably outlive our company".
- Source for this case: https://tonsky.me/blog/crdt-filesync/

### 2.10 Logseq on iCloud, Dropbox or Syncthing (raw mirroring of the app's files)

- **Stored:** the app's own Markdown files, mirrored by the OS sync client. The app does no sync protocol of its own.
- **Failure modes:** iCloud creates duplicate files with "(1)" appended, and having Logseq "open on another device" confuses iCloud. Users lost hours of work. The common advice is "only have Logseq open on one device at the time".
  - https://discuss.logseq.com/t/im-using-logseq-with-icloud-but-experiencing-data-loss-or-file-conflict-errors-whats-going-on/13393
  - https://discuss.logseq.com/t/lost-2-hours-of-work-due-to-icloud-sync-issue-is-it-common/7451
  - https://discuss.logseq.com/t/data-loss-happened-twice-i-cant-trust-logseq-anymore/6896/57
- **Contrast:** this is the "no protocol" baseline that the local-first essay describes ("a conflict that needs to be merged manually"). https://inkandswitch.com/local-first/

### 2.11 Zotero WebDAV (contrast: basic storage only for blobs)

- **Stored:** per attachment, a zip plus a `.prop` metadata file, and a `lastsync.txt`. https://forums.zotero.org/discussion/comment/27581/ , https://forums.zotero.org/discussion/133414/
- **Design:** WebDAV syncs only attachment files. "Data sync always goes through the Zotero servers", and conflicts in item data are resolved with a dialog. https://www.zotero.org/support/sync
- **Failure modes:** `.prop` files missing next to existing zips, and a `lastsync.txt` that disappeared and broke later syncs. https://forums.zotero.org/discussion/comment/514932/
- **Lesson:** Zotero keeps mutable structured data on a server with ordering, and puts only content-addressed, rarely edited blobs on basic storage.

### 2.12 Android Auto Backup and WhatsApp (contrast: per-device backups, no multi-device sync)

- **Android Auto Backup:**
  - One private Drive dataset per device, up to 25 MB per app.
  - "Only the most recent backup is stored". It runs about every 24 hours while idle and on Wi-Fi.
  - The device restores from its own dataset or from the "ancestral dataset" chosen at setup.
  - https://developer.android.com/identity/data/autobackup
- **WhatsApp on Google Drive:** a single backup slot, replaced on each upload, restored only during setup, and not merged with newer local chats. https://www.ionos.com/digitalguide/server/tools/whatsapp-backup-with-google-drive
  - Whether WhatsApp uses `appDataFolder` specifically is **not verified**.
- **Lesson:** Google's own app-data designs avoid multi-writer sync altogether: one writer per dataset, and restore instead of merge.

### 2.13 Actual Budget (contrast: the same op-log design, with a relay server)

- **Stored:** a message log of per-field changes with HLC timestamps. Clients hold local SQLite.
- **Server:** "300 lines of code, it simply passes messages around".
- **Detecting changes:** a Merkle tree of message timestamps finds where two logs diverge.
- **Concurrent writes:** per-field LWW by HLC, with node ID as the tie-break.
- **Deletions:** tombstone messages. The log grows, so an "epoch" date is proposed for truncating it.
- **Why it matters here:** the server adds only ordering and storage of messages. Per-device append-only files on Drive can carry the same messages **(inference)**.
- Source for this case: https://archive.jlongster.com/using-crdts-in-the-wild

---

## 3. Comparison table

| Case | Unit stored remotely | Change detection | Concurrent-write handling | Deletions | Sync cadence | Known failure modes |
|---|---|---|---|---|---|---|
| Joplin | file per item (+ lock files, info.json) | full listing + `updated_time` vs context timestamp | per-item conflict copy; lock files (refresh/expiry, oldest wins) | missing-from-listing ⇒ deleted; 90% wipe fail-safe | on edit (seconds) + poll every few minutes | stuck/unreadable locks, conflict storms, silent older-overwrites-newer (OneDrive) |
| Remotely Save | file per note (visible folder, `drive.file`) | v2: 4 timestamps; v3: local prev-sync record | detect + keep newer/larger; PRO merge | v2 remote deletion history; v3 prev-sync record | interval / on save / manual | **Drive duplicate same-name files**, edits create copies |
| Obsidian Google Drive | file per note | Obsidian change tracking; pull on open | local wins, no manual resolution | remote change beats local delete | push 1 min after edit; pull at open | "edit on one device at a time"; corruption if interrupted |
| MDSync | file per note (chunked) + encrypted manifest | manifest compare | conflict UI, 3-way merge for .md; stops sync while conflicted | history / Deleted tab | interval or idle push | Drive: two files with one name; duplicate vault keys |
| KeePass / KeeWeb | one DB file | rev (`headRevisionId` on Drive) | load → **state-based merge by UUID** → save; check-then-write not atomic | **tombstones** (`DeletedObjects`) | on save / auto-save | Android apps overwrite without merging; merge crashes; quick-unlock skips reload |
| Super Productivity | one state+ops file (v2) / split ops+snapshot (v3) | provider rev | op log + vector clocks + LWW; **CAS on Dropbox/OneDrive**, best-effort elsewhere; 2 retries | ops in log | interval (e.g. 5 min, per their doc) | fragile at 3+ clients; check→write race; task duplication bug |
| RxDB Drive | file per document (appDataFolder ok) | `modifiedTime` + WebRTC signal + poll | `transaction` lock file (10 s timeout) + RxDB conflict handler | not documented | live poll / signal | eventual-consistent listings, 429s |
| IDBSideSync | **one immutable file per op**, per-client naming | list by name + `createdTime >` per client | none at file level; HLC per-field LWW | unsupported (soft-delete) | manual Sync | experimental |
| tonsky design | per-client file / per-client op-log chunks | folder watch + read offsets | none at file level; CRDT merge | CRDT | continuous | n/a (design essay) |
| Logseq + iCloud | app's own files, OS-mirrored | OS client | provider conflict copies / LWW | OS client | continuous | duplicates "(1)", lost work |
| Zotero WebDAV | zip + `.prop` per attachment; data on server | `lastsync` + props | server for data; files rarely edited | server | on sync | missing `.prop`, vanished `lastsync.txt` |
| Android Auto Backup / WhatsApp | one dataset per device / one backup slot | n/a | single writer per dataset | n/a | ~daily | not a sync system |
| Actual Budget | HLC message log (on relay server) | Merkle tree diff | per-field LWW by HLC | tombstone messages | live | log growth (needs epoch) |

---

## 4. Synthesis

### 4.1 Patterns that hold up without server-side CAS

1. **Single writer per file**, as in tonsky v2/v3, IDBSideSync, and Super Productivity Level 3.
   - If no two devices ever write the same file, Drive's LWW and duplicate-name behaviour can't destroy data at the storage layer.
   - Readers union or merge all peers' files.
   - This is the one pattern that sources call conflict-free "by design".
2. **Immutable, uniquely named files.**
   - Files are created once (named with device ID plus sequence or HLC) and never updated. The only race left is listing visibility, not overwriting.
3. **Idempotent, commutative merge on read**, such as a CRDT, per-field LWW with HLC, or a UUID-keyed state merge with tombstones (KeePass/kdbxweb, Actual, IDBSideSync).
   - Re-applying is harmless. So when a whole-file overwrite does happen, it is healed the next time the loser syncs, provided the loser still holds its local state **(inference, consistent with Super Productivity's "recoverable only if that client's local op-log still holds the ops")**.
4. **Explicit tombstones that live long enough** (KeePass `DeletedObjects`, Actual tombstone messages).
   - Without them, deletes are either resurrected or inferred from a listing. Inference from a listing is dangerous: Joplin needed a 90% wipe fail-safe.
5. **Keep a local record of the last sync**, rather than trusting remote mtimes (Remotely Save v3; Joplin's comment that client-set `updated_time` "is always accurate").
6. **Detect changes with a cheap cursor** (Drive `changes.list` with `spaces=appDataFolder`), backed by a periodic full reconcile, because listings are eventually consistent (RxDB).

### 4.2 Patterns that fail or are fragile

- **One shared mutable file with read-check-write** (KeeWeb on Drive, Super Productivity on LocalFile): a time-of-check/time-of-use race. It is tolerable only when merge is idempotent and each device keeps its full state. Super Productivity calls it fragile at 3 or more clients.
- **Lock files on storage without atomic create.** They are best-effort at most. Joplin users report stuck or unreadable locks. On Drive, two devices can each create the lock file **(inference from the duplicate-name behaviour)**.
- **Creating files by name from several devices.** On Drive this produces duplicate same-name files (Remotely Save #1065, #1144, #1074; MDSync).
- **Delete-then-upload to avoid duplicates:** this risks losing data if the upload fails (trvny #458 review).
- **Mtime LWW at file granularity:** clock skew and timestamp precision problems (Joplin comments), and silent older-overwrites-newer (Joplin on OneDrive).
- **Raw OS-level mirroring of app files** (Logseq on iCloud): duplicates and lost work.
- **"Edit on one device at a time" as the conflict strategy** (Obsidian Google Drive, Logseq advice): this does not hold for an app that is used on a phone and a desktop.

### 4.3 Implications

**(a) Append-only reading log (inference, built from §4.1):**

- Each device writes **only its own files** in `appDataFolder`, for example `log-<deviceId>-<seq>.json` chunks (immutable). Alternatively, one `log-<deviceId>.json` that only that device rewrites.
- Every entry carries a globally unique ID (`deviceId` plus a monotonic counter, or an HLC).
- The merge is a set union (a grow-only set), which is trivially idempotent, so an overwrite or a duplicate can't corrupt it.
- Corrections or removals go in as tombstone entries in the device's own log, not as edits to other devices' files.
- Store the Drive `fileId` after the first create and update by ID, never by name. If an own-name duplicate ever appears, read both and union them.
- Compaction or snapshots are done only by the owner of the files. Never compact peers' files.
- Detect changes with `changes.list` (`spaces=appDataFolder`) plus a periodic full listing. Sync on app open, after a local append (debounced), and when the app returns to the foreground.

**(b) Bookmark list with edits and deletions (inference):**

- Give each bookmark a stable UUID. Represent the list as an LWW map: per bookmark, either per field or per whole record, a value plus an HLC timestamp. A delete is a tombstone with an HLC.
- Choose one of two transports:
  1. Each device writes its own **state file** (the full map including tombstones). This is small for bookmarks. Readers merge all devices' files by max HLC per key. This is the simplest, and it is KeePass-style merge without the shared file.
  2. Each device writes an **op log** as in (a), and state is derived from it. This costs more but gives history.
- Keep tombstones until every known device's file shows a clock at or after the tombstone, as in Super Productivity's GC rule. Bookmarks are few, so keeping them indefinitely is also acceptable.
- Ordering (manual sort) needs its own rule, such as fractional index keys with an HLC. Concurrent moves resolve by LWW.
- Do **not** use one shared `bookmarks.json` that every device rewrites. On Drive without CAS, that is exactly the pattern behind the case-study failures. If it is ever used, it must be state-merged with tombstones on every write, and each device must keep its full local state so it can re-merge.

---

## 5. Not verified / could not reach

- The Dropbox `files/upload` `WriteMode.update` (rev-based CAS) documentation page did not render. The Dropbox and OneDrive CAS claim rests on Super Productivity's README.
- The Super Productivity DeepWiki page (HTTP 429) and the full KeeWeb sync flow outside `app-model.js` and `storage-gdrive.js`.
- Whether WhatsApp's Drive backup uses `appDataFolder`.
- Whether RxDB's Drive plugin propagates deletions as `_deleted` documents.
- Remotely Save PR #1157 merge status.
- Kleppmann's Local-First Conf talk slides: the per-client-file design is cited through tonsky's post, which does not attribute the specific design to Kleppmann.
- Joplin's exact current sync-target layout: taken from forum posts, not an official spec page.
- Whether Drive v3 REST honours `If-Match` on media updates: undocumented (forum question unanswered). This project's own observation that it doesn't work was not re-tested here.

## 6. Sources

- Google: https://developers.google.com/workspace/drive/api/guides/appdata ; https://developers.google.com/workspace/drive/api/guides/manage-changes ; https://developers.google.com/workspace/drive/api/reference/rest/v3/changes/list ; https://developers.google.com/workspace/drive/api/reference/rest/v3/files/generateIds ; https://developers.google.com/workspace/drive/api/reference/mcp/tools_list/update_file ; https://discuss.google.dev/t/drive-api-v3-supported-if-match-contract-for-media-only-file-replacement/410305 ; https://developers.google.com/android/reference/com/google/android/gms/drive/package-summary ; https://developers.google.com/workspace/drive/api/guides/android-api-deprecation?hl=it ; https://cloud.google.com/blog/products/application-development/sync-google-drive-files-to-apps-using-the-drive-rest-api-bidding-farewell-to-the-drive-android-api ; https://developer.android.com/identity/data/autobackup
- Literature: https://inkandswitch.com/local-first/ ; https://inkandswitch.com/essay/local-first/local-first.pdf ; https://tonsky.me/blog/crdt-filesync/ ; https://archive.jlongster.com/using-crdts-in-the-wild ; https://github.com/3timeslazy/crdt-over-fs
- Joplin: https://joplinapp.org/help/dev/spec/sync/ ; https://joplinapp.org/help/dev/spec/sync_lock ; https://joplinapp.org/help/apps/sync/ ; https://joplinapp.org/help/apps/conflict ; https://github.com/laurent22/joplin/blob/dev/packages/lib/Synchronizer.ts ; https://raw.githubusercontent.com/laurent22/joplin/dev/packages/lib/file-api.ts ; https://github.com/laurent22/joplin/issues/3381 ; https://discourse.joplinapp.org/t/cannot-aquire-sync-lock/10878 ; https://discourse.joplinapp.org/t/old-version-of-note-overrites-newer-one-between-pcs-using-onedrive/38031 ; https://discourse.joplinapp.org/t/massive-conflicts/35331 ; https://discourse.joplinapp.org/t/thousands-of-conflicts-any-solution/39084 ; https://discourse.joplinapp.org/t/question-about-syncing-directory-structure/6939 ; https://discourse.joplinapp.org/t/sync-target-upgrade-and-webdav-api/10870
- Remotely Save: https://github.com/remotely-save/remotely-save ; https://github.com/remotely-save/remotely-save/blob/master/docs/remote_services/googledrive/README.md ; https://raw.githubusercontent.com/remotely-save/remotely-save/master/docs/sync_algorithm/v2/README.md ; https://raw.githubusercontent.com/remotely-save/remotely-save/master/docs/sync_algorithm/v3/intro.md ; https://raw.githubusercontent.com/remotely-save/remotely-save/master/docs/sync_algorithm/v3/design.md ; https://github.com/remotely-save/remotely-save/issues/1065 ; https://github.com/remotely-save/remotely-save/issues/1144 ; https://github.com/remotely-save/remotely-save/issues/1074 ; https://github.com/remotely-save/remotely-save/pull/1157 ; https://github.com/trvny/trvny/pull/458
- Obsidian others: https://github.com/RichardX366/Obsidian-Google-Drive ; https://community.obsidian.md/plugins/mdsync
- KeePass family: https://keepass.info/help/v2/sync.html ; https://raw.githubusercontent.com/keeweb/kdbxweb/master/lib/format/kdbx.ts ; https://github.com/keeweb/keeweb/blob/master/app/scripts/storage/impl/storage-gdrive.js ; https://github.com/keeweb/keeweb/blob/master/app/scripts/models/app-model.js ; https://github.com/keeweb/keeweb/wiki/FAQ ; https://github.com/keepassxreboot/keepassxc/issues/3396 ; https://www.ctrl.blog/entry/keepass-file-conflicts-android/
- Super Productivity: https://super-productivity.com/docs/reference/sync-integration-comparison/ ; https://github.com/johannesjo/super-productivity/blob/master/docs/sync-and-op-log/README.md ; https://github.com/johannesjo/super-productivity/blob/master/docs/long-term-plans/multi-client-file-sync-reliability.md
- RxDB / IDBSideSync: https://rxdb.info/replication-google-drive.html ; https://github.com/clintharris/IDBSideSync ; https://github.com/clintharris/IDBSideSync/blob/HEAD/plugins/googledrive/src/GoogleDrivePlugin.ts ; https://github.com/clintharris/IDBSideSync/blob/HEAD/plugins/googledrive/src/utils.ts
- Logseq: https://discuss.logseq.com/t/im-using-logseq-with-icloud-but-experiencing-data-loss-or-file-conflict-errors-whats-going-on/13393 ; https://discuss.logseq.com/t/lost-2-hours-of-work-due-to-icloud-sync-issue-is-it-common/7451 ; https://discuss.logseq.com/t/data-loss-happened-twice-i-cant-trust-logseq-anymore/6896/57
- Zotero: https://www.zotero.org/support/sync ; https://forums.zotero.org/discussion/comment/27581/ ; https://forums.zotero.org/discussion/133414/ ; https://forums.zotero.org/discussion/comment/514932/
- WhatsApp: https://www.ionos.com/digitalguide/server/tools/whatsapp-backup-with-google-drive
