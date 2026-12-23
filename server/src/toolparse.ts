// 小さいモデルは、ツール呼び出しを「文章」として返すことがある（{"name": "...", "arguments": {...}} など）。
// Ollama がツール呼び出しと認識しなかったとき用に、文章の中から拾い出す。

import type { OllamaToolCall } from "./ollama.js";

type Range = { start: number; end: number };

/** 文字列の中身を考慮して、トップレベルの { ... } を順に切り出す */
function jsonObjects(text: string): Range[] {
  const out: Range[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "{") {
      i++;
      continue;
    }
    let depth = 0;
    let inStr = false;
    let esc = false;
    let j = i;
    for (; j < text.length; j++) {
      const c = text[j];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) break;
    }
    if (depth === 0 && j < text.length) {
      out.push({ start: i, end: j + 1 });
      i = j + 1;
    } else break; // 閉じていない（途中で切れた）
  }
  return out;
}

function normalize(o: unknown, names: Set<string>): OllamaToolCall | null {
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  const f = (r.function && typeof r.function === "object" ? r.function : r) as Record<string, unknown>;
  const name = f.name;
  if (typeof name !== "string" || !names.has(name)) return null;
  const args = f.arguments ?? f.parameters ?? {};
  if (typeof args !== "object" && typeof args !== "string") return null;
  return { function: { name, arguments: args as Record<string, unknown> | string } };
}

/** 先頭が { [ <tool_call や ``` のときは、ツール呼び出しの文章かもしれないので、画面に流さず溜める */
export function maybeToolText(s: string): boolean {
  return /^\s*[{[<`]/.test(s);
}

export function extractToolCalls(text: string, names: Set<string>): { calls: OllamaToolCall[]; rest: string } | null {
  const calls: OllamaToolCall[] = [];
  const cut: Range[] = [];
  for (const r of jsonObjects(text)) {
    try {
      const call = normalize(JSON.parse(text.slice(r.start, r.end)), names);
      if (call) {
        calls.push(call);
        cut.push(r);
      }
    } catch {
      /* JSON ではない { } は無視 */
    }
  }
  // [ {..}, {..} ] の配列形式
  if (calls.length === 0) {
    const m = text.trim().match(/^\[[\s\S]*\]$/);
    if (m) {
      try {
        const arr = JSON.parse(m[0]);
        if (Array.isArray(arr)) {
          for (const o of arr) {
            const c = normalize(o, names);
            if (c) calls.push(c);
          }
          if (calls.length) return { calls, rest: "" };
        }
      } catch {}
    }
    return null;
  }
  let rest = "";
  let pos = 0;
  for (const r of cut) {
    rest += text.slice(pos, r.start);
    pos = r.end;
  }
  rest += text.slice(pos);
  rest = rest
    .replace(/<\/?tool_call>/g, "")
    .replace(/```(?:json)?\s*```/g, "")
    .trim();
  return { calls, rest };
}
