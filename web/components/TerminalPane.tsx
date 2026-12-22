"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { hands } from "@/lib/hands";
import type { HandState, TermJob } from "@/lib/types";

type Line = { key: string; kind: "cmd" | "out" | "err"; text: string };

const TYPE_MS = 55;
const RUNNING_MS = 700;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function TerminalPane({
  jobs,
  busy,
  onJobDone,
}: {
  jobs: TermJob[];
  busy: boolean;
  onJobDone: (id: string) => void;
}) {
  const [lines, setLines] = useState<Line[]>([]);
  const [typing, setTyping] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [hand, setHand] = useState<HandState>("hidden");
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const doneIds = useRef(new Set<string>());
  const onDoneRef = useRef(onJobDone);
  onDoneRef.current = onJobDone;

  const head = jobs[0];

  // StrictMode で effect が 2 回走っても、打ち切られたら最初から打ち直す
  useEffect(() => {
    if (!head || doneIds.current.has(head.id)) return;
    let cancelled = false;
    (async () => {
      setRunning(false);
      setTyping("");
      setHand("write"); // キーを叩く
      for (let i = 1; i <= head.cmd.length; i++) {
        if (cancelled) return;
        setTyping(head.cmd.slice(0, i));
        await sleep(TYPE_MS);
      }
      if (cancelled) return;
      setHand("think");
      setRunning(true); // 実行中はプロンプトを出さない
      await sleep(RUNNING_MS);
      if (cancelled) return;
      setLines((prev) => {
        if (prev.some((l) => l.key === `${head.id}:cmd`)) return prev;
        const out: Line[] = [{ key: `${head.id}:cmd`, kind: "cmd", text: head.cmd }];
        head.output.split("\n").forEach((t, i) => out.push({ key: `${head.id}:o${i}`, kind: head.ok ? "out" : "err", text: t }));
        return [...prev, ...out];
      });
      setTyping(null);
      setRunning(false);
      setHand("done");
      doneIds.current.add(head.id);
      onDoneRef.current(head.id); // 出力が出た → 1.6 秒後に閉じる（親が管理）
    })();
    return () => {
      cancelled = true;
    };
  }, [head?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!head) setHand("hidden");
  }, [head]);

  // 実行の間だけ、手を1本借りる（キーを叩く → 結果を待つ → 終わり）。返すと顔のところへ戻る
  const getPos = useCallback(() => {
    const el = bodyRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.right - 46, y: r.bottom - 36 };
  }, []);
  useEffect(() => {
    if (!head || hand === "hidden") hands.release("term");
    else hands.claim({ id: "term", state: hand, tool: "pencil", getPos });
  }, [head, hand, getPos]);
  useEffect(() => () => hands.release("term"), []);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight });
  }, [lines, typing, running]);

  const idle = typing === null && !running;

  return (
    <div className="term" ref={bodyRef}>
      {lines.map((l) => (
        <div key={l.key} className={`term-line term-${l.kind}`}>
          {l.kind === "cmd" ? <span className="term-prompt">$ </span> : null}
          {l.text || "\u00a0"}
        </div>
      ))}
      {typing !== null && (
        <div className="term-line">
          <span className="term-prompt">$ </span>
          {typing}
          {!running && <span className="term-caret" />}
        </div>
      )}
      {running && <div className="term-line term-dim">実行中…</div>}
      {idle && (
        <div className="term-line">
          <span className="term-prompt">$ </span>
          <span className="term-caret" />
        </div>
      )}
    </div>
  );
}
