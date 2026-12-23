import type { ChatItem } from "./types";

export type HistoryMsg = { role: "user" | "assistant"; content: string };

const MAX_MSGS = 8; // 直近だけ渡す（小さいモデルは長い会話が苦手）
const MAX_EACH = 600;
const MAX_TOTAL = 3000;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** チャットの表示（items）から、モデルに渡す会話の履歴を作る。ファイルの中身は入れず、行った操作だけ短く添える */
export function buildHistory(items: ChatItem[]): HistoryMsg[] {
  const out: HistoryMsg[] = [];
  let say = "";
  let acts: string[] = [];
  const flush = () => {
    // 過去の返事に貼られたコードや、ツール呼び出しの文章は、モデルが真似するので履歴から外す
    const text = say
      .replace(/```[\s\S]*?```/g, "（コードは省略）")
      .replace(/\{\s*"name"\s*:[\s\S]*?\}\s*\}/g, "")
      .trim();
    const note = acts.length ? `（行った操作: ${acts.join(" / ")}）` : "";
    if (text || note) out.push({ role: "assistant", content: clip([text, note].filter(Boolean).join("\n"), MAX_EACH) });
    say = "";
    acts = [];
  };
  for (const it of items) {
    if (it.type === "user") {
      flush();
      out.push({ role: "user", content: clip(it.text, MAX_EACH) });
    } else if (it.type === "kazu") {
      say += (say ? "\n" : "") + it.text;
    } else if (it.type === "system" && it.id.startsWith("tool:") && !it.text.endsWith("…")) {
      acts.push(clip(it.text, 80));
    }
  }
  flush();

  // 後ろから数えて、件数と文字数の上限に収める。最初が assistant だと不自然なので、user から始める
  const kept: HistoryMsg[] = [];
  let total = 0;
  for (let i = out.length - 1; i >= 0 && kept.length < MAX_MSGS; i--) {
    total += out[i].content.length;
    if (total > MAX_TOTAL) break;
    kept.unshift(out[i]);
  }
  while (kept.length && kept[0].role !== "user") kept.shift();
  return kept;
}
