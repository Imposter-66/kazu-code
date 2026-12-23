const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** kazu が読んだ外部ページの文章を、見やすい閲覧用 HTML にする。すべてエスケープするので、ページ側のスクリプトは動かない */
export function readerHtml(url: string, title: string, text: string): string {
  const paras = text
    .split(/\n{2,}|\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 80)
    .map((l) => `<p>${esc(l)}</p>`)
    .join("");
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{margin:0;font:14px/1.7 system-ui,"Hiragino Sans","Noto Sans JP",sans-serif;color:#1f2937;background:#fff}
.bar{position:sticky;top:0;padding:8px 14px;background:#f3f4f6;border-bottom:1px solid #e5e7eb;font-size:12px;color:#6b7280;word-break:break-all}
main{padding:14px 18px 40px;max-width:760px}
h1{font-size:18px;margin:6px 0 12px}
p{margin:0 0 10px}
</style></head><body>
<div class="bar">kazu が読んだページ（文章だけ） · ${esc(url)}</div>
<main><h1>${esc(title || "(タイトルなし)")}</h1>${paras}</main></body></html>`;
}
