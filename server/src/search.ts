// キーワード検索（API キーなし）。DuckDuckGo → Bing → Wikipedia の順に試す。
// どれも「ページの HTML を読んで取り出す」方式なので、向こうの作りが変わると取れなくなることがある。

import { decodeBody, httpGet } from "./net.js";

export type SearchHit = { title: string; url: string; snippet: string };

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#x27": "'" };
const plain = (s: string) =>
  s
    .replace(/<[^>]*>/g, "")
    .replace(/&(#?\w+);/g, (m, k: string) => ENT[k] ?? (/^#\d+$/.test(k) ? String.fromCodePoint(Number(k.slice(1))) : m))
    .replace(/\s+/g, " ")
    .trim();

const okUrl = (u: string) => /^https?:\/\//i.test(u);

export function parseDuckDuckGo(html: string): SearchHit[] {
  const out: SearchHit[] = [];
  const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a[^>]*class="[^"]*result__a|$)/g;
  for (const m of html.matchAll(re)) {
    let href = m[1].replace(/&amp;/g, "&");
    if (href.startsWith("//")) href = `https:${href}`;
    try {
      const u = new URL(href);
      if (u.hostname.endsWith("duckduckgo.com") && u.pathname.startsWith("/l/")) href = u.searchParams.get("uddg") ?? "";
    } catch {
      continue;
    }
    if (!okUrl(href)) continue;
    const sn = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(m[3]);
    out.push({ title: plain(m[2]), url: href, snippet: sn ? plain(sn[1]) : "" });
  }
  return out;
}

function bingRealUrl(href: string): string {
  try {
    const u = new URL(href);
    if (u.hostname.endsWith("bing.com") && u.pathname.startsWith("/ck/")) {
      const v = u.searchParams.get("u") ?? "";
      if (v.startsWith("a1")) return Buffer.from(v.slice(2).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    }
  } catch {
    /* そのまま返す */
  }
  return href;
}

export function parseBing(html: string): SearchHit[] {
  const out: SearchHit[] = [];
  for (const block of html.split(/<li class="b_algo"/).slice(1)) {
    const a = /<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    if (!a) continue;
    const url = bingRealUrl(a[1].replace(/&amp;/g, "&"));
    if (!okUrl(url)) continue;
    const p = /<p[^>]*>([\s\S]*?)<\/p>/.exec(block);
    out.push({ title: plain(a[2]), url, snippet: p ? plain(p[1]) : "" });
  }
  return out;
}

const JA = /[\u3040-\u30ff\u3400-\u9fff]/;

async function wikipedia(q: string): Promise<SearchHit[]> {
  const lang = JA.test(q) ? "ja" : "en";
  const api = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=8&format=json`;
  const r = await httpGet(api, { maxBytes: 500_000, timeoutMs: 10_000, accept: "application/json" });
  if (r.status >= 400) return [];
  const j = JSON.parse(decodeBody(r.body, r.contentType)) as { query?: { search?: { title: string; snippet: string }[] } };
  return (j.query?.search ?? []).map((s) => ({
    title: `${s.title} - Wikipedia`,
    url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(s.title.replace(/ /g, "_"))}`,
    snippet: plain(s.snippet),
  }));
}

async function viaHtml(url: string): Promise<string> {
  const r = await httpGet(url, { maxBytes: 1_000_000, timeoutMs: 12_000, accept: "text/html" });
  if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
  return decodeBody(r.body, r.contentType);
}

export async function webSearch(query: string): Promise<{ hits: SearchHit[]; engine: string }> {
  const q = query.trim().slice(0, 200);
  const tries: [string, () => Promise<SearchHit[]>][] = [
    ["DuckDuckGo", async () => parseDuckDuckGo(await viaHtml(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=jp-jp`))],
    ["Bing", async () => parseBing(await viaHtml(`https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=ja&cc=jp`))],
    ["Wikipedia", () => wikipedia(q)],
  ];
  for (const [engine, f] of tries) {
    try {
      const hits = (await f()).slice(0, 8);
      if (hits.length) return { hits, engine };
    } catch {
      /* 次の検索先へ */
    }
  }
  return { hits: [], engine: "" };
}
