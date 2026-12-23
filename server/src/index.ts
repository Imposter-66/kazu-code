// kazu code サーバー（Fastify 5）。SSE でイベントを流す。

import { promises as fs } from "node:fs";
import path from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { runAgent } from "./agent.js";
import { runMock } from "./mock.js";
import type { Emit, KazuEvent } from "./events.js";
import { listModels, MODEL } from "./ollama.js";
import { PathError, safeResolve, WORKSPACE } from "./tools.js";
import { addMemory, handleMemoryCommand, listMemory, removeMemory } from "./memory.js";
import { sleep } from "./events.js";

const PORT = Number(process.env.PORT ?? 8787);
const MOCK = process.env.KAZU_MOCK === "1" || process.argv.includes("--mock");
const TOKEN = process.env.KAZU_TOKEN ?? "";
const HEARTBEAT_MS = 15_000;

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

app.get("/api/health", async () => ({
  ok: true,
  mode: MOCK ? "mock" : "ollama",
  model: MOCK ? "モック" : MODEL,
  workspace: WORKSPACE,
  models: MOCK ? [] : await listModels(),
}));

app.post("/api/chat", async (req, reply) => {
  const body = (req.body ?? {}) as { prompt?: unknown };
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) return reply.code(400).send({ ok: false, error: "prompt が空です" });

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
        await sleep(MOCK ? 30 : 8, abort.signal);
      }
      emit({ type: "say_end" });
      emit({ type: "done", steps: 0 });
    } else if (MOCK) await runMock({ prompt, emit, signal: abort.signal });
    else await runAgent({ prompt, emit, signal: abort.signal });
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
console.log(`kazu server: http://localhost:${PORT}  (mode: ${MOCK ? "mock" : "ollama"}, workspace: ${WORKSPACE})`);
