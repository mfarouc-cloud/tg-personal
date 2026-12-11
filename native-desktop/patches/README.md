# HBOLT desktop patches (Stage 2)

These unified diffs are applied, in filename order, on top of the pinned
AyuGram Desktop source during the Windows build
(`.github/workflows/ayugram-win.yml`). Each one re-implements an HBOLT media
behaviour in C++ on top of AyuGram's existing `AyuForward` engine (which
already does: save restricted media, download + re-upload protected media,
album sending, progress bar, stop/cancel, send-to-topic).

## Applied patches

- **0001-hbolt-albums-of-10** — Repacks forwarded media into fresh albums of
  up to 10, regardless of the original grouping (e.g. 6000 single messages →
  600 albums of 10). This is the headline media feature.
- **0002-hbolt-zero-loss-download-retry** — Retries downloads (up to 5 passes,
  idempotent — completed items are skipped) so a transient failure never
  silently drops media from an album. This is the "ZERO loss" guarantee.

## HBOLT iOS features already native in AyuGram Desktop

No patch needed — AyuGram provides these already: saving restricted/protected
content, download + re-upload forward of protected media, grouped-album send,
progress indicator, stop/cancel, and send-to-forum-topic.

## HBOLT iOS features that do NOT port to desktop

iOS-platform-specific, no desktop equivalent: app groups, keychain, iOS SDK
shims, stealth/decoy screens, hide-chats, and the iOS app icon/branding.
