"use client";

import { useEffect, useRef, useState } from "react";
import { KazuFace } from "./Character";
import { FileCard } from "./FileCard";
import { SUGGESTIONS } from "@/lib/kazu";
import type { ChatItem } from "@/lib/types";

export function ChatPane({
  items,
  files,
  status,
  perf,
  busy,
  queued,
  onSend,
  onOpenFile,
  onPreviewFile,
}: {
  items: ChatItem[];
  files: Record<string, string>;
  status: string;
  perf?: string;
  busy: boolean;
  queued: number;
  onSend: (text: string) => void;
  onOpenFile: (path: string) => void;
  onPreviewFile: (path: string) => void;
}) {
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [items]);

  // 入力欄の高さを内容に合わせる（最大 6 行ぶん）
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  // しばらく何もしないと、最初の画面の kazu は眠そうな顔になる
  const [sleepy, setSleepy] = useState(false);
  useEffect(() => {
    setSleepy(false);
    const t = setTimeout(() => setSleepy(true), 25_000);
    return () => clearTimeout(t);
  }, [text, items.length]);

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    onSend(t);
    setText("");
  };

  const statusText = busy ? status || "作業しています…" : queued > 0 ? "順番待ちがあります" : "いつでもどうぞ";

  return (
    <>
      <section className="chat" aria-label="チャット">
        <div className="chat-inner">
          {items.length === 0 && (
            <div className="hero">
              <KazuFace size={96} className="hero-face" expr={sleepy ? "sleepy" : "normal"} />
              <h1>kazu code</h1>
              <p>コードを直接書き換えるコーディングAI。</p>
              <p className="hero-sub">下のボタンを押すか、やりたいことを日本語で伝えてね。必要なときだけ、エディタやターミナルを開いて作業するよ。</p>
            </div>
          )}
          {items.map((it) => {
            switch (it.type) {
              case "user":
                return (
                  <div key={it.id} className="row row-user">
                    <div className="bubble bubble-user">{it.text}</div>
                  </div>
                );
              case "kazu":
                return (
                  <div key={it.id} className="row row-kazu">
                    <KazuFace size={30} className={`avatar ${it.streaming ? "docked" : ""}`} />
                    <div className="kazu-col">
                      <div className="kazu-name">kazu</div>
                      <div className={`bubble bubble-kazu ${it.streaming ? "streaming" : ""}`}>
                        {it.text}
                        {it.streaming && <span className="caret" />}
                      </div>
                    </div>
                  </div>
                );
              case "system":
                return (
                  <div key={it.id} className={`sys sys-${it.tone ?? "normal"}`}>
                    {it.text}
                  </div>
                );
              case "file":
                return (
                  <div key={it.id} className="row row-file">
                    <FileCard path={it.path} content={files[it.path] ?? ""} onOpen={onOpenFile} onPreview={onPreviewFile} remoteBytes={it.remoteBytes} />
                  </div>
                );
            }
          })}
          <div ref={endRef} />
        </div>
      </section>

      <div className="dock">
        <div className="dock-inner">
          <div className="suggestions">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" className="chip" onClick={() => onSend(s)}>
                {s}
              </button>
            ))}
          </div>
          <div className="status-row" role="status">
            <span className={`dot ${busy ? "dot-busy" : "dot-idle"}`} />
            <span>{statusText}</span>
            {queued > 0 && <span className="queued">待ち {queued} 件</span>}
            {!busy && perf && <span className="perf" title="前回の依頼で、時間がどこにかかったか">前回: {perf}</span>}
          </div>
          <div className="composer">
            <textarea
              ref={areaRef}
              value={text}
              rows={1}
              placeholder="kazu にお願いすること（Enterで送信 / Shift+Enterで改行）"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // IME の変換確定の Enter では送信しない
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <button type="button" className="send" onClick={submit} disabled={!text.trim()}>
              送信
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
