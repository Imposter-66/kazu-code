// kazu が使えるツール。作業ディレクトリ（sandbox/）の外には触らない。

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const WORKSPACE = path.resolve(
  process.env.KAZU_WORKSPACE ?? fileURLToPath(new URL("../../sandbox", import.meta.url)),
);

export class PathError extends Error {}

/** sandbox 配下のパスだけを通す（パストラバーサル対策）。 */
export function safeResolve(p: string): string {
  if (typeof p !== "string" || p.length === 0 || p.includes("\0")) throw new PathError("パスが正しくありません");
  const abs = path.resolve(WORKSPACE, p);
  const rel = path.relative(WORKSPACE, abs);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new PathError("ワークスペースの外には触れません");
  }
  return abs;
}

export function toRel(abs: string): string {
  return path.relative(WORKSPACE, abs).split(path.sep).join("/");
}

export type ToolResult = {
  ok: boolean;
  summary: string; // 画面に出す短い説明
  output: string; // モデルに返す本文
  edit?: { file: string; before: string; after: string };
  run?: { cmd: string; ok: boolean; output: string };
};

const MAX_OUTPUT = 4000;
export const clip = (s: string, n = MAX_OUTPUT) =>
  s.length > n ? `${s.slice(0, n)}\n…（長いので ${s.length - n} 文字を省略）` : s;

const IGNORE = new Set(["node_modules", ".git", ".next", "dist"]);

async function listDir(args: { path?: string }): Promise<ToolResult> {
  const target = args.path && args.path !== "." ? safeResolve(args.path) : WORKSPACE;
  const entries = await fs.readdir(target, { withFileTypes: true });
  const lines = entries
    .filter((e) => !IGNORE.has(e.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
  return { ok: true, summary: `${lines.length} 件`, output: lines.join("\n") || "(空のフォルダ)" };
}

async function readFile(args: { path: string }): Promise<ToolResult> {
  const abs = safeResolve(args.path);
  const text = await fs.readFile(abs, "utf8");
  const numbered = text
    .split("\n")
    .map((l, i) => `${String(i + 1).padStart(3)}| ${l}`)
    .join("\n");
  return { ok: true, summary: `${text.split("\n").length} 行`, output: clip(numbered) };
}

async function walk(dir: string, out: string[]) {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (IGNORE.has(e.name)) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) await walk(abs, out);
    else out.push(abs);
  }
}

async function searchCode(args: { query: string }): Promise<ToolResult> {
  const q = String(args.query ?? "");
  if (!q) return { ok: false, summary: "検索語がありません", output: "query が空です" };
  const files: string[] = [];
  await walk(WORKSPACE, files);
  const hits: string[] = [];
  for (const f of files) {
    let text: string;
    try {
      text = await fs.readFile(f, "utf8");
    } catch {
      continue;
    }
    text.split("\n").forEach((line, i) => {
      if (line.includes(q) && hits.length < 40) hits.push(`${toRel(f)}:${i + 1}: ${line.trim()}`);
    });
  }
  return { ok: true, summary: `${hits.length} 件`, output: hits.join("\n") || "見つかりませんでした" };
}

async function writeFile(args: { path: string; content: string }): Promise<ToolResult> {
  const abs = safeResolve(args.path);
  if (typeof args.content !== "string" || args.content.trim() === "") {
    // 小さいモデルが、中身を空にして書き込もうとする事故を防ぐ（既存のファイルが消えてしまう）
    const msg = "content が空です。何も書き込みませんでした。ファイルの全文を content に入れてもう一度呼んでください";
    return { ok: false, summary: msg, output: msg };
  }
  const content = args.content;
  let before = "";
  try {
    before = await fs.readFile(abs, "utf8");
  } catch {
    before = "";
  }
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, "utf8");
  const file = toRel(abs);
  return {
    ok: true,
    summary: `${file} を書きました（${content.split("\n").length} 行）`,
    output: `${file} を書き込みました`,
    edit: { file, before, after: content },
  };
}

// 事故を減らすための拒否リスト（防御ではない。本格的な隔離は Phase 3）
const DENY: RegExp[] = [
  /\bsudo\b/i,
  /\b(curl|wget|ssh|scp|sftp|telnet|nc|ncat)\b/i,
  /\brm\s+(-[a-z]*\s+)*-[a-z]*[rf][a-z]*\s+(\/|~|\*|\.\.|\$HOME)/i,
  /\brm\s+-[a-z]*r[a-z]*\s+-[a-z]*f/i,
  /\bmkfs/i,
  /\bdd\s+if=/i,
  /:\s*\(\s*\)\s*\{/, // fork bomb
  /\b(shutdown|reboot|halt|poweroff)\b/i,
  /\bchmod\s+(-R\s+)?[0-7]*777\s+\//i,
  />\s*\/dev\/(sd|nvme|disk)/i,
  /\/etc\/(passwd|shadow)/i,
];

export function isDangerous(cmd: string): boolean {
  return DENY.some((re) => re.test(cmd));
}

const RUN_TIMEOUT_MS = 10_000;

function runCommand(args: { command?: string; cmd?: string }): Promise<ToolResult> {
  const cmd = String(args.command ?? args.cmd ?? "").trim();
  if (!cmd) {
    return Promise.resolve({ ok: false, summary: "コマンドがありません", output: "command が空です" });
  }
  if (isDangerous(cmd)) {
    const output = "このコマンドは安全のため実行できません";
    return Promise.resolve({
      ok: false,
      summary: "危険なコマンドなので止めました",
      output,
      run: { cmd, ok: false, output },
    });
  }
  return new Promise((resolve) => {
    const child = spawn("sh", ["-c", cmd], { cwd: WORKSPACE, env: { ...process.env, FORCE_COLOR: "0" } });
    let out = "";
    let timedOut = false;
    const add = (b: Buffer) => {
      if (out.length < 20_000) out += b.toString("utf8");
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, RUN_TIMEOUT_MS);
    const finish = (code: number | null, extra = "") => {
      clearTimeout(timer);
      let output = clip(out.trimEnd() + extra);
      if (timedOut) output += `\n（${RUN_TIMEOUT_MS / 1000} 秒で打ち切りました）`;
      const ok = code === 0 && !timedOut;
      resolve({
        ok,
        summary: ok ? "実行できました" : timedOut ? "時間切れでした" : `失敗しました（終了コード ${code}）`,
        output: output || "(出力なし)",
        run: { cmd, ok, output: output || "(出力なし)" },
      });
    };
    child.on("error", (e) => finish(1, `\n${e.message}`));
    child.on("close", (code) => finish(code));
  });
}

export async function execTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  try {
    switch (name) {
      case "list_dir":
        return await listDir(args as { path?: string });
      case "read_file":
        return await readFile(args as { path: string });
      case "search_code":
        return await searchCode(args as { query: string });
      case "write_file":
        return await writeFile(args as { path: string; content: string });
      case "run_command":
        return await runCommand(args as { command?: string; cmd?: string });
      default:
        return { ok: false, summary: `${name} というツールはありません`, output: `未知のツール: ${name}` };
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, summary: msg, output: `エラー: ${msg}` };
  }
}

/** モデルに渡すツール定義（Ollama / OpenAI 互換の形式） */
export const TOOL_DEFS = [
  {
    type: "function",
    function: {
      name: "list_dir",
      description: "フォルダの中身を一覧する。path を省略するとワークスペースの直下。",
      parameters: { type: "object", properties: { path: { type: "string", description: "例: src" } } },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "ファイルを読む（行番号付き）。書き換える前に必ず読む。",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "例: src/greet.js" } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_code",
      description: "ワークスペース内のコードから文字列を探す。",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "ファイル全体を書き込む（一部ではなく全文を渡す）。",
      parameters: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string", description: "ファイルの全文" } },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description: "ワークスペースでコマンドを実行する（例: node src/index.js）。10秒で打ち切り。",
      parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
    },
  },
] as const;
