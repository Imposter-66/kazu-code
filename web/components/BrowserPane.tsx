"use client";

import { useEffect, useState } from "react";
import { KazuHand } from "./Character";
import type { HandState } from "@/lib/types";

/** /preview を iframe で表示。開いた直後に手が画面をタップする */
export function BrowserPane({ nonce }: { nonce: number }) {
  const [hand, setHand] = useState<HandState>("walk");

  useEffect(() => {
    setHand("walk");
    const t1 = setTimeout(() => setHand("write"), 450); // タップ
    const t2 = setTimeout(() => setHand("done"), 1500);
    const t3 = setTimeout(() => setHand("hidden"), 2300);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [nonce]);

  return (
    <div className="browser">
      <div className="browser-bar">
        <span className="browser-dot" />
        <span className="browser-url">localhost / preview</span>
      </div>
      <div className="browser-view">
        <iframe
          key={nonce}
          title="プレビュー"
          src={`/preview?t=${nonce}`}
          sandbox="allow-scripts allow-forms"
        />
        <div className="browser-hand" data-state={hand}>
          <KazuHand state={hand} tool="pencil" />
        </div>
      </div>
    </div>
  );
}
