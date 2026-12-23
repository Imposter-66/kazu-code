// 実行中に変えられる設定（モデルの接続先・モデル名・モック切替）。
// 環境変数が初期値。画面から変えた分は data/connection.json に保存し、環境変数より優先する。

import { promises as fs } from "node:fs";
import path from "node:path";
import { WORKSPACE } from "./workspace.js";

export const DATA_DIR = process.env.KAZU_DATA ?? path.resolve(WORKSPACE, "..", "data");
const FILE = path.join(DATA_DIR, "connection.json");

const ENV = {
  mock: process.env.KAZU_MOCK === "1" || process.argv.includes("--mock"),
  url: (process.env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/$/, ""),
  model: process.env.KAZU_MODEL ?? "qwen2.5-coder:7b",
  net: process.env.KAZU_NET === "1",
};

type Saved = { mock?: boolean; url?: string; model?: string; net?: boolean };
let saved: Saved = {};

export const isMock = () => saved.mock ?? ENV.mock;
export const ollamaUrl = () => saved.url ?? ENV.url;
export const modelName = () => saved.model ?? ENV.model;
/** ネットを使う道具（ページを読む・ダウンロード・パッケージのインストール）を使えるか */
export const netEnabled = () => saved.net ?? ENV.net;
export const source = (): "env" | "saved" => (Object.keys(saved).length ? "saved" : "env");

export async function loadConfig() {
  try {
    const j = JSON.parse(await fs.readFile(FILE, "utf8")) as Saved;
    saved = {
      ...(typeof j.mock === "boolean" ? { mock: j.mock } : {}),
      ...(typeof j.url === "string" ? { url: j.url } : {}),
      ...(typeof j.model === "string" ? { model: j.model } : {}),
      ...(typeof j.net === "boolean" ? { net: j.net } : {}),
    };
  } catch {
    saved = {};
  }
}

export async function updateConfig(patch: Saved) {
  saved = { ...saved, ...patch };
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(saved, null, 2), "utf8");
}

export async function resetConfig() {
  saved = {};
  await fs.rm(FILE, { force: true });
}

/** 接続先として使える URL かを調べる。使えるなら origin（末尾スラッシュなし）を返す */
export function parseOllamaUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, error: "URL の形が正しくありません（https://… で始めてください）" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: "http か https の URL だけ使えます" };
  const h = u.hostname.toLowerCase();
  const loopback = h === "localhost" || h === "127.0.0.1" || h === "[::1]";
  if (u.protocol === "http:" && !loopback && !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) {
    return { ok: false, error: "手元以外への接続は https にしてください" };
  }
  // クラウドのメタデータ置き場など、サーバーの内側を覗く先は使わせない
  if (/^169\.254\./.test(h) || h === "0.0.0.0" || h.endsWith(".internal") || h === "metadata") {
    return { ok: false, error: "その接続先は使えません" };
  }
  return { ok: true, url: u.origin };
}
