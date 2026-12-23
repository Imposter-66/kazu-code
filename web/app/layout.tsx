import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "kazu code",
  description: "コードを直接書き換えるコーディングAI「kazu」",
  icons: { icon: "/kazu-face.png" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// 初期描画のちらつきを避けるため、描画前に data-theme を決める
const THEME_INIT = `(function(){try{var p=localStorage.getItem('kazu-theme');if(p!=='light'&&p!=='dark'&&p!=='system')p='system';var t=p==='system'?(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):p;var r=document.documentElement;r.setAttribute('data-theme',t);r.setAttribute('data-theme-pref',p);}catch(e){document.documentElement.setAttribute('data-theme','light');}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
