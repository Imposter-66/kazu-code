"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { hands } from "@/lib/hands";
import type { HandState } from "@/lib/types";

/** /preview を iframe で表示。開いた直後に、手（顔から飛んでくる）が画面をタップする */
export function BrowserPane({ nonce }: { nonce: number }) {
  const [hand, setHand] = useState<HandState>("walk");
  const viewRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setHand("walk");
    const t1 = setTimeout(() => setHand("write"), 600); // タップ
    const t2 = setTimeout(() => setHand("done"), 1600);
    const t3 = setTimeout(() => setHand("hidden"), 2400);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [nonce]);

  const getPos = useCallback(() => {
    const el = viewRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width * 0.5 - 15, y: r.top + r.height * 0.42 };
  }, []);
  useEffect(() => {
    if (hand === "hidden") hands.release("browser");
    else hands.claim({ id: "browser", state: hand, tool: "pencil", getPos });
  }, [hand, getPos]);
  useEffect(() => () => hands.release("browser"), []);

  return (
    <div className="browser">
      <div className="browser-bar">
        <span className="browser-dot" />
        <span className="browser-url">localhost / preview</span>
      </div>
      <div className="browser-view" ref={viewRef}>
        <iframe
          key={nonce}
          title="プレビュー"
          src={`/preview?t=${nonce}`}
          sandbox="allow-scripts allow-forms"
        />
      </div>
    </div>
  );
}
