// エージェントループ: モデル → ツール呼び出し → 結果をモデルへ、を繰り返す。

import { clip, execTool, TOOL_DEFS } from "./tools.js";
import { chatStream, type OllamaMessage } from "./ollama.js";
import { estimateEditMs, sleep, type Emit } from "./events.js";
import { memoryPrompt } from "./memory.js";
import { extractToolCalls, maybeToolText } from "./toolparse.js";

const TOOL_NAMES = new Set<string>(TOOL_DEFS.map((t) => (t as { function: { name: string } }).function.name));

const MAX_STEPS = Number(process.env.KAZU_MAX_STEPS ?? 12);
const MAX_SAME_FAILURES = 3;

const SYSTEM_PROMPT = `あなたは「kazu」。コードを直接書き換えるコーディングAIです。
- 返事は日本語で、短く、やさしい口調で書く。
- ファイルを読む・書く・動かすときは、必ずツール（read_file / write_file / run_command など）を呼ぶ。コードをチャットに貼って済ませない。「保存します」「実行します」と言うだけで終わらない。
- ファイルは必ず read_file で読んでから write_file で書き換える。write_file にはファイルの全文を渡す（一部だけ渡さない）。
- 実行結果は、run_command が返した本物の出力だけを伝える。実行していないのに結果を書かない。想像で書かない。
- 書き換えたら、できれば run_command で動かして結果を確かめる。
- 1回の依頼では、できるだけ少ない手数（5ステップ以内）で終える。
- 会話の履歴にある「（行った操作: …）」は、過去の記録。自分の返事にそういう記録を書かない。履歴のファイルの中身は古いかもしれないので、書き換える前に必ず read_file で読み直す。
- 終わったら何を変えたかを1〜2文で報告する。ツールが要らない質問（雑談や知識）にはツールを使わず答える。`;

const NUDGE =
  "ツールを呼んでいません。ファイルを読む・書く・動かす作業が必要な依頼なら、文章で済ませず、read_file / write_file / run_command のツールを実際に呼んでください。ツールが要らない質問なら、そのまま答えてください。";
const MAX_NUDGES = 2;

/** 「ファイルを触る作業の依頼」らしいか。質問や雑談は false */
export function isActionRequest(prompt: string): boolean {
  const p = prompt.trim();
  if (/[\w./-]+\.(js|mjs|ts|tsx|jsx|html|css|json|py|md|txt|sh)\b/i.test(p)) return true; // ファイル名が出てくる
  if (/[?？]\s*$|(教えて|とは|って何|ですか|でしょうか|かな)[。!！\s]*$/.test(p)) return false;
  if (/(作って|書いて|直して|足して|消して|変えて|開いて|読んで|動かして|試して|実行|作成|追加|修正|削除|更新|アプリ|ファイル)/.test(p)) return true;
  return /(て|で|ください|ろ|する|やる)[。!！\s]*$/.test(p); // 「〜して」「〜ってみて」「〜で」など
}

/** ツールを呼ばずに「やったこと・やること」を文章で済ませていそうか（コードブロック、「保存します」「開きます」など） */
function looksLikeFakedWork(text: string): boolean {
  return /```/.test(text) || /(保存|書き換え|追加|作成|修正|実行|更新|開き|読み|読む|確認し|調べ|見てみ)(します|する(ね|よ)|しました|したよ|しておきます|ます)/.test(text);
}

export async function runAgent(opts: {
  prompt: string;
  history?: { role: "user" | "assistant"; content: string }[];
  emit: Emit;
  signal: AbortSignal;
}): Promise<void> {
  const { prompt, history = [], emit, signal } = opts;
  const messages: OllamaMessage[] = [
    { role: "system", content: SYSTEM_PROMPT + (await memoryPrompt()) },
    ...history,
    { role: "user", content: prompt },
  ];
  const failures = new Map<string, number>();
  let steps = 0;
  let toolsUsed = 0;
  let nudges = 0;
  let firstText = ""; // 最初の返事（言い直しても駄目だったときに見せる）

  while (steps < MAX_STEPS) {
    if (signal.aborted) return;
    steps++;
    emit({ type: "status", text: "考えています…" });

    // ファイルを触る依頼で、まだツールを使っていないうちは、返事を画面に流さず溜める。
    // （ツールを呼ばない返事や、言い直しへの「了解しました」を、画面に出さないため）
    const holdAll = toolsUsed === 0 && isActionRequest(prompt);
    let said = false;
    let held: string | null = holdAll ? "" : null;
    let head = "";
    let result;
    try {
      result = await chatStream({
        messages,
        tools: TOOL_DEFS,
        signal,
        onDelta: (t) => {
          if (held !== null) {
            held += t;
            return;
          }
          if (!said) {
            head += t;
            if (!head.trim()) return; // 空白だけの間は様子を見る
            if (maybeToolText(head)) {
              held = head; // ツール呼び出しの文章かもしれない
              return;
            }
            t = head;
          }
          said = true;
          emit({ type: "say", delta: t });
        },
      });
    } catch (e) {
      if (signal.aborted) return;
      if (said) emit({ type: "say_end" });
      emit({ type: "error", message: e instanceof Error ? e.message : String(e) });
      emit({ type: "done", steps });
      return;
    }

    // Ollama がツール呼び出しと認識しなかった場合、文章の中から拾う
    let toolCalls = result.toolCalls;
    let text = result.content;
    let fromText = false;
    if (toolCalls.length === 0) {
      const x = extractToolCalls(text, TOOL_NAMES);
      if (x) {
        toolCalls = x.calls;
        text = x.rest;
        fromText = true;
        // 結果を見ないまま、手順を全部まとめて実行しない。最初の1つだけ実行して、続きはモデルに考え直させる
        if (toolCalls.length > 1) toolCalls = toolCalls.slice(0, 1);
      }
    }

    const willNudge =
      toolCalls.length === 0 && toolsUsed === 0 && nudges < MAX_NUDGES && (looksLikeFakedWork(text) || isActionRequest(prompt));

    if (held !== null) {
      // 溜めていた返事を、出すか捨てるか決める
      let show = "";
      if (toolCalls.length > 0) show = fromText ? "" : text; // 文章から拾ったときの手順の説明は出さない
      else if (!willNudge && !holdAll) show = text; // 非作業の依頼で、ツール呼び出しの文章に見えただけの返事
      if (toolCalls.length === 0 && !willNudge && holdAll) {
        // 言い直しても、ツールを使えなかった
        show = (firstText || text).trim();
        show += `${show ? "\n\n" : ""}（ツールを使った作業にはなりませんでした。ファイル名と、してほしいことを具体的に書くと動きやすいです）`;
      }
      if (toolCalls.length === 0 && willNudge && !firstText) firstText = text;
      if (show) {
        said = true;
        emit({ type: "say", delta: show });
      }
    }
    if (said) emit({ type: "say_end" });

    messages.push({ role: "assistant", content: text, tool_calls: toolCalls });

    if (toolCalls.length === 0) {
      if (willNudge) {
        nudges++;
        emit({ type: "status", text: "ツールを使うように言い直しています…" });
        messages.push({ role: "user", content: NUDGE });
        continue;
      }
      emit({ type: "done", steps });
      return;
    }
    toolsUsed += toolCalls.length;

    for (const call of toolCalls) {
      if (signal.aborted) return;
      const name = call.function.name;
      let args: Record<string, unknown> = {};
      const raw = call.function.arguments;
      if (typeof raw === "string") {
        try {
          args = JSON.parse(raw);
        } catch {
          args = {};
        }
      } else if (raw) args = raw;

      const id = `t${steps}-${name}-${Math.random().toString(36).slice(2, 7)}`;
      emit({ type: "tool_start", id, name, args: shrinkArgs(args) });
      emit({ type: "status", text: statusFor(name) });
      const res = await execTool(name, args);
      emit({ type: "tool_end", id, ok: res.ok, summary: res.summary });
      if (res.edit) {
        emit({ type: "edit", ...res.edit });
        // 画面の書き込みアニメに歩調を合わせる（上限 30 秒）
        if (process.env.KAZU_PACE !== "0") await sleep(Math.min(estimateEditMs(res.edit.before, res.edit.after), 30_000), signal);
      }
      if (res.run) emit({ type: "run", ...res.run });

      messages.push({ role: "tool", tool_name: name, content: clip(res.output, 3000) });

      if (!res.ok) {
        const key = `${name}:${JSON.stringify(args)}`;
        const n = (failures.get(key) ?? 0) + 1;
        failures.set(key, n);
        if (n >= MAX_SAME_FAILURES) {
          emit({ type: "say", delta: `同じ操作（${name}）が ${n} 回続けて失敗したので、ここで止めます。依頼を小さく分けてもう一度お願いします。` });
          emit({ type: "say_end" });
          emit({ type: "done", steps });
          return;
        }
      }
    }
  }

  emit({
    type: "say",
    delta: `${MAX_STEPS} ステップで終わらなかったので、ここまでで止めます。続きは「1ファイルずつ」の小さな依頼でお願いします。`,
  });
  emit({ type: "say_end" });
  emit({ type: "done", steps });
}

function shrinkArgs(args: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) out[k] = typeof v === "string" && v.length > 80 ? `${v.slice(0, 80)}…` : v;
  return out;
}

function statusFor(name: string): string {
  switch (name) {
    case "write_file":
      return "書いています…";
    case "run_command":
      return "動かしています…";
    case "read_file":
    case "list_dir":
    case "search_code":
      return "調べています…";
    default:
      return "作業しています…";
  }
}
