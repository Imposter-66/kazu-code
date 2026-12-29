"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authHeaders } from "@/lib/kazu";

type Stats = {
  enabled: boolean;
  backend: string;
  total: number;
  good: number;
  withTools: number;
  recent: { id: string; at: string; ok: boolean; tools: number; prompt: string }[];
};

/** 学習データ。kazu の作業（ツールの呼び方と結果）を貯めて、追加学習用の JSONL として取り出せる */
export function TracePanel({ busy, enabled }: { busy: boolean; enabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [st, setSt] = useState<Stats | null>(null);
  const [msg, setMsg] = useState("");
  const box = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/traces", { headers: authHeaders() });
      if (r.ok) setSt((await r.json()) as Stats);
    } catch {}
  }, []);

  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh, busy]);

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

  async function toggle(on: boolean) {
    setMsg("");
    await fetch("/api/traces/settings", {
      method: "PUT",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ enabled: on }),
    }).catch(() => {});
    void refresh();
  }

  async function exportFile(filter: "good" | "all") {
    setMsg("");
    try {
      const r = await fetch(`/api/traces/export?filter=${filter}`, { headers: authHeaders() });
      if (!r.ok) throw new Error(String(r.status));
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `kazu-traces-${filter}.jsonl`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setMsg("取り出せませんでした。");
    }
  }

  async function clearAll() {
    if (!window.confirm("貯めた学習データを、ぜんぶ消しますか？")) return;
    await fetch("/api/traces", { method: "DELETE", headers: authHeaders() }).catch(() => {});
    void refresh();
  }

  return (
    <div className="mem" ref={box}>
      <button type="button" className="pill mem-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        学習データ{st && st.total ? ` ${st.total}` : ""}
      </button>
      {open && (
        <div className="mem-pop" role="dialog" aria-label="学習データ">
          <div className="mem-head">学習データ</div>
          <p className="mem-note" style={{ marginTop: 0 }}>
            kazu が作業したときのツールの呼び方と結果を、あとで追加学習に使えるように貯めています（モックの動きは貯めません）。
          </p>
          <label className="conn-row">
            <input type="checkbox" checked={st?.enabled ?? true} onChange={(e) => void toggle(e.target.checked)} /> 貯める
          </label>
          {st && (
            <p className="mem-note">
              {st.total} 件（ツールを使った作業 {st.withTools} 件、そのうち失敗なし {st.good} 件）
              <br />
              置き場所: {st.backend}
            </p>
          )}
          <div className="hist-head" style={{ marginTop: 8 }}>
            <button type="button" className="hist-new" disabled={!st || st.good === 0} onClick={() => void exportFile("good")}>
              よいものを取り出す
            </button>
            <button type="button" className="hist-new" disabled={!st || st.total === 0} onClick={() => void exportFile("all")}>
              ぜんぶ取り出す
            </button>
          </div>
          {st && st.recent.length > 0 && (
            <ul className="mem-list hist-list">
              {st.recent.map((e) => (
                <li key={e.id}>
                  <span className="hist-open" style={{ cursor: "default" }}>
                    <span className="hist-title">{e.prompt || "（空）"}</span>
                    <span className="hist-time">
                      {e.ok ? "成功" : "失敗あり"} ・ ツール {e.tools} 回
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {msg && <p className="mem-note">{msg}</p>}
          <button type="button" className="hist-new" style={{ marginTop: 8, background: "transparent", color: "var(--text-dim)", border: "1px solid var(--border)" }} onClick={() => void clearAll()} disabled={!st || st.total === 0}>
            ぜんぶ消す
          </button>
          <p className="mem-note">合言葉やキーが混ざった会話は、自動で捨てます。Render の無料枠ではファイルが消えるので、ためたいときは DATABASE_URL（Neon）を設定してください。</p>
        </div>
      )}
    </div>
  );
}
