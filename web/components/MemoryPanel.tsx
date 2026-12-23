"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authHeaders } from "@/lib/kazu";

type Item = { id: string; text: string; at: string };

/** 「おぼえていること」。チャットで「〇〇って覚えて」と言っても、ここから足しても同じメモに入る */
export function MemoryPanel({ busy, enabled }: { busy: boolean; enabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const box = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/memory", { headers: authHeaders() });
      if (!r.ok) return;
      const j = (await r.json()) as { items: Item[] };
      setItems(j.items);
    } catch {}
  }, []);

  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh, busy]); // 作業が終わるたびに読み直す（チャットで覚えた分が入る）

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

  async function add() {
    const t = text.trim();
    if (!t) return;
    setErr("");
    try {
      const r = await fetch("/api/memory", {
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders() },
        body: JSON.stringify({ text: t }),
      });
      const j = (await r.json()) as { ok: boolean; error?: string };
      if (!j.ok) return setErr(j.error ?? "覚えられませんでした");
      setText("");
      void refresh();
    } catch {
      setErr("サーバーに繋がりません");
    }
  }

  async function del(id: string) {
    try {
      await fetch(`/api/memory/${id}`, { method: "DELETE", headers: authHeaders() });
    } catch {}
    void refresh();
  }

  return (
    <div className="mem" ref={box}>
      <button type="button" className="pill mem-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)} disabled={!enabled}>
        おぼえてること{items.length ? ` ${items.length}` : ""}
      </button>
      {open && (
        <div className="mem-pop" role="dialog" aria-label="おぼえてること">
          <div className="mem-head">kazu がおぼえていること</div>
          {items.length === 0 ? (
            <p className="mem-empty">まだ何もありません。チャットで「〇〇って覚えて」と言うか、下から足してください。</p>
          ) : (
            <ul className="mem-list">
              {items.map((i) => (
                <li key={i.id}>
                  <span>{i.text}</span>
                  <button type="button" onClick={() => del(i.id)} aria-label={`「${i.text}」を忘れる`} title="忘れる">
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="mem-add"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="例: 返事は敬語で書く"
              maxLength={300}
              aria-label="覚えさせること"
            />
            <button type="submit" disabled={!text.trim()}>
              覚える
            </button>
          </form>
          {err && <p className="mem-err">{err}</p>}
          <p className="mem-note">合言葉やキーは覚えません。メモは kazu が毎回読む参考情報です。</p>
        </div>
      )}
    </div>
  );
}
