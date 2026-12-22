// 手の持ち主を決める小さなストア。
// 手は2本。ふだんは顔についてくる。ウィンドウ（エディタ／ターミナル／ブラウザ）が作業を始めると、
// そのウィンドウが手を1本「借りて」、終わったら返す（手は顔のところへ戻る）。
// 2つ同時に動かすときは、手が別々に作業する。

import type { HandState, HandTool } from "./types";

export type Pt = { x: number; y: number };

export type Claim = {
  id: string;
  state: HandState;
  tool: HandTool;
  /** 手の左上の画面座標。ウィンドウが動かされても追従できるよう、毎フレーム呼ばれる */
  getPos: () => Pt | null;
};

type Entry = Claim & { slot: 0 | 1 };

const claims = new Map<string, Entry>();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const hands = {
  claim(c: Claim) {
    const cur = claims.get(c.id);
    if (cur) {
      const changed = cur.state !== c.state || cur.tool !== c.tool;
      cur.state = c.state;
      cur.tool = c.tool;
      cur.getPos = c.getPos;
      if (changed) emit();
      return;
    }
    const used = new Set([...claims.values()].map((e) => e.slot));
    const slot = !used.has(0) ? 0 : !used.has(1) ? 1 : null;
    if (slot === null) return; // 手は2本まで
    claims.set(c.id, { ...c, slot });
    emit();
  },
  release(id: string) {
    if (claims.delete(id)) emit();
  },
  bySlot(slot: 0 | 1): Entry | null {
    for (const e of claims.values()) if (e.slot === slot) return e;
    return null;
  },
  subscribe(fn: () => void) {
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  },
};

export type { HandState, HandTool };
