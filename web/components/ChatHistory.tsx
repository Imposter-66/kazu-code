"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatMeta } from "@/lib/chats";

function when(t: number): string {
  const d = new Date(t);
  const now = new Date();
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (d.toDateString() === now.toDateString()) return `今日 ${hm}`;
  const y = new Date(now.getTime() - 86_400_000);
  if (d.toDateString() === y.toDateString()) return `昨日 ${hm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

export function ChatHistory({
  chats,
  currentId,
  busy,
  onNew,
  onOpen,
  onDelete,
}: {
  chats: ChatMeta[];
  currentId: string | null;
  busy: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div className="mem" ref={box}>
      <button type="button" className="pill mem-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        履歴{chats.length ? ` ${chats.length}` : ""}
      </button>
      {open && (
        <div className="mem-pop" role="dialog" aria-label="チャットの履歴">
          <div className="hist-head">
            <span className="mem-head" style={{ margin: 0 }}>チャットの履歴</span>
            <button
              type="button"
              className="hist-new"
              disabled={busy}
              onClick={() => {
                onNew();
                setOpen(false);
              }}
            >
              ＋ 新しいチャット
            </button>
          </div>
          {busy && <p className="mem-note">作業中は、切り替えられません。</p>}
          {chats.length === 0 ? (
            <p className="mem-empty">まだ履歴はありません。話しかけると、自動で保存されます。</p>
          ) : (
            <ul className="mem-list hist-list">
              {chats.map((c) => (
                <li key={c.id} className={c.id === currentId ? "hist-cur" : ""}>
                  <button
                    type="button"
                    className="hist-open"
                    disabled={busy && c.id !== currentId}
                    onClick={() => {
                      onOpen(c.id);
                      setOpen(false);
                    }}
                  >
                    <span className="hist-title">{c.title}</span>
                    <span className="hist-time">{when(c.updated)}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy && c.id === currentId}
                    onClick={() => {
                      if (window.confirm(`「${c.title}」を消しますか？`)) onDelete(c.id);
                    }}
                    aria-label={`「${c.title}」を消す`}
                    title="消す"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mem-note">このブラウザの中に保存されます（他の端末とは共有されません）。最大 30 件。</p>
        </div>
      )}
    </div>
  );
}
