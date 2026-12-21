"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BeforeMount, OnMount } from "@monaco-editor/react";
import { KazuHand } from "./Character";
import { DONE_MS, ERASE_MS, ERASE_STEP, WALK_MS, makeEditPlan } from "@/lib/diff";
import type { EditJob, HandState, HandTool } from "@/lib/types";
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
const HAND_W = 46;
const HAND_H = 38;
const HAND_GAP = 62; // 2本目の手との間隔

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
  others,
  busy,
  theme,
  onJobDone,
  onChange,
}: {
  path: string;
  initial: string;
  jobs: EditJob[];
  /** 自分以外に開いているウィンドウの数 */
  others: number;
  busy: boolean;
  theme: Resolved;
  onJobDone: (id: string) => void;
  onChange: (content: string) => void;
}) {
  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState<Phase>("hidden");
  const editorRef = useRef<EditorInstance | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);
  const animating = useRef(false);
  const handA = useRef<HTMLDivElement | null>(null);
  const handB = useRef<HTMLDivElement | null>(null);
  const doneIds = useRef(new Set<string>());
  const onJobDoneRef = useRef(onJobDone);
  onJobDoneRef.current = onJobDone;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const twoHands = others === 0;
  const working = jobs.length > 0;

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

  /** 手を行へ移す（行が画面外ならスクロールして見せる）。React の再描画を避けて直接動かす */
  const placeHands = useCallback((line: number, column = 1) => {
    const ed = editorRef.current;
    const monaco = monacoRef.current;
    if (!ed || !monaco) return;
    try {
      ed.revealLineInCenterIfOutsideViewport(line, monaco.editor.ScrollType.Immediate);
      const pos = ed.getScrolledVisiblePosition({ lineNumber: line, column });
      if (!pos) return;
      const top = pos.top - HAND_H + 6;
      const left = pos.left - 4;
      if (handA.current) {
        handA.current.style.top = `${top}px`;
        handA.current.style.left = `${left + 8}px`;
        handA.current.style.opacity = "1";
      }
      if (handB.current) {
        handB.current.style.top = `${top + 4}px`;
        handB.current.style.left = `${Math.max(2, left - HAND_GAP)}px`;
        handB.current.style.opacity = "1";
      }
    } catch {
      /* エディタが破棄された後 */
    }
  }, []);

  const runJob = useCallback(
    async (job: EditJob, cancelled: () => boolean) => {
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

        // 2. 消す（5 文字ずつ、消しゴム）
        if (plan.eraseTo > plan.eraseFrom) {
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
    [placeHands],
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

  // 仕事が無いときは、待機（…）か、非表示
  useEffect(() => {
    if (working) return;
    setPhase(busy ? "think" : "hidden");
    if (!busy) {
      if (handA.current) handA.current.style.opacity = "0";
      if (handB.current) handB.current.style.opacity = "0";
    } else {
      placeHands(1);
    }
  }, [working, busy, placeHands, ready]);

  const stateA: HandState = phase === "erase" && twoHands ? "think" : phase;
  const stateB: HandState = phase === "erase" ? "erase" : phase === "write" ? "think" : phase;
  const toolA: HandTool = twoHands ? "pencil" : phase === "erase" ? "eraser" : "pencil";

  return (
    <div className="editor-wrap">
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
      <div className="hand-layer">
        <div className="hand-pos" ref={handA} style={{ width: HAND_W, height: HAND_H }} data-phase={phase}>
          <KazuHand state={stateA} tool={toolA} bubble={phase === "think"} />
        </div>
        {twoHands && (
          <div className="hand-pos" ref={handB} style={{ width: HAND_W, height: HAND_H }} data-phase={phase}>
            <KazuHand state={stateB} tool="eraser" mirror />
          </div>
        )}
      </div>
    </div>
  );
}
