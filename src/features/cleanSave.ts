// HBOLT Clean Save / Collect (web port of the native engine).
//
// Drains every photo/video of a chat (or several chats) and re-sends them into
// a target chat, REGROUPED into fresh albums of 10 — cleanly (no "forwarded
// from"). Open chats copy server-side by reference (no download); restricted
// chats fall back to download + re-upload. The queue is durable (localStorage),
// so a reload / disconnect can be resumed, and it can be stopped at any time.
import { Api, helpers } from "teleproto";
import bigInt from "big-integer";
import { tg } from "../telegram/client";
import { floodSeconds } from "./bulkForward";
import { describeMedia, loadMedia } from "./media";

const STORE_KEY = "hbolt.cleansave.v1";
const BATCH = 10; // one album = 10 items (like the native engine)
const PARALLEL = 3; // albums sent concurrently (native uses 5; 3 keeps flood risk low on web)
const MAX_PASSES = 100; // safety cap on zero-loss retry passes per source

type PeerRef =
  | { t: "channel"; id: string; hash: string }
  | { t: "user"; id: string; hash: string }
  | { t: "chat"; id: string }
  | { t: "self" };

interface CleanState {
  target: PeerRef;
  targetTitle: string;
  currentSource: PeerRef;
  currentSourceTitle: string;
  pending: number[]; // remaining message ids in the current source
  retryPending?: number[]; // items that failed a pass — retried in extra whole-queue passes (zero loss)
  passCount?: number; // retry-pass counter for the current source
  lastFailedCount?: number; // failure count of the previous pass (to detect "no more progress")
  restOfSources: { ref: PeerRef; title: string }[]; // not-yet-drained chats (Collect)
  sourcesTotal: number;
  total: number; // drained count of the current source
  saved: number; // cumulative saved across everything
  unavailable: number; // cumulative items that could not be sent
  albums?: number; // cumulative albums actually sent
  grandTotal?: number; // total items to transfer (for a % readout)
}

export interface CleanProgress {
  running: boolean;
  phase: string;
  saved: number;
  unavailable: number;
  pendingInSource: number;
  chatIndex: number;
  sourcesTotal: number;
  albums: number;
  grandTotal: number;
  diag: string[];
}

type Listener = (p: CleanProgress) => void;
const listeners = new Set<Listener>();
export function onCleanProgress(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Visible diagnostic log — captures the REAL error text at each failure so we can see what the
// server actually refuses, instead of guessing. Shown live in the progress sheet.
const diagLog: string[] = [];
function diag(s: string) {
  const t = new Date().toLocaleTimeString();
  diagLog.push(`${t}  ${s}`);
  if (diagLog.length > 40) diagLog.shift();
}
function errText(e: any): string {
  return String(e?.errorMessage || e?.message || e).slice(0, 120);
}
export function getDiagLog(): string[] {
  return diagLog.slice(-10);
}

function emit(phase: string) {
  const st = load();
  const p: CleanProgress = {
    running,
    phase,
    saved: st?.saved ?? lastSaved,
    unavailable: st?.unavailable ?? 0,
    pendingInSource: (st?.pending.length ?? 0) + (st?.retryPending?.length ?? 0),
    chatIndex: st ? st.sourcesTotal - st.restOfSources.length : 0,
    sourcesTotal: st?.sourcesTotal ?? 1,
    albums: st?.albums ?? 0,
    grandTotal: st?.grandTotal ?? 0,
    diag: diagLog.slice(-8),
  };
  for (const fn of listeners) fn(p);
}

let running = false;
let stopFlag = false;
let lastSaved = 0;

// ---- peer serialization (so the queue survives a reload) ----
export function serializePeer(input: any): PeerRef | null {
  if (input instanceof Api.InputPeerChannel) return { t: "channel", id: String(input.channelId), hash: String(input.accessHash) };
  if (input instanceof Api.InputPeerUser) return { t: "user", id: String(input.userId), hash: String(input.accessHash) };
  if (input instanceof Api.InputPeerChat) return { t: "chat", id: String(input.chatId) };
  if (input instanceof Api.InputPeerSelf) return { t: "self" };
  return null;
}
function deserializePeer(s: PeerRef): any {
  switch (s.t) {
    case "channel": return new Api.InputPeerChannel({ channelId: bigInt(s.id), accessHash: bigInt(s.hash) });
    case "user": return new Api.InputPeerUser({ userId: bigInt(s.id), accessHash: bigInt(s.hash) });
    case "chat": return new Api.InputPeerChat({ chatId: bigInt(s.id) });
    case "self": return new Api.InputPeerSelf();
  }
}

export async function peerRefOf(entity: any): Promise<PeerRef> {
  const input = await tg.raw.getInputEntity(entity);
  const ref = serializePeer(input);
  if (!ref) throw new Error("نوع محادثة غير مدعوم");
  return ref;
}

// ---- durable store ----
function load(): CleanState | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? (JSON.parse(raw) as CleanState) : null;
  } catch {
    return null;
  }
}
function save(st: CleanState) {
  localStorage.setItem(STORE_KEY, JSON.stringify(st));
}
function clear() {
  localStorage.removeItem(STORE_KEY);
}
export function hasPending(): boolean {
  const st = load();
  return !!st && (st.pending.length > 0 || st.restOfSources.length > 0);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Guard a slow step so one stuck file can't freeze the whole queue.
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout: ${label}`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
const DL_TIMEOUT = 240_000; // per-item download+upload cap (ms)

// ---- draining ----
async function drain(sourceRef: PeerRef): Promise<number[]> {
  const input = deserializePeer(sourceRef);
  emit("بيجمع الوسائط…");
  const all = await tg.sharedMediaAll(input, "media", (n) => emit(`بيجمع الوسائط… ${n}`));
  // oldest -> newest so the target keeps the original order
  return all
    .filter((m) => m instanceof Api.Message && describeMedia(m as Api.Message))
    .map((m) => (m as Api.Message).id)
    .sort((a, b) => a - b);
}

// ---- sending one album (<=10) ----
// Build an InputMedia that references an existing message's media by id (no download, server-side copy).
function byReferenceMedia(m: Api.Message): Api.TypeInputMedia | null {
  const p: any = (m as any).photo;
  const d: any = (m as any).document;
  if (p) return new Api.InputMediaPhoto({ id: new Api.InputPhoto({ id: p.id, accessHash: p.accessHash, fileReference: p.fileReference }) });
  if (d) return new Api.InputMediaDocument({ id: new Api.InputDocument({ id: d.id, accessHash: d.accessHash, fileReference: d.fileReference }) });
  return null;
}

// Extract a fresh by-reference InputMedia from an UploadMedia result.
function inputMediaFromUploaded(res: any): Api.TypeInputMedia | null {
  if (res instanceof Api.MessageMediaPhoto && res.photo) {
    const p: any = res.photo;
    return new Api.InputMediaPhoto({ id: new Api.InputPhoto({ id: p.id, accessHash: p.accessHash, fileReference: p.fileReference }) });
  }
  if (res instanceof Api.MessageMediaDocument && res.document) {
    const d: any = res.document;
    return new Api.InputMediaDocument({ id: new Api.InputDocument({ id: d.id, accessHash: d.accessHash, fileReference: d.fileReference }) });
  }
  return null;
}

// Register one existing message's media on the TARGET by reference — SERVER-SIDE, NO DOWNLOAD.
// messages.uploadMedia with an InputMedia*ByReference re-registers the file for the target without
// transferring bytes through the browser. This is what the native engine does, and it works even for
// "protected" (noforwards) channels, because re-sending media is not a forward. Throws (→ real
// download+re-upload) only if the server genuinely refuses (e.g. CHAT_FORWARDS_RESTRICTED).
async function registerByReference(targetInput: any, m: Api.Message): Promise<Api.InputSingleMedia | null> {
  const media = byReferenceMedia(m);
  if (!media) return null;
  const res: any = await tg.raw.invoke(new Api.messages.UploadMedia({ peer: targetInput, media }));
  const ref = inputMediaFromUploaded(res);
  if (!ref) return null;
  return new Api.InputSingleMedia({ media: ref, randomId: helpers.generateRandomBigInt(), message: m.message || "" });
}

// Send the whole batch as ONE album via sendMultiMedia, by reference (no download). Each item is first
// registered on the target with uploadMedia-by-reference (server-side), then grouped into one album.
// Throws if the server refuses (truly restricted source) so the caller falls back to download + re-upload.
async function sendAlbumByReference(targetInput: any, msgs: Api.Message[]): Promise<void> {
  const singles: Api.InputSingleMedia[] = [];
  for (const m of msgs) {
    const single = await registerByReference(targetInput, m);
    if (single) singles.push(single);
  }
  if (!singles.length) throw new Error("no referenceable media");
  try {
    await tg.raw.invoke(new Api.messages.SendMultiMedia({ peer: targetInput, multiMedia: singles } as any));
  } catch (e) {
    diag(`SendMultiMedia(ref) فشل: ${errText(e)}`);
    throw e;
  }
}

// Download one message's media, re-upload it, and return it as an album item referenced server-side.
// Reuses the ORIGINAL document attributes (so a video stays a playable video, a voice note stays a
// voice note) instead of re-decoding the file in the browser — that re-decode was what stalled before.
async function uploadItemForAlbum(targetInput: any, m: Api.Message): Promise<Api.InputSingleMedia | null> {
  const info = describeMedia(m);
  if (!info) return null;
  // Show live download %, then upload %, so a big file reads as "moving", not frozen.
  const { blob } = await withTimeout(
    loadMedia(m, info, (r) => emit(`بينزّل ${Math.round(r * 100)}% (محمي)…`)),
    DL_TIMEOUT,
    "download",
  );
  const file = new File([blob], info.name, { type: info.mime });
  const handle = await withTimeout(
    tg.uploadLarge(file, (r: number) => emit(`بيرفع ${Math.round(r * 100)}% (محمي)…`)),
    DL_TIMEOUT,
    "upload",
  );
  const doc: any = (m as any).document;
  const uploaded =
    info.kind === "photo" && (m as any).photo
      ? new Api.InputMediaUploadedPhoto({ file: handle })
      : new Api.InputMediaUploadedDocument({
          file: handle,
          mimeType: info.mime || doc?.mimeType || "application/octet-stream",
          attributes: doc?.attributes ?? [new Api.DocumentAttributeFilename({ fileName: info.name })],
        });
  // Register the uploaded media on the server, then reference it by id in the album.
  const res: any = await tg.raw.invoke(new Api.messages.UploadMedia({ peer: targetInput, media: uploaded }));
  let ref: Api.TypeInputMedia | null = null;
  if (res instanceof Api.MessageMediaPhoto && res.photo) {
    const p: any = res.photo;
    ref = new Api.InputMediaPhoto({ id: new Api.InputPhoto({ id: p.id, accessHash: p.accessHash, fileReference: p.fileReference }) });
  } else if (res instanceof Api.MessageMediaDocument && res.document) {
    const d: any = res.document;
    ref = new Api.InputMediaDocument({ id: new Api.InputDocument({ id: d.id, accessHash: d.accessHash, fileReference: d.fileReference }) });
  }
  if (!ref) return null;
  return new Api.InputSingleMedia({ media: ref, randomId: helpers.generateRandomBigInt(), message: m.message || "" });
}

// Restricted / re-upload path, grouped into ONE album (up to 10), like the native engine. Downloads &
// re-uploads each item (keeping original attributes), then sends them together via sendMultiMedia.
// Returns the ids that could not be saved.
async function sendAlbumReupload(targetInput: any, msgs: Api.Message[]): Promise<number[]> {
  const singles: Api.InputSingleMedia[] = [];
  const failed: number[] = [];
  let done = 0;
  for (const m of msgs) {
    if (stopFlag) { failed.push(m.id); continue; }
    let single: Api.InputSingleMedia | null = null;
    for (let attempt = 0; attempt < 5 && !single; attempt++) {
      try {
        single = await uploadItemForAlbum(targetInput, m);
      } catch (e) {
        const w = floodSeconds(e);
        if (w != null) { emit(`انتظار ${w}s…`); await sleep((w + 1) * 1000); continue; }
        diag(`رفع id${m.id} فشل (محاولة ${attempt + 1}): ${errText(e)}`);
        if (attempt < 2) { await sleep(1500); continue; }
        break;
      }
    }
    if (single) { singles.push(single); done++; emit(`بيحمّل ويرفع (محمي)… +${done}`); }
    else { failed.push(m.id); diag(`id${m.id} اتخطّى (فشل الرفع)`); }
  }
  if (singles.length) {
    for (let attempt = 0; ; attempt++) {
      try {
        await tg.raw.invoke(new Api.messages.SendMultiMedia({ peer: targetInput, multiMedia: singles } as any));
        break;
      } catch (e) {
        const w = floodSeconds(e);
        if (w != null && attempt < 4) { emit(`انتظار ${w}s…`); await sleep((w + 1) * 1000); continue; }
        // The album send failed — count these items as not saved.
        diag(`SendMultiMedia(رفع) فشل: ${errText(e)}`);
        for (const m of msgs) if (!failed.includes(m.id)) failed.push(m.id);
        break;
      }
    }
  }
  return failed;
}

/** Send one <=10 batch; returns the ids that could not be saved. */
async function sendBatch(sourceInput: any, targetInput: any, ids: number[]): Promise<number[]> {
  // Re-fetch fresh so file references are valid.
  let msgs: Api.Message[] = [];
  for (let attempt = 0; ; attempt++) {
    try {
      const fetched = (await tg.raw.getMessages(sourceInput, { ids })) as unknown as Api.Message[];
      msgs = fetched.filter((m) => m instanceof Api.Message && describeMedia(m));
      break;
    } catch (e) {
      const w = floodSeconds(e);
      if (w != null && attempt < 4) {
        emit(`انتظار ${w}s…`);
        await sleep((w + 1) * 1000);
        continue;
      }
      // Can't fetch this batch now — treat as unavailable for this pass.
      diag(`getMessages فشل: ${errText(e)}`);
      return ids;
    }
  }
  if (!msgs.length) { diag(`الدفعة مفيهاش ميديا صالحة (${ids.length} id)`); return ids; }

  const foundIds = new Set(msgs.map((m) => m.id));
  const missing = ids.filter((id) => !foundIds.has(id));

  let refErr = "";
  for (let attempt = 0; ; attempt++) {
    try {
      await sendAlbumByReference(targetInput, msgs);
      return missing;
    } catch (e: any) {
      const w = floodSeconds(e);
      if (w != null && attempt < 4) {
        emit(`انتظار ${w}s…`);
        await sleep((w + 1) * 1000);
        continue;
      }
      // Reference failed (restricted / expired reference) — download + re-upload.
      refErr = String(e?.errorMessage || e?.message || e).slice(0, 60);
      break;
    }
  }
  // Show WHY it is downloading (so a real restriction is distinguishable from a bug).
  if (refErr) emit(`مرجع رفض (${refErr}) — بينزّل`);
  // Reference failed (restricted / expired reference) — download + re-upload, regrouped into an album of
  // up to 10 (like the native engine). Reuses original attributes so large videos don't stall.
  const failed = await sendAlbumReupload(targetInput, msgs);
  return missing.concat(failed);
}

// ---- main loop ----
async function runLoop() {
  if (running) return;
  running = true;
  stopFlag = false;
  try {
    for (;;) {
      if (stopFlag) { emit("اتوقف"); return; }
      const st = load();
      if (!st) break;

      if (st.pending.length === 0) {
        const retry = st.retryPending ?? [];
        if (retry.length > 0) {
          // Zero-loss: re-queue everything that failed and run another whole pass.
          // Keep going only while each pass still rescues something (progress), capped by MAX_PASSES.
          const prevFailed = st.lastFailedCount ?? Number.MAX_SAFE_INTEGER;
          const passCount = st.passCount ?? 0;
          if (retry.length < prevFailed && passCount < MAX_PASSES) {
            st.pending = [...new Set(retry)].sort((a, b) => a - b);
            st.retryPending = [];
            st.lastFailedCount = retry.length;
            st.passCount = passCount + 1;
            save(st);
            emit(`محاولة إنقاذ #${st.passCount} — ${st.pending.length} عنصر متبقي`);
            continue;
          }
          // No more progress — give up on these for this source.
          st.unavailable += retry.length;
          st.retryPending = [];
          save(st);
        }
        // current source finished — advance to the next chat, or finish.
        if (st.restOfSources.length > 0) {
          const next = st.restOfSources.shift()!;
          st.currentSource = next.ref;
          st.currentSourceTitle = next.title;
          st.retryPending = [];
          st.passCount = 0;
          st.lastFailedCount = Number.MAX_SAFE_INTEGER;
          save(st);
          const ids = await drain(next.ref);
          const st2 = load();
          if (!st2) break;
          st2.pending = ids;
          st2.total = ids.length;
          save(st2);
          emit(`المصدر التالي: ${next.title} — ${ids.length} عنصر`);
          continue;
        }
        // all done
        lastSaved = st.saved;
        clear();
        emit(`خلص ✓ — اتحفظ ${st.saved}` + (st.unavailable ? ` · ${st.unavailable} مش متاح` : ""));
        return;
      }

      // Take a WINDOW of up to PARALLEL albums (PARALLEL*10 ids) and send the albums concurrently.
      const window = st.pending.slice(0, BATCH * PARALLEL);
      const batches: number[][] = [];
      for (let i = 0; i < window.length; i += BATCH) batches.push(window.slice(i, i + BATCH));
      const sourceInput = deserializePeer(st.currentSource);
      const targetInput = deserializePeer(st.target);
      emit(`بيحفظ… ${st.saved} عنصر (${batches.length} ألبوم متوازي)`);

      const results = await Promise.all(batches.map((b) => sendBatch(sourceInput, targetInput, b)));
      const failed = results.flat();
      // An album counts as "sent" when at least one of its items got through.
      let albumsSent = 0;
      for (let i = 0; i < batches.length; i++) if (results[i].length < batches[i].length) albumsSent++;

      const st3 = load();
      if (!st3) break;
      st3.pending = st3.pending.slice(window.length);
      st3.saved += window.length - failed.length;
      st3.albums = (st3.albums ?? 0) + albumsSent;
      // Don't count failures as permanently unavailable yet — re-queue them for a retry pass.
      st3.retryPending = [...(st3.retryPending ?? []), ...failed];
      save(st3);
      emit(`✅ اتبعت ${st3.albums} ألبوم · ${st3.saved} عنصر`);
      await sleep(300);
    }
  } finally {
    running = false;
    emit("");
  }
}

// ---- public API ----
export async function cleanSaveStart(sourceEntity: any, targetEntity: any, targetTitle: string, sourceTitle: string): Promise<void> {
  const source = await peerRefOf(sourceEntity);
  const target = await peerRefOf(targetEntity);
  clear();
  const ids = await drain(source);
  const st: CleanState = {
    target, targetTitle,
    currentSource: source, currentSourceTitle: sourceTitle,
    pending: ids, retryPending: [], passCount: 0, lastFailedCount: Number.MAX_SAFE_INTEGER,
    restOfSources: [], sourcesTotal: 1,
    total: ids.length, saved: 0, unavailable: 0, albums: 0, grandTotal: ids.length,
  };
  save(st);
  void runLoop();
}

/** Clean Save a SPECIFIC set of message ids (e.g. "from here to the last") instead of draining all. */
export async function cleanSaveStartIds(sourceEntity: any, ids: number[], targetEntity: any, targetTitle: string, sourceTitle: string): Promise<void> {
  const source = await peerRefOf(sourceEntity);
  const target = await peerRefOf(targetEntity);
  clear();
  const pending = [...new Set(ids)].sort((a, b) => a - b);
  const st: CleanState = {
    target, targetTitle,
    currentSource: source, currentSourceTitle: sourceTitle,
    pending, retryPending: [], passCount: 0, lastFailedCount: Number.MAX_SAFE_INTEGER,
    restOfSources: [], sourcesTotal: 1,
    total: pending.length, saved: 0, unavailable: 0, albums: 0, grandTotal: pending.length,
  };
  save(st);
  void runLoop();
}

export async function collectStart(sources: { entity: any; title: string }[], targetEntity: any, targetTitle: string): Promise<void> {
  if (!sources.length) return;
  const target = await peerRefOf(targetEntity);
  const refs = await Promise.all(sources.map(async (s) => ({ ref: await peerRefOf(s.entity), title: s.title })));
  clear();
  const first = refs[0];
  const ids = await drain(first.ref);
  const st: CleanState = {
    target, targetTitle,
    currentSource: first.ref, currentSourceTitle: first.title,
    pending: ids, retryPending: [], passCount: 0, lastFailedCount: Number.MAX_SAFE_INTEGER,
    restOfSources: refs.slice(1), sourcesTotal: refs.length,
    total: ids.length, saved: 0, unavailable: 0, albums: 0, grandTotal: 0,
  };
  save(st);
  void runLoop();
}

export function cleanSaveResume(): boolean {
  if (!hasPending()) return false;
  void runLoop();
  return true;
}

export function cleanSaveStop() {
  stopFlag = true;
  clear();
  emit("اتوقف — الطابور اتمسح");
}

export function isRunning(): boolean {
  return running;
}
