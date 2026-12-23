"use client";

import { useEffect, useRef, useState } from "react";
import { authHeaders } from "@/lib/kazu";

type Info = { mock: boolean; net: boolean; source: "env" | "saved"; host: string; model: string; models: string[]; reachable: boolean };

/** 右上のラベル。押すと、モデルの接続先（Kaggle などの一時 URL）を画面から切り替えられる */
export function ConnectionPanel({ cls, text, onChanged }: { cls: string; text: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<Info | null>(null);
  const [url, setUrl] = useState("");
  const [model, setModel] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [work, setWork] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  async function call(method: "GET" | "PUT" | "DELETE", body?: object): Promise<boolean> {
    setWork(true);
    try {
      const r = await fetch("/api/connection", {
        method,
        headers: { ...(body ? { "content-type": "application/json" } : {}), ...authHeaders() },
        body: body ? JSON.stringify(body) : undefined,
      });
      const j = (await r.json()) as Info & { ok: boolean; error?: string };
      if (!r.ok || !j.ok) {
        setMsg({ ok: false, text: j.error ?? "変えられませんでした" });
        return false;
      }
      setInfo(j);
      setModel(j.model);
      onChanged();
      return true;
    } catch {
      setMsg({ ok: false, text: "サーバーに繋がりません" });
      return false;
    } finally {
      setWork(false);
    }
  }

  useEffect(() => {
    if (open) {
      setMsg(null);
      void call("GET");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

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

  async function connect() {
    const u = url.trim();
    if (!u) return;
    setMsg(null);
    // 本物のモデルを使う指定と、接続先の指定を、まとめて保存する
    if (await call("PUT", { url: u, mock: false })) {
      setUrl("");
      setMsg({ ok: true, text: "つなぎました。本物のモデルを使います" });
    }
  }

  async function pickModel(m: string) {
    setModel(m);
    setMsg(null);
    if (await call("PUT", { model: m })) setMsg({ ok: true, text: `モデルを ${m} にしました` });
  }

  return (
    <div className="mem" ref={box}>
      <button type="button" className={`pill ${cls}`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="pill-dot" />
        {text}
      </button>
      {open && (
        <div className="mem-pop" role="dialog" aria-label="モデルの接続">
          <div className="mem-head">モデルの接続</div>
          {info && (
            <p className="mem-note" style={{ marginTop: 0 }}>
              いま: {info.mock ? "モック（モデルなし）" : `${info.model}${info.reachable ? "" : "（繋がっていません）"}`}
              <br />
              接続先: {info.host || "なし"}（{info.source === "saved" ? "画面で設定" : "初期設定"}）
            </p>
          )}
          <form
            className="mem-add"
            onSubmit={(e) => {
              e.preventDefault();
              void connect();
            }}
          >
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="新しい URL（https://〜.trycloudflare.com）"
              aria-label="モデルの接続先 URL"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" disabled={!url.trim() || work}>
              {work ? "確認中…" : "つなぐ"}
            </button>
          </form>
          {info && info.models.length > 1 && (
            <label className="conn-row">
              モデル
              <select value={model} onChange={(e) => void pickModel(e.target.value)} disabled={work}>
                {info.models.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          )}
          <div className="conn-actions">
            <button type="button" disabled={work} onClick={() => void call("PUT", { mock: true }).then((ok) => ok && setMsg({ ok: true, text: "モックにしました" }))}>
              モックにする
            </button>
            <button type="button" disabled={work} onClick={() => void call("PUT", { mock: false }).then((ok) => ok && setMsg({ ok: true, text: "本物のモデルを使います" }))}>
              本物を使う
            </button>
            <button type="button" disabled={work} onClick={() => void call("DELETE").then((ok) => ok && setMsg({ ok: true, text: "初期設定に戻しました" }))}>
              初期設定に戻す
            </button>
          </div>
          {info && (
            <div className="conn-net">
              <label>
                <input
                  type="checkbox"
                  checked={info.net}
                  disabled={work}
                  onChange={(e) => {
                    const want = e.target.checked; // 非同期のあとで読むと、画面の状態に引きずられるので、先に取っておく
                    void call("PUT", { net: want }).then((ok) => ok && setMsg({ ok: true, text: want ? "ネットを使えるようにしました" : "ネットを止めました" }));
                  }}
                />
                ネットを使う（ページを読む・ファイルのダウンロード・パッケージのインストール）
              </label>
              <p className="mem-note" style={{ margin: "4px 0 0" }}>
                オンにすると、kazu が外のページを読み、npm のパッケージを入れられます。サーバーの内側のアドレスには繋がりません。
              </p>
            </div>
          )}
          {msg && <p className={msg.ok ? "mem-note" : "mem-err"}>{msg.text}</p>}
          <p className="mem-note">URL は知っている人なら誰でもモデルを使えます。人に見せないでください。</p>
        </div>
      )}
    </div>
  );
}
