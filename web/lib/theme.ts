"use client";

import { useEffect, useState } from "react";

export type ThemePref = "system" | "light" | "dark";
export type Resolved = "light" | "dark";

export const THEME_KEY = "kazu-theme";

export function resolveTheme(pref: ThemePref): Resolved {
  if (pref === "system") {
    return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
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
  const [t, setT] = useState<Resolved>("dark");
  useEffect(() => {
    const read = () => setT(document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  return t;
}
