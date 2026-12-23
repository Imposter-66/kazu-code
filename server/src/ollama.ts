// Ollama クライアント（ストリーミング）。有料APIは使わず、自前サーバーのモデルに繋ぐ。

import { modelName, ollamaUrl } from "./config.js";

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
}): Promise<{ content: string; toolCalls: OllamaToolCall[] }> {
  const res = await fetch(`${ollamaUrl()}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: modelName(),
      messages: opts.messages,
      tools: opts.tools,
      stream: true,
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
  const toolCalls: OllamaToolCall[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const json = JSON.parse(line) as { message?: OllamaMessage; error?: string };
      if (json.error) throw new Error(json.error);
      const m = json.message;
      if (m?.content) {
        content += m.content;
        opts.onDelta(m.content);
      }
      if (m?.tool_calls) toolCalls.push(...m.tool_calls);
    }
  }
  return { content, toolCalls };
}

/** 答えの形（JSON スキーマ）を決めて、1回で答えさせる。分類や「次の操作の選択」に使う。失敗したら null */
export async function chatJson(opts: {
  messages: OllamaMessage[];
  schema: object;
  signal?: AbortSignal;
  timeoutMs?: number;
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
        format: opts.schema,
        options: { temperature: 0 },
      }),
      signal: AbortSignal.any(signals),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { message?: { content?: string } };
    return JSON.parse(json.message?.content ?? "");
  } catch {
    return null;
  }
}
