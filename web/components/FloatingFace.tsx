"use client";

import { useEffect, useRef, useState } from "react";
import { KazuFace, KazuHand } from "./Character";
import { hands } from "@/lib/hands";
import type { WinState } from "@/lib/types";

export type WatcherMode = "hidden" | "think" | "watch" | "talk" | "done";

const SIZE = 58;
const HAND_W = 46;
/** 顔が動き回る頻度（大きいほど、あまり動かない） */
const MOVE_EVERY = { think: 11000, watch: 8000 } as const;
const STAY_CHANCE = 0.4; // 移動の時間が来ても、その場に留まる確率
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
 * 考え中は首をかしげ、書いている間は監視役としてウィンドウの縁にときどき移る（動きすぎない）。
 * 手は、ふだんこの顔についてくる。ウィンドウが作業を始めると、その手だけがそちらへ向かう。
 * チャットで話すときは、吹き出しの横のアイコン位置に収まる。クリックは素通し。
 */
export function FloatingFace({ mode, wins }: { mode: WatcherMode; wins: WinState[] }) {
  const [spot, setSpot] = useState<Spot>({ x: 0, y: -100 });
  const [dir, setDir] = useState(0);
  const [snap, setSnap] = useState(false); // 現れた直後は、飛んでこずにその場に出る
  const prev = useRef<Spot | null>(null);
  const winsRef = useRef(wins);
  winsRef.current = wins;
  const visible = mode !== "hidden";
  const faceRef = useRef<HTMLDivElement | null>(null);
  const slotEls = useRef<(HTMLDivElement | null)[]>([null, null]);
  const handPos = useRef([{ x: 0, y: 0, init: false }, { x: 0, y: 0, init: false }]);
  const [, rerender] = useState(0);
  useEffect(() => hands.subscribe(() => rerender((n) => n + 1)), []);
  const handsShown = visible && mode !== "talk"; // 話している間は顔がアイコンになるので、手は引っ込める

  // 手は、ふだん顔についてくる。ウィンドウが作業を始めたら、そのウィンドウへ向かう。毎フレーム、なめらかに寄せる
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const fr = faceRef.current?.getBoundingClientRect();
      for (const i of [0, 1] as const) {
        const el = slotEls.current[i];
        const cur = handPos.current[i];
        if (!el) continue;
        if (!handsShown || !fr) {
          cur.init = false; // 次に現れるときは、顔のそばから出てくる
          continue;
        }
        const claim = hands.bySlot(i);
        const target =
          claim?.getPos() ?? { x: i === 0 ? fr.left - HAND_W + 6 : fr.right - 6, y: fr.top + SIZE * 0.42 };
        if (!cur.init) {
          cur.x = i === 0 ? fr.left - HAND_W + 6 : fr.right - 6;
          cur.y = fr.top + SIZE * 0.42;
          cur.init = true;
        }
        const k = claim ? 0.3 : 0.16;
        cur.x += (target.x - cur.x) * k;
        cur.y += (target.y - cur.y) * k;
        el.style.transform = `translate(${cur.x}px, ${cur.y}px)`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [handsShown]);

  useEffect(() => {
    if (!visible) return;
    setSnap(true);
    const t = setTimeout(() => setSnap(false), 120);
    return () => clearTimeout(t);
  }, [visible]);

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
      // 初回は必ず居場所を決める。以降はときどき留まる（動きすぎない）
      if (prev.current && Math.random() < STAY_CHANCE) return;
      const next = pickSpot(winsRef.current, prev.current);
      setDir(prev.current ? Math.max(-12, Math.min(12, (next.x - prev.current.x) / 14)) : 0);
      prev.current = next;
      setSpot(next);
    };
    move();
    const t = setInterval(move, mode === "think" ? MOVE_EVERY.think : MOVE_EVERY.watch);
    return () => clearInterval(t);
  }, [visible, mode]);

  // 消えるたびに、次は新しい場所から出てくる
  useEffect(() => {
    if (!visible) prev.current = null;
  }, [visible]);

  const followState = mode === "done" ? "done" : "think";
  return (
    <>
    <div className="hands-layer" aria-hidden>
      {([0, 1] as const).map((i) => {
        const claim = handsShown ? hands.bySlot(i) : null;
        return (
          <div
            key={i}
            className="hand-slot"
            ref={(el) => {
              slotEls.current[i] = el;
            }}
            data-claimed={claim ? "1" : "0"}
            style={{ opacity: handsShown ? 1 : 0 }}
          >
            <KazuHand state={claim?.state ?? followState} tool={claim?.tool ?? "pencil"} mirror={i === 1} />
          </div>
        );
      })}
    </div>
    <div
      ref={faceRef}
      className="watcher"
      data-mode={mode}
      data-snap={snap ? "1" : "0"}
      aria-hidden
      style={{ transform: `translate(${spot.x}px, ${spot.y}px)`, opacity: visible ? 1 : 0, width: SIZE, height: SIZE }}
    >
      <div className="watcher-body" style={{ ["--lean" as string]: `${dir}deg` }}>
        <KazuFace size={SIZE - 14} className="watcher-img" />
        {mode === "think" && <span className="watcher-bubble">考え中<i>…</i></span>}
        {mode === "done" && <span className="watcher-bubble watcher-ok">できた！</span>}
      </div>
    </div>
    </>
  );
}
