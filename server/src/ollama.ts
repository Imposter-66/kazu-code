// Ollama クライアント（ストリーミング）。有料APIは使わず、自前サーバーのモデルに繋ぐ。

import { modelName, ollamaUrl } from "./config.js";

/** 「考える過程」を出すタイプのモデル。速く、素直に答えさせるため think を切る */
const THINKERS = /^(qwen3|deepseek-r1|gpt-oss)|thinking/i;
const thinkOpt = () => (THINKERS.test(modelName()) ? { think: false } : {});
/** qwen3 の「考えない」合図（/no_think）。think: false が効かない古い Ollama でも、これで考える過程を省ける */
export const noThink = () => (THINKERS.test(modelName()) ? " /no_think" : "");
/** 使い終わってもモデルをメモリに置いておく時間（既定の5分だと、少し間が空くたびに読み込み直しになる） */
const KEEP_ALIVE = "60m";

export type Stats = { loadMs: number; promptTokens: number; promptMs: number; evalTokens: number; evalMs: number; thinkChars: number };
const ms = (ns: unknown) => (typeof ns === "number" ? ns / 1e6 : 0);
const statsOf = (j: Record<string, unknown>, thinkChars = 0): Stats => ({
  loadMs: ms(j.load_duration),
  promptTokens: typeof j.prompt_eval_count === "number" ? j.prompt_eval_count : 0,
  promptMs: ms(j.prompt_eval_duration),
  evalTokens: typeof j.eval_count === "number" ? j.eval_count : 0,
  evalMs: ms(j.eval_duration),
  thinkChars,
});

/** ストリームから <think>…</think> を取り除く。タグが chunk の境目で割れても大丈夫なように、末尾の「タグの途中かも」は持ち越す */
export class ThinkFilter {
  hiddenChars = 0; // 取り除いた「考える過程」の文字数（時間の内訳を見るため）
  private inThink = false;
  private carry = "";
  push(chunk: string): string {
    let s = this.carry + chunk;
    this.carry = "";
    let out = "";
    for (;;) {
      if (this.inThink) {
        const e = s.indexOf("</think>");
        if (e < 0) {
          this.carry = tailPrefix(s, "</think>");
          return out;
        }
        this.hiddenChars += e;
        s = s.slice(e + 8);
        this.inThink = false;
      } else {
        const b = s.indexOf("<think>");
        if (b < 0) {
          const keep = tailPrefix(s, "<think>");
          this.carry = keep;
          return out + s.slice(0, s.length - keep.length);
        }
        out += s.slice(0, b);
        s = s.slice(b + 7);
        this.inThink = true;
      }
    }
  }
  /** 最後に残った分（タグの途中で終わっていた文字）を出す */
  end(): string {
    const r = this.inThink ? "" : this.carry;
    this.carry = "";
    return r;
  }
}
function tailPrefix(s: string, tag: string): string {
  for (let n = Math.min(tag.length - 1, s.length); n > 0; n--) if (tag.startsWith(s.slice(s.length - n))) return s.slice(s.length - n);
  return "";
}

export type OllamaToolCall = { function: { name: string; arguments: Record<string, unknown> | string } };
export type OllamaMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: OllamaToolCall[];
  tool_name?: string;
};

/** 接続先のモデル一覧。繋がらなければ null（空の一覧と区別する） */
export async function listModels(url = ollamaUrl(), timeoutMs = 1500): Promise<string[] | null> {
  try {
    const res = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const json = (await res.json()) as { models?: { name: string }[] };
    if (!Array.isArray(json.models)) return null;
    return json.models.map((m) => m.name);
  } catch {
    return null;
  }
}

export async function chatStream(opts: {
  messages: OllamaMessage[];
  tools: readonly unknown[];
  signal?: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<{ content: string; toolCalls: OllamaToolCall[]; stats: Stats }> {
  const res = await fetch(`${ollamaUrl()}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: modelName(),
      messages: opts.messages,
      tools: opts.tools,
      stream: true,
      keep_alive: KEEP_ALIVE,
      ...thinkOpt(),
      options: { temperature: 0.2 },
    }),
    signal: opts.signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(`Ollama が応答しませんでした（${res.status}）。接続先とモデル名を確認してください（画面右上のラベルから変えられます）`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let content = "";
  const tf = new ThinkFilter();
  const toolCalls: OllamaToolCall[] = [];
  let thinkChars = 0;
  let final: Record<string, unknown> = {};
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const json = JSON.parse(line) as { message?: OllamaMessage & { thinking?: string }; error?: string; done?: boolean };
      if (json.error) throw new Error(json.error);
      if (json.done) final = json as Record<string, unknown>;
      const m = json.message;
      if (m?.thinking) thinkChars += m.thinking.length;
      if (m?.content) {
        const vis = tf.push(m.content);
        if (vis) {
          content += vis;
          opts.onDelta(vis);
        }
      }
      if (m?.tool_calls) toolCalls.push(...m.tool_calls);
    }
  }
  const rest = tf.end();
  if (rest) {
    content += rest;
    opts.onDelta(rest);
  }
  return { content, toolCalls, stats: statsOf(final, thinkChars + (tf.hiddenChars ?? 0)) };
}

/** 答えの形（JSON スキーマ）を決めて、1回で答えさせる。分類や「次の操作の選択」に使う。失敗したら null */
export async function chatJson(opts: {
  messages: OllamaMessage[];
  schema: object;
  signal?: AbortSignal;
  timeoutMs?: number;
  onStats?: (s: Stats) => void;
}): Promise<unknown | null> {
  try {
    const signals = [AbortSignal.timeout(opts.timeoutMs ?? 20_000), ...(opts.signal ? [opts.signal] : [])];
    const res = await fetch(`${ollamaUrl()}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: modelName(),
        messages: opts.messages,
        stream: false,
        keep_alive: KEEP_ALIVE,
        ...thinkOpt(),
        format: opts.schema,
        options: { temperature: 0 },
      }),
      signal: AbortSignal.any(signals),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { message?: { content?: string; thinking?: string } };
    opts.onStats?.(statsOf(json as Record<string, unknown>, json.message?.thinking?.length ?? 0));
    return JSON.parse((json.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim());
  } catch {
    return null;
  }
}

/** 文章の先頭と末尾の ``` （コードフェンス）を、流しながら取り除く */
export class FenceFilter {
  private started = false;
  private head = "";
  private held = "";
  push(t: string): string {
    if (!this.started) {
      this.head += t;
      if (this.head.length < 3 && "```".startsWith(this.head)) return "";
      if (this.head.startsWith("```")) {
        const nl = this.head.indexOf("\n");
        if (nl < 0) return "";
        this.started = true;
        t = this.head.slice(nl + 1);
      } else {
        this.started = true;
        t = this.head;
      }
    }
    this.held += t;
    let out = "";
    const nl = this.held.lastIndexOf("\n");
    if (nl >= 0) {
      out = this.held.slice(0, nl + 1);
      this.held = this.held.slice(nl + 1);
    }
    if (this.held && !this.held.startsWith("`")) {
      out += this.held;
      this.held = "";
    }
    return out;
  }
  end(): string {
    const rest = this.started ? this.held : this.head;
    this.held = "";
    return /^```\s*$/.test(rest) ? "" : rest;
  }
}
