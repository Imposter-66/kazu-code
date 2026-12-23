"use client";

import { useEffect, useState } from "react";

export type ThemePref = "system" | "light" | "dark";
export type Resolved = "light" | "dark";

export const THEME_KEY = "kazu-theme";

export function resolveTheme(pref: ThemePref): Resolved {
  if (pref === "system") {
    // 「ダークと言われたときだけダーク」。以前は「ライトと言われなければダーク」だったので、
    // ブラウザが no-preference（どちらでもない）を返す場面でダークになっていた
    return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return pref;
}

export function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {}
  return "system";
}

export function applyPref(pref: ThemePref) {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {}
  document.documentElement.setAttribute("data-theme", resolveTheme(pref));
  document.documentElement.setAttribute("data-theme-pref", pref);
}

/** いま画面に当たっているテーマ（light / dark）。切替に追従する。 */
export function useResolvedTheme(): Resolved {
  // 最初から画面に当たっているテーマを読む（ライトなのに一瞬ダークで始まらないように）
  const [t, setT] = useState<Resolved>(() =>
    typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark",
  );
  useEffect(() => {
    const read = () => setT(document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  return t;
}

/** 「システム」のとき、OS の設定が変わったら追従する。タブが裏にあった間の変更や、復帰（bfcache）にも合わせて取り直す */
export function watchSystemTheme(): () => void {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const sync = () => {
    if (readPref() === "system") applyPref("system");
  };
  mq.addEventListener("change", sync);
  window.addEventListener("pageshow", sync);
  window.addEventListener("focus", sync);
  document.addEventListener("visibilitychange", sync);
  return () => {
    mq.removeEventListener("change", sync);
    window.removeEventListener("pageshow", sync);
    window.removeEventListener("focus", sync);
    document.removeEventListener("visibilitychange", sync);
  };
}
