// チャット履歴。ブラウザの localStorage に保存する（サーバーは無料枠で再デプロイのたびにファイルが消えるため）。
// 端末ごとの保存で、他の端末とは共有されない。

import type { ChatItem } from "./types";

const INDEX_KEY = "kazu-chats-v1";
const BODY_KEY = (id: string) => `kazu-chat-v1:${id}`;
const MAX_CHATS = 30;
const MAX_FILE_BYTES = 200_000; // 1 ファイルの保存上限（超えたら中身は保存しない）

export type ChatMeta = { id: string; title: string; updated: number };
type Body = { items: ChatItem[]; files: Record<string, string> };
type Index = { list: ChatMeta[]; current: string | null };

function readIndex(): Index {
  try {
    const j = JSON.parse(localStorage.getItem(INDEX_KEY) ?? "null") as Index | null;
    if (j && Array.isArray(j.list)) return { list: j.list, current: j.current ?? null };
  } catch {}
  return { list: [], current: null };
}

function writeIndex(ix: Index) {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(ix));
  } catch {}
}

export const newChatId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function titleOf(items: ChatItem[]): string {
  const u = items.find((i) => i.type === "user");
  const t = (u && u.type === "user" ? u.text : "新しいチャット").replace(/\s+/g, " ").trim();
  return t.length > 32 ? `${t.slice(0, 32)}…` : t;
}

export function listChats(): ChatMeta[] {
  return readIndex().list.sort((a, b) => b.updated - a.updated);
}

export function currentChatId(): string | null {
  return readIndex().current;
}

export function setCurrentChat(id: string | null) {
  const ix = readIndex();
  ix.current = id;
  writeIndex(ix);
}

export function loadChat(id: string): Body | null {
  try {
    const j = JSON.parse(localStorage.getItem(BODY_KEY(id)) ?? "null") as Body | null;
    if (j && Array.isArray(j.items)) return { items: j.items, files: j.files ?? {} };
  } catch {}
  return null;
}

/** 保存する。容量がいっぱいなら、古いチャットから消して、もう一度試す。成功したら true */
export function saveChat(id: string, items: ChatItem[], files: Record<string, string>): boolean {
  const keep: Record<string, string> = {};
  for (const it of items) {
    if (it.type === "file" && files[it.path] !== undefined && files[it.path].length <= MAX_FILE_BYTES) keep[it.path] = files[it.path];
  }
  const body: Body = { items: items.map((i) => (i.type === "kazu" ? { ...i, streaming: false } : i)), files: keep };
  const meta: ChatMeta = { id, title: titleOf(items), updated: Date.now() };
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      localStorage.setItem(BODY_KEY(id), JSON.stringify(body));
      const ix = readIndex();
      ix.list = [meta, ...ix.list.filter((c) => c.id !== id)].sort((a, b) => b.updated - a.updated);
      ix.current = id;
      for (const old of ix.list.splice(MAX_CHATS)) removeBody(old.id);
      writeIndex(ix);
      return true;
    } catch {
      // 容量オーバー: いちばん古い（いま開いていない）チャットを消す
      const ix = readIndex();
      const victim = [...ix.list].sort((a, b) => a.updated - b.updated).find((c) => c.id !== id);
      if (!victim) return false;
      ix.list = ix.list.filter((c) => c.id !== victim.id);
      removeBody(victim.id);
      writeIndex(ix);
    }
  }
  return false;
}

function removeBody(id: string) {
  try {
    localStorage.removeItem(BODY_KEY(id));
  } catch {}
}

export function deleteChat(id: string) {
  removeBody(id);
  const ix = readIndex();
  ix.list = ix.list.filter((c) => c.id !== id);
  if (ix.current === id) ix.current = null;
  writeIndex(ix);
}
