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
    else hands.claim({ id: "browser", state: hand, tool: "pencil", getPos });
  }, [hand, tap, getPos]);
  useEffect(() => () => hands.release("browser"), []);

  return (
    <div className="browser">
      <div className="browser-bar">
        <span className="browser-dot" />
        <span className="browser-url">{label ?? "localhost / preview"}</span>
      </div>
      <div className="browser-view" ref={viewRef}>
        {html === undefined ? (
          <iframe key={nonce} title="プレビュー" src={`/preview?t=${nonce}`} sandbox="allow-scripts allow-forms" />
        ) : (
          <iframe key={nonce} title="プレビュー" srcDoc={shown} sandbox="allow-scripts allow-forms" />
        )}
      </div>
    </div>
  );
}
