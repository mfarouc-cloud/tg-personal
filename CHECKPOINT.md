# CHECKPOINT — HBOLT (v1.2.0, formerly tg-personal)

Personal Telegram client: TypeScript + Vite + teleproto (MTProto over WebSocket),
wrapped as an iOS app with Capacitor 8 (SPM). Repo: `mfarouc-cloud/tg-personal`.

## Native patches 0079–0083 — fixes from the Pay code review (not built yet)
| # | Problem | Fix | Files |
|---|---|---|---|
| 0079 | Forwarding to a forum TOPIC landed in "General" whenever HBOLT rewrote the forward (protected source, albums-of-10 regroup, View Once): the rewritten album had no `reply_to`, and the server only carries the topic (top_msg_id) there | Rewritten forwards reply to the topic's root message, like upstream does for copies; General (1) is left alone (also in `hboltTopicReply`) | `HBOLTProtectedForward.swift`, `HBOLTBulkForward.swift` |
| 0080 | Collect lost every remaining chat if the app was killed while the next chat was being drained (the empty queue was treated as finished and wiped) | `sourceDrained` flag persisted before each drain; the loop drains the current chat itself; resume checks `hasWork` (queued, retry, undrained, remaining chats) | `HBOLTBulkForward.swift` |
| 0081 | A kill mid-window re-sent up to 50 already-delivered items (the queue advanced only after all 5 parallel albums) | Each album advances the durable queue the moment it finishes (serialized on the work queue); only an album in flight at the kill can repeat | `HBOLTBulkForward.swift` |
| 0082 | Final report called every unsaved item "deleted on the source", including real transfer failures | Split into "gone from the source" (the cloud no longer has it as a photo/video) vs "failed to transfer"; failed ids are kept per chat and a manual 🔄 Resume retries only those (never auto-run at launch) | `HBOLTBulkForward.swift` |
| 0083 | The background keep-alive switched the audio session to playback / deactivated it during a call or a recording (could cut the microphone) | Never touches the session while it is in play-and-record / record (re-checks every 5 s); only deactivates a session it activated itself | `HBOLTBackgroundKeepAlive.swift` |

Verified here: all 84 patches apply cleanly on the pinned commit. Not compiled (no Swift toolchain here) — compile happens in the final build.

## Native patches 0084–0088 — round 2 of the Pay review (not built yet)
| # | Change | Details | Files |
|---|---|---|---|
| 0084 | Notifications fully off, calls never ring, no badge | Never asks for notification permission; unregisters remote notifications (drops the APNs token from older builds); VoIP push off (`desiredPushTypes = []`, drops the VoIP token); badge forced to 0; no foreground banners; no in-app banner / sound / vibration; incoming calls are ignored (no ringing, no call screen; they show as missed in the chat) | `AppDelegate.swift`, `ApplicationContext.swift`, `PresentationCallManager.swift` |
| 0085 | Stealth lock the moment the app stops being active | Also locks on `willResignActive` (home swipe, app switcher, Control Center, notification pull-down, system alerts), so the app-switcher snapshot shows the wallet decoy, never a chat; still 5 taps to open | `HBOLTStealthLock.swift` |
| 0086 | Hide button no longer steals taps; hide cover looks like a wallet app | The dot moved into the status-bar strip just above the nav bar (same corner); the hide cover is now a generic wallet screen ($0.00 balance, empty activity), nothing Telegram-like | `HBOLTHideChats.swift` |
| 0087 | Stop = pause, zero loss | Stop keeps the durable queue (`stoppedByUser`), Resume continues exactly where it stopped, never auto-resumed at launch; a run-generation guard stops a cancelled run from overwriting or clearing the paused queue; menu items renamed Pause / Resume | `HBOLTBulkForward.swift`, `PeerInfoScreenDisplayMediaGalleryContextMenu.swift` |
| 0088 | One stuck item no longer freezes the run; fewer Saved Messages notes | Sliding window: 5 album lanes, each takes the next 10 items as soon as its album finishes; a download that never starts gives up after 20 min (item goes to the next retry pass, nothing lost); no per-chat / per-retry-pass notes, only the start and final reports | `HBOLTBulkForward.swift` |

Topic check (round 2): every HBOLT send path (protected / albums / View Once rewrite, bulk, Sonic, Selected, Clean Save, Collect) passes the target topic and replies to its root; the plain forward opens the chosen topic (upstream). Verified here: all 89 patches apply cleanly on the pinned commit. Not compiled.

## Native patches 0089–0092 — round 3 (not built yet)
| # | Change | Details | Files |
|---|---|---|---|
| 0089 | A failed item is never downloaded twice | After each album the cache is freed only for items actually sent; an item that failed keeps its downloaded file, so the retry pass / Resume uploads it straight away (matters most for protected media, which must be downloaded) | `HBOLTBulkForward.swift` |
| 0090 | No chat names outside the app | No Siri / Share-sheet suggestions (intent donations off, old ones deleted at launch) and no Spotlight entries (index emptied, old entries wiped) — nothing ties people's names to the Pay icon | `TelegramIntents.swift`, `SpotlightContacts.swift`, `AppDelegate.swift` |
| 0091 | Keep-alive comes back right after a voice message | Busy check now follows Telegram's own audio state (call, recording, voice playback) plus the system call list, instead of the session category that could stay "play and record"; resumes the moment Telegram releases the audio | `HBOLTBackgroundKeepAlive.swift`, `AppDelegate.swift` |
| 0092 | Unfinished transfers are never wiped silently; several can be paused | Starting Clean Save / Collect while one is unfinished asks: Continue it / Pause it and start the new one / Delete it. Paused ones are kept in `hbolt-cleansave-<account>-paused.json` (never auto-run); Resume asks which one to continue when there are several (and can delete paused ones); clearer "Resumed: …" notes (also for a Collect stopped before its chat was read); the final report reminds about paused transfers | `HBOLTBulkForward.swift`, `PeerInfoScreenMessageActions.swift` |

Verified here: all 93 patches apply cleanly on the pinned commit. Not compiled.

## Round 9b — patch 0103 (prepared, not built)

- **0103 hide_dot_clean_spot_more_visible** — supersedes 0102's position. The hide dot is ONE floating
  window drawn over every screen, so anchoring it to the title (0102) collided with the "#" button inside
  a chat. Moved to the right edge at mid-height (centerY + 40, trailing - 2) — the only zone clear on both
  the chat list and inside a chat. Also bumped visibility (font 22->26, alpha 0.5->0.6) so it is easy to
  find while still just a discreet dot. Touch target stays 44x44.
  NOTE: the user was still on a pre-round-7 build (dot showing top-right, old 0086 spot), so none of the
  0099/0102/0103 moves were installed yet — needs a fresh build to take effect.

## Round 9 — patch 0102 (prepared, not built)

- **0102 hide_dot_next_to_chats_title** — user asked for the hide dot right next to the "Chats" title
  (by the trailing "s"). Moved from the right edge / mid-height (0099) to centerX + 40, centerY at
  safe-area top + 22 (the nav-bar title's own height, inside the safe area so taps still register).
  Clear of the compose / stories buttons near the right edge. Touch area stays 44x44.

## Round 8 — patches 0100-0101 (prepared, not built)

- **0100 select_all_floodwait_retry_no_truncation** — root cause of "Select all links/media" missing items
  (e.g. 1009 of 1155 links): the server drains (`hboltDrainServerMedia`, and the 0098 history fill
  `hboltDrainFullHistory`) caught ANY request error with `.single(nil)` and returned whatever had been
  collected so far. Draining 1000+ items fires FLOOD_WAIT, so the drain stopped early and silently
  truncated. Both drains now parse `FLOOD_WAIT_n`, wait n seconds (capped 90s) and retry the SAME page,
  with a short backoff for other transient errors; the retry budget (8) resets each successful page, so
  only a persistent failure gives up. Result: Select-all and the history fill reach every page.
- **0101 show_all_from_inside_chat** — the "fill missing history" action was only in the shared-media
  menu. It is now also in the in-chat long-press menu (next to Select all links/media), so it is reachable
  from inside the group. Shows a start toast and a "Pulled N messages" completion toast.

## Round 7 — patch 0099 (prepared, not built)

- **0099 hide_dot_reachable_and_tappable** — the "hide everything" dot was pinned with its bottom at the
  safe-area TOP (0086), which pushed the whole 34x26 button ABOVE the safe area: too high to reach, and
  up in the status-bar strip taps did not register. It now sits on the right edge at mid-height, fully
  inside the safe area, with a 44x44 touch target — reachable by thumb, clear of the top navigation
  buttons and the bottom compose button. Function (tap -> hide) was already correct; only placement
  changed.

## Round 6 — patches 0097–0098 (prepared, not built)

- **0097 download_all_media_and_links_into_chat** — first take (superseded by 0098): pulled the chat's
  media + links into the local store. Kept in the stack; the menu action now runs 0098 instead.
- **0098 fill_missing_history_real_content** — the real fix for "not all of the chat shows / missing
  dates". A chat you never scrolled to the top of has history "holes" (missing ranges), so part of its
  content never appears. The menu action **"⬇️ Show all of this chat (fill missing history)"** now pages
  the REAL messages from the server (`messages.getHistory` — actual text / media / links, never a
  placeholder), stores them, and — only when the whole chat was read cleanly — clears the holes
  (`.everywhere` + each media/`.webPage` tag space) so the timeline AND the Media / Links tabs show
  everything contiguously. On a network error it keeps what it fetched but leaves the holes in place, so
  a gap is never hidden behind a false "complete". Shows a start toast and an "added N real messages"
  toast. The forum-topic (threadId) case is filtered but the primary path is a whole non-forum chat.

## Round 5 — patches 0095–0096 (built on request)

- **0095 show_deleted_messages_marker_and_keep_cleared_history** — "🗂 Keep deleted messages" now does
  two things it did not before:
  - **(a) a visible tag.** When someone deletes a message (private chat, group or channel) it is kept and
    a small "🗑️ deleted" line is appended to it, so kept messages are obvious instead of silently staying.
    The keep/mark decision was moved to `replayFinalState` (where a DB transaction exists); the delete
    update is turned into an in-place edit rather than a row removal. Scheduled / quick-reply deletes are
    never kept (those are your own). Appending at the end keeps every text-entity offset valid.
  - **(b) bulk history clears.** A channel clearing its history (`updateChannelAvailableMessages` /
    availableMinId) no longer wipes your local copies while the feature is on.
- **0096 links_select_catch_more** — "🔗 Select all links" now also scans the on-device history for any
  message carrying a link (web-page preview, or http/https/www/t.me/tg:// in the text, or a Url/TextUrl
  text entity), merged with Telegram's URL search. This catches links the server URL index skips (bare
  domains, plain-text invite links, previews turned off). Still selection only.

## Round 4 — patches 0093–0094 (NOT built; build only when the owner says so)

- **0093 durable_parallel_transfers_zero_loss** — one transfer engine for Clean Save, Collect, Sonic,
  Forward All (photos / videos) and Selected:
  - every transfer is saved on disk (`hbolt-transfers-<account>/<id>.json`, legacy files migrated) and
    keeps running in the background; after a kill it continues on the next launch;
  - pause / resume per transfer; starting a new one while others run asks: run alongside / pause them /
    delete them; Resume and Pause list the transfers when there are several;
  - reading is streamed (oldest first, 100 per page) and sending starts with the first page — no more
    long wait at the start; 5 albums of 10 in flight; leftovers (< 10) are sent as a final album;
  - a read error never ends the loop: backoff up to 60 s, fallback to newest-first, local DB only after
    repeated no-access errors;
  - a stuck item is skipped and retried in later passes; videos over 200 MB go last in a patient phase;
    items over the upload limit (2 GB / 4 GB Premium) in protected chats are reported, never deleted;
  - downloads are cached and never fetched twice; cache freed only for items that were sent.
- **0094 select_all_links** — "🔗 Select all links" next to "Select all media" (shared media and chat
  long-press). It only selects (local first, then full server list); it never opens or joins a link.

## Native patch 0061 — remove the online-gate regression + Clean Save to any chat
The 0060 online-gate was a mistake: it waited for an exact `online` status, so it PAUSED in the background and got stuck for up to 15 min in the `updating` (syncing) state, needing an app restart to continue. Removed it — the run relies again on Telegram's own pending-message retry on reconnect (and the manual Resume button from 0060). Also: Clean Save now opens a **destination picker** — save to any chat you choose (pick yourself for Saved Messages), not only Saved Messages. `HBOLTBulkForward.swift` (state gains a target peer/thread; online-gate calls removed), `PeerInfoScreenMessageActions.swift` (picker).

## Native patch 0060 — auto-wait for connection + manual Resume
A connection drop mid-run used to stall Clean Save (it never uploaded the rest). Now the run **waits for the connection to come back** before each chunk and before each retry (`account.network.connectionStatus` online gate), so it pauses on disconnect and continues automatically — nothing lost. Added a manual **🔄 Resume Clean Save** menu item (next to Clean Save All) that continues the saved durable queue from where it stopped (cancelling a stalled run first), for when the user wants to kick it by hand. `HBOLTBulkForward.swift` (`hboltWaitForOnline`, `resumeNow`), `PeerInfoScreenMessageActions.swift`, `PeerInfoScreenDisplayMediaGalleryContextMenu.swift`.

## Native patch 0059 — reliable fast albums (fresh refs) + fresh start + correct order
Root cause of the huge reject counts (2314/2766 on an OPEN channel): the queued messages had STALE file references and many weren't in the local DB any more — so the by-reference (no-download) album send failed (FILE_REFERENCE_EXPIRED) and evicted messages were counted "missing/rejected" without even being tried. Fix: each chunk is **re-fetched fresh from the cloud** (`_internal_getMessagesLoadIfNecessary`, skipLocal) so file references are valid — the by-reference album send becomes reliable (fast, no download) for open channels, and nothing is falsely rejected. Also: a manual Clean Save now **always starts fresh** (cancels any run in progress, clears the old durable queue) so it re-drains oldest→newest instead of continuing a stale queue; launch-resume still covers a kick/kill mid-run. `HBOLTBulkForward.swift`.

## Native patch 0058 — fast server-side albums of 10 + zero loss (unified engine)
User priority: media always regrouped into **albums of 10** (descending remainder 8,7,…,2), **super-sonic** server-side when the source is open (no download), **nothing ever dropped**, and a kick / leave / restriction must not break it. Unified engine: an item is first sent **by reference** (`inputMediaPhoto`/`inputMediaDocument` by id via `sendMultiMedia` with a shared grouping key) — a server-side copy, no download, instant for 4K video, that **regroups even individually-posted media into fresh albums of 10**, clean (no "forwarded from"). An atomic album failure (one stale/bad item) is handled by album-recover: **retry the whole album** (file references revalidate on retry), then binary-split to isolate the one bad item, which falls back to **download + re-upload** (the only option for restricted sources). Per-chunk retries (×5) + Clean Save's durable queue + launch-resume guarantee nothing is lost to a kick/restart. This one engine now backs Clean Save AND every bulk forward (Sonic / Selected / Forward All) to any chat. `HBOLTBulkForward.swift` (`hboltCleanSaveAlbumRecover`, `hboltCleanSaveReferencePass`, `hboltSendReliableToPeer`). Supersedes the earlier 0058 (native forward, which kept source grouping) and 0059.

## Native patch 0057 — no "too many attempts" when opening many invite links
Opening many invite links quickly used to hit FLOOD_WAIT ("too many attempts") and interrupt work. Now invite checks (`checkChatInvite`) and joins (`importChatInvite`) auto-wait short floods via MTProto; a reported FLOOD_WAIT is waited out and retried (up to 3×, ≤90s) so the preview opens on its own just later; and successful checks are cached for 3 min so re-opening the same link doesn't re-hit the server. The server-side limit is not bypassed — requests are paced and waited for, never forced (forcing it risks the account). `JoinLink.swift`.

## Native patch 0056 — "Media preview" from a link long-press
Long-pressing a Telegram chat/invite link now offers **🖼 Media preview** (both the action-sheet and context-menu variants). It resolves the link to a peer by every available means — public username, an invite you can peek or are already in, or a peer recovered from an expired / request-to-join link via the 0055 invite-title cache — and opens that peer's read-only profile (Media tab) WITHOUT joining. When the link is a private group you have no access to, it says so plainly (Telegram serves a non-member no media). Only shown for t.me / telegram.me chat links. `HBOLTMediaPreview.swift` (new), `ChatControllerOpenLinkContextMenu.swift`.

## Native patch 0055 — Expired link recovery for request-to-join links
A `t.me/+hash` request-to-join link never exposes its peerId until you are approved, so the hash→peer cache can't capture it. Now the invite **title** shown while the link is valid is remembered (`rememberInviteTitle`); when the link later expires, recovery matches that title to an exact known chat — even one you were removed from — before falling back to preview search. Does not recover a link whose title was never seen on this device while valid. `HBOLTSettings.swift`, `JoinLink.swift`.

## Native patch 0054 — Clean Save: keep albums, isolate bad items, retry to ~100%
A 10-item album is atomic server-side: one bad/stale item (e.g. an expired file reference) fails the whole album. On a large unprotected channel this rejected most of the batch (observed 623/1050). Fix: the fast path now uses a **native Telegram forward with drop-author** (`hideNames`) — the same server-side copy as "Forward to Saved Messages (hide sender)", which auto-revalidates file references and preserves original albums (rebuilding messages by media id was failing on stale file references — observed 749/1050 rejected). On an atomic album failure it **binary-splits** the group and retry each half — clean halves go through as smaller albums (8 / 5 / 3 / 2…), the half holding the bad item keeps splitting until that item is alone and routed to re-upload (else counted Rejected). Albums are preserved for every good item; only the actual bad item is isolated. Applies to both the reference fast-path and the re-upload fallback. Additionally, whatever still fails a chunk is **retried up to 4 times** with backoff (full reference + re-upload path on only the remaining failures) before being counted Rejected, so transient issues (a momentary flood/network error, a download that stalled once) don't lose items — open and restricted groups both reach ~100%. `HBOLTBulkForward.swift` (`hboltCleanSaveAlbumRecover`, `hboltCleanSaveSendOnce`, retry loop in `hboltCleanSaveChunk`).

## Native patch 0053 — Clean Save to Saved Messages (bulk)
One-tap "🫧 Clean Save All → Saved Messages" in a chat's Shared Media menu. Saves every photo/video of the chat/topic into the account's own Saved Messages, cleanly (no "forwarded from", no view-once/TTL).

| Requirement | Implementation | Files |
|---|---|---|
| photoVideo only | Server drain of `.photo` + `.video` tags (InputMessagesFilterPhotoVideo), deduped; docs/audio/links/text never captured | `HBOLTBulkForward.swift` (`hboltCleanSaveDrain`) |
| Telegram-to-Telegram, no download | Unprotected items re-sent **by reference** (inputMediaPhoto/Document by id) into Saved Messages as clean 10-item albums — a 50-min 4K video copies server-side | `hboltCleanSaveReferencePass` |
| Scoped bypass, continuous through all chunks, immune to kicks/cancel/drops/rejections | Run is **detached** (not tied to the UI disposable) in `hboltCleanSaveRuns`; one run per account (`tryClaim`); loop advances every chunk until the durable queue is empty, then tears down | `hboltCleanSaveStartRun`, `hboltCleanSaveProcess` |
| Server rejection handling + bounded backoff | Reference-rejected (protected/view-once) items fall back to download + clean re-upload; per-chunk backoff 0.25s→20s, never an infinite spin | `hboltCleanSaveChunk`, `hboltCleanSaveReuploadPass` |
| Auto restore to normal after Done | On empty queue: clear durable file, report, release claim; zero lingering flags | `HBOLTCleanSaveSession.teardown` |
| Durable queue (20k+ survive kick/kill) | Full captured id list + counters persisted to `hbolt-cleansave-<accountId>.json` on start and after every chunk; resumed at launch | `HBOLTCleanSaveStore`, `HBOLTCleanSave.resumeIfNeeded` (AppDelegate) |
| No phantom saved items | Item counts **Verified in Saved** only if present + not `.Failed` after send; server-refused counts **Rejected by Server**; failed Saved bubbles deleted; final counts reported | `hboltCleanSaveChunk`, reference/reupload passes |

Background coverage reuses the 0052 global "any message unsent → keep alive" observer (TelegramCore can't reference the UI keep-alive without a module cycle). Verified here: all 54 patches apply on the pinned commit. Swift compiled on the macOS CI runner.

## Native patch 0052 — user requests after the audit
| Area | Change | Files |
|---|---|---|
| Expired link recovery | Unknown hash (never opened on this device): search the whole account for messages containing it; an invite link preview carries the target chat's title, matched **exactly** against chats the account knows, then opened and remembered | `JoinLink.swift` (`hboltRecoverInvite`) |
| Select all / from here to latest | No cap. Local ids selected instantly, then the complete list is drained from the server (messages.search per media filter, 100/page until empty) and stored like any loaded message, and the selection is extended | `HBOLTBulkSelect.swift` (`allMediaIdsFromServer`, `*Complete`), `ChatInterfaceStateContextMenus.swift`, `PeerInfoScreen.swift` |
| Member activity feed | Waits for the complete shared-group list (pages through all), searches 4 groups at a time, shows results progressively with "Searching X/Y", up to 300 rows | `HBOLTActivityFeed.swift` |
| Account age | Real `registrationDate` from Telegram's peer settings when provided (+ phone country, name/photo change dates); otherwise an updated, clearly-labelled estimate | `PeerInfoProfileItems.swift` |
| Albums-of-10 / View Once | Unprotected source → by reference (no download, works uncached). Protected + not on disk → downloaded first then sent as the album / view-once (was silently degraded to a plain forward) | `HBOLTProtectedForward.swift` |
| Speed (protected path) | Hard links instead of byte copies; Sonic pipeline lets downloads run up to 2 chunks ahead of confirmed uploads; classic "Forward All" uses the same streaming pipeline; deferred units share one serial lane | `HBOLTBulkForward.swift`, `HBOLTProtectedForward.swift` |
| Background | App kept alive while ANY message is unsent on any account (all modes, normal sends too); released when the queue is empty | `AppDelegate.swift`, `HBOLTBackgroundKeepAlive.swift` |

## Native patch 0051 — fixes from the feature audit
| Problem | Fix | Files |
|---|---|---|
| Big videos silently dropped when forwarding from protected chats (hard 180 s download timeout, then the item was skipped with no notice) | Progress-aware wait: gives up only after 5 min with **no progress** while actively downloading, if the fetch fails, or after 3 h; queued downloads are never counted as stalled. Deferred items are sent one unit at a time in original order (no more dozens of parallel downloads starving each other), and any item that still fails is reported in **Saved Messages** | `HBOLTBulkForward.swift` (`hboltFetchUntilCached`), `HBOLTProtectedForward.swift` |
| "Done. Sent…" report was posted into the **target chat** (visible to everyone in a group) | All HBOLT reports go to the user's own Saved Messages, with the target's name | `HBOLTBulkForward.swift` (`hboltReportToSaved`) |
| Bulk forward re-downloaded + re-uploaded everything, even from normal (unprotected) chats | Unprotected sources are re-sent **by reference** (inputMediaPhoto/Document by id): no download, no upload, still albums of 10, no "Forwarded from". Items the server refuses (e.g. kicked from source) are removed and retried automatically via download + re-upload. Protected chats keep the re-upload path | `HBOLTBulkForward.swift` (`hboltReferenceSendRun`) |
| "Select all media" silently selected only what is stored on the device (max 5000) | Selection still instant; then asks the server for the real count and, if larger, tells the user and points to Forward All / Sonic Bulk | `HBOLTBulkSelect.swift` (`serverMediaCount`, `partialSelectionWarning`), `ChatInterfaceStateContextMenus.swift`, `PeerInfoScreen.swift` |
| Ghost Mode still sent read receipts in **secret chats** | `readEncryptedHistory` suppressed when "No read receipts" is on | `SynchronizePeerReadState.swift` |
| Final count said items failed when they had been sent (a sent message gets a new cloud id, so the old lookup by local id missed it) | Count failures (still present + `Failed`) instead of successes | `HBOLTBulkForward.swift` (`hboltDeliveredCount`) |

Verified here: all 52 patches apply cleanly on the pinned Telegram-iOS commit. Swift compile only happens on the macOS CI runner.

## Done in v1.2.0
| Area | Change | Files |
|---|---|---|
| Crisp avatars | Load full-size 640px profile photos (was 160px small → pixelated); avatar cache bumped to v2 | `src/ui/avatar.ts`, `src/style.css` |
| Media tab → viewer | Grid tap can't bubble/navigate; viewer swallows touches, sits above everything, system back closes the viewer only | `src/ui/chatInfo.ts`, `src/features/galleryViewer.ts` |
| Re-lock kept screen | Passcode re-lock after background restores the same screen (+ open viewer) instead of jumping to the chat list | `src/main.ts` |
| Select all | No 20 000 cap — pages (100/request, Telegram's max) until the end | `src/telegram/client.ts` |

## Done in v1.1.0
| Area | Change | Files |
|---|---|---|
| Render fixes | Photos/videos sized from their real pixel dimensions (aspect-ratio, `object-fit: contain`, no min-width/crop); avatars always circular with clipped blur | `src/features/media.ts` (`mediaDims`), `src/ui/mediaView.ts` (`sizeFrame`), `src/style.css` |
| Nicegram-style look | Translucent blurred bars/tabs/composer, rounded sheets & pill tabs | `src/style.css` |
| Gallery viewer | Tap in Media tab → fullscreen swipe viewer (swipe/arrows, zoom, save, forward, open in chat), neighbours preloaded; no jump to chat | `src/features/galleryViewer.ts`, `src/ui/chatInfo.ts` |
| Gallery selection | "☑ تحديد" in Media/Files/Links/Voice tabs; bottom bar: اختيار الكل / ⬇ تنزيل / ↪ توجيه | `src/ui/chatInfo.ts` |
| Select all (no limit) | `tg.sharedMediaAll` pages 100 at a time until the end (FLOOD_WAIT-aware, cap 20 000) and selects every media id | `src/telegram/client.ts` |
| Infinite scroll | Gallery loads 100 more on scroll (was a fixed 60) | `src/ui/chatInfo.ts` |
| Bulk save | iOS: one share sheet per 20 files ("Save N items"); browser: sequential downloads | `src/features/media.ts` (`saveMany`) |

## Done in v1.0.0 (HBOLT)
| Area | Change | Files |
|---|---|---|
| Rebrand | Display name / titles / PWA manifest → HBOLT | `capacitor.config.ts`, `ios/App/App/Info.plist`, `index.html`, `vite.config.ts`, `src/ui/chatlist.ts`, `src/ui/settings.ts` |
| Bulk select + safe forward | ⋮ → "تحديد رسايل" or long-press → "☑ تحديد"; "🖼 الميديا" / "اختيار الكل"; forward queue: batches of 10 ids, 2 s apart, FLOOD_WAIT/SLOWMODE honoured, cancellable | `src/features/bulkForward.ts`, `src/ui/forward.ts`, `src/ui/chat/view.ts`, `client.forwardMany` |
| Header quick actions | ⋮ in chat header: select, mute/unmute, search, info, join, leave | `src/ui/chat/view.ts` |
| Media | Pinch / double-tap zoom + pan viewer; video thumbnails with duration badge | `src/features/zoom.ts`, `src/ui/mediaView.ts` |
| Member details | Local on-device "seen in" index adds chats not returned by getCommonChats | `src/features/seenIndex.ts`, `src/ui/userInsight.ts` |
| Smart links | Cache of resolved links; expired invite → previously resolved chat; `t.me/c/<id>/<post>` | `src/features/linkResolver.ts`, `src/main.ts`, `src/ui/chat/format.ts` |
| Power tools | "🔵 غير المقروء" filter, "✓ تعليم كمقروء" (throttled, respects ghost mode) | `src/features/powerTools.ts`, `src/ui/chatlist.ts` |
| UI | Screen transitions, blurred top bars, rounded bubbles, selection styling (reduced-motion aware) | `src/style.css` |
| Signing in CI | Workflow signs with your cert when repo secrets `SIGN_P12_BASE64`, `SIGN_P12_PASSWORD`, `SIGN_PROFILE_BASE64` exist; minimal entitlements | `.github/workflows/ios.yml` |

## Done in v0.9.0
| Area | Change | Files |
|---|---|---|
| Secrets → Keychain | API id/hash, all MTProto sessions, account list, active slot and passcode hash now live in the **iOS Keychain** (`@aparajita/capacitor-secure-storage`, access `afterFirstUnlockThisDeviceOnly`, no iCloud sync). Loaded into memory at boot; old localStorage copies are migrated once and deleted. Browser dev build falls back to localStorage. | `src/telegram/secureStore.ts` (new), `src/telegram/config.ts`, `src/features/passcode.ts`, `src/main.ts`, `src/ui/settings.ts`, `src/ui/login.ts` |
| Upload resume | Upload parts that fail because of network loss/background are **not** failed: the upload pauses (`tg.uploadStalled`), waits until the app is foreground + reconnected, then re-sends the same part with the same `fileId`. FLOOD_WAIT honored. UI shows "⏸ الرفع متوقف…". | `src/telegram/client.ts` (`waitResumable`, `uploadLarge`), `src/ui/chat/view.ts` |
| iOS background grace | `beginBackgroundTask` when the scene goes to background (system-limited, ~30 s typical) so short transfers finish. | `ios/App/App/SceneDelegate.swift` |
| CI | macOS runner builds unsigned IPA; new verify step checks plugin linked + Keychain code bundled. | `.github/workflows/ios.yml` |
| Linux orchestration | One command from Oracle Linux to build + download the IPA. | `scripts/build-ipa.sh` |

## Transfer behaviour (honest)
- App in foreground: upload/download runs normally.
- App sent to background: continues only for the short grace time iOS gives (not guaranteed, usually ~30 s). After that iOS suspends the WebView, the socket drops, the upload **pauses** (doesn't fail).
- App reopened (same process still alive): upload **resumes** from the next missing part.
- App killed by iOS/user: the in-memory upload is lost; must resend. (True background uploads would need a native `URLSession` background transfer, which MTProto over WebSocket can't use.)

## Tests run here (virtual env, not a phone)
- `tsc --noEmit` clean, `vite build` OK.
- Headless Chromium harness: `dev/harness.html?s=upload` — socket drops on part 2 three times → `uploadStalled=true`, no error; after reconnect all 5 parts sent with one fileId.
- Regression smoke: chat2, list2, insight, premium — 0 errors.
- Keychain path: **not runnable here** (needs iOS). CI only verifies the plugin is linked.

## Must be tested on the iPhone
1. Fresh login → kill app → reopen: still logged in (session from Keychain).
2. Upgrade from 0.8.0 data (if LiveContainer kept it): still logged in, then Settings → no data loss.
3. Send a 50–100 MB video, switch app for 10 s → back: continues. Switch for 2+ min → back: shows ⏸ then resumes.
4. Voice note, save media (share sheet), multi-account switch.

## Resume commands
```bash
# Linux (WSL or Oracle Linux)
git clone https://github.com/mfarouc-cloud/tg-personal && cd tg-personal
npm ci
npm run dev                       # browser dev build (http://localhost:5173)
npx tsc --noEmit && npm run build # type-check + production web build
npx cap sync ios                  # copy web build + plugins into ios/
git push origin main              # triggers IPA build on GitHub macOS runner
./scripts/build-ipa.sh            # or: trigger + wait + download IPA into ./ipa-out
./scripts/build-ipa.sh com.example.app.TEAMID   # reuse an existing App ID
```

## Next candidates
- Retry `sendMedia` once with re-upload if Telegram returns `FILE_PART_*_MISSING` after a very long pause.
- Native local notifications via `@capacitor/local-notifications` (no APNs on free signing).
