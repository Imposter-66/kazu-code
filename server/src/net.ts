// 外のネットを読むための部品。サーバーの内側（自分自身、社内、クラウドのメタデータなど）には繋がせない。
// 接続する瞬間に、名前解決の結果を検査する（検査したあとで別のアドレスに差し替えられる攻撃を防ぐため）。

import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";

/** 外のネットのアドレスか。ループバック・社内・リンクローカル・メタデータなどは false */
export function isPublicIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false; // リンクローカル（クラウドのメタデータもここ）
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (ip.startsWith("192.0.0.") || ip.startsWith("192.0.2.")) return false;
    return true;
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l === "::" || l === "::1") return false;
    const mapped = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicIp(mapped[1]);
    if (l.startsWith("::ffff:")) return false; // 16進で書かれた IPv4 マップは、安全側で拒否
    if (/^f[cd]/.test(l) || /^fe[89ab]/.test(l) || l.startsWith("ff")) return false;
    return true;
  }
  return false;
}

type LookupCb = (err: NodeJS.ErrnoException | null, address?: string | dns.LookupAddress[], family?: number) => void;

/** 接続のための名前解決。内側のアドレスが1つでも混じっていたら断る */
export function safeLookup(hostname: string, options: dns.LookupOptions | LookupCb, cb?: LookupCb) {
  const done = (typeof options === "function" ? options : cb) as LookupCb;
  const wantAll = typeof options === "object" && options?.all === true;
  dns.lookup(hostname, { all: true }, (err, addrs) => {
    if (err) return done(err);
    if (!addrs.length || addrs.some((a) => !isPublicIp(a.address))) {
      return done(Object.assign(new Error("内側のアドレスには接続できません"), { code: "EKAZU_PRIVATE" }) as NodeJS.ErrnoException);
    }
    if (wantAll) return done(null, addrs);
    done(null, addrs[0].address, addrs[0].family);
  });
}

export type GetResult = { status: number; url: string; contentType: string; body: Buffer; truncated: boolean };

/** URL を読む。http/https の 80・443 番だけ。リダイレクトは最大4回まで、毎回検査する */
export async function httpGet(
  rawUrl: string,
  opts: { maxBytes: number; timeoutMs: number; accept?: string },
  lookup: typeof safeLookup = safeLookup,
  allowAnyPort = false,
): Promise<GetResult> {
  let url = rawUrl;
  const deadline = Date.now() + opts.timeoutMs;
  for (let hop = 0; hop <= 4; hop++) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new Error("URL の形が正しくありません");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("http か https の URL だけ読めます");
    if (u.username || u.password) throw new Error("ユーザー名やパスワードを含む URL は読めません");
    // アドレスが直接書かれた URL は、名前解決を通らないので、ここで検査する（127.0.0.1、169.254.169.254、[::1] など。数字だけの書き方は URL が正規化してくれる）
    const literal = u.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(literal) && !isPublicIp(literal) && lookup === safeLookup) throw new Error("内側のアドレスには接続できません");
    if (!allowAnyPort && u.port && u.port !== "80" && u.port !== "443") throw new Error("80番と443番のポート以外は読めません");
    const left = deadline - Date.now();
    if (left <= 0) throw new Error("時間切れでした");
    const res = await new Promise<GetResult & { location?: string }>((resolve, reject) => {
      const mod = u.protocol === "https:" ? https : http;
      const req = mod.request(
        u,
        {
          method: "GET",
          lookup: lookup as never,
          headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 kazu-code/0.1", "accept-language": "ja,en;q=0.8", accept: opts.accept ?? "*/*", "accept-encoding": "identity" },
          timeout: left,
        },
        (r) => {
          const status = r.statusCode ?? 0;
          if (status >= 300 && status < 400 && r.headers.location) {
            r.resume();
            return resolve({ status, url, contentType: "", body: Buffer.alloc(0), truncated: false, location: String(r.headers.location) });
          }
          const chunks: Buffer[] = [];
          let size = 0;
          let truncated = false;
          r.on("data", (c: Buffer) => {
            size += c.length;
            if (size > opts.maxBytes) {
              truncated = true;
              chunks.push(c.subarray(0, c.length - (size - opts.maxBytes)));
              r.destroy();
            } else chunks.push(c);
          });
          const end = () => resolve({ status, url, contentType: String(r.headers["content-type"] ?? ""), body: Buffer.concat(chunks), truncated });
          r.on("end", end);
          r.on("close", end);
          r.on("error", (e) => (truncated ? end() : reject(e)));
        },
      );
      req.on("timeout", () => req.destroy(new Error("時間切れでした")));
      req.on("error", (e) => reject(e));
      req.end();
    });
    if (res.location) {
      url = new URL(res.location, url).toString();
      continue;
    }
    return res;
  }
  throw new Error("転送が多すぎます");
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…" };

/** HTML から、読める文章だけを取り出す */
export function htmlToText(html: string): { title: string; text: string } {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const text = html
    .replace(/<(script|style|noscript|svg|template|head|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|pre|blockquote|ul|ol|table|header|footer|nav)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " ";
      }
      return ENT[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t\f\v\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title: title.replace(/&amp;/g, "&"), text };
}

/** 本文のバイト列を、文字コードに合わせて文字列にする（日本語サイトの Shift_JIS / EUC-JP に対応） */
export function decodeBody(body: Buffer, contentType: string): string {
  const cs = (contentType.match(/charset=([\w-]+)/i)?.[1] ?? body.subarray(0, 2048).toString("latin1").match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? "utf-8").toLowerCase();
  try {
    return new TextDecoder(cs).decode(body);
  } catch {
    return body.toString("utf8");
  }
}
