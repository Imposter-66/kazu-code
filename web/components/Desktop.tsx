"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { WinKind, WinState } from "@/lib/types";

export type OpenSpec = { id: string; kind: WinKind; title: string; auto: boolean; file?: string };

const DEFAULT_SIZE: Record<WinKind, { w: number; h: number }> = {
  editor: { w: 660, h: 440 },
  terminal: { w: 520, h: 250 },
  browser: { w: 560, h: 400 },
};

/** ステージ（チャット領域）の大きさと、入力欄（.dock）の上端。ウィンドウはそれより下に潜らせない */
function measure() {
  const stage = document.querySelector(".stage") as HTMLElement | null;
  const dock = document.querySelector(".dock") as HTMLElement | null;
  if (!stage) return { width: 1000, bottom: 600 };
  const s = stage.getBoundingClientRect();
  const bottom = dock ? dock.getBoundingClientRect().top - s.top : s.height;
  return { width: s.width, bottom };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export type DesktopApi = ReturnType<typeof useDesktop>;

export function useDesktop() {
  const [wins, setWins] = useState<WinState[]>([]);
  const winsRef = useRef<WinState[]>(wins);
  winsRef.current = wins;
  const zRef = useRef(10);

  const open = useCallback((spec: OpenSpec) => {
    const { width, bottom } = measure();
    setWins((prev) => {
      const existing = prev.find((w) => w.id === spec.id);
      if (existing) {
        // 手動で開かれたものは「自動で閉じる」対象から外す（kazu が開いたものだけ閉じる）
        return prev.map((w) =>
          w.id === spec.id
            ? { ...w, z: ++zRef.current, auto: w.auto && spec.auto, title: spec.title, nonce: spec.kind === "browser" ? (w.nonce ?? 0) + 1 : w.nonce }
            : w,
        );
      }
      const base = DEFAULT_SIZE[spec.kind];
      const w = Math.min(base.w, Math.max(240, width - 24));
      const h = Math.min(base.h, Math.max(160, bottom - 24));
      const wide = width > 980;
      let x = (width - w) / 2;
      let y = 14;
      if (spec.kind === "editor") x -= wide ? 150 : 0;
      if (spec.kind === "terminal") {
        x += wide ? 190 : 0;
        y = bottom - h - 14;
      }
      if (spec.kind === "browser") y = 28;
      const n = prev.length;
      x += (n % 3) * 14;
      y += spec.kind === "terminal" ? 0 : (n % 3) * 14;
      const win: WinState = {
        id: spec.id,
        kind: spec.kind,
        title: spec.title,
        x: clamp(x, 0, Math.max(0, width - w)),
        y: clamp(y, 0, Math.max(0, bottom - h)),
        w,
        h,
        z: ++zRef.current,
        auto: spec.auto,
        file: spec.file,
        nonce: spec.kind === "browser" ? 1 : undefined,
      };
      return [...prev, win];
    });
  }, []);

  const close = useCallback((id: string) => setWins((prev) => prev.filter((w) => w.id !== id)), []);

  /** kazu が自動で開いたものだけ閉じる */
  const closeAuto = useCallback((id: string) => {
    setWins((prev) => prev.filter((w) => !(w.id === id && w.auto)));
  }, []);

  const focus = useCallback((id: string) => {
    setWins((prev) => {
      const top = Math.max(...prev.map((w) => w.z));
      const me = prev.find((w) => w.id === id);
      if (!me || me.z === top) return prev;
      return prev.map((w) => (w.id === id ? { ...w, z: ++zRef.current } : w));
    });
  }, []);

  const move = useCallback((id: string, x: number, y: number) => {
    const { width, bottom } = measure();
    setWins((prev) =>
      prev.map((w) =>
        w.id === id
          ? { ...w, x: clamp(x, 0, Math.max(0, width - w.w)), y: clamp(y, 0, Math.max(0, bottom - w.h)) }
          : w,
      ),
    );
  }, []);

  // 画面サイズが変わったら、はみ出したウィンドウを戻す
  useEffect(() => {
    const onResize = () => {
      const { width, bottom } = measure();
      setWins((prev) =>
        prev.map((w) => {
          const nw = Math.min(w.w, Math.max(240, width - 24));
          const nh = Math.min(w.h, Math.max(160, bottom - 24));
          return {
            ...w,
            w: nw,
            h: nh,
            x: clamp(w.x, 0, Math.max(0, width - nw)),
            y: clamp(w.y, 0, Math.max(0, bottom - nh)),
          };
        }),
      );
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return useMemo(() => ({ wins, winsRef, open, close, closeAuto, focus, move }), [wins, open, close, closeAuto, focus, move]);
}

const ICON: Record<WinKind, string> = { editor: "</>", terminal: ">_", browser: "◎" };

function Win({
  win,
  busy,
  desk,
  headExtra,
  children,
}: {
  win: WinState;
  busy: boolean;
  desk: DesktopApi;
  headExtra?: ReactNode;
  children: ReactNode;
}) {
  const drag = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);

  return (
    <div
      className={`win win-${win.kind}`}
      style={{ left: win.x, top: win.y, width: win.w, height: win.h, zIndex: win.z }}
      onPointerDown={() => desk.focus(win.id)}
      role="dialog"
      aria-label={win.title}
    >
      <div
        className="win-head"
        onPointerDown={(e) => {
          // ✕ などのボタン上で始まった操作では capture しない（クリックが奪われて閉じられなくなる）
          if ((e.target as HTMLElement).closest("button")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { sx: e.clientX, sy: e.clientY, ox: win.x, oy: win.y };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          desk.move(win.id, d.ox + (e.clientX - d.sx), d.oy + (e.clientY - d.sy));
        }}
        onPointerUp={(e) => {
          drag.current = null;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <span className="win-icon">{ICON[win.kind]}</span>
        <span className="win-title">{win.title}</span>
        {headExtra}
        <button
          type="button"
          className="win-close"
          disabled={busy}
          aria-label="閉じる"
          title={busy ? "kazu が作業中は閉じられません" : "閉じる"}
          onClick={() => desk.close(win.id)}
        >
          ✕
        </button>
      </div>
      <div className="win-body">{children}</div>
    </div>
  );
}

export function Desktop({
  desk,
  busy,
  hidden = false,
  renderBody,
  renderHeadExtra,
}: {
  desk: DesktopApi;
  busy: boolean;
  /** kazu がチャットで話している間は一時的に隠す（閉じない。状態もアニメも保つ） */
  hidden?: boolean;
  renderBody: (win: WinState) => ReactNode;
  renderHeadExtra?: (win: WinState) => ReactNode;
}) {
  return (
    <div className="desktop" aria-live="polite" data-hidden={hidden}>
      {desk.wins.map((w) => (
        <Win key={w.id} win={w} busy={busy} desk={desk} headExtra={renderHeadExtra?.(w)}>
          {renderBody(w)}
        </Win>
      ))}
    </div>
  );
}
