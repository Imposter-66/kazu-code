"use client";

import { useEffect, useRef, useState } from "react";
import { KazuFace } from "./Character";
import type { WinState } from "@/lib/types";

export type WatcherMode = "hidden" | "think" | "watch" | "talk" | "done";

const SIZE = 58;
type Spot = { x: number; y: number };

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** 次に居る場所を選ぶ。ウィンドウがあれば、その縁から覗き込む（監視役）。無ければチャット上を歩く */
function pickSpot(wins: WinState[], prev: Spot | null): Spot {
  const stage = document.querySelector(".stage")?.getBoundingClientRect();
  const dock = document.querySelector(".dock")?.getBoundingClientRect();
  const vw = window.innerWidth;
  const minX = 8;
  const maxX = vw - SIZE - 8;
  const minY = (stage?.top ?? 50) + 4;
  const maxY = (dock?.top ?? window.innerHeight) - SIZE - 6;
  const sx = stage?.left ?? 0;
  const sy = stage?.top ?? 0;

  const cands: Spot[] = [];
  for (const w of wins) {
    const l = sx + w.x;
    const t = sy + w.y;
    cands.push({ x: l + w.w * rand(0.12, 0.6), y: t - SIZE * 0.62 }); // 上の縁（✕を避けて左寄り）
    cands.push({ x: l + w.w * rand(0.1, 0.9) - SIZE / 2, y: t + w.h - SIZE * 0.4 }); // 下の縁
    cands.push({ x: l - SIZE * 0.55, y: t + w.h * rand(0.2, 0.8) }); // 左の縁
    cands.push({ x: l + w.w - SIZE * 0.45, y: t + w.h * rand(0.3, 0.8) }); // 右の縁
  }
  if (cands.length === 0 || Math.random() < 0.15) {
    cands.push({ x: rand(minX, maxX), y: rand(minY, maxY) });
    cands.push({ x: rand(minX, maxX), y: rand(minY, maxY) });
  }
  const clamped = cands.map((c) => ({
    x: Math.min(maxX, Math.max(minX, c.x)),
    y: Math.min(maxY, Math.max(minY, c.y)),
  }));
  const far = prev ? clamped.filter((c) => Math.hypot(c.x - prev.x, c.y - prev.y) > 90) : clamped;
  const pool = far.length ? far : clamped;
  return pool[Math.floor(Math.random() * pool.length)];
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

  useEffect(() => {
    if (!visible) return;
    if (mode === "talk") {
      // 話している間は、吹き出しの横のアイコン位置に居続ける（チャットのスクロールや伸びにも追従）
      const dock = () => {
        const av = document.querySelector(".bubble-kazu.streaming")?.closest(".row")?.querySelector(".avatar");
        if (!av) return;
        const r = av.getBoundingClientRect();
        const next = { x: r.left + r.width / 2 - SIZE / 2, y: r.top + r.height / 2 - SIZE / 2 };
        prev.current = null;
        setDir(0);
        setSpot(next);
      };
      dock();
      const t = setInterval(dock, 100);
      return () => clearInterval(t);
    }
    const move = () => {
      const next = pickSpot(winsRef.current, prev.current);
      setDir(prev.current ? Math.max(-18, Math.min(18, (next.x - prev.current.x) / 14)) : 0);
      prev.current = next;
      setSpot(next);
    };
    move();
    const t = setInterval(move, mode === "think" ? 3600 : 2300);
    return () => clearInterval(t);
  }, [visible, mode]);

  // 消えるたびに、次は新しい場所から出てくる
  useEffect(() => {
    if (!visible) prev.current = null;
  }, [visible]);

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
    </div>
  );
}
