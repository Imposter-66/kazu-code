// 「ツールを使うべきか」をモデル自身に判断させる。言葉の条件（正規表現）では見分けきれないため。
// 使うべきなのに文章で済ませてしまったときは、次の操作を JSON で選ばせて、ツールを確実に呼ぶ。

import { chatJson, noThink, type OllamaMessage, type OllamaToolCall, type Stats } from "./ollama.js";

export type Decision = { needsTools: boolean; willModify: boolean; by: "model" | "fallback" };

const DECIDE_SYSTEM = `あなたは、ユーザーの依頼を分類する係です。コーディングAI「kazu」は、ワークスペースのファイルを読む・書き換える・コマンドを動かす道具を持っています。
依頼を読んで、次の2つを JSON で答えてください。
- needs_tools: 道具（ファイルを読む／書く／探す／コマンドを動かす／外のウェブページを読む）を使わないと応えられないなら true。知識の質問、雑談、説明だけで済むなら false。「ここを編集して」「直して」「作って」「見て」のように、ファイルやコードを触る依頼は true。
- will_modify: ファイルを書き換える・新しく作る必要があるなら true。読むだけ、動かすだけ、説明だけなら false。
会話の履歴があれば、「ここ」「それ」が何を指すかの手がかりにしてください。`;

const DECIDE_SCHEMA = {
  type: "object",
  properties: { needs_tools: { type: "boolean" }, will_modify: { type: "boolean" } },
  required: ["needs_tools", "will_modify"],
};

export async function decide(
  prompt: string,
  history: { role: string; content: string }[],
  fallback: Decision,
  signal?: AbortSignal,
  onStats?: (s: Stats) => void,
): Promise<Decision> {
  const recent = history
    .slice(-4)
    .map((m) => `${m.role === "user" ? "ユーザー" : "kazu"}: ${m.content.slice(0, 300)}`)
    .join("\n");
  const messages: OllamaMessage[] = [
    { role: "system", content: DECIDE_SYSTEM + noThink() },
    { role: "user", content: `${recent ? `これまでの会話:\n${recent}\n\n` : ""}今回の依頼: ${prompt}` },
  ];
  const r = (await chatJson({ messages, schema: DECIDE_SCHEMA, signal, timeoutMs: 15_000, onStats })) as
    | { needs_tools?: unknown; will_modify?: unknown }
    | null;
  if (!r || typeof r.needs_tools !== "boolean") return fallback;
  return { needsTools: r.needs_tools, willModify: r.needs_tools && r.will_modify === true, by: "model" };
}

const TOOLS_FIRST = ["read_file", "list_dir", "search_code", "write_file", "run_command", "none"];
const TOOLS_WRITE = ["write_file", "run_command", "none"];

const FIRST_PROMPT = `ユーザーの依頼を進めるために、次にやる操作を1つだけ選んで、JSON で答えてください。
- 既存のファイルを変更・確認する依頼なら、まず read_file でそのファイルを読む（どのファイルか分からなければ list_dir か search_code）。
- 新しいファイルを作る依頼なら write_file（content にファイルの全文）。
- コマンドを動かす依頼なら run_command。
- 道具が本当に要らないときだけ、tool を none にする。`;

const WRITE_PROMPT = `ここまでの作業を踏まえて、次にやる操作を1つだけ選んで、JSON で答えてください。
- ファイルを書き換える必要があるなら write_file（path と、ファイルの全文を content に）。
- 動かして確かめるなら run_command。
- もう終わっているなら none。`;

/** 次の操作を1つ、JSON で選ばせてツール呼び出しにする。none や失敗は null */
export async function forceToolStep(
  messages: OllamaMessage[],
  phase: "first" | "write",
  signal?: AbortSignal,
  onStats?: (s: Stats) => void,
): Promise<OllamaToolCall | null> {
  const schema = {
    type: "object",
    properties: {
      tool: { type: "string", enum: phase === "first" ? TOOLS_FIRST : TOOLS_WRITE },
      path: { type: "string" },
      content: { type: "string" },
      command: { type: "string" },
      query: { type: "string" },
    },
    required: ["tool"],
  };
  const r = (await chatJson({
    messages: [...messages, { role: "user", content: (phase === "first" ? FIRST_PROMPT : WRITE_PROMPT) + noThink() }],
    schema,
    signal,
    onStats,
    timeoutMs: 90_000, // ファイルの全文を書かせることがあるので長め
  })) as { tool?: string; path?: string; content?: string; command?: string; query?: string } | null;
  if (!r || typeof r.tool !== "string" || r.tool === "none") return null;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  switch (r.tool) {
    case "read_file":
      return str(r.path) ? { function: { name: "read_file", arguments: { path: str(r.path) } } } : null;
    case "list_dir":
      return { function: { name: "list_dir", arguments: str(r.path) ? { path: str(r.path) } : {} } };
    case "search_code":
      return str(r.query) ? { function: { name: "search_code", arguments: { query: str(r.query) } } } : null;
    case "write_file":
      return str(r.path) && str(r.content).trim()
        ? { function: { name: "write_file", arguments: { path: str(r.path), content: str(r.content) } } }
        : null;
    case "run_command":
      return str(r.command) ? { function: { name: "run_command", arguments: { command: str(r.command) } } } : null;
    default:
      return null;
  }
}
