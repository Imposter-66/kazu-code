"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { hands } from "@/lib/hands";
import type { HandState } from "@/lib/types";

/**
 * ブラウザ。2つの使い方がある。
 *  - kazu が開く /preview（tap=true: 手が画面をタップする）
 *  - HTML ファイルのプレビュー（html を渡す。編集すると少し遅れて自動で更新される）
 */
export function BrowserPane({
  nonce,
  html,
  label,
  tap = true,
}: {
  nonce: number;
  html?: string;
  label?: string;
  tap?: boolean;
}) {
  const [hand, setHand] = useState<HandState>(tap ? "walk" : "hidden");
  const viewRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [full, setFull] = useState(false);

  // 全画面（ブラウザの全画面表示）。iframe は動かさないので、作り直されない。Esc でも戻れる
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === rootRef.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = useCallback(() => {
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void rootRef.current?.requestFullscreen();
    } catch {
      /* 全画面にできない環境 */
    }
  }, []);

  // ファイルのプレビューは、入力が落ち着いてから更新する（1文字ごとに作り直さない）
  const [shown, setShown] = useState(html ?? "");
  useEffect(() => {
    if (html === undefined) return;
    const t = setTimeout(() => setShown(html), 400);
    return () => clearTimeout(t);
  }, [html]);

  useEffect(() => {
    if (!tap) return;
    setHand("walk");
    const t1 = setTimeout(() => setHand("write"), 600); // タップ
    const t2 = setTimeout(() => setHand("done"), 1600);
    const t3 = setTimeout(() => setHand("hidden"), 2400);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [nonce, tap]);

  const getPos = useCallback(() => {
    const el = viewRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width * 0.5 - 15, y: r.top + r.height * 0.42 };
  }, []);
  useEffect(() => {
    if (!tap || hand === "hidden") hands.release("browser");
    else hands.claim({ id: "browser", state: hand, tool: "none", getPos });
  }, [hand, tap, getPos]);
  useEffect(() => () => hands.release("browser"), []);

  return (
    <div className={`browser${full ? " is-full" : ""}`} ref={rootRef}>
      <div className="browser-bar">
        <span className="browser-dot" />
        <span className="browser-url">{label ?? "localhost / preview"}</span>
        <button
          type="button"
          className="browser-full"
          onClick={toggleFull}
          onPointerDown={(e) => e.stopPropagation()}
          title={full ? "全画面をやめる（Esc）" : "全画面で見る"}
        >
          {full ? "全画面をやめる" : "全画面"}
        </button>
      </div>
      <div className="browser-view" ref={viewRef}>
        {html === undefined ? (
          <iframe key={nonce} title="プレビュー" src={`/preview?t=${nonce}`} sandbox="allow-scripts allow-forms" />
        ) : (
          <iframe key={nonce} title="プレビュー" srcDoc={shown} sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox" />
        )}
      </div>
    </div>
  );
}
