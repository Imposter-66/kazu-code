"use client";

import { useEffect, useRef, useState } from "react";
import { KazuFace, KazuHand } from "./Character";
import type { HandState, HandTool, WinState } from "@/lib/types";

export type WatcherMode = "hidden" | "think" | "watch" | "talk" | "done";

const SIZE = 58;
/** 一度に動く距離の上限。遠くへ跳ばず、その場の近くをうろうろする */
const DRIFT_X = 54;
const DRIFT_Y = 34;
const TOOLS: HandTool[] = ["pencil", "eraser"];
type Spot = { x: number; y: number };

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function bounds() {
  const stage = document.querySelector(".stage")?.getBoundingClientRect();
  const dock = document.querySelector(".dock")?.getBoundingClientRect();
  return {
    minX: 8,
    maxX: window.innerWidth - SIZE - 8,
    minY: (stage?.top ?? 50) + 4,
    maxY: (dock?.top ?? window.innerHeight) - SIZE - 6,
    sx: stage?.left ?? 0,
    sy: stage?.top ?? 0,
  };
}

type Bounds = ReturnType<typeof bounds>;

/** ウィンドウの縁をひとつ選ぶ（監視役として覗き込む位置）。無ければチャット上 */
function edgeSpot(wins: WinState[], b: Bounds): Spot {
  const cands: Spot[] = [];
  for (const w of wins) {
    const l = b.sx + w.x;
    const t = b.sy + w.y;
    cands.push({ x: l + w.w * rand(0.12, 0.6), y: t - SIZE * 0.62 }); // 上の縁（✕を避けて左寄り）
    cands.push({ x: l + w.w * rand(0.1, 0.9) - SIZE / 2, y: t + w.h - SIZE * 0.4 }); // 下の縁
    cands.push({ x: l - SIZE * 0.55, y: t + w.h * rand(0.2, 0.8) }); // 左の縁
    cands.push({ x: l + w.w - SIZE * 0.45, y: t + w.h * rand(0.3, 0.8) }); // 右の縁
  }
  if (cands.length === 0) cands.push({ x: rand(b.minX, b.maxX), y: rand(b.minY, b.maxY) });
  return cands[Math.floor(Math.random() * cands.length)];
}

/** 次に居る場所。ふだんは今の場所から少しだけずらす（顔が動きすぎないように） */
function pickSpot(wins: WinState[], prev: Spot | null): Spot {
  const b = bounds();
  const next =
    prev && Math.random() < 0.8
      ? { x: prev.x + rand(-DRIFT_X, DRIFT_X), y: prev.y + rand(-DRIFT_Y, DRIFT_Y) }
      : edgeSpot(wins, b);
  return { x: clamp(next.x, b.minX, b.maxX), y: clamp(next.y, b.minY, b.maxY) };
}

type HandPlan = { state: HandState; tool: HandTool };

/**
 * 手は顔についてくる。2 本の手は別々に働く（左手が消して、右手が書く）。
 * 話している間は顔が吹き出しのアイコンに収まるので、手は隠す。
 */
function planHands(mode: WatcherMode): { visible: boolean; left: HandPlan; right: HandPlan } {
  switch (mode) {
    case "watch":
      return {
        visible: true,
        left: { state: "erase", tool: "eraser" },
        right: { state: "write", tool: "pencil" },
      };
    case "think":
      return {
        visible: true,
        left: { state: "think", tool: "pencil" },
        right: { state: "think", tool: "eraser" },
      };
    case "done":
      return {
        visible: true,
        left: { state: "done", tool: "pencil" },
        right: { state: "done", tool: "eraser" },
      };
    default:
      return {
        visible: false,
        left: { state: "hidden", tool: "pencil" },
        right: { state: "hidden", tool: "eraser" },
      };
  }
}

/**
 * 作業中だけ現れる、kazu の顔。z-index: 100 で何より手前（ウィンドウ・入力欄・ヘッダーの上）。
 * 考え中は首をかしげ、書いている間は監視役のようにウィンドウの縁を動き回る。
 * チャットで話すときは、吹き出しの横のアイコン位置に収まる。クリックは素通し。
 */
export function FloatingFace({ mode, wins }: { mode: WatcherMode; wins: WinState[] }) {
  const [spot, setSpot] = useState<Spot>({ x: 0, y: -100 });
  const [dir, setDir] = useState(0);
  const prev = useRef<Spot | null>(null);
  const winsRef = useRef(wins);
  winsRef.current = wins;
  const visible = mode !== "hidden";
  const hands = planHands(mode);

  useEffect(() => {
    if (!visible) return;
    if (mode === "talk") {
      // 話している間は、吹き出しの横のアイコン位置に居続ける（チャットのスクロールや伸びにも追従）
      const dock = () => {
        const av = document.querySelector(".bubble-kazu.streaming")?.closest(".row")?.querySelector(".avatar");
        if (!av) return;
        const r = av.getBoundingClientRect();
        const next = { x: r.left + r.width / 2 - SIZE / 2, y: r.top + r.height / 2 - SIZE / 2 };
        setDir(0);
        setSpot(next);
      };
      dock();
      const t = setInterval(dock, 100);
      return () => clearInterval(t);
    }
    const move = () => {
      const next = pickSpot(winsRef.current, prev.current);
      setDir(prev.current ? clamp((next.x - prev.current.x) / 30, -6, 6) : 0);
      prev.current = next;
      setSpot(next);
    };
    move();
    const t = setInterval(move, mode === "think" ? 6500 : 5000);
    return () => clearInterval(t);
  }, [visible, mode]);

  return (
    <div
      className="watcher"
      data-mode={mode}
      aria-hidden
      style={{ transform: `translate(${spot.x}px, ${spot.y}px)`, opacity: visible ? 1 : 0, width: SIZE, height: SIZE }}
    >
      <div className="watcher-body" style={{ ["--lean" as string]: `${dir}deg` }}>
        <KazuFace size={SIZE - 14} className="watcher-img" />
        {mode === "think" && <span className="watcher-bubble">考え中<i>…</i></span>}
        {mode === "done" && <span className="watcher-bubble watcher-ok">できた！</span>}
      </div>
      {hands.visible && (
        <div className="watcher-hands">
          <span className="watcher-hand watcher-hand-l">
            <KazuHand state={hands.left.state} tools={TOOLS} active={hands.left.tool} mirror />
          </span>
          <span className="watcher-hand watcher-hand-r">
            <KazuHand state={hands.right.state} tools={TOOLS} active={hands.right.tool} />
          </span>
        </div>
      )}
    </div>
  );
}
