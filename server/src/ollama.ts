// Ollama クライアント（ストリーミング）。有料APIは使わず、自前サーバーのモデルに繋ぐ。

export const OLLAMA_URL = (process.env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/$/, "");
export const MODEL = process.env.KAZU_MODEL ?? "qwen2.5-coder:7b";

export type OllamaToolCall = { function: { name: string; arguments: Record<string, unknown> | string } };
export type OllamaMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: OllamaToolCall[];
  tool_name?: string;
};

export async function listModels(): Promise<string[]> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return [];
    const json = (await res.json()) as { models?: { name: string }[] };
    return (json.models ?? []).map((m) => m.name);
  } catch {
    return [];
  }
}

export async function chatStream(opts: {
  messages: OllamaMessage[];
  tools: readonly unknown[];
  signal?: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<{ content: string; toolCalls: OllamaToolCall[] }> {
  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      messages: opts.messages,
      tools: opts.tools,
      stream: true,
      options: { temperature: 0.2 },
    }),
    signal: opts.signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(`Ollama が応答しませんでした（${res.status}）。OLLAMA_URL と KAZU_MODEL を確認してください`);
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
