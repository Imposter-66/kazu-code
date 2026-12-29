// 「学習データ」の記録。kazu が実際に作業した会話（ツールの呼び方と結果）を、あとで追加学習に使える形で貯める。
// 置き場所: 通常は data/traces.jsonl。DATABASE_URL（Neon など の Postgres）があれば、そちらへ。
//   Render の無料枠は作り直すたびにファイルが消えるので、貯めたいなら Postgres を使う。
// 入れないもの: モックの動き、合言葉やキーが混ざった会話（まるごと捨てる）。

import { promises as fs } from "node:fs";
import path from "node:path";
import { DATA_DIR, isMock, modelName } from "./config.js";
import type { OllamaMessage } from "./ollama.js";
import { toolDefsFor } from "./tools.js";

export type Episode = {
  id: string;
  at: string;
  model: string;
  net: boolean;
  system: string;
  /** システムプロンプトを除いた会話（履歴 → 依頼 → ツール呼び出し・結果 → 返事） */
  messages: OllamaMessage[];
  /** write_file の中身。ライブ書き込みでは、中身は別の呼び出しで書かせているので、別に持つ */
  writes: { idx: number; path: string; content: string }[];
  ok: boolean; // ツールの失敗がなかった
  tools: number; // 使ったツールの回数
  truncated: boolean; // 長すぎて切った（学習には使わない）
};

const MAX_MSG = 8000;
const MAX_WRITE = 24000;
const MAX_EPISODES = 2000;
const SETTINGS = path.join(DATA_DIR, "trace-settings.json");
const FILE = path.join(DATA_DIR, "traces.jsonl");

// 学習データに混ぜたくないもの（見つけたら、その会話はまるごと捨てる）
const SECRET_RE = /(sk-[A-Za-z0-9_-]{10,}|ghp_[A-Za-z0-9]{10,}|trycloudflare\.com|postgres(?:ql)?:\/\/[^\s"']*@|BEGIN [A-Z ]*PRIVATE KEY)/i;

export const writeInstruction = (file: string) =>
  `${file} の全文だけを出力してください。説明・前置き・コードフェンス（\`\`\`）は付けず、ファイルの中身そのものだけを書いてください。既存のファイルを直すときは、直した後の全文を書いてください。`;

// ---- 設定（記録する / しない）----
let enabledCache: boolean | null = null;
export async function traceEnabled(): Promise<boolean> {
  if (process.env.KAZU_TRACE === "0") return false;
  if (enabledCache !== null) return enabledCache;
  try {
    enabledCache = (JSON.parse(await fs.readFile(SETTINGS, "utf8")) as { enabled?: boolean }).enabled !== false;
  } catch {
    enabledCache = true;
  }
  return enabledCache;
}
export async function setTraceEnabled(v: boolean) {
  enabledCache = v;
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(SETTINGS, JSON.stringify({ enabled: v }), "utf8");
}

// ---- 置き場所 ----
type Store = {
  name: string;
  add(ep: Episode): Promise<void>;
  all(): Promise<Episode[]>;
  clear(): Promise<number>;
};

let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
};

const fileStore: Store = {
  name: "ファイル（data/traces.jsonl）",
  add: (ep) =>
    serial(async () => {
      await fs.mkdir(DATA_DIR, { recursive: true });
      await fs.appendFile(FILE, JSON.stringify(ep) + "\n", "utf8");
      // 増えすぎたら古い方から捨てる
      const lines = (await readLines()).filter(Boolean);
      if (lines.length > MAX_EPISODES) await fs.writeFile(FILE, lines.slice(-MAX_EPISODES).join("\n") + "\n", "utf8");
    }),
  all: () => serial(async () => (await readLines()).flatMap(parseLine)),
  clear: () =>
    serial(async () => {
      const n = (await readLines()).filter(Boolean).length;
      await fs.rm(FILE, { force: true });
      return n;
    }),
};

async function readLines(): Promise<string[]> {
  try {
    return (await fs.readFile(FILE, "utf8")).split("\n");
  } catch {
    return [];
  }
}
function parseLine(l: string): Episode[] {
  if (!l.trim()) return [];
  try {
    return [JSON.parse(l) as Episode];
  } catch {
    return [];
  }
}

type PgPool = { query: (q: string, v?: unknown[]) => Promise<{ rows: { data: Episode; n?: string }[]; rowCount: number | null }> };
let pgPool: Promise<PgPool> | null = null;
function getPool(): Promise<PgPool> {
  pgPool ??= (async () => {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 2,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 15_000, // Neon は眠っていると、起こすのに少しかかる
      ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "") ? false : { rejectUnauthorized: true },
    }) as unknown as PgPool;
    await pool.query(
      "create table if not exists kazu_traces (id text primary key, at timestamptz not null default now(), ok boolean not null, tools int not null, data jsonb not null)",
    );
    return pool;
  })();
  pgPool.catch(() => (pgPool = null)); // 失敗したら、次のときにもう一度つなぐ
  return pgPool;
}

const pgStore: Store = {
  name: "Postgres（DATABASE_URL）",
  async add(ep) {
    const pool = await getPool();
    await pool.query("insert into kazu_traces (id, at, ok, tools, data) values ($1, $2, $3, $4, $5) on conflict do nothing", [
      ep.id,
      ep.at,
      ep.ok,
      ep.tools,
      JSON.stringify(ep),
    ]);
    await pool.query(
      "delete from kazu_traces where id in (select id from kazu_traces order by at desc offset $1)",
      [MAX_EPISODES],
    );
  },
  async all() {
    const pool = await getPool();
    return (await pool.query("select data from kazu_traces order by at asc")).rows.map((r) => r.data);
  },
  async clear() {
    const pool = await getPool();
    return (await pool.query("delete from kazu_traces")).rowCount ?? 0;
  },
};

const store = (): Store => (process.env.DATABASE_URL ? pgStore : fileStore);
export const traceBackend = () => store().name;

// ---- 記録 ----
const clipMsg = (m: OllamaMessage, flag: { cut: boolean }): OllamaMessage => {
  const c = typeof m.content === "string" ? m.content : "";
  if (c.length <= MAX_MSG) return m;
  flag.cut = true;
  return { ...m, content: c.slice(0, MAX_MSG) };
};

export async function recordEpisode(input: {
  system: string;
  messages: OllamaMessage[]; // システムプロンプトを除く
  writes: { idx: number; path: string; content: string }[];
  ok: boolean;
  tools: number;
  net: boolean;
}): Promise<void> {
  if (isMock() || !(await traceEnabled())) return;
  const flag = { cut: false };
  const writes = input.writes.map((w) => {
    if (w.content.length > MAX_WRITE) flag.cut = true;
    return { ...w, content: w.content.slice(0, MAX_WRITE) };
  });
  const ep: Episode = {
    id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
    model: modelName(),
    net: input.net,
    system: input.system,
    messages: input.messages.map((m) => clipMsg(m, flag)),
    writes,
    ok: input.ok,
    tools: input.tools,
    truncated: flag.cut,
  };
  const json = JSON.stringify(ep);
  const tok = process.env.KAZU_TOKEN;
  if (SECRET_RE.test(json) || (tok && tok.length >= 8 && json.includes(tok))) return; // 秘密が混ざった会話は捨てる
  await store().add(ep);
}

// ---- 一覧・書き出し ----
export async function traceStats() {
  const eps = await store().all();
  const good = eps.filter((e) => e.ok && e.tools > 0 && !e.truncated);
  return {
    enabled: await traceEnabled(),
    backend: traceBackend(),
    total: eps.length,
    good: good.length,
    withTools: eps.filter((e) => e.tools > 0).length,
    recent: eps.slice(-8).reverse().map((e) => ({
      id: e.id,
      at: e.at,
      ok: e.ok,
      tools: e.tools,
      prompt: String(e.messages.find((m) => m.role === "user")?.content ?? "").slice(0, 60),
    })),
  };
}

export const clearTraces = () => store().clear();

/** 追加学習用の JSONL（1 行 = 1 つの学習例）。filter: good = ツールを使って失敗しなかったものだけ */
export async function exportTraces(filter: "good" | "all"): Promise<string> {
  const eps = await store().all();
  const lines: string[] = [];
  for (const ep of eps) {
    if (filter === "good" && !(ep.ok && ep.tools > 0 && !ep.truncated)) continue;
    const tools = toolDefsFor(ep.net);
    const sys = { role: "system", content: ep.system };
    lines.push(JSON.stringify({ messages: [sys, ...ep.messages], tools }));
    // ライブ書き込みの「中身を書く」呼び出しも、別の学習例として足す（ツールなしで、ファイルの全文だけを書く）
    for (const w of ep.writes) {
      lines.push(
        JSON.stringify({
          messages: [sys, ...ep.messages.slice(0, w.idx), { role: "user", content: writeInstruction(w.path) }, { role: "assistant", content: w.content }],
        }),
      );
    }
  }
  return lines.join("\n") + (lines.length ? "\n" : "");
}

