// SSE で流すイベントの型と、サーバー側の小さな共通部品

export type KazuEvent =
  | { type: "status"; text: string }
  | { type: "say"; delta: string }
  | { type: "say_end" }
  | { type: "tool_start"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_end"; id: string; ok: boolean; summary: string }
  | { type: "edit"; file: string; before: string; after: string }
  | { type: "edit_begin"; file: string; before: string } // 生成しながらエディタへ書く（ライブ書き込み）
  | { type: "edit_delta"; file: string; text: string }
  | { type: "edit_end"; file: string; ok: boolean; after: string }
  | { type: "run"; cmd: string; ok: boolean; output: string }
  | { type: "browser"; url: string }
  | { type: "page"; url: string; title: string; text: string; html?: string }
  | { type: "search"; query: string; engine: string; hits: { title: string; url: string; snippet: string }[] }
  | { type: "saved"; file: string; bytes: number }
  | { type: "error"; message: string }
  | { type: "done"; steps: number; perf?: string };

export type Emit = (ev: KazuEvent) => void;

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener("abort", done);
      clearTimeout(t);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * 画面側の書き込みアニメ（web/lib/diff.ts）にかかる時間のおおよその見積もり。
 * サーバーが次の手順へ進むペースを、画面の動きに合わせるために使う。
 */
export function estimateEditMs(before: string, after: string): number {
  const b = before.split("\n");
  const a = after.split("\n");
  let p = 0;
  while (p < b.length && p < a.length && b[p] === a[p]) p++;
  let s = 0;
  while (s < b.length - p && s < a.length - p && b[b.length - 1 - s] === a[a.length - 1 - s]) s++;
  const bMid = b.slice(p, b.length - s);
  const aMid = a.slice(p, a.length - s);
  if (bMid.length === 0 && aMid.length === 0) return 0;
  const eraseChars = bMid.join("\n").length;
  const lineMs = clamp(14000 / Math.max(1, aMid.length), 220, 800);
  let write = 0;
  for (const line of aMid) write += (line.length + 1) * clamp(lineMs / Math.max(1, line.length), 10, 50);
  // 画面側では、アプリを開くとき・ツールを持ち替えるとき（消す前と消した後）にメニューを選ぶ（1回およそ 1.3 秒）
  const MENU = 1330;
  return MENU + 420 + (eraseChars > 0 ? 2 * MENU : 0) + Math.ceil(eraseChars / 5) * 24 + write + 700;
}
