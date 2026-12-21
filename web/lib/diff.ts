// before → after の差分から、書き込みアニメの「消す範囲」と「書く文字列」を計算する

export type EditPlan = {
  noop: boolean;
  /** before 内で消す範囲（文字オフセット） */
  eraseFrom: number;
  eraseTo: number;
  /** eraseFrom の位置に 1 文字ずつ書く文字列 */
  insert: string;
  /** insert の各文字のあと、次の文字を書くまでの待ち時間(ms) */
  charDelays: number[];
  /** 作業を始める行（1始まり）。手はこの 1 つ上へ歩いていく */
  startLine: number;
};

export const WALK_MS = 420;
export const ERASE_STEP = 5;
export const ERASE_MS = 24;
export const DONE_MS = 700;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function makeEditPlan(before: string, after: string): EditPlan {
  const b = before.split("\n");
  const a = after.split("\n");
  let p = 0;
  while (p < b.length && p < a.length && b[p] === a[p]) p++;
  let s = 0;
  while (s < b.length - p && s < a.length - p && b[b.length - 1 - s] === a[a.length - 1 - s]) s++;
  const bMid = b.slice(p, b.length - s);
  const aMid = a.slice(p, a.length - s);

  const empty: EditPlan = { noop: true, eraseFrom: 0, eraseTo: 0, insert: "", charDelays: [], startLine: 1 };
  if (bMid.length === 0 && aMid.length === 0) return empty;

  const lineOffset = (i: number) => {
    let o = 0;
    for (let k = 0; k < i && k < b.length; k++) o += b[k].length + 1;
    return o;
  };

  let eraseFrom = 0;
  let eraseTo = 0;
  let insert = "";
  if (bMid.length > 0 && aMid.length > 0) {
    // 置き換え
    eraseFrom = lineOffset(p);
    eraseTo = eraseFrom + bMid.join("\n").length;
    insert = aMid.join("\n");
  } else if (bMid.length === 0) {
    // 追加だけ
    if (p < b.length) {
      eraseFrom = eraseTo = lineOffset(p);
      insert = `${aMid.join("\n")}\n`;
    } else {
      eraseFrom = eraseTo = before.length;
      insert = `\n${aMid.join("\n")}`;
    }
  } else {
    // 削除だけ
    const start = lineOffset(p);
    const end = start + bMid.join("\n").length;
    if (s > 0) {
      eraseFrom = start;
      eraseTo = end + 1;
    } else if (p > 0) {
      eraseFrom = start - 1;
      eraseTo = end;
    } else {
      eraseFrom = start;
      eraseTo = end;
    }
  }

  // 1 行あたり 14000/行数 ms（220〜800 に丸める）。1 文字は 10〜50ms
  const lineMs = clamp(14000 / Math.max(1, aMid.length), 220, 800);
  const lines = insert.split("\n");
  const charDelays: number[] = [];
  lines.forEach((line, i) => {
    const d = clamp(lineMs / Math.max(1, line.length), 10, 50);
    for (let k = 0; k < line.length; k++) charDelays.push(d);
    if (i < lines.length - 1) charDelays.push(d); // 改行
  });

  return { noop: false, eraseFrom, eraseTo, insert, charDelays, startLine: p + 1 };
}
