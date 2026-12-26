"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserPane } from "@/components/BrowserPane";
import { ChatPane } from "@/components/ChatPane";
import { KazuFace, type Expr } from "@/components/Character";
import { Desktop, useDesktop } from "@/components/Desktop";
import { FloatingFace, type WatcherMode } from "@/components/FloatingFace";
import { KazuMenu } from "@/components/KazuMenu";
import { ConnectionPanel } from "@/components/ConnectionPanel";
import { ChatHistory } from "@/components/ChatHistory";
import { MemoryPanel } from "@/components/MemoryPanel";
import { EditorPane } from "@/components/EditorPane";
import { TerminalPane } from "@/components/TerminalPane";
import { setToken, useKazu } from "@/lib/kazu";
import { applyPref, readPref, useResolvedTheme, watchSystemTheme, type ThemePref } from "@/lib/theme";
import type { WinState } from "@/lib/types";

const THEMES: { id: ThemePref; label: string }[] = [
  { id: "system", label: "システム" },
  { id: "light", label: "ライト" },
  { id: "dark", label: "ダーク" },
];

export default function Page() {
  const desk = useDesktop();
  const kazu = useKazu(desk);
  const theme = useResolvedTheme();
  const [pref, setPref] = useState<ThemePref>("system");

  useEffect(() => setPref(readPref()), []);

  // 作業中だけ顔を出す。書いている／実行している間は「見張り」、それ以外は「考え中」。終わったら一瞬よろこぶ
  const working = kazu.editJobs.length > 0 || kazu.termJobs.length > 0;
  const [justDone, setJustDone] = useState(false);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !kazu.busy) {
      setJustDone(true);
      const t = setTimeout(() => setJustDone(false), 1300);
      return () => clearTimeout(t);
    }
    wasBusy.current = kazu.busy;
  }, [kazu.busy]);
  useEffect(() => {
    if (kazu.busy) setJustDone(false);
  }, [kazu.busy]);
  const speaking = kazu.items.some((i) => i.type === "kazu" && i.streaming);
  const watcher: WatcherMode = speaking ? "talk" : kazu.busy ? (working ? "watch" : "think") : justDone ? "done" : "hidden";

  // 「システム」のときは OS の設定変更に追従する（設定は保存されたものを見るので、pref の読み込み前でも安全）
  useEffect(() => {
    if (pref !== "system") return;
    return watchSystemTheme();
  }, [pref]);

  const choose = (p: ThemePref) => {
    setPref(p);
    applyPref(p);
  };

  const askToken = () => {
    const t = window.prompt("サーバーのトークン（KAZU_TOKEN）を入力してください");
    if (t) {
      setToken(t.trim());
      window.location.reload();
    }
  };

  const renderBody = useCallback(
    (win: WinState) => {
      switch (win.kind) {
        case "editor": {
          const path = win.file ?? "";
          const jobs = kazu.editJobs.filter((j) => j.file === path);
          return (
            <EditorPane
              path={path}
              initial={jobs[0]?.before ?? kazu.files[path] ?? ""}
              jobs={jobs}
              theme={theme}
              onJobDone={kazu.finishEdit}
              onChange={(c) => kazu.updateFile(path, c)}
            />
          );
        }
        case "terminal":
          return <TerminalPane jobs={kazu.termJobs} busy={kazu.busy} onJobDone={kazu.finishTerm} />;
        case "browser":
          if (win.id === "page") {
            return <BrowserPane nonce={win.nonce ?? 1} html={kazu.page?.html ?? ""} label={kazu.page?.url} tap={false} />;
          }
          if (win.id.startsWith("pv:")) {
            return <BrowserPane nonce={win.nonce ?? 1} html={kazu.files[win.file ?? ""] ?? ""} label={win.file} tap={false} />;
          }
          return <BrowserPane nonce={win.nonce ?? 1} />;
      }
    },
    [desk.wins.length, kazu.editJobs, kazu.files, kazu.page, kazu.busy, kazu.termJobs, kazu.finishEdit, kazu.finishTerm, kazu.updateFile, theme],
  );

  const pill =
    kazu.conn === "ok"
      ? kazu.health?.mode === "ollama" && kazu.health.reachable === false
        ? { cls: "pill-warn", text: "モデルに繋がりません" }
        : { cls: "pill-ok", text: kazu.health?.mode === "mock" ? "モック" : (kazu.health?.model ?? "接続中") }
      : kazu.conn === "auth"
        ? { cls: "pill-warn", text: "トークンが必要" }
        : kazu.conn === "offline"
          ? { cls: "pill-ng", text: "サーバーに繋がりません" }
          : { cls: "pill-wait", text: "確認中…" };

  // 作業中はずっと険しい顔にならないよう、いろいろな表情を気まぐれに切り替える
  const [ambient, setAmbient] = useState<Expr>("normal");
  useEffect(() => {
    if (watcher !== "watch") return;
    const pool: Expr[] = ["normal", "happy", "focus", "normal", "happy", "surprised", "sleepy", "normal"];
    let last: Expr = "normal";
    const tick = () => {
      let next = last;
      while (next === last) next = pool[Math.floor(Math.random() * pool.length)];
      last = next;
      setAmbient(next);
    };
    tick();
    const id = window.setInterval(tick, 2600);
    return () => window.clearInterval(id);
  }, [watcher]);

  // 表情: 失敗や驚きがあればそれを優先。考え中＝回る点、作業中＝いろいろ、終わり＝喜び
  const expr: Expr =
    kazu.mood ?? (watcher === "think" ? "think" : watcher === "watch" ? ambient : watcher === "done" ? "happy" : "normal");

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <KazuFace size={22} />
          <span className="brand-name">kazu code</span>
        </div>
        <div className="topbar-right">
          <ChatHistory
            chats={kazu.chats}
            currentId={kazu.chatId}
            busy={kazu.busy}
            onNew={kazu.newChat}
            onOpen={kazu.openChat}
            onDelete={kazu.deleteChat}
          />
          <MemoryPanel busy={kazu.busy} enabled={kazu.conn === "ok"} />
          {kazu.conn === "auth" ? (
            <button type="button" className={`pill ${pill.cls}`} onClick={askToken}>
              <span className="pill-dot" />
              {pill.text}
            </button>
          ) : kazu.conn === "ok" ? (
            <ConnectionPanel cls={pill.cls} text={pill.text} onChanged={kazu.recheck} />
          ) : (
            <span className={`pill ${pill.cls}`} title={kazu.health?.workspace}>
              <span className="pill-dot" />
              {pill.text}
            </span>
          )}
          <div className="seg" role="group" aria-label="テーマ">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                className={pref === t.id ? "on" : ""}
                aria-pressed={pref === t.id}
                onClick={() => choose(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="stage">
        <ChatPane
          items={kazu.items}
          files={kazu.files}
          status={kazu.status}
          perf={kazu.perf}
          busy={kazu.busy}
          queued={kazu.queue.length}
          onSend={kazu.send}
          onOpenFile={kazu.openFile}
          onPreviewFile={kazu.previewFile}
        />
        <Desktop
          desk={desk}
          busy={kazu.busy}
          hidden={speaking}
          renderBody={renderBody}
          renderHeadExtra={(w) =>
            w.kind === "editor" && /\.html?$/i.test(w.file ?? "") ? (
              <button type="button" className="win-act" onClick={() => kazu.previewFile(w.file!)}>
                プレビュー
              </button>
            ) : null
          }
        />
      </main>
      <FloatingFace mode={watcher} wins={desk.wins} expr={expr} />
      <KazuMenu />
    </div>
  );
}
