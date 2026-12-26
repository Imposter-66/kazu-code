"use client";

import { useMemo, useRef, useState } from "react";
import { authHeaders } from "@/lib/kazu";

export function countLines(content: string): number {
  if (content.length === 0) return 0;
  const n = content.split("\n").length;
  return content.endsWith("\n") ? n - 1 : n;
}

export function byteLength(content: string): number {
  return new TextEncoder().encode(content).length;
}

const EXT_COLOR: Record<string, string> = {
  js: "#f7c948", ts: "#4aa3ff", tsx: "#4aa3ff", json: "#9be3a8", html: "#ff7a18", css: "#b48cff", md: "#9aa7bd",
};

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // クリップボード API が使えない環境（http など）では execCommand にフォールバック
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export function FileCard({
  path,
  content,
  onOpen,
  onPreview,
  remoteBytes,
}: {
  path: string;
  content: string;
  /** ダウンロードして保存したファイル（バイト数）。中身は画面に持たず、押したときにサーバーから取る */
  remoteBytes?: number;
  onOpen: (path: string) => void;
  onPreview?: (path: string) => void;
}) {
  const name = path.split("/").pop() ?? path;
  const ext = (name.includes(".") ? name.split(".").pop() : "txt")!.toLowerCase();
  const lines = useMemo(() => countLines(content), [content]);
  const bytes = useMemo(() => byteLength(content), [content]);
  const [copied, setCopied] = useState<"idle" | "ok" | "ng">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flash = (v: "ok" | "ng") => {
    setCopied(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied("idle"), 1600);
  };

  const [dlErr, setDlErr] = useState(false);
  const downloadRemote = async () => {
    setDlErr(false);
    try {
      const r = await fetch(`/api/raw?path=${encodeURIComponent(path)}`, { headers: authHeaders() });
      if (!r.ok) throw new Error(String(r.status));
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setDlErr(true);
    }
  };

  const download = () => {
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="file-card" data-path={path}>
      <span className="file-badge" style={{ background: EXT_COLOR[ext] ?? "var(--accent)" }}>
        {ext.slice(0, 4).toUpperCase()}
      </span>
      <div className="file-info">
        <div className="file-name">{name}</div>
        <div className="file-meta">
          {remoteBytes !== undefined ? (
            <>
              {path} ・ ダウンロード済み ・ {remoteBytes < 1024 ? `${remoteBytes}バイト` : `${Math.max(1, Math.round(remoteBytes / 1024))} KB`}
              {dlErr && " ・ 取り出せませんでした"}
            </>
          ) : (
            <>
              {path} ・ <span data-testid="lines">{lines}</span>行 ・ <span data-testid="bytes">{bytes}</span>バイト
            </>
          )}
        </div>
      </div>
      <div className="file-actions">
        {remoteBytes !== undefined ? (
          <button type="button" onClick={downloadRemote}>ダウンロード</button>
        ) : (
          <>
        <button type="button" onClick={() => onOpen(path)}>コード</button>
        {onPreview && /\.html?$/i.test(path) && (
          <button type="button" onClick={() => onPreview(path)}>プレビュー</button>
        )}
        <button
          type="button"
          onClick={async () => flash((await copyText(content)) ? "ok" : "ng")}
        >
          {copied === "ok" ? "コピーしました" : copied === "ng" ? "コピーできません" : "コピー"}
        </button>
        <button type="button" onClick={download}>ダウンロード</button>
          </>
        )}
      </div>
    </div>
  );
}
