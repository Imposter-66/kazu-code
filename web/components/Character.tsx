"use client";

import type { CSSProperties } from "react";
import type { HandState, HandTool } from "@/lib/types";

/** 顔。web/public/kazu-face.png を差し替えるだけで顔が変わる（コンポーネントは画像前提）。 */
export function KazuFace({ size = 22, className = "", style }: { size?: number; className?: string; style?: CSSProperties }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/kazu-face.png"
      width={size}
      height={size}
      alt="kazu"
      draggable={false}
      className={`kazu-face ${className}`}
      style={style}
    />
  );
}

/** 10×8 ドットの鉛筆（先端が左下）。currentColor で塗る */
const PENCIL: [number, number][] = [
  [7, 0], [8, 0], [6, 1], [7, 1], [5, 2], [6, 2], [4, 3], [5, 3], [3, 4], [4, 4], [2, 5], [3, 5], [1, 6], [2, 6], [1, 7],
];
/** 消しゴム（四角いブロック。真ん中に帯） */
const ERASER: [number, number][] = [
  ...Array.from({ length: 8 }, (_, x) => [x, 1] as [number, number]),
  ...Array.from({ length: 8 }, (_, x) => [x, 6] as [number, number]),
  [0, 2], [0, 3], [0, 4], [0, 5], [7, 2], [7, 3], [7, 4], [7, 5], [3, 2], [3, 3], [3, 4], [3, 5],
];

function Tool({ tool, active }: { tool: HandTool; active: boolean }) {
  const cells = tool === "pencil" ? PENCIL : ERASER;
  return (
    <svg
      className={`hand-tool tool-${tool} ${active ? "is-active" : "is-idle"}`}
      viewBox="0 0 9 8"
      width="27"
      height="24"
      shapeRendering="crispEdges"
      aria-hidden
    >
      {cells.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="currentColor" />
      ))}
    </svg>
  );
}

/**
 * 浮いている手。kazu_hand.png をマスクにして currentColor（--kazu-ink）で塗る。
 * 状態: hidden / think / walk / erase / write / done。左右はミラー。
 * 1 本の手で鉛筆と消しゴムの両方を持てる（active の道具だけ濃く見せる）。
 */
export function KazuHand({
  state,
  tools = ["pencil"],
  active,
  mirror = false,
}: {
  state: HandState;
  tools?: HandTool[];
  /** いま使っている道具。省略すると tools の先頭 */
  active?: HandTool;
  mirror?: boolean;
}) {
  const held = tools.length > 0 ? tools : (["pencil"] as HandTool[]);
  const using = active ?? held[0];
  return (
    <div className={`hand ${mirror ? "mirror" : ""}`} data-state={state} data-tool={using} aria-hidden>
      <span className="hand-art" />
      {held.map((t) => (
        <Tool key={t} tool={t} active={t === using} />
      ))}
    </div>
  );
}
