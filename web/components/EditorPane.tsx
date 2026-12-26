"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BeforeMount, OnMount } from "@monaco-editor/react";
import { hands } from "@/lib/hands";
import { menu } from "@/lib/menu";
import { DONE_MS, ERASE_MS, ERASE_STEP, WALK_MS, makeEditPlan } from "@/lib/diff";
import { liveOf, liveReset } from "@/lib/live";
import type { EditJob, HandState } from "@/lib/types";
import type { Resolved } from "@/lib/theme";

const Editor = dynamic(
  () =>
    import("@monaco-editor/react").then((m) => {
      m.loader.config({ paths: { vs: `${window.location.origin}/monaco/vs` } }); // CDN ではなく public/monaco から読む
      return m.default;
    }),
  {
    ssr: false,
    loading: () => <div className="editor-loading">エディタを開いています…</div>,
  },
);

type EditorInstance = Parameters<OnMount>[0];
type MonacoApi = Parameters<OnMount>[1];

const LINE_HEIGHT = 26;
const HAND_H = 25;

const LANG: Record<string, string> = {
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  ts: "typescript", tsx: "typescript", json: "json", html: "html", css: "css",
  md: "markdown", py: "python", sh: "shell", yml: "yaml", yaml: "yaml",
};
const langOf = (p: string) => LANG[p.split(".").pop()?.toLowerCase() ?? ""] ?? "plaintext";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Phase = HandState;

function defineThemes(monaco: MonacoApi) {
  const common = { inherit: true } as const;
  monaco.editor.defineTheme("kazu-dark", {
    ...common,
    base: "vs-dark",
    rules: [
      { token: "comment", foreground: "6b7a96", fontStyle: "italic" },
      { token: "keyword", foreground: "ff9a4d" },
      { token: "string", foreground: "9be3a8" },
      { token: "number", foreground: "ffd37a" },
    ],
    colors: {
      "editor.background": "#0b1220",
      "editor.foreground": "#e8eefc",
      "editorLineNumber.foreground": "#41506b",
      "editorLineNumber.activeForeground": "#fc741c",
      "editor.lineHighlightBackground": "#121c30",
      "editor.selectionBackground": "#fc741c33",
      "editorCursor.foreground": "#fc741c",
      "editorGutter.background": "#0b1220",
    },
  });
  monaco.editor.defineTheme("kazu-light", {
    ...common,
    base: "vs",
    rules: [
      { token: "comment", foreground: "8a96a8", fontStyle: "italic" },
      { token: "keyword", foreground: "c2540a" },
      { token: "string", foreground: "2a7d46" },
      { token: "number", foreground: "a06500" },
    ],
    colors: {
      "editor.background": "#ffffff",
      "editor.foreground": "#17202e",
      "editorLineNumber.foreground": "#b3bccb",
      "editorLineNumber.activeForeground": "#e8620a",
      "editor.lineHighlightBackground": "#f6f7f9",
      "editor.selectionBackground": "#e8620a2e",
      "editorCursor.foreground": "#e8620a",
      "editorGutter.background": "#ffffff",
    },
  });
}

export function EditorPane({
  path,
  initial,
  jobs,
  theme,
  onJobDone,
  onChange,
}: {
  path: string;
  initial: string;
  jobs: EditJob[];
  theme: Resolved;
  onJobDone: (id: string) => void;
  onChange: (content: string) => void;
}) {
  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState<Phase>("hidden");
  const editorRef = useRef<EditorInstance | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);
  const animating = useRef(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const cursor = useRef({ line: 1, column: 1 }); // 手が向かう位置（エディタ内の行・桁）
  const doneIds = useRef(new Set<string>());
  const onJobDoneRef = useRef(onJobDone);
  onJobDoneRef.current = onJobDone;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const working = jobs.length > 0;
  const claimId = `ed:${path}`;

  const beforeMount: BeforeMount = useCallback((monaco) => defineThemes(monaco), []);

  const onMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    setReady(true);
  }, []);

  // 画面テーマに追従
  useEffect(() => {
    monacoRef.current?.editor.setTheme(theme === "light" ? "kazu-light" : "kazu-dark");
  }, [theme, ready]);

  /** 手の左上の画面座標。ウィンドウが動かされても、毎フレーム呼ばれるのでついてくる */
  const getPos = useCallback(() => {
    const ed = editorRef.current;
    const wrap = wrapRef.current;
    if (!ed || !wrap) return null;
    try {
      const pos = ed.getScrolledVisiblePosition({ lineNumber: cursor.current.line, column: cursor.current.column });
      if (!pos) return null;
      const r = wrap.getBoundingClientRect();
      return { x: r.left + pos.left + 4, y: r.top + pos.top - HAND_H + 6 };
    } catch {
      return null; // エディタが破棄された後
    }
  }, []);

  /** ツールのメニューを出す位置（手のそば） */
  const menuAnchor = useCallback(() => {
    const p = getPos();
    return p ? { x: p.x + 40, y: p.y - 14 } : null;
  }, [getPos]);

  /** 手を行へ向かわせる（行が画面外ならスクロールして見せる） */
  const placeHands = useCallback((line: number, column = 1) => {
    const ed = editorRef.current;
    const monaco = monacoRef.current;
    if (!ed || !monaco) return;
    cursor.current = { line, column };
    try {
      ed.revealLineInCenterIfOutsideViewport(line, monaco.editor.ScrollType.Immediate);
    } catch {
      /* エディタが破棄された後 */
    }
  }, []);

  /** 生成されている最中の文字を、届いたそばから書く。書き終わりの合図で閉じる */
  const runLive = useCallback(
    async (job: EditJob, cancelled: () => boolean) => {
      const ed = editorRef.current;
      const monaco = monacoRef.current;
      const model = ed?.getModel();
      if (!ed || !monaco || !model) return false;
      animating.current = true;
      const s = liveOf(job.file);
      let wrote = "";
      try {
        ed.updateOptions({ readOnly: true });
        model.setEOL(monaco.editor.EndOfLineSequence.LF);
        model.setValue(job.before);
        setPhase("walk");
        placeHands(1);
        // 書き換えなら、まず消しゴムで消す（全部）。新しいファイルなら、そのまま鉛筆
        if (job.before.length > 0) {
          await menu.pick("eraser", { anchor: menuAnchor, cancelled });
          if (cancelled() || model.isDisposed()) return false;
          setPhase("erase");
          let n = model.getValueLength();
          while (n > 0) {
            if (cancelled() || model.isDisposed()) return false;
            const from = Math.max(0, n - ERASE_STEP * 4);
            const a = model.getPositionAt(from);
            const b = model.getPositionAt(n);
            model.applyEdits([{ range: new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column), text: "" }]);
            n = from;
            placeHands(a.lineNumber, a.column);
            await sleep(ERASE_MS);
            if (n < 4000 && s.queue.length === 0 && s.ended) break;
          }
          model.setValue("");
        }
        await menu.pick("pencil", { anchor: menuAnchor, cancelled });
        if (cancelled() || model.isDisposed()) return false;
        setPhase("write");
        for (;;) {
          if (cancelled() || model.isDisposed()) return false;
          const chunk = s.queue.shift();
          if (chunk === undefined) {
            if (s.ended) break;
            await new Promise<void>((r) => {
              s.wake = r;
              setTimeout(r, 400);
            });
            s.wake = null;
            continue;
          }
          // 一度にまとめて届いても、少しずつ打つ（届くのが遅いときは、そのまま）
          const step = s.queue.length > 20 ? 12 : s.queue.length > 5 ? 4 : 2;
          for (let i = 0; i < chunk.length; i += step) {
            if (cancelled() || model.isDisposed()) return false;
            const piece = chunk.slice(i, i + step);
            const end = model.getPositionAt(model.getValueLength());
            model.applyEdits([{ range: new monaco.Range(end.lineNumber, end.column, end.lineNumber, end.column), text: piece }]);
            wrote += piece;
            const q = model.getPositionAt(model.getValueLength());
            placeHands(q.lineNumber, q.column);
            await sleep(s.queue.length > 5 ? 4 : 14);
          }
        }
        model.setValue(s.ok ? s.after || wrote : job.before); // 書けなかったときは元に戻す
        setPhase("done");
        await sleep(DONE_MS);
        return !cancelled();
      } catch {
        return false;
      } finally {
        animating.current = false;
        try {
          if (!model.isDisposed()) ed.updateOptions({ readOnly: false });
        } catch {
          /* disposed */
        }
      }
    },
    [placeHands, menuAnchor],
  );

  const runJob = useCallback(
    async (job: EditJob, cancelled: () => boolean) => {
      if (job.live) {
        const ok = await runLive(job, cancelled);
        if (ok) liveReset(job.file);
        return ok;
      }
      const ed = editorRef.current;
      const monaco = monacoRef.current;
      const model = ed?.getModel();
      if (!ed || !monaco || !model) return false;
      animating.current = true;
      try {
        ed.updateOptions({ readOnly: true });
        const plan = makeEditPlan(job.before, job.after);
        model.setValue(job.before); // 途中で打ち切られても最初からやり直せる
        model.setEOL(monaco.editor.EndOfLineSequence.LF);
        if (plan.noop) {
          model.setValue(job.after);
          return !cancelled();
        }

        // 1. 対象行の 1 つ上へ歩く
        setPhase("walk");
        placeHands(Math.max(1, plan.startLine - 1));
        await sleep(WALK_MS);
        if (cancelled()) return false;

        // 2. 消す（5 文字ずつ、消しゴム）。持ち替えは、メニューから kazu が選ぶ
        if (plan.eraseTo > plan.eraseFrom) {
          await menu.pick("eraser", { anchor: menuAnchor, cancelled });
          if (cancelled() || model.isDisposed()) return false;
          setPhase("erase");
          let end = plan.eraseTo;
          while (end > plan.eraseFrom) {
            if (cancelled() || model.isDisposed()) return false;
            const from = Math.max(plan.eraseFrom, end - ERASE_STEP);
            const a = model.getPositionAt(from);
            const b = model.getPositionAt(end);
            model.applyEdits([{ range: new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column), text: "" }]);
            end = from;
            placeHands(a.lineNumber, a.column);
            await sleep(ERASE_MS);
          }
          setPhase("walk"); // 消し終わり。鉛筆に持ち替える
          await menu.pick("pencil", { anchor: menuAnchor, cancelled });
          if (cancelled() || model.isDisposed()) return false;
        }

        // 3. 書く（1 文字ずつ、鉛筆）
        setPhase("write");
        for (let i = 0; i < plan.insert.length; i++) {
          if (cancelled() || model.isDisposed()) return false;
          const p = model.getPositionAt(plan.eraseFrom + i);
          model.applyEdits([{ range: new monaco.Range(p.lineNumber, p.column, p.lineNumber, p.column), text: plan.insert[i] }]);
          const q = model.getPositionAt(plan.eraseFrom + i + 1);
          placeHands(q.lineNumber, q.column);
          await sleep(plan.charDelays[i] ?? 20);
        }
        if (model.getValue() !== job.after) model.setValue(job.after);

        // 4. 終わり
        setPhase("done");
        await sleep(DONE_MS);
        return !cancelled();
      } catch {
        // 書き込み中にウィンドウが閉じられてモデルが破棄された、など。後始末だけして終わる
        return false;
      } finally {
        animating.current = false;
        try {
          if (!model.isDisposed()) ed.updateOptions({ readOnly: false });
        } catch {
          /* disposed */
        }
      }
    },
    [placeHands, menuAnchor, runLive],
  );

  // 先頭の仕事を実行する。StrictMode で effect が 2 回走っても、打ち切られたら最初からやり直す
  const headId = jobs[0]?.id;
  useEffect(() => {
    if (!ready || !headId) return;
    const job = jobs.find((j) => j.id === headId);
    if (!job || doneIds.current.has(job.id)) return;
    let cancelled = false;
    (async () => {
      const ok = await runJob(job, () => cancelled);
      if (!ok || cancelled) return;
      doneIds.current.add(job.id);
      onJobDoneRef.current(job.id);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, headId, runJob]);

  // 書き込みの間だけ、手を1本借りる。1本で鉛筆と消しゴムを持ち替える。終わったら顔へ返す
  useEffect(() => {
    if (!working) {
      setPhase("hidden");
      hands.release(claimId);
      return;
    }
    const state: HandState = phase === "hidden" || phase === "think" ? "walk" : phase;
    hands.claim({ id: claimId, state, tool: phase === "erase" ? "eraser" : phase === "write" ? "pencil" : "none", getPos });
  }, [working, phase, claimId, getPos]);
  useEffect(() => () => hands.release(claimId), [claimId]);

  return (
    <div className="editor-wrap" ref={wrapRef}>
      <Editor
        height="100%"
        language={langOf(path)}
        defaultValue={initial}
        theme={theme === "light" ? "kazu-light" : "kazu-dark"}
        beforeMount={beforeMount}
        onMount={onMount}
        onChange={(v) => {
          if (animating.current) return;
          onChangeRef.current(v ?? "");
        }}
        options={{
          lineNumbers: "on",
          minimap: { enabled: false },
          lineHeight: LINE_HEIGHT,
          padding: { top: 76, bottom: 16 }, // 手の置き場
          fontSize: 14,
          fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, "Noto Sans Mono CJK JP", monospace',
          scrollBeyondLastLine: false,
          automaticLayout: true,
          renderLineHighlight: "line",
          smoothScrolling: false,
          scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
          readOnly: working,
          tabSize: 2,
        }}
      />
    </div>
  );
}
