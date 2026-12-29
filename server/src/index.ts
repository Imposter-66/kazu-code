// kazu code サーバー（Fastify 5）。SSE でイベントを流す。

import { clearTraces, exportTraces, setTraceEnabled, traceStats } from "./traces.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { runAgent } from "./agent.js";
import { runMock } from "./mock.js";
import type { Emit, KazuEvent } from "./events.js";
import { listModels } from "./ollama.js";
import { isMock, loadConfig, modelName, netEnabled, ollamaUrl, parseOllamaUrl, resetConfig, source, updateConfig } from "./config.js";
import { PathError, safeResolve, WORKSPACE } from "./tools.js";
import { addMemory, handleMemoryCommand, listMemory, removeMemory } from "./memory.js";
import { sleep } from "./events.js";

const PORT = Number(process.env.PORT ?? 8787);
await loadConfig();
const TOKEN = process.env.KAZU_TOKEN ?? "";
const HEARTBEAT_MS = 15_000;

/** 画面から来た会話の履歴を、安全な形に整える（件数・長さ・役割を絞る） */
function sanitizeHistory(raw: unknown): { role: "user" | "assistant"; content: string }[] {
  if (!Array.isArray(raw)) return [];
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of raw.slice(-10)) {
    if (!m || typeof m !== "object") continue;
    const { role, content } = m as { role?: unknown; content?: unknown };
    if ((role !== "user" && role !== "assistant") || typeof content !== "string" || !content.trim()) continue;
    out.push({ role, content: content.slice(0, 800) });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024 });

await app.register(cors, {
  origin: true,
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["content-type", "x-kazu-token"],
});

// KAZU_TOKEN が設定されているときは /api/* に x-kazu-token を必須にする
app.addHook("onRequest", async (req, reply) => {
  if (!TOKEN || req.method === "OPTIONS" || !req.url.startsWith("/api/")) return;
  if (req.headers["x-kazu-token"] !== TOKEN) {
    return reply.code(401).send({ ok: false, error: "unauthorized" });
  }
});

app.get("/api/health", async () => {
  const mock = isMock();
  const models = mock ? [] : await listModels();
  return {
    ok: true,
    mode: mock ? "mock" : "ollama",
    model: mock ? "モック" : modelName(),
    workspace: WORKSPACE,
    models: models ?? [],
    reachable: mock ? true : models !== null,
  };
});

// ---- モデルの接続先を、画面から変える ----
const isLoopback = (ip: string) => ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
/** 合言葉がないサーバーでは、手元（同じマシン）からしか変えさせない */
function mayChangeConfig(req: import("fastify").FastifyRequest) {
  return TOKEN !== "" || isLoopback(req.ip);
}
/** 秘密の URL が画面や画像に丸ごと映らないよう、先頭だけ見せる */
function maskUrl(u: string): string {
  try {
    const x = new URL(u);
    const h = x.hostname;
    if (h === "localhost" || h === "127.0.0.1") return x.host;
    const [first, ...rest] = h.split(".");
    return `${first.slice(0, 6)}…${rest.length ? "." + rest.join(".") : ""}`;
  } catch {
    return "";
  }
}
async function connectionInfo() {
  const mock = isMock();
  const models = await listModels(ollamaUrl(), 3000);
  return { ok: true, mock, net: netEnabled(), source: source(), host: maskUrl(ollamaUrl()), model: modelName(), models: models ?? [], reachable: models !== null };
}

app.get("/api/connection", async () => connectionInfo());

app.put("/api/connection", async (req, reply) => {
  if (!mayChangeConfig(req)) return reply.code(403).send({ ok: false, error: "合言葉（KAZU_TOKEN）がないサーバーでは、ここから変えられません" });
  const body = (req.body ?? {}) as { url?: unknown; model?: unknown; mock?: unknown; net?: unknown };
  const patch: { url?: string; model?: string; mock?: boolean; net?: boolean } = {};
  if (body.url !== undefined) {
    if (typeof body.url !== "string") return reply.code(400).send({ ok: false, error: "url は文字列で指定してください" });
    const p = parseOllamaUrl(body.url);
    if (!p.ok) return reply.code(400).send({ ok: false, error: p.error });
    const models = await listModels(p.url, 6000);
    if (models === null) {
      return reply.code(400).send({ ok: false, error: "その URL に繋がりません。Kaggle のノートブックが動いたままか、URL が合っているか確認してください" });
    }
    patch.url = p.url;
    if (body.model === undefined && !models.includes(modelName())) {
      if (models.length === 0) return reply.code(400).send({ ok: false, error: "繋がりましたが、モデルが入っていません" });
      patch.model = models[0]; // いまのモデル名が無いときは、先方にあるものを使う
    }
  }
  if (body.model !== undefined) {
    if (typeof body.model !== "string" || !body.model.trim() || body.model.length > 100) {
      return reply.code(400).send({ ok: false, error: "モデル名が正しくありません" });
    }
    const models = await listModels(patch.url ?? ollamaUrl(), 6000);
    if (models === null) return reply.code(400).send({ ok: false, error: "接続先に繋がらないので、モデル名を確かめられません" });
    if (!models.includes(body.model.trim())) {
      return reply.code(400).send({ ok: false, error: `そのモデルは入っていません（入っているもの: ${models.join(", ") || "なし"}）` });
    }
    patch.model = body.model.trim();
  }
  if (body.mock !== undefined) {
    if (typeof body.mock !== "boolean") return reply.code(400).send({ ok: false, error: "mock は true / false で指定してください" });
    patch.mock = body.mock;
  }
  if (body.net !== undefined) {
    if (typeof body.net !== "boolean") return reply.code(400).send({ ok: false, error: "net は true / false で指定してください" });
    patch.net = body.net;
  }
  await updateConfig(patch);
  return connectionInfo();
});

app.delete("/api/connection", async (req, reply) => {
  if (!mayChangeConfig(req)) return reply.code(403).send({ ok: false, error: "合言葉（KAZU_TOKEN）がないサーバーでは、ここから変えられません" });
  await resetConfig();
  return connectionInfo();
});

app.post("/api/chat", async (req, reply) => {
  const body = (req.body ?? {}) as { prompt?: unknown; history?: unknown };
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) return reply.code(400).send({ ok: false, error: "prompt が空です" });
  const history = sanitizeHistory(body.history);

  reply.hijack();
  const res = reply.raw;
  const origin = req.headers.origin;
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
    ...(origin ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
  });

  const abort = new AbortController();
  res.on("close", () => abort.abort()); // 切断されたらモデルへの問い合わせも止める
  const emit: Emit = (ev: KazuEvent) => {
    if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  };
  const heartbeat = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) res.write(": ping\n\n");
  }, HEARTBEAT_MS);

  try {
    const memReply = await handleMemoryCommand(prompt);
    if (memReply !== null) {
      // 「覚えて」「忘れて」などはモデルを使わずに答える（速くて、0円）
      emit({ type: "status", text: "メモを整理しています…" });
      for (const ch of memReply) {
        if (abort.signal.aborted) break;
        emit({ type: "say", delta: ch });
        await sleep(isMock() ? 30 : 8, abort.signal);
      }
      emit({ type: "say_end" });
      emit({ type: "done", steps: 0 });
    } else if (isMock()) await runMock({ prompt, emit, signal: abort.signal });
    else await runAgent({ prompt, history, emit, signal: abort.signal });
  } catch (e) {
    if (!abort.signal.aborted) {
      emit({ type: "error", message: e instanceof Error ? e.message : String(e) });
      emit({ type: "done", steps: 0 });
    }
  } finally {
    clearInterval(heartbeat);
    if (!res.writableEnded) res.end();
  }
});

app.get("/api/memory", async () => ({ ok: true, items: await listMemory() }));

app.post("/api/memory", async (req, reply) => {
  const body = (req.body ?? {}) as { text?: unknown };
  if (typeof body.text !== "string") return reply.code(400).send({ ok: false, error: "text が必要です" });
  const r = await addMemory(body.text);
  return r.ok ? { ok: true, item: r.item, dup: r.dup } : reply.code(400).send(r);
});

app.delete("/api/memory/:id", async (req) => {
  const { id } = req.params as { id: string };
  return { ok: true, removed: await removeMemory((i) => i.id === id) };
});

// ---- 学習データ（kazu の作業の記録） ----
app.get("/api/traces", async () => ({ ok: true, ...(await traceStats()) }));

app.put("/api/traces/settings", async (req, reply) => {
  const b = (req.body ?? {}) as { enabled?: unknown };
  if (typeof b.enabled !== "boolean") return reply.code(400).send({ ok: false, error: "enabled が必要です" });
  await setTraceEnabled(b.enabled);
  return { ok: true, enabled: b.enabled };
});

app.get("/api/traces/export", async (req, reply) => {
  const filter = (req.query as { filter?: string }).filter === "all" ? "all" : "good";
  reply.header("content-type", "application/x-ndjson; charset=utf-8");
  reply.header("content-disposition", `attachment; filename="kazu-traces-${filter}.jsonl"`);
  return reply.send(await exportTraces(filter));
});

app.delete("/api/traces", async () => ({ ok: true, removed: await clearTraces() }));

app.put("/api/file", async (req, reply) => {
  const body = (req.body ?? {}) as { path?: unknown; content?: unknown };
  if (typeof body.path !== "string" || typeof body.content !== "string") {
    return reply.code(400).send({ ok: false, error: "path と content が必要です" });
  }
  try {
    const abs = safeResolve(body.path);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, body.content, "utf8");
    return { ok: true, bytes: Buffer.byteLength(body.content, "utf8") };
  } catch (e) {
    if (e instanceof PathError) return reply.code(400).send({ ok: false, error: e.message });
    return reply.code(500).send({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

/** ワークスペースのファイルをそのまま返す（ダウンロードしたバイナリ用。画面から fetch して保存させる） */
app.get("/api/raw", async (req, reply) => {
  const p = String((req.query as { path?: string }).path ?? "");
  try {
    const abs = safeResolve(p);
    const st = await fs.stat(abs);
    if (!st.isFile() || st.size > 6_000_000) return reply.code(400).send({ ok: false, error: "ファイルを返せません" });
    const ext = path.extname(abs).toLowerCase();
    reply.header("content-type", MIME[ext] ?? "application/octet-stream");
    reply.header("x-content-type-options", "nosniff");
    reply.header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(abs))}`);
    return reply.send(await fs.readFile(abs));
  } catch (e) {
    if (e instanceof PathError) return reply.code(400).send({ ok: false, error: e.message });
    return reply.code(404).send({ ok: false, error: "見つかりません" });
  }
});

const GUIDE_HTML = `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:32px;color:#555">
<h3>まだプレビューできるものがありません</h3><p>kazu に <code>public/index.html</code> を作ってもらうと、ここに出ます。</p></body>`;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

async function sendPreview(rel: string, reply: import("fastify").FastifyReply) {
  try {
    const abs = safeResolve(path.posix.join("public", rel));
    const data = await fs.readFile(abs);
    reply.header("Cache-Control", "no-store");
    return reply.type(MIME[path.extname(abs)] ?? "application/octet-stream").send(data);
  } catch {
    if (rel === "index.html") return reply.type("text/html; charset=utf-8").send(GUIDE_HTML);
    return reply.code(404).send("not found");
  }
}

app.get("/preview", async (_req, reply) => sendPreview("index.html", reply));
app.get("/preview/", async (_req, reply) => sendPreview("index.html", reply));
app.get("/preview/*", async (req, reply) => sendPreview((req.params as { "*": string })["*"] || "index.html", reply));

await app.listen({ port: PORT, host: "0.0.0.0" });
console.log(`kazu server: http://localhost:${PORT}  (mode: ${isMock() ? "mock" : "ollama"}, workspace: ${WORKSPACE})`);
