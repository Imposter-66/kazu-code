"use client";

import type { CSSProperties } from "react";
import type { HandState, HandTool } from "@/lib/types";

export type Expr = "normal" | "think" | "happy" | "surprised" | "troubled" | "focus" | "sleepy";

const FACE_SRC: Record<Exclude<Expr, "think">, string> = {
  normal: "/kazu-face.png", // 元の顔。この PNG を差し替えるだけで顔が変わる
  happy: "/faces/happy.png",
  surprised: "/faces/surprised.png",
  troubled: "/faces/troubled.png",
  focus: "/faces/focus.png",
  sleepy: "/faces/sleepy.png",
};

/**
 * 顔。表情は expr で選ぶ（normal / think / happy / surprised / troubled / focus / sleepy）。
 * think は、輪郭の中で「点」がぐるぐる回る。
 */
export function KazuFace({
  size = 22,
  className = "",
  style,
  expr = "normal",
}: {
  size?: number;
  className?: string;
  style?: CSSProperties;
  expr?: Expr;
}) {
  if (expr === "think") {
    return (
      <span
        className={`kazu-face kazu-face-think ${className}`}
        style={{ width: size, height: size, ...style }}
        role="img"
        aria-label="kazu（考え中）"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/faces/think.png" alt="" draggable={false} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="spinner" src="/faces/spinner.png" alt="" draggable={false} />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={FACE_SRC[expr]}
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

function Tool({ tool }: { tool: HandTool }) {
  if (tool === "none") return null; // 何も持たない
  const cells = tool === "pencil" ? PENCIL : ERASER;
  return (
    <svg
      key={tool}
      className={`hand-tool tool-${tool}`}
      viewBox="0 0 9 8"
      width="18"
      height="16"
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
 * 状態: hidden / think / walk / erase / write / done。道具: 鉛筆と消しゴムを両方持ち、tool で持ち上げるほうを選ぶ。左右はミラー。
 */
export function KazuHand({
  state,
  tool,
  mirror = false,
}: {
  state: HandState;
  tool: HandTool;
  mirror?: boolean;
}) {
  return (
    <div className={`hand ${mirror ? "mirror" : ""}`} data-state={state} data-tool={tool} aria-hidden>
      <span className="hand-art" />
      <Tool tool={tool} />
    </div>
  );
}
