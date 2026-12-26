// サーバーの SSE イベントと、画面で使う型

export type KazuEvent =
  | { type: "status"; text: string }
  | { type: "say"; delta: string }
  | { type: "say_end" }
  | { type: "tool_start"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_end"; id: string; ok: boolean; summary: string }
  | { type: "edit"; file: string; before: string; after: string }
  | { type: "edit_begin"; file: string; before: string }
  | { type: "edit_delta"; file: string; text: string }
  | { type: "edit_end"; file: string; ok: boolean; after: string }
  | { type: "run"; cmd: string; ok: boolean; output: string }
  | { type: "browser"; url: string }
  | { type: "page"; url: string; title: string; text: string; html?: string }
  | { type: "search"; query: string; engine: string; hits: { title: string; url: string; snippet: string }[] }
  | { type: "saved"; file: string; bytes: number }
  | { type: "error"; message: string }
  | { type: "done"; steps: number; perf?: string };

export type Health = { ok: boolean; mode: "mock" | "ollama"; model: string; workspace: string; models: string[]; reachable?: boolean };

export type ChatItem =
  | { id: string; type: "user"; text: string }
  | { id: string; type: "kazu"; text: string; streaming: boolean }
  | { id: string; type: "system"; text: string; tone?: "normal" | "error" | "ok" }
  | { id: string; type: "file"; path: string; remoteBytes?: number }; // remoteBytes: ダウンロードして保存した（中身は画面に持たない）ファイル

export type EditJob = { id: string; file: string; before: string; after: string; live?: boolean };
export type TermJob = { id: string; cmd: string; ok: boolean; output: string };

export type WinKind = "editor" | "terminal" | "browser";
export type WinState = {
  id: string;
  kind: WinKind;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  /** kazu が自動で開いたウィンドウ（自動で閉じてよい）。手動で開いたものは false */
  auto: boolean;
  /** 付属情報（エディタならファイルパス） */
  file?: string;
  /** ブラウザを開き直すたびに増やす（iframe の再読み込み用） */
  nonce?: number;
};

export type HandState = "hidden" | "think" | "walk" | "erase" | "write" | "done";
export type HandTool = "none" | "pencil" | "eraser"; // none = 何も持たない（ふだんの手）
