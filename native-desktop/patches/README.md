# HBolt Desktop — media patches

A native Windows Telegram Desktop client focused **only on media**: pull every
photo and video out of a chat (restricted channels included), with zero loss,
repacked into albums. Built on the Telegram Desktop codebase; **not** branded as
or affiliated with any upstream fork — this is a personal build.

Patches are applied in order on top of the pinned upstream source during CI
(`.github/workflows/ayugram-win.yml`). The build aborts if any patch fails to
apply or if its marker is missing.

| # | Patch | What it does |
|---|-------|--------------|
| 0001 | `albums-of-10` | Repacks forwarded/saved media into fresh albums of up to 10 (`kHboltAlbumSize`). 6000 items → ~600 album messages. |
| 0002 | `zero-loss-download-retry` | Idempotent bounded retry around the media download pass (`kHboltMaxDownloadPasses`) so a transient failure never silently drops media. |
| 0003 | `unified-media-grid` | Info → Media shows photos **and** videos together in one grid (`PhotoVideo`), original order, mixed albums kept together — no separate Photos/Videos tabs. |
| 0004 | `rebrand` | App name, data folder and executable become **HBolt** (no upstream fork name in the UI or the exe). |
| 0005 | `select-range-and-clean-save` | Media grid gains **Select from here to the last** and **Select all media** (both span photos+videos), plus **Clean Save**: send the selection to any chat/channel/group (or Saved Messages) without the sender's name. Restricted media is re-uploaded automatically, rebuilt into albums (0001), retried (0002), with the live progress/counter bar. |
| 0006 | `clean-save-all` | One click **Clean Save all media (first to last)**: loads the WHOLE media history (photos+videos) via the shared-media viewer, then Clean Saves every item at once — choose destination, no sender name, albums, zero loss, progress bar. |
| 0007 | `stop-clean-save` | **Stop Clean Save**: cancels every running Clean Save / forward in the session (`cancelAllForwards`). The menu item appears only while something is actually forwarding (`anyForwarding`). |
| 0009 | `crash-fix-direct-forward` | **Crash fix**: `forwardStates` was read on the main thread (progress bar, menus) while the forward worker thread wrote it — a data race on `std::unordered_map` that surfaced as a native access violation the moment a forward started. All access is now serialized with a mutex, and a missing-key dereference in `forwardMessages` is guarded. **Direct forward**: Clean Save / Clean Save all no longer open the native forward box (which caps a forward at 100 messages and needs manual grid selection) — they pick one destination and push every id straight through the album engine, which chunks thousands by itself. **Build memory**: the direct-forward/resolve machinery and its heavy `apiwrap.h`/`api_common.h`/`history.h` includes live in the small `hbolt_bulk` TU (`HBoltBulk::forwardTo`), not in the giant `info_media_list_widget` TU — pulling them into that TU ran the serial MSVC compile out of memory on the runner (build failed "Out of memory"). |
| 0008 | `collect-resume` | **Collect from many chats into one** + **Resume**. New module `hbolt_bulk.cpp`: pick one target chat once, then on each source chat choose *Collect: add this chat's media* — ids are accumulated into one persisted collection (survives an app restart = resume), then *Send collection (N items)* delivers them all to the target in a single clean forward (albums, zero loss, progress, stoppable). *Clear / change target* resets it. |

## Media-only scope

Non-media features of the upstream fork are intentionally left unused. We only
build on the parts of its structure needed for the media workflow above.

## How Collect / Resume works (0008)

The collection is stored at `tdata/hbolt/collect_<account>.txt` (target peer id
on line 1, then `peer:msg` per item). It is written on every *add* and on
*clear*, and read back on first use — so a half-built collection is still there
after you close and reopen HBolt. *Send collection* forwards the whole list to
the chosen target in one pass through the zero-loss album engine, then clears
the file.

> Note: in-flight transfer state (which of the N items already uploaded) is not
> persisted mid-send; *Resume* restores the pending **collection**, not a forward
> that was interrupted halfway. Use **Stop Clean Save** to cancel, then *Send
> collection* again to retry the remainder.
