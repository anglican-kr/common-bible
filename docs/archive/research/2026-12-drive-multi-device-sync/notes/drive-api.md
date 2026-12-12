# Google Drive API v3 (appDataFolder) for multi-device sync from a browser PWA

Research date: 2026-12-12. Each claim has a source link in brackets. **[Inference]** marks my own reasoning that no source states. **[Probe]** marks something I saw from an anonymous `curl` to googleapis.com on 2026-12-12. I sent no authenticated Drive requests.

---

## 1. ETag, If-Match and compare-and-swap

**Findings**

- **v3 has no etag.** Drive v3 dropped the `etag` field. Google's v2-to-v3 reference maps `Files.etag`, `Revisions.etag`, `Permissions.etag` and the `files.list etag` parameter to "n/a" [S1]. The current v3 discovery document never uses the string "etag": 0 occurrences, and the File schema has no etag property. The v2 discovery document still has `File.etag` ("Output only. ETag of the file.") [S2, S3].
- **v3 also dropped `newRevision`.** The v2 `files.update` `newRevision` parameter is "n/a" in v3 [S1].
- **No documented conditional write in v3.** The v3 `files.update` reference and the upload guide say nothing about `If-Match` or `412` [S4, S5].
  - The performance guide has only generic text: "If ETags are used by the API, the server updates ETag values when it successfully processes a patch request" [S6].
  - Google's Calendar API documents `If-Match` with `412 Precondition Failed` [S7]. The Drive docs do not.
- **The question is open in Google's own forum.** A Google Developer forum thread from 2026-11-02 asks for exactly this: whether `PATCH /upload/drive/v3/files/{id}?uploadType=media` with `If-Match` is a supported, atomic precondition, and how CORS behaves with it. As of my fetch it has no answer from a Google employee, only a moderator's restatement [S8].
- **v2 did return 412 once.** An older Stack Overflow thread (v2 era) shows that `If-Match: <etag>` on v2 `files().update` did return `412 conditionNotMet`. The same thread notes that the etag changed even when the content did not [S9]. A second SO thread says "etag is not applicable for V3" [S10]. Both are mirrors on kiwix; the original SO pages were not reachable (401).

**Why a browser client sees no ETag** [Probe]

- An anonymous request to `GET https://www.googleapis.com/drive/v3/files` with an `Origin` header returned 403 with:
  `access-control-expose-headers: content-encoding,date,server,content-length,vary,vary,vary`
- `ETag` is not in that list. Under CORS, JavaScript cannot read a response header unless it is listed there or is a CORS-safelisted response header, and `ETag` is not safelisted.
- **[Inference]** So even if Drive sent an ETag on a successful v3 response, `fetch()` in a page could not read it. Most likely v3 sends none at all, since the field was removed. I could not test an authenticated 200 response.
- A CORS preflight to the upload endpoint asking for `if-match` came back with `access-control-allow-headers: authorization,if-match,content-type` [Probe]. The server simply echoes the requested headers, so this proves nothing about whether Drive honours `If-Match`.

**Compare-and-swap options that are documented**

- **No atomic compare-and-swap exists for updating file content in v3.** I found no Google doc that provides one.
- **Read-check-write is what open-source clients do.** KeeWeb's Google Drive storage (open source) works like this [S11]:
  - Before saving, it reads `fields=headRevisionId` and compares it with the revision it loaded from. If they differ, it returns `revConflict`, and the app then merges.
  - If they match, it uploads and stores the new `headRevisionId` from the update response.
  - This is not atomic: a write from another device can land between the check and the upload.
- **The one race-free primitive: create with a pre-generated ID.** A create with an ID from `files.generateIds` is idempotent. A retry after success returns `409 Conflict`, and Drive does not create a duplicate [S12]. That is create-if-absent for that ID, not compare-and-swap for an update (see §4).

---

## 2. `version`, `headRevisionId`, `md5Checksum`, `modifiedTime`

These are the official field descriptions from the v3 discovery document [S2] and the reference page [S13]:

| Field | Official text | Notes |
|---|---|---|
| `version` | "Output only. A monotonically increasing version number for the file. This reflects every change made to the file on the server, even those not visible to the user." | The text says "every change", so changes to metadata (name, `appProperties`) should bump it as well. **[Inference]** I found no test that confirms a metadata-only update bumps it. Treat it as "something changed", not "content changed". |
| `headRevisionId` | "Output only. The ID of the file's head revision. This is currently only available for files with binary content in Google Drive." | **[Inference]** Revisions are tied to content uploads (see §6), so a metadata-only update should not change it. This makes it the best "content changed" marker, and it is what KeeWeb uses [S11]. |
| `md5Checksum` | "Output only. The MD5 checksum for the content of the file. This is only applicable to files with binary content in Google Drive." | Tracks the content bytes. Identical bytes uploaded twice give the same value, so it cannot tell "re-uploaded the same thing" apart from "unchanged". `sha256Checksum` also exists [S2]. |
| `modifiedTime` | "The last time the file was modified by anyone … setting modifiedTime will also update modifiedByMeTime." | **Clients can write this field**, and it is only a timestamp. Do not use it as a version token. |

**Can I get these fields back from `files.list` and `files.update`?**

- **`files.list`:** yes. The v3 list response includes any File field you name in `fields=files(id,name,version,headRevisionId,md5Checksum,modifiedTime)`, and partial responses are controlled with `fields` [S6]. KeeWeb lists with `fields: 'files(id,name,mimeType,headRevisionId)'` [S11].
- **`files.update`:** yes. The update response is a File resource and honours `fields`. KeeWeb requests `fields: 'headRevisionId'` on update and reads the new revision from the response [S11].
- **`changes.list`:** the `file` object of each change can also carry these fields if requested via `fields` [S14]. **[Inference]** This is the standard partial-response rule applied to `changes(file(...))`.

---

## 3. Changes API for appDataFolder

- **It works for appDataFolder.** `changes.list` has a `spaces` parameter: "A comma-separated list of spaces to query within the corpora. Supported values are 'drive' and 'appDataFolder'." It accepts the `drive.appdata` scope [S14].
- **`restrictToMyDrive` hides app data.** Setting it to true omits changes to files in the Application Data folder, so leave it false [S14, search snippet of the same reference].
- **Tokens:**
  - `changes.getStartPageToken` gives the current cursor [S15].
  - `changes.list` returns `nextPageToken` while more pages remain. `newStartPageToken` appears only once the list has been read to the end, and that is the cursor to store for next time [S14, S15].
  - Changes come in chronological order, oldest first [S15].
  - The reference says the page token "doesn't expire" [S14].
  - `pageSize` defaults to 100 and has a maximum of 1000 [S14].
- **Cost** (per-method quota units) [S16]:
  - `changes.getStartPageToken`: 5 units ("Other", Light bucket).
  - `changes.list` and `changes.watch`: 100 units (List, Plus bucket).
  - `files.get` without media: 5. `files.get?alt=media`: 200 (Light bucket).
  - `files.create` and `files.update`: 50 (Medium bucket).
  - Per-user per-project limit: 325,000 units per minute.
- **Push (`changes.watch`) is no use to a PWA.** It needs an HTTPS webhook receiver [S15], so a backend-less app cannot receive the notifications. **[Inference]**
- **How a client can use it** [Inference, the standard pattern from S15]:
  1. Persist `newStartPageToken` locally.
  2. On app open or resume, call `changes.list?spaces=appDataFolder&pageToken=…&fields=newStartPageToken,nextPageToken,changes(fileId,removed,time,file(name,version,headRevisionId,md5Checksum))`.
  3. An empty result means nothing changed remotely: 1 request, 100 units, no download.
  4. Download only the files whose `headRevisionId` differs from what you already hold.
- **Changes also catch what listings miss.** Forum answers recommend the changes feed for files that do not show up in listings right away [S17]. This is anecdotal, not from Google staff.

---

## 4. `files.generateIds`

- **What it is:** "Generates a set of file IDs which can be provided in create or copy requests."
  - `space`: "Supported values are `drive` and `appDataFolder`", default `drive`.
  - `count`: 1 to 1000, default 10.
  - `type`: `files` or `shortcuts`; shortcuts work only in `drive` [S2, S18].
- **It works for appDataFolder,** but call it with `space=appDataFolder`. **[Inference]** An ID generated for `drive` probably cannot create a file in appDataFolder, because IDs are generated "in the specified space" [S18].
- **Create is idempotent with these IDs:** "You can safely retry uploads with pre-generated IDs if there's an indeterminate server error or timeout. If the file action is successful, subsequent retries return a 409 Conflict HTTP status code response and duplicate files aren't created." [S12]
- **Not supported for creating Google Workspace files,** except folders and `drive-sdk` types [S19]. Irrelevant for JSON blobs.
- **It does not stop two devices creating "the same" file.**
  - IDs are random and handed out per request [S18]. Device A and device B each get their own IDs.
  - If both create `data.json` with their own pre-generated IDs, Drive makes two files with the same name. Drive allows duplicate names; rclone calls this out: "Drive unlike all the other remotes can have duplicated files" [S20].
  - **[Inference]** generateIds protects against *retry* duplicates from one device. It does not protect against *concurrent* duplicates across devices. For the latter, either:
    - fix the ID out of band, for example by creating the file once at first sign-in and having other devices find it, then de-duplicate deterministically (for example, keep the lowest `createdTime`/ID and merge the others in); or
    - design so that duplicates are harmless.
  - I found no documentation that lets a client choose an arbitrary ID string. Only IDs from generateIds are documented for use [S19].

---

## 5. `files.list` query semantics and consistency

- **`name contains` matches prefixes only.** "The contains operator only performs prefix matching for a name term. For example, suppose you have a name of HelloWorld. A query of name contains 'Hello' returns a result, but a query of name contains 'World' doesn't." [S21]
  - **Hyphens and word boundaries:** the GAM wiki describes `name contains` as matching a prefix of *some token* in the name [S22]. That means a term may also match after a separator such as space or hyphen, not only at the start of the whole name.
  - **[Unverified]** Whether `-` is a token separator. Expect `name contains 'log-'` to match more than you want. Filter the results client-side with `startsWith`, or use exact `name = '…'` matches.
- **`spaces`:** use `spaces=appDataFolder`; supported values are `drive` and `appDataFolder` [S23]. The appData guide lists files exactly this way [S24].
- **Paging:**
  - `pageSize` maximum is 1000. When unset, the full list is returned for non-shared drives; the 100 default applies to shared drives [S23].
  - Loop until `nextPageToken` is absent [S25].
  - Page tokens are "typically valid for several hours", and results may shift if items are added or removed during paging [S23].
- **No guaranteed order:** without `orderBy` "there's no default sort order and the items are returned arbitrarily" [S25].
- **Consistency:** Google's docs make no read-after-write promise for `files.list`.
  - Developers report short delays, from instant to more than 5 seconds, before new items appear. These are anecdotal forum posts, not Google staff [S17].
  - rclone reports recently uploaded files missing from listings with `--fast-list` on team drives, sometimes for about an hour [S20].
  - **[Inference]** Do not rely on `files.list` to see a file created a moment ago by another device. Use exact IDs, or the changes feed, where you can.
- **Read-after-write for downloads:** not documented.
  - **[Inference]** Downloading by revision, `GET /files/{id}/revisions/{headRevisionId}?alt=media` as KeeWeb does [S11], pins the bytes to the revision you checked. That avoids a mismatch between metadata and content.
  - Note the revisions guide says only Keep-Forever blob revisions can be downloaded (§6), yet KeeWeb downloads the head revision this way. This suggests the head revision is downloadable, but that is unconfirmed.

---

## 6. Revisions for appDataFolder files

- **Which files have revisions:** blob (binary) files and Google Workspace files [S26].
  - Nothing excludes appDataFolder. **[Inference]** appData files are ordinary blob files, so they should have revisions.
  - **Not verified by any source:** whether revisions are actually kept for appDataFolder files.
- **Retention:**
  - "Purgeable revisions are typically preserved for 30 days, but can be purged earlier if a file has 100 revisions that aren't designated as 'Keep Forever' and a new revision is uploaded."
  - The head revision is never auto-purged.
  - Up to 200 revisions can be Keep Forever, and they count towards storage [S26].
  - The field description adds: "If not set, the revision will be automatically purged 30 days after newer content is uploaded" [S2].
- **Recovering an overwritten version:**
  - `revisions.list` (`pageSize` up to 1000, default 200) returns past revisions.
  - "You can only download blob file content revisions marked as 'Keep Forever'. If you want to download a revision, make sure to set it to 'Keep Forever' first." [S26, S2]
  - So recovery is: list revisions, `revisions.update` with `keepForever: true` (50 units), then `revisions.get?alt=media` (200 units).
  - The list "might be incomplete for files with a large revision history"; that warning is mainly about Docs/Sheets [S26].
  - **[Inference]** Revisions are a usable safety net for overwritten data within 30 days or 100 uploads, whichever comes first. If you upload on every edit, 100 uploads can arrive fast, so the window may be shorter than you think.
- **Pinning on write:** v3 `files.update` takes `keepRevisionForever` (the v2 `pinned`) [S1, S3]. Each pinned revision counts against storage, and the cap is 200 per file [S26].

---

## 7. Quotas, storage and uploads

- **Rate limits:**
  - 1,000,000 units per minute per project and 325,000 units per minute per user per project. No daily request cap while you stay under the per-minute limits [S16].
  - Errors are `403 User rate limit exceeded` or `429 Rate limit exceeded`. Retry with exponential backoff: `min(2^n + jitter_ms, 32–64 s)`, with a cap on the number of retries [S16, S27].
- **Example cost of one sync on app open** [Inference, arithmetic from S16]:
  - `changes.list` 100 + 1–3 metadata gets at 5 each + 1–3 downloads at 200 each + 1 update at 50.
  - That is under 1,000 units, roughly 0.3% of one user's per-minute budget.
- **Tier change** [S16]:
  - From 2026-11-24, Standard Tier projects cannot request more quota without enrolling in the Scaled Tier.
  - From 2027-04-01, unenrolled projects revert to Standard Tier limits, and excess requests are throttled.
  - Standard Tier "never incur[s] Google Cloud charges".
  - The Scaled Tier bills HTTP 2xx above daily no-charge allowances (20M Light, 7M Medium, 4M Plus, 1M Premium).
  - Worth noting, but irrelevant at 2–4 devices for one user.
- **Storage:**
  - `about.get` `storageQuota` reports `usageInDrive` and so on [S2].
  - The appData guide does not say whether appDataFolder counts against the user's quota [S24]. A third-party source (rclone forum) says it does use the user's Drive quota [S28]. **[Unverified officially]**
  - A full drive returns `403 storageQuotaExceeded` [S27].
  - appDataFolder files cannot be shared, moved between spaces or trashed (`notSupportedForAppDataFolderFiles`).
  - The folder is deleted when the user uninstalls the app from Drive [S24].
- **Uploads:**
  - Simple (`uploadType=media`) and multipart are for files of 5 MB or less. Resumable is for files over 5 MB or flaky networks [S5].
  - Resumable costs one extra request, and Google calls it "a good choice for most applications" [S5].
  - Resumable session URIs expire after one week. A 4xx error mid-upload means starting a new session [S5].
  - Uploads are capped at 750 GB per day and 5 TB per file [S16].

---

## 8. Browser and PWA constraints (iOS Safari focus)

| Capability | Status | Source |
|---|---|---|
| Background Sync (`SyncManager`) | **Not supported** in Safari or iOS Safari (WebKit bug 182565 open). Not in Firefox either. | [S29] |
| Web Locks (`navigator.locks`) | Safari / iOS Safari **15.4+** (2022-03), Chrome 69, Firefox 96 | [S30] |
| BroadcastChannel | Safari / iOS Safari **15.4+**, Chrome 54, Firefox 38 | [S31] |
| `fetch(..., {keepalive:true})` | Safari / iOS 13+, Chrome 66, Firefox 133 | [S32] |
| `navigator.storage.persist()` | Safari / iOS 15.2+ | [S33] |

**Keepalive limits**

- The total body of `keepalive` requests in flight is limited to **64 KiB** [S34].
- WebKit bugs show keepalive is historically incomplete. Bug 181587 says keepalive still used the regular load backend. Bug 214630 says keepalive fetches were blocked in `pagehide` handlers [S35, S36].
- An iOS 18 report says a fetch started right after the page becomes visible can fail with "Load failed"; a short delay helps [S37].
- **[Inference]** Do not count on uploading a whole data file during `pagehide` on iOS. Upload eagerly, debounced, while the page is visible. Treat `visibilitychange → hidden` as a best-effort last chance for a small marker, not for the main upload.

**Lifecycle**

- The transition to `hidden` is "the last event that's reliably observable by the page"; persist state there [S38, S39].
- `unload` does not fire in many mobile cases [S39].
- When a page is frozen, timers and fetch callbacks stop, and you should release Web Locks and close BroadcastChannel [S39].

**Storage eviction**

- **Safari tabs:** ITP deletes all script-writable storage (IndexedDB, localStorage, service-worker data) "after seven days of Safari use without user interaction on the site" [S40].
- **Home-screen web apps:** they keep their own day count, which resets when the app is used. WebKit "would consider it a serious bug" if their first-party data were deleted [S40].
- **The 2023 storage policy:**
  - Origins are best-effort by default and are evicted whole, least-recently-used first.
  - `persist()` is granted by heuristics, for example when the site runs as a Home Screen Web App.
  - Quota is up to 60% of disk for browser apps.
  - Origins with an active page, or in persistent mode, may be excluded from eviction [S41].
  - It does not restate the 7-day number.

**Coordinating tabs** [Inference]

- Use `navigator.locks.request('drive-sync', {mode:'exclusive'}, …)` so that only one tab per device syncs at a time.
- Use BroadcastChannel to tell other tabs to reload from IndexedDB after a sync.
- Both are supported on iOS 15.4+. Web Locks are per origin and per device, so they do nothing across devices.

---

## What this means for our design

1. **Assume no server-side compare-and-swap for overwrites.**
   - v3 removed etag, Google documents no `If-Match` on v3, and CORS hides `ETag` anyway.
   - Any single-file "check then upload" (like KeeWeb's `headRevisionId` check) narrows the race but does not close it.
2. **Prefer a design where devices never overwrite each other's bytes.**
   - **One file per device**, for example `dev-<deviceId>.json`. Each device is the only writer of its own file, and every device reads all files and merges. Only a device racing with itself can lose data, and Web Locks prevent that within a device.
   - **Or an append-only log of immutable files** created with pre-generated IDs. A create with a generateIds ID is race-free and retry-safe (409 on duplicate) [S12].
   - Either way, merging is a client-side union with per-record timestamps or tombstones, instead of last-writer-wins on a whole file. **[Inference]**
3. **If one shared file must remain:**
   - Read `headRevisionId`.
   - Download that exact revision.
   - Merge.
   - Re-check `headRevisionId` just before upload, and if it moved, re-merge.
   - After upload, re-read and re-merge if the revision you get back is not the one you wrote.
   - Keep revisions as a recovery net (30 days / 100 revisions; set `keepForever` before downloading an old one).
4. **Detect remote changes cheaply with the changes feed.**
   - Store the `newStartPageToken`, and on open or resume call `changes.list?spaces=appDataFolder` (100 units, one request).
   - Fall back to a full `files.list` only when the token is missing or invalid.
   - Do not rely on `files.list` showing a just-created file at once.
5. **Never use `name contains` as a security or uniqueness check.** It is prefix/token matching. Use exact `name =` matches or client-side filtering, and handle duplicate names deterministically (Drive allows them).
6. **Use `md5Checksum` / `headRevisionId` for "content changed", not `modifiedTime`** (client-writable) or `version` (also bumped by metadata changes, per its description).
7. **On iOS:**
   - No Background Sync, and keepalive is limited to 64 KiB and unreliable in `pagehide`. Sync on open, on `visibilitychange → visible` (with a short delay), and debounced after edits while visible.
   - Ask for `navigator.storage.persist()`.
   - Users of Safari tabs (not home screen) risk losing local data after 7 days without visits, so the Drive copy is their backup.
8. **Quota is not a constraint** at 2–4 devices for one user: about 1,000 units per sync against 325,000 per minute.

### Not verified

- An authenticated v3 response (whether any `ETag` header is sent on success, and whether `If-Match` is honoured).
- Whether a metadata-only update bumps `version`.
- Whether `-` is a token separator in `name contains`.
- Whether revisions are retained for appDataFolder files.
- Official confirmation that appDataFolder counts against storage quota.
- The original Stack Overflow pages (401 from the kiwix mirrors' upstream). I relied on mirrors and search snippets.
- No Google issue tracker entry was found on Drive v3 `If-Match`.

---

## Sources

- [S1] v2 to v3 reference (etag → n/a, newRevision → n/a, pinned → keepRevisionForever/keepForever): https://developers.google.com/workspace/drive/api/guides/v2-to-v3-reference
- [S2] Drive v3 discovery document (field descriptions, generateIds params, revisions.list pageSize, keepForever, storageQuota): https://www.googleapis.com/discovery/v1/apis/drive/v3/rest
- [S3] Drive v2 discovery document (File.etag, update params newRevision/pinned): https://www.googleapis.com/discovery/v1/apis/drive/v2/rest
- [S4] files.update v3: https://developers.google.com/workspace/drive/api/reference/rest/v3/files/update
- [S5] Upload file data: https://developers.google.com/workspace/drive/api/guides/manage-uploads
- [S6] Improve performance (partial response, generic ETag sentence): https://developers.google.com/workspace/drive/api/guides/performance
- [S7] Calendar API, version resources (If-Match / 412): https://developers.google.com/workspace/calendar/api/guides/version-resources
- [S8] Google Developer forum, "Drive API v3: supported If-Match contract for media-only file replacement?" (2026-11-02, unanswered): https://discuss.google.dev/t/drive-api-v3-supported-if-match-contract-for-media-only-file-replacement/410305
- [S9] SO 21793871 "detect conflict when uploading document to google drive" (mirror, via search snippet): https://kiwix.lema.org/stackoverflow.com_en_all_2023-11/questions/21793871/detect-conflict-when-uploading-document-to-google-drive
- [S10] SO 41307155 "google drive file etag in v3" (mirror, via search snippet): https://kiwix.lema.org/stackoverflow.com_en_all_2023-11/questions/41307155/google-drive-file-etag-in-v3
- [S11] KeeWeb storage-gdrive.js (headRevisionId conflict check, revision download): https://github.com/keeweb/keeweb/blob/master/app/scripts/storage/impl/storage-gdrive.js
- [S12] Upload guide, "Use a pre-generated ID to upload files" (409 on retry): https://developers.google.com/workspace/drive/api/guides/manage-uploads
- [S13] REST Resource files v3: https://developers.google.com/workspace/drive/api/reference/rest/v3/files
- [S14] changes.list v3: https://developers.google.com/workspace/drive/api/reference/rest/v3/changes/list
- [S15] Retrieve changes guide: https://developers.google.com/workspace/drive/api/guides/manage-changes
- [S16] Usage limits / quotas (units per method, tiers, upload limits): https://developers.google.com/workspace/drive/api/guides/limits
- [S17] Latenode community, eventual consistency reports (anecdotal): https://community.latenode.com/t/does-google-drive-api-have-eventual-consistency-issues-with-data-operations/34707
- [S18] files.generateIds: https://developers.google.com/workspace/drive/api/reference/rest/v3/files/generateIds
- [S19] Create files, "Generate IDs to use with your files": https://developers.google.com/workspace/drive/api/guides/create-file
- [S20] rclone Google Drive docs (duplicated files, listing delays): https://rclone.org/drive/
- [S21] Search query terms (prefix matching for name): https://developers.google.com/workspace/drive/api/guides/ref-search-terms
- [S22] GAM wiki, Users Drive Query: https://github.com/taers232c/GAMADV-XTD3/wiki/Users-Drive-Query
- [S23] files.list v3: https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list
- [S24] Store application-specific data (appDataFolder): https://developers.google.com/workspace/drive/api/guides/appdata
- [S25] Search for files and folders: https://developers.google.com/workspace/drive/api/guides/search-files
- [S26] Manage file revisions: https://developers.google.com/workspace/drive/api/guides/manage-revisions
- [S27] Resolve errors: https://developers.google.com/workspace/drive/api/guides/handle-errors
- [S28] rclone forum, appDataFolder uses user quota (third party): https://forum.rclone.org/t/google-drive-support-for-hidden-appdatafolder/3602
- [S29] MDN BCD api.SyncManager: https://developer.mozilla.org/en-US/docs/Web/API/SyncManager
- [S30] MDN BCD api.LockManager: https://developer.mozilla.org/en-US/docs/Web/API/LockManager
- [S31] MDN BCD api.BroadcastChannel: https://developer.mozilla.org/en-US/docs/Web/API/BroadcastChannel
- [S32] MDN BCD api.Request.keepalive: https://developer.mozilla.org/en-US/docs/Web/API/Request/keepalive
- [S33] MDN BCD api.StorageManager.persist: https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist
- [S34] MDN RequestInit keepalive (64 KiB): https://developer.mozilla.org/en-US/docs/Web/API/RequestInit
- [S35] WebKit bug 181587 (keepalive not fully implemented): https://bugs.webkit.org/show_bug.cgi?id=181587
- [S36] WebKit bug 214630 (keepalive blocked in pagehide): https://bugs.webkit.org/show_bug.cgi?id=214630
- [S37] Apple Developer Forums, iOS 18 fetch "Load failed" after becoming visible: https://developer.apple.com/forums/thread/771127
- [S38] MDN visibilitychange: https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event
- [S39] Chrome Page Lifecycle API: https://developer.chrome.com/docs/web-platform/page-lifecycle-api
- [S40] WebKit, Full Third-Party Cookie Blocking and More (7-day cap, home-screen exemption): https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/
- [S41] WebKit, Updates to Storage Policy (2023): https://webkit.org/blog/14403/updates-to-storage-policy/
