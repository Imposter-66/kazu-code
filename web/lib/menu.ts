// kazu が使う「メニュー」。ツールの持ち替えも、アプリ（エディタ／ターミナル／ブラウザ）を開くのも、
// ここから kazu が選ぶ。開く → 指す → 押す → 閉じる、の順に見せる。同時に2つは出さず、順番に処理する。

import { hands, type Pt } from "./hands";

export type MenuItemId = "editor" | "terminal" | "browser" | "pencil" | "eraser";

export const MENU_ITEMS: { id: MenuItemId; label: string; icon: string; group: "app" | "tool" }[] = [
  { id: "editor", label: "エディタ", icon: "</>", group: "app" },
  { id: "terminal", label: "ターミナル", icon: ">_", group: "app" },
  { id: "browser", label: "ブラウザ", icon: "◎", group: "app" },
  { id: "pencil", label: "鉛筆", icon: "✎", group: "tool" },
  { id: "eraser", label: "消しゴム", icon: "▭", group: "tool" },
];

export type MenuView = {
  phase: "closed" | "open" | "point" | "press" | "close";
  chosen: MenuItemId | null;
  /** メニューを出す位置（左上）。無ければ顔のそば */
  anchor: (() => Pt | null) | null;
};

/** 1回の選択にかかる時間（ms）。服の動きと同じく、ゆっくり見せる */
export const MENU_MS = { open: 300, point: 550, press: 260, close: 220 };
export const MENU_TOTAL_MS = MENU_MS.open + MENU_MS.point + MENU_MS.press + MENU_MS.close;

let view: MenuView = { phase: "closed", chosen: null, anchor: null };
const subs = new Set<() => void>();
const set = (v: Partial<MenuView>) => {
  view = { ...view, ...v };
  subs.forEach((f) => f());
};
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function itemPos(id: MenuItemId): Pt | null {
  const el = document.querySelector(`[data-menu-item="${id}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width * 0.55, y: r.top + r.height * 0.35 };
}

let chain: Promise<void> = Promise.resolve();

async function run(id: MenuItemId, opts: { anchor?: () => Pt | null; cancelled?: () => boolean }) {
  if (opts.cancelled?.()) return; // 順番が来たときには、もう要らなくなっていた
  try {
    set({ phase: "open", chosen: null, anchor: opts.anchor ?? null });
    // 空いている手があれば、その手でメニューを押す（無ければ、ハイライトだけ）
    hands.claim({ id: "menu", state: "walk", tool: "pencil", getPos: () => itemPos(id) });
    await wait(MENU_MS.open);
    set({ phase: "point", chosen: id });
    await wait(MENU_MS.point);
    hands.claim({ id: "menu", state: "write", tool: "pencil", getPos: () => itemPos(id) });
    set({ phase: "press" });
    await wait(MENU_MS.press);
    set({ phase: "close" });
    hands.release("menu");
    await wait(MENU_MS.close);
  } finally {
    hands.release("menu");
    set({ phase: "closed", chosen: null, anchor: null });
  }
}

export const menu = {
  /** kazu がメニューから id を選ぶ。選び終わったら解決する */
  pick(id: MenuItemId, opts: { anchor?: () => Pt | null; cancelled?: () => boolean } = {}): Promise<void> {
    chain = chain.then(() => run(id, opts)).catch(() => {});
    return chain;
  },
  get: () => view,
  subscribe(fn: () => void) {
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  },
};
