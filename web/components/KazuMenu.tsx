"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { MENU_ITEMS, menu } from "@/lib/menu";

/** kazu が選ぶメニュー。顔のそば（またはエディタの手のそば）に出て、選んだ項目が光り、押され、閉じる */
export function KazuMenu() {
  const v = useSyncExternalStore(menu.subscribe, menu.get, menu.get);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const cur = useRef<{ x: number; y: number } | null>(null);
  const open = v.phase !== "closed";

  useEffect(() => {
    if (!open) {
      cur.current = null;
      return;
    }
    let raf = 0;
    const tick = () => {
      const el = boxRef.current;
      if (el) {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        let t = v.anchor?.() ?? null;
        if (!t) {
          const face = document.querySelector(".watcher")?.getBoundingClientRect();
          t = face ? { x: face.right + 12, y: face.top - 8 } : { x: 24, y: 80 };
          if (face && t.x + w > window.innerWidth - 8) t = { x: face.left - w - 12, y: t.y }; // 右に収まらなければ左へ
        }
        const x = Math.min(window.innerWidth - w - 8, Math.max(8, t.x));
        const y = Math.min(window.innerHeight - h - 8, Math.max(56, t.y));
        if (!cur.current) cur.current = { x, y };
        cur.current.x += (x - cur.current.x) * 0.2;
        cur.current.y += (y - cur.current.y) * 0.2;
        el.style.transform = `translate(${cur.current.x}px, ${cur.current.y}px)`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [open, v.anchor]);

  return (
    <div ref={boxRef} className="kmenu" data-phase={v.phase} aria-hidden>
      <div className="kmenu-panel">
        {MENU_ITEMS.map((it, i) => (
          <div key={it.id}>
            {i > 0 && it.group !== MENU_ITEMS[i - 1].group && <div className="kmenu-sep" />}
            <div
              className={`kmenu-item ${v.chosen === it.id ? "chosen" : ""} ${v.chosen === it.id && v.phase === "press" ? "press" : ""}`}
              data-menu-item={it.id}
            >
              <span className="kmenu-ic">{it.icon}</span>
              {it.label}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
