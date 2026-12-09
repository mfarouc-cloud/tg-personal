// HBOLT Clean Save / Collect (web port of the native engine).
//
// Drains every photo/video of a chat (or several chats) and re-sends them into
// a target chat, REGROUPED into fresh albums of 10 — cleanly (no "forwarded
// from"). Open chats copy server-side by reference (no download); restricted
// chats fall back to download + re-upload. The queue is durable (localStorage),
// so a reload / disconnect can be resumed, and it can be stopped at any time.
import { Api } from "teleproto";
import bigInt from "big-integer";
import { tg } from "../telegram/client";
import { floodSeconds } from "./bulkForward";
import { describeMedia, loadMedia } from "./media";

const STORE_KEY = "hbolt.cleansave.v1";
const BATCH = 10;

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
  restOfSources: { ref: PeerRef; title: string }[]; // not-yet-drained chats (Collect)
  sourcesTotal: number;
  total: number; // drained count of the current source
  saved: number; // cumulative saved across everything
  unavailable: number; // cumulative items that could not be sent
}

export interface CleanProgress {
  running: boolean;
  phase: string;
  saved: number;
  unavailable: number;
  pendingInSource: number;
  chatIndex: number;
  sourcesTotal: number;
}

type Listener = (p: CleanProgress) => void;
const listeners = new Set<Listener>();
export function onCleanProgress(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(phase: string) {
  const st = load();
  const p: CleanProgress = {
    running,
    phase,
    saved: st?.saved ?? lastSaved,
    unavailable: st?.unavailable ?? 0,
    pendingInSource: st?.pending.length ?? 0,
    chatIndex: st ? st.sourcesTotal - st.restOfSources.length : 0,
    sourcesTotal: st?.sourcesTotal ?? 1,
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
async function sendAlbumByReference(targetInput: any, msgs: Api.Message[]): Promise<void> {
  await tg.raw.sendFile(targetInput, {
    file: msgs.map((m) => (m as any).media),
    caption: msgs.map((m) => m.message || ""),
  } as any);
}

// Download one message's media and re-upload it as a fresh, clean message in the target. Reuses the
// original document attributes (so a video stays a video, a voice note a voice note).
async function reuploadOne(targetInput: any, m: Api.Message): Promise<void> {
  const info = describeMedia(m);
  if (!info) return;
  const { blob } = await loadMedia(m, info);
  const file = new File([blob], info.name, { type: info.mime });
  await tg.resend(targetInput, m, file);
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
      return ids;
    }
  }
  if (!msgs.length) return ids;

  const foundIds = new Set(msgs.map((m) => m.id));
  const missing = ids.filter((id) => !foundIds.has(id));

  for (let attempt = 0; ; attempt++) {
    try {
      await sendAlbumByReference(targetInput, msgs);
      return missing;
    } catch (e) {
      const w = floodSeconds(e);
      if (w != null && attempt < 4) {
        emit(`انتظار ${w}s…`);
        await sleep((w + 1) * 1000);
        continue;
      }
      // Reference failed (restricted / expired reference) — download + re-upload.
      break;
    }
  }
  // Reference failed (restricted / expired reference) — download + re-upload PER ITEM. This is far more
  // reliable than a 10-item album of large videos: each item counts on its own, one bad item never blocks
  // the rest, and progress is steady. Uses the proven single-item re-upload (keeps original attributes).
  const failed: number[] = [];
  let doneHere = 0;
  for (const m of msgs) {
    if (stopFlag) { failed.push(m.id); continue; }
    let ok = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        emit(`بيحمّل ويرفع (محمي)… +${doneHere}`);
        await reuploadOne(targetInput, m);
        ok = true;
        break;
      } catch (e) {
        const w = floodSeconds(e);
        if (w != null) { emit(`انتظار ${w}s…`); await sleep((w + 1) * 1000); continue; }
        if (attempt < 2) { await sleep(1500); continue; }
        break;
      }
    }
    if (ok) doneHere++; else failed.push(m.id);
  }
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
        // current source finished — advance to the next chat, or finish.
        if (st.restOfSources.length > 0) {
          const next = st.restOfSources.shift()!;
          st.currentSource = next.ref;
          st.currentSourceTitle = next.title;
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

      const batch = st.pending.slice(0, BATCH);
      const sourceInput = deserializePeer(st.currentSource);
      const targetInput = deserializePeer(st.target);
      emit(`بيحفظ… ${st.saved} عنصر`);
      const failed = await sendBatch(sourceInput, targetInput, batch);

      const st3 = load();
      if (!st3) break;
      st3.pending = st3.pending.slice(batch.length);
      st3.saved += batch.length - failed.length;
      st3.unavailable += failed.length;
      save(st3);
      emit(`بيحفظ… ${st3.saved} عنصر`);
      await sleep(400);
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
    pending: ids, restOfSources: [], sourcesTotal: 1,
    total: ids.length, saved: 0, unavailable: 0,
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
    pending, restOfSources: [], sourcesTotal: 1,
    total: pending.length, saved: 0, unavailable: 0,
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
    pending: ids, restOfSources: refs.slice(1), sourcesTotal: refs.length,
    total: ids.length, saved: 0, unavailable: 0,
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
