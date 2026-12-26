"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopApi } from "@/components/Desktop";
import type { Expr } from "@/components/Character";
import { menu } from "./menu";
import { buildHistory } from "./history";
import { readerHtml, searchHtml, siteHtml } from "./reader";
import { currentChatId, deleteChat as removeChat, listChats, loadChat, newChatId, saveChat, setCurrentChat, type ChatMeta } from "./chats";
import { liveEnd, livePush, liveReset } from "./live";
import type { ChatItem, EditJob, Health, KazuEvent, TermJob } from "./types";

const TOKEN_KEY = "kazu-token";
const AUTO_CLOSE = { editor: 1400, terminal: 1600, browser: 5200, page: 9000 };

export const SUGGESTIONS = ["挨拶を日本語にして", "TODOアプリを作って", "2つ同時に動かして"];

const TOOL_LABEL: Record<string, string> = {
  list_dir: "フォルダを見る",
  read_file: "ファイルを読む",
  search_code: "コードを探す",
  write_file: "ファイルを書く",
  run_command: "コマンドを実行",
};

let seq = 0;
const uid = (p = "i") => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export function authHeaders(): Record<string, string> {
  try {
    const t = localStorage.getItem(TOKEN_KEY);
    return t ? { "x-kazu-token": t } : {};
  } catch {
    return {};
  }
}

export function setToken(t: string) {
  try {
    localStorage.setItem(TOKEN_KEY, t);
  } catch {}
}

function argText(name: string, args: Record<string, unknown>): string {
  const v = args.path ?? args.command ?? args.query ?? "";
  return typeof v === "string" && v ? ` ${v}` : name === "list_dir" ? " ." : "";
}

/** 「チャット / デスクトップ」の切り替え。kazu が自分で選んで移る（手が切り替えスイッチを押す） */
export type ViewApi = {
  toDesktop: () => Promise<void>;
  toChat: () => Promise<void>;
  /** ユーザーが自分でファイルを開いたとき（演出なしで切り替え） */
  showDesktop: () => void;
};

export function useKazu(desk: DesktopApi, view: ViewApi) {
  const [items, setItems] = useState<ChatItem[]>([]);
  const itemsRef = useRef<ChatItem[]>([]);
  itemsRef.current = items;
  const [status, setStatus] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [pending, setPending] = useState(0); // 画面側で動いている作業（アニメ・実行表示・ブラウザ）の数
  const [queue, setQueue] = useState<{ id: string; text: string }[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [conn, setConn] = useState<"checking" | "ok" | "offline" | "auth">("checking");
  const [files, setFiles] = useState<Record<string, string>>({});
  const [perf, setPerf] = useState(""); // 前回の時間の内訳
  const [page, setPage] = useState<{ url: string; html: string } | null>(null); // kazu が読んだ外部ページ
  const [editJobs, setEditJobs] = useState<EditJob[]>([]);
  const [termJobs, setTermJobs] = useState<TermJob[]>([]);
  const [mood, setMood] = useState<Expr | null>(null); // 失敗・ブロックのときだけ、表情が変わる
  const moodTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feel = useCallback((m: Expr) => {
    setMood(m);
    if (moodTimer.current) clearTimeout(moodTimer.current);
    moodTimer.current = setTimeout(() => setMood(null), 2800);
  }, []);

  const editJobsRef = useRef<EditJob[]>([]);
  editJobsRef.current = editJobs;
  const termJobsRef = useRef<TermJob[]>([]);
  termJobsRef.current = termJobs;
  const filesRef = useRef(files);
  filesRef.current = files;

  const chain = useRef<Promise<void>>(Promise.resolve()); // イベントは届いた順に、1つずつ処理する（メニューの間は待つ）
  const runNo = useRef(0); // 依頼ごとの番号（サーバーのツールIDは依頼ごとに重なりうる）
  const curKazu = useRef<string | null>(null);
  const toolMeta = useRef(new Map<string, { label: string; arg: string }>());
  const closeTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const browserTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const abortRef = useRef<AbortController | null>(null);
  const deskRef = useRef(desk);
  deskRef.current = desk;
  const viewRef = useRef(view);
  viewRef.current = view;

  const busy = streaming || pending > 0;

  // ---- チャット履歴（ブラウザに保存） ----
  const [chats, setChats] = useState<ChatMeta[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const chatIdRef = useRef<string | null>(null);
  chatIdRef.current = chatId;
  const restored = useRef(false);
  const busyRef = useRef(false);
  busyRef.current = busy;

  const resetScreen = useCallback(() => {
    editJobsRef.current = [];
    setEditJobs([]);
    termJobsRef.current = [];
    setTermJobs([]);
    setQueue([]);
    setPerf("");
    setPage(null);
    setStatus("");
    setPending(0);
    for (const w of [...deskRef.current.winsRef.current]) deskRef.current.close(w.id);
  }, []);

  // 起動したとき、前回のチャットの続きから
  useEffect(() => {
    const list = listChats();
    setChats(list);
    const cur = currentChatId();
    const body = cur ? loadChat(cur) : null;
    if (cur && body) {
      setItems(body.items);
      itemsRef.current = body.items;
      setFiles(body.files);
      filesRef.current = body.files;
      setChatId(cur);
    }
    restored.current = true;
  }, []);

  // 変わったら、少し待って保存する（書いている最中は保存しない）
  useEffect(() => {
    if (!restored.current || items.length === 0 || streaming) return;
    const t = setTimeout(() => {
      let id = chatIdRef.current;
      if (!id) {
        id = newChatId();
        chatIdRef.current = id;
        setChatId(id);
      }
      saveChat(id, itemsRef.current, filesRef.current);
      setChats(listChats());
    }, 600);
    return () => clearTimeout(t);
  }, [items, files, streaming]);

  const newChat = useCallback(() => {
    if (busyRef.current) return;
    setCurrentChat(null);
    setChatId(null);
    chatIdRef.current = null;
    setItems([]);
    itemsRef.current = [];
    setFiles({});
    filesRef.current = {};
    resetScreen();
  }, [resetScreen]);

  const openChat = useCallback(
    (id: string) => {
      if (busyRef.current || id === chatIdRef.current) return;
      const body = loadChat(id);
      if (!body) {
        removeChat(id);
        setChats(listChats());
        return;
      }
      resetScreen();
      setItems(body.items);
      itemsRef.current = body.items;
      setFiles(body.files);
      filesRef.current = body.files;
      setChatId(id);
      chatIdRef.current = id;
      setCurrentChat(id);
    },
    [resetScreen],
  );

  const deleteChat = useCallback(
    (id: string) => {
      if (id === chatIdRef.current) {
        if (busyRef.current) return;
        removeChat(id);
        newChat();
      } else removeChat(id);
      setChats(listChats());
    },
    [newChat],
  );

  // ---- 接続状態 ----
  const recheckRef = useRef<() => void>(() => {});
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const res = await fetch("/api/health", { headers: authHeaders(), cache: "no-store" });
        if (!alive) return;
        if (res.status === 401) return setConn("auth");
        if (!res.ok) return setConn("offline");
        setHealth((await res.json()) as Health);
        setConn("ok");
      } catch {
        if (alive) setConn("offline");
      }
    };
    recheckRef.current = () => void check();
    check();
    const t = setInterval(check, 8000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  // ---- ウィンドウの自動クローズ（kazu が開いたものだけ） ----
  const scheduleClose = useCallback((id: string, ms: number) => {
    const old = closeTimers.current.get(id);
    if (old) clearTimeout(old);
    closeTimers.current.set(
      id,
      setTimeout(() => {
        closeTimers.current.delete(id);
        deskRef.current.closeAuto(id);
      }, ms),
    );
  }, []);
  const cancelClose = useCallback((id: string) => {
    const old = closeTimers.current.get(id);
    if (old) clearTimeout(old);
    closeTimers.current.delete(id);
  }, []);

  const inc = () => setPending((n) => n + 1);
  const dec = () => setPending((n) => Math.max(0, n - 1));

  // ---- エディタ / ターミナルの完了通知 ----
  const finishEdit = useCallback(
    (id: string) => {
      const job = editJobsRef.current.find((j) => j.id === id);
      if (!job) return;
      const rest = editJobsRef.current.filter((j) => j.id !== id);
      editJobsRef.current = rest;
      setEditJobs(rest);
      dec();
      setItems((a) => [...a, { id: uid("f"), type: "file", path: job.file }]); // 1 ファイル書き終えるたびにカード
      if (!rest.some((j) => j.file === job.file)) scheduleClose(`ed:${job.file}`, AUTO_CLOSE.editor);
    },
    [scheduleClose],
  );

  const finishTerm = useCallback(
    (id: string) => {
      const rest = termJobsRef.current.filter((j) => j.id !== id);
      if (rest.length === termJobsRef.current.length) return;
      termJobsRef.current = rest;
      setTermJobs(rest);
      dec();
      if (rest.length === 0) scheduleClose("term", AUTO_CLOSE.terminal);
    },
    [scheduleClose],
  );

  // ---- SSE イベントの処理 ----
  const hasWin = (id: string) => deskRef.current.winsRef.current.some((w) => w.id === id);

  const handle = useCallback(
    async (ev: KazuEvent) => {
      const d = deskRef.current;
      switch (ev.type) {
        case "status":
          setStatus(ev.text);
          break;
        case "say": {
          if (!curKazu.current) {
            const id = uid("k");
            curKazu.current = id;
            await viewRef.current.toChat(); // 返事をするときは、チャットへ戻る
            setItems((a) => [...a, { id, type: "kazu", text: ev.delta, streaming: true }]);
          } else {
            const id = curKazu.current;
            setItems((a) => a.map((i) => (i.id === id && i.type === "kazu" ? { ...i, text: i.text + ev.delta } : i)));
          }
          break;
        }
        case "say_end": {
          const id = curKazu.current;
          curKazu.current = null;
          if (id) setItems((a) => a.map((i) => (i.id === id && i.type === "kazu" ? { ...i, streaming: false } : i)));
          break;
        }
        case "tool_start": {
          const label = TOOL_LABEL[ev.name] ?? ev.name;
          const arg = argText(ev.name, ev.args);
          const key = `${runNo.current}:${ev.id}`;
          toolMeta.current.set(key, { label, arg });
          setItems((a) => [...a, { id: `tool:${key}`, type: "system", text: `${label}${arg} …` }]);
          break;
        }
        case "tool_end": {
          if (!ev.ok) feel("troubled");
          const key = `${runNo.current}:${ev.id}`;
          const m = toolMeta.current.get(key);
          const text = `${m?.label ?? "ツール"}${m?.arg ?? ""} — ${ev.summary}`;
          setItems((a) =>
            a.map((i) => (i.id === `tool:${key}` ? { id: i.id, type: "system", text, tone: ev.ok ? "ok" : "error" } : i)),
          );
          break;
        }
        case "edit": {
          const job: EditJob = { id: uid("e"), file: ev.file, before: ev.before, after: ev.after };
          const next = [...editJobsRef.current, job];
          editJobsRef.current = next;
          setEditJobs(next);
          setFiles((f) => ({ ...f, [ev.file]: ev.after }));
          filesRef.current = { ...filesRef.current, [ev.file]: ev.after };
          inc();
          cancelClose(`ed:${ev.file}`);
          // アプリはメニューから開く（すでに開いていれば、そのまま使う）
          await viewRef.current.toDesktop(); // アプリは、デスクトップ側で開く
          if (!hasWin(`ed:${ev.file}`)) await menu.pick("editor");
          d.open({ id: `ed:${ev.file}`, kind: "editor", title: ev.file, auto: true, file: ev.file });
          break;
        }
        case "edit_begin": {
          // エディタを開いて、これから流れてくる文字を、そのまま書いていく
          const job: EditJob = { id: uid("e"), file: ev.file, before: ev.before, after: "", live: true };
          const next = [...editJobsRef.current, job];
          editJobsRef.current = next;
          setEditJobs(next);
          inc();
          cancelClose(`ed:${ev.file}`);
          await viewRef.current.toDesktop(); // アプリは、デスクトップ側で開く
          if (!hasWin(`ed:${ev.file}`)) await menu.pick("editor");
          d.open({ id: `ed:${ev.file}`, kind: "editor", title: ev.file, auto: true, file: ev.file });
          break;
        }
        case "edit_delta":
          break; // 文字は届いた時点で live に積んである（メニュー待ちで詰まらせないため）
        case "edit_end": {
          if (ev.ok) {
            setFiles((f) => ({ ...f, [ev.file]: ev.after }));
            filesRef.current = { ...filesRef.current, [ev.file]: ev.after };
          }
          break;
        }
        case "run": {
          if (!ev.ok && ev.output.includes("安全のため")) feel("surprised"); // 危険なコマンドを止めた
          const job: TermJob = { id: uid("r"), cmd: ev.cmd, ok: ev.ok, output: ev.output };
          const next = [...termJobsRef.current, job];
          termJobsRef.current = next;
          setTermJobs(next);
          inc();
          cancelClose("term");
          await viewRef.current.toDesktop(); // アプリは、デスクトップ側で開く
          if (!hasWin("term")) await menu.pick("terminal");
          d.open({ id: "term", kind: "terminal", title: "コマンドプロンプト", auto: true });
          break;
        }
        case "page":
        case "search": {
          // 外のページは、本物のブラウザと同じ見た目で。HTML でないもの・大きすぎるものは、文章だけの閲覧用
          const html =
            ev.type === "search"
              ? searchHtml(ev.query, ev.engine, ev.hits)
              : ev.html && ev.html.length < 1_200_000
                ? siteHtml(ev.url, ev.html)
                : readerHtml(ev.url, ev.title, ev.text);
          setPage({ url: ev.type === "search" ? `検索: ${ev.query}` : ev.url, html });
          await viewRef.current.toDesktop(); // アプリは、デスクトップ側で開く
          if (!hasWin("page")) await menu.pick("browser");
          d.open({ id: "page", kind: "browser", title: "ブラウザ", auto: true });
          if (browserTimer.current) clearTimeout(browserTimer.current);
          else inc();
          browserTimer.current = setTimeout(() => {
            browserTimer.current = null;
            deskRef.current.closeAuto("page");
            dec();
          }, AUTO_CLOSE.page);
          break;
        }
        case "saved": {
          setItems((a) => [...a, { id: uid("f"), type: "file", path: ev.file, remoteBytes: ev.bytes }]);
          break;
        }
        case "browser": {
          await viewRef.current.toDesktop(); // アプリは、デスクトップ側で開く
          if (!hasWin("browser")) await menu.pick("browser");
          d.open({ id: "browser", kind: "browser", title: "ブラウザ", auto: true });
          if (browserTimer.current) clearTimeout(browserTimer.current);
          else inc();
          browserTimer.current = setTimeout(() => {
            browserTimer.current = null;
            deskRef.current.closeAuto("browser");
            dec();
          }, AUTO_CLOSE.browser);
          break;
        }
        case "error":
          feel("troubled");
          setItems((a) => [...a, { id: uid("s"), type: "system", text: ev.message, tone: "error" }]);
          break;
        case "done":
          setPerf(ev.perf ?? "");
          break;
      }
    },
    [cancelClose, feel],
  );

  const start = useCallback(
    async (prompt: string, userId: string) => {
      runNo.current++;
      // この依頼より前の会話だけを、履歴として渡す（待たされている後ろの依頼は含めない）
      const at = itemsRef.current.findIndex((i) => i.id === userId);
      const history = buildHistory(at >= 0 ? itemsRef.current.slice(0, at) : itemsRef.current);
      setStreaming(true);
      setStatus("考えています…");
      const ac = new AbortController();
      abortRef.current = ac;
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json", ...authHeaders() },
          body: JSON.stringify({ prompt, history }),
          signal: ac.signal,
        });
        if (res.status === 401) throw new Error("トークンが違います。右上の接続表示からトークンを入れてください");
        if (!res.ok || !res.body) throw new Error(`サーバーが応答しませんでした（${res.status}）`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            for (const line of block.split("\n")) {
              if (!line.startsWith("data:")) continue; // ": ping"（ハートビート）は無視
              try {
                const ev = JSON.parse(line.slice(5).trim()) as KazuEvent;
                // ライブ書き込みの文字は、順番待ちの列を通さず、すぐエディタへ渡す
                if (ev.type === "edit_begin") liveReset(ev.file);
                else if (ev.type === "edit_delta") livePush(ev.file, ev.text);
                else if (ev.type === "edit_end") liveEnd(ev.file, ev.ok, ev.after);
                chain.current = chain.current.then(() => handle(ev)).catch(() => {});
              } catch {
                /* 壊れた行は読み飛ばす */
              }
            }
          }
        }
      } catch (e) {
        if (!ac.signal.aborted) {
          const msg = e instanceof Error ? e.message : String(e);
          setItems((a) => [
            ...a,
            { id: uid("s"), type: "system", tone: "error", text: `つながりませんでした: ${msg}（サーバーが動いているか確認してね）` },
          ]);
        }
      } finally {
        await chain.current; // 待たせていたイベント（メニュー経由の起動など）を全部処理してから終える
        const id = curKazu.current;
        curKazu.current = null;
        if (id) setItems((a) => a.map((i) => (i.id === id && i.type === "kazu" ? { ...i, streaming: false } : i)));
        setStreaming(false);
        setStatus("");
      }
    },
    [handle],
  );

  // 実行中に送られた依頼は、終わってから続けて処理する
  useEffect(() => {
    if (streaming || pending > 0 || queue.length === 0) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    start(next.text, next.id);
  }, [streaming, pending, queue, start]);

  const send = useCallback(
    (raw: string) => {
      const prompt = raw.trim();
      if (!prompt) return;
      const userId = uid("u");
      setItems((a) => [...a, { id: userId, type: "user", text: prompt }]);
      if (busy) {
        setQueue((q) => [...q, { id: userId, text: prompt }]);
        setItems((a) => [
          ...a,
          { id: uid("s"), type: "system", text: "いまの作業が終わったら、続けて取りかかります" },
        ]);
      } else {
        start(prompt, userId);
      }
    },
    [busy, start],
  );

  // ---- 成果物 ----
  const openFile = useCallback(
    (path: string) => {
      cancelClose(`ed:${path}`);
      viewRef.current.showDesktop();
      deskRef.current.open({ id: `ed:${path}`, kind: "editor", title: path, auto: false, file: path });
    },
    [cancelClose],
  );

  /** HTML のプレビューをブラウザの窓で開く（手動で開くので、自動では閉じない） */
  const previewFile = useCallback((path: string) => {
    viewRef.current.showDesktop();
    deskRef.current.open({ id: `pv:${path}`, kind: "browser", title: `プレビュー: ${path}`, auto: false, file: path });
  }, []);

  /** エディタでの編集 → カードの内容を更新し、400ms のデバウンスで sandbox へ保存 */
  const updateFile = useCallback((path: string, content: string) => {
    setFiles((f) => ({ ...f, [path]: content }));
    filesRef.current = { ...filesRef.current, [path]: content };
    const old = saveTimers.current.get(path);
    if (old) clearTimeout(old);
    saveTimers.current.set(
      path,
      setTimeout(async () => {
        saveTimers.current.delete(path);
        try {
          await fetch("/api/file", {
            method: "PUT",
            headers: { "content-type": "application/json", ...authHeaders() },
            body: JSON.stringify({ path, content: filesRef.current[path] ?? content }),
          });
        } catch {
          setItems((a) => [...a, { id: uid("s"), type: "system", tone: "error", text: `${path} を保存できませんでした` }]);
        }
      }, 400),
    );
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      closeTimers.current.forEach(clearTimeout);
      saveTimers.current.forEach(clearTimeout);
      if (browserTimer.current) clearTimeout(browserTimer.current);
    },
    [],
  );

  return {
    chats,
    chatId,
    newChat,
    openChat,
    deleteChat,
    items,
    status,
    busy,
    queue,
    health,
    perf,
    page,
    recheck: () => recheckRef.current(),
    mood,
    conn,
    files,
    editJobs,
    termJobs,
    send,
    openFile,
    previewFile,
    updateFile,
    finishEdit,
    finishTerm,
  };
}
