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

/**
 * ページを、本物のブラウザと同じように出す。HTML に <base> を足すだけなので、CSS・JS・画像は、
 * 見ている人のブラウザが元のサイトから直接読み込む（iframe は sandbox。kazu の画面やクッキーには触れない）。
 */
export function siteHtml(url: string, raw: string): string {
  let html = raw
    // 元のページの CSP が、読み込みを止めないように外す（iframe 自体が sandbox で守られている）
    .replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "");
  const head = `<base href="${esc(url)}"><meta name="referrer" content="no-referrer">`;
  if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, (m) => `${m}${head}`);
  else if (/<html[^>]*>/i.test(html)) html = html.replace(/<html[^>]*>/i, (m) => `${m}<head>${head}</head>`);
  else html = `<!doctype html><head>${head}<meta charset="utf-8"></head>${html}`;
  return html;
}

/** 検索結果ページ（検索サイトのような見た目）。リンクは新しいタブで開く */
export function searchHtml(query: string, engine: string, hits: { title: string; url: string; snippet: string }[]): string {
  const items = hits
    .map((h) => {
      let host = h.url;
      try {
        host = new URL(h.url).host;
      } catch {}
      return `<div class="r"><div class="u">${esc(host)}</div><a href="${esc(h.url)}" target="_blank" rel="noopener noreferrer">${esc(h.title)}</a><p>${esc(h.snippet)}</p></div>`;
    })
    .join("");
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{margin:0;font:14px/1.6 system-ui,"Hiragino Sans","Noto Sans JP",sans-serif;color:#202124;background:#fff}
.top{display:flex;align-items:center;gap:14px;padding:14px 20px;border-bottom:1px solid #ebebeb}
.logo{font-weight:700;color:#e8620a;font-size:18px}
.q{flex:1;max-width:560px;padding:9px 16px;border:1px solid #dfe1e5;border-radius:24px;box-shadow:0 1px 6px rgba(32,33,36,.12);font-size:14px}
main{padding:12px 20px 40px;max-width:680px}
.m{color:#70757a;font-size:12px;margin:6px 0 14px}
.r{margin:0 0 20px}.u{color:#4d5156;font-size:12px}
.r a{color:#1a0dab;font-size:18px;text-decoration:none}.r a:hover{text-decoration:underline}
.r p{margin:2px 0 0;color:#4d5156}
</style></head><body>
<div class="top"><span class="logo">kazu 検索</span><div class="q">${esc(query)}</div></div>
<main><div class="m">${hits.length} 件 · ${esc(engine)}</div>${items}</main></body></html>`;
}
