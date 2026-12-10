// HBOLT Clean Save / Collect UI: target picker, multi-source picker, and a
// live progress sheet with Stop / Resume.
import { el, toast, initials, colorFor } from "./dom";
import type { Dialog } from "../telegram/types";
import { getDialogsCached } from "./chatlist";
import {
  cleanSaveStart,
  cleanSaveStartIds,
  collectStart,
  cleanSaveResume,
  cleanSaveStop,
  hasPending,
  onCleanProgress,
  isRunning,
} from "../features/cleanSave";

type Target = { title: string; entity: any };

function postableDialogs(dialogs: Dialog[], filter: string): Dialog[] {
  const f = filter.toLowerCase();
  return dialogs
    .filter((d) => {
      const ent: any = d.entity;
      if ((d as any).isChannel && !(d as any).isGroup && !(ent?.creator || ent?.adminRights)) return false;
      return !f || (d.title || d.name || "").toLowerCase().includes(f);
    })
    .slice(0, 200);
}

function avatarRow(title: string, icon: string | undefined, onClick: () => void, checkable = false, checked = false): HTMLElement {
  const r = el("button", { class: "chat-row sheet-row" }, [
    el("div", { class: "avatar small", style: { background: icon ? "var(--accent)" : colorFor(title) }, text: icon || initials(title) }),
    el("div", { class: "chat-name", text: title }),
    ...(checkable ? [el("div", { class: "cs-check", text: checked ? "✓" : "" })] : []),
  ]);
  r.onclick = onClick;
  return r;
}

/** Single target chat picker. Resolves with the chosen entity or null. */
function pickTarget(titleText: string): Promise<Target | null> {
  return new Promise((resolve) => {
    let dialogs: Dialog[] = [];
    let filter = "";
    let done = false;
    const finish = (t: Target | null) => {
      if (done) return;
      done = true;
      overlay.remove();
      resolve(t);
    };
    const search = el("input", { type: "search", class: "search", placeholder: "ابحث عن محادثة" }) as HTMLInputElement;
    const list = el("div", { class: "sheet-list" }, [el("div", { class: "center" }, [el("div", { class: "spinner" })])]);
    const sheet = el("div", { class: "sheet", role: "dialog" }, [
      el("div", { class: "sheet-head" }, [
        el("div", { class: "title", text: titleText }),
        el("button", { class: "iconbtn", text: "✕", onclick: () => finish(null) }),
      ]),
      el("div", { class: "searchbar" }, [search]),
      list,
    ]);
    const overlay = el("div", { class: "sheet-backdrop", onclick: (e: Event) => e.target === overlay && finish(null) }, [sheet]);
    document.body.append(overlay);

    const paint = () => {
      list.replaceChildren();
      if (!filter || "الرسائل المحفوظة".includes(filter)) {
        list.append(avatarRow("الرسائل المحفوظة (Saved)", "🔖", () => finish({ title: "Saved Messages", entity: "me" })));
      }
      for (const d of postableDialogs(dialogs, filter)) {
        const title = d.title || d.name || "بدون اسم";
        list.append(avatarRow(title, undefined, () => finish({ title, entity: (d.entity ?? d.inputEntity) })));
      }
    };
    search.oninput = () => { filter = search.value.trim(); paint(); };
    void getDialogsCached().then((d) => { dialogs = d; paint(); });
  });
}

/** Multi-select source chat picker (for Collect). Resolves with chosen dialogs or null. */
function pickSources(): Promise<{ entity: any; title: string }[] | null> {
  return new Promise((resolve) => {
    let dialogs: Dialog[] = [];
    let filter = "";
    const chosen = new Map<string, { entity: any; title: string }>();
    let done = false;
    const finish = (v: { entity: any; title: string }[] | null) => {
      if (done) return;
      done = true;
      overlay.remove();
      resolve(v);
    };
    const search = el("input", { type: "search", class: "search", placeholder: "ابحث واختار الجروبات" }) as HTMLInputElement;
    const list = el("div", { class: "sheet-list" }, [el("div", { class: "center" }, [el("div", { class: "spinner" })])]);
    const count = el("div", { class: "hint sheet-status", text: "اختار جروب أو أكتر" });
    const go = el("button", { class: "btn primary", text: "التالي ←", onclick: () => finish([...chosen.values()]) });
    const sheet = el("div", { class: "sheet", role: "dialog" }, [
      el("div", { class: "sheet-head" }, [
        el("div", { class: "title", text: "📦 اختار مصادر الميديا" }),
        el("button", { class: "iconbtn", text: "✕", onclick: () => finish(null) }),
      ]),
      el("div", { class: "searchbar" }, [search]),
      count,
      list,
      el("div", { class: "sheet-foot" }, [go]),
    ]);
    const overlay = el("div", { class: "sheet-backdrop", onclick: (e: Event) => e.target === overlay && finish(null) }, [sheet]);
    document.body.append(overlay);

    const keyOf = (d: Dialog) => String((d as any).id ?? d.title ?? Math.random());
    const paint = () => {
      list.replaceChildren();
      for (const d of postableDialogs(dialogs, filter)) {
        const title = d.title || d.name || "بدون اسم";
        const k = keyOf(d);
        list.append(avatarRow(title, undefined, () => {
          if (chosen.has(k)) chosen.delete(k);
          else chosen.set(k, { entity: (d.entity ?? d.inputEntity), title });
          count.textContent = chosen.size ? `${chosen.size} جروب مختار` : "اختار جروب أو أكتر";
          paint();
        }, true, chosen.has(k)));
      }
    };
    search.oninput = () => { filter = search.value.trim(); paint(); };
    void getDialogsCached().then((d) => { dialogs = d; paint(); });
  });
}

let progressOpen = false;
/** A live progress sheet that follows the engine and offers Stop. */
export function openProgressSheet(): void {
  if (progressOpen) return;
  progressOpen = true;
  const phase = el("div", { class: "cs-phase", text: "..." });
  const stat = el("div", { class: "hint", text: "" });
  const log = el("pre", {
    class: "hint",
    style: {
      whiteSpace: "pre-wrap", fontSize: "11px", lineHeight: "1.5", maxHeight: "160px",
      overflow: "auto", margin: "8px 0 0", padding: "8px", background: "rgba(0,0,0,.25)",
      borderRadius: "8px", direction: "ltr", textAlign: "left",
    },
    text: "",
  });
  const stopBtn = el("button", { class: "btn danger", text: "⏹️ إيقاف ومسح الطابور", onclick: () => { cleanSaveStop(); } });
  const closeBtn = el("button", { class: "iconbtn", text: "✕", onclick: () => close() });
  const sheet = el("div", { class: "sheet", role: "dialog" }, [
    el("div", { class: "sheet-head" }, [el("div", { class: "title", text: "🫧 Clean Save" }), closeBtn]),
    el("div", { class: "cs-progress" }, [phase, stat, log]),
    el("div", { class: "sheet-foot" }, [stopBtn]),
  ]);
  const overlay = el("div", { class: "sheet-backdrop" }, [sheet]);
  document.body.append(overlay);
  const close = () => { off(); overlay.remove(); progressOpen = false; };
  const off = onCleanProgress((p) => {
    phase.textContent = p.phase || (p.running ? "..." : "جاهز");
    const pct = p.grandTotal ? Math.floor(((p.saved + p.unavailable) / p.grandTotal) * 100) : 0;
    const line1 =
      `📦 ألبومات: ${p.albums}` +
      ` · ✅ محفوظ: ${p.saved}` +
      (p.grandTotal ? ` / ${p.grandTotal} (${pct}%)` : "") +
      (p.unavailable ? ` · ⚠️ ${p.unavailable}` : "");
    const line2 =
      (p.pendingInSource ? `باقي ${p.pendingInSource}` : "") +
      (p.sourcesTotal > 1 ? `${p.pendingInSource ? " · " : ""}شات ${p.chatIndex}/${p.sourcesTotal}` : "");
    stat.textContent = line2 ? `${line1}\n${line2}` : line1;
    stat.style.whiteSpace = "pre-line";
    if (p.diag && p.diag.length) log.textContent = p.diag.join("\n");
    stopBtn.style.display = p.running ? "" : "none";
  });
}

/** Clean Save all media of `dialog` into a chosen chat. */
export async function openCleanSave(dialog: Dialog): Promise<void> {
  if (isRunning() || hasPending()) {
    toast("فيه عملية شغّالة — افتح الشريط أو أوقفها الأول");
    openProgressSheet();
    return;
  }
  const target = await pickTarget("🫧 Clean Save إلى");
  if (!target) return;
  const sourceTitle = dialog.title || dialog.name || "المصدر";
  openProgressSheet();
  try {
    await cleanSaveStart(dialog.entity ?? dialog.inputEntity, target.entity, target.title, sourceTitle);
  } catch (e: any) {
    toast("تعذّر: " + (e?.errorMessage || e?.message || ""));
  }
}

/** Clean Save a specific set of selected media ids (e.g. "from here to last"). */
export async function openCleanSaveIds(dialog: Dialog, ids: number[]): Promise<void> {
  if (!ids.length) {
    toast("محدد حاجة الأول");
    return;
  }
  if (isRunning() || hasPending()) {
    toast("فيه عملية شغّالة — أوقفها الأول");
    openProgressSheet();
    return;
  }
  const target = await pickTarget(`🫧 Clean Save (${ids.length}) إلى`);
  if (!target) return;
  const sourceTitle = dialog.title || dialog.name || "المصدر";
  openProgressSheet();
  try {
    await cleanSaveStartIds(dialog.entity ?? dialog.inputEntity, ids, target.entity, target.title, sourceTitle);
  } catch (e: any) {
    toast("تعذّر: " + (e?.errorMessage || e?.message || ""));
  }
}

/** Start Clean Save for specific ids into an ALREADY-chosen target (e.g. from the
 *  forward picker when the source is a restricted channel). Shows the progress sheet. */
export async function startCleanSaveToTarget(
  srcEntity: any,
  ids: number[],
  targetEntity: any,
  targetTitle: string,
  sourceTitle: string,
): Promise<void> {
  if (!ids.length) { toast("مفيش حاجة للنقل"); return; }
  if (isRunning() || hasPending()) {
    toast("فيه عملية شغّالة — أوقفها الأول");
    openProgressSheet();
    return;
  }
  openProgressSheet();
  try {
    await cleanSaveStartIds(srcEntity, ids, targetEntity, targetTitle, sourceTitle);
  } catch (e: any) {
    toast("تعذّر: " + (e?.errorMessage || e?.message || ""));
  }
}

/** Collect media of several chats into one chat. */
export async function openCollect(): Promise<void> {
  if (isRunning() || hasPending()) {
    toast("فيه عملية شغّالة — افتح الشريط أو أوقفها الأول");
    openProgressSheet();
    return;
  }
  const sources = await pickSources();
  if (!sources || !sources.length) return;
  const target = await pickTarget("📦 جمّع في");
  if (!target) return;
  openProgressSheet();
  try {
    await collectStart(sources, target.entity, target.title);
  } catch (e: any) {
    toast("تعذّر: " + (e?.errorMessage || e?.message || ""));
  }
}

/** Resume an unfinished batch (shows feedback). */
export function resumeCleanSave(): void {
  if (cleanSaveResume()) {
    openProgressSheet();
    toast("🔄 بيكمّل من مكان ما وقف");
  } else {
    toast("🔄 مفيش عملية ناقصة تكمّل");
  }
}

export { hasPending as cleanSaveHasPending };
