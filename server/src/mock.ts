// モックモード（KAZU_MOCK=1 / --mock）: モデルなしで動く台本。
// 本物のエージェントと同じイベント列を流す。画面側にモック専用の分岐は無い。

import fs from "node:fs/promises";
import path from "node:path";
import { WORKSPACE } from "./workspace.js";
import { estimateEditMs, sleep, type Emit } from "./events.js";
import { execTool, type ToolResult } from "./tools.js";

// ---- 台本が使う「書き換え前」のひな形（毎回同じデモが見られるようにする） ----
const GREET_BEFORE = `export function greet(name) {
  return \`Hello, \${name}!\`;
}
`;
const GREET_AFTER = `export function greet(name) {
  return \`こんにちは、\${name}さん！\`;
}
`;

const STATUS_BEFORE = `const hour = 19;

function status(now) {
  return "ok";
}

console.log(status(hour));
`;
const STATUS_AFTER = `const hour = 19;

function status(now) {
  if (now < 6) return "おやすみ中";
  if (now < 12) return "おはよう";
  if (now < 18) return "こんにちは";
  return "こんばんは";
}

console.log(\`\${hour}時 → \${status(hour)}\`);
`;

const TODO_BEFORE = `// todo.js — TODOアプリの雛形
export const todos = [];
`;
export const TODO_AFTER = `// todo.js — かんたんな TODO リスト（kazu が書きました）
export const todos = [];

let nextId = 1;

// TODO を 1 つ追加する
export function addTodo(title) {
  const text = String(title).trim();
  if (!text) throw new Error("タイトルが空です");
  const todo = { id: nextId++, title: text, done: false };
  todos.push(todo);
  return todo;
}

// 完了／未完了を切り替える
export function toggleTodo(id) {
  const todo = todos.find((t) => t.id === id);
  if (!todo) return null;
  todo.done = !todo.done;
  return todo;
}

// TODO を削除する
export function removeTodo(id) {
  const index = todos.findIndex((t) => t.id === id);
  if (index < 0) return false;
  todos.splice(index, 1);
  return true;
}

// 完了していないものだけ返す
export function remaining() {
  return todos.filter((t) => !t.done);
}

// 画面に出す 1 行の文字列にする
export function format(todo) {
  const mark = todo.done ? "[x]" : "[ ]";
  return \`\${mark} \${todo.id}. \${todo.title}\`;
}

// 一覧を文字列にする
export function render() {
  if (todos.length === 0) return "(まだ何もありません)";
  return todos.map(format).join("\\n");
}

// 数をまとめる
export function summary() {
  const total = todos.length;
  const left = remaining().length;
  return \`全部で \${total} 件、のこり \${left} 件\`;
}

// ---- ここから動作デモ ----
addTodo("牛乳を買う");
addTodo("日本語であいさつする");
addTodo("kazu code を公開する");
toggleTodo(2);

console.log(render());
console.log("---");
console.log(summary());

console.log("おわり");
`;

const INDEX_BEFORE = `<!doctype html>
<html lang="ja">
<head><meta charset="utf-8"><title>TODO</title></head>
<body>
  <h1>TODO</h1>
  <ul><li>まだ何もありません</li></ul>
</body>
</html>
`;
const INDEX_AFTER = `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>TODO</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 420px; margin: 40px auto; padding: 0 16px; }
    h1 { color: #e8620a; }
    form { display: flex; gap: 8px; }
    input { flex: 1; padding: 8px 10px; border: 1px solid #ccd; border-radius: 8px; }
    button { padding: 8px 14px; border: 0; border-radius: 8px; background: #fc741c; color: #fff; }
    li { padding: 8px 0; border-bottom: 1px solid #eee; cursor: pointer; }
    li.done { color: #999; text-decoration: line-through; }
  </style>
</head>
<body>
  <h1>TODO</h1>
  <form id="f"><input id="t" placeholder="やること" autocomplete="off"><button>追加</button></form>
  <ul id="list"></ul>
  <script>
    const items = ["牛乳を買う", "日本語であいさつする"].map((title) => ({ title, done: false }));
    const list = document.getElementById("list");
    function draw() {
      list.innerHTML = "";
      items.forEach((it) => {
        const li = document.createElement("li");
        li.textContent = it.title;
        li.className = it.done ? "done" : "";
        li.onclick = () => { it.done = !it.done; draw(); };
        list.appendChild(li);
      });
    }
    document.getElementById("f").onsubmit = (e) => {
      e.preventDefault();
      const t = document.getElementById("t");
      if (t.value.trim()) { items.push({ title: t.value.trim(), done: false }); t.value = ""; draw(); }
    };
    draw();
  </script>
</body>
</html>
`;

// ---- 台本の部品 ----
type Ctx = { emit: Emit; signal: AbortSignal; n: number };

async function say(c: Ctx, text: string) {
  for (let i = 0; i < text.length; i++) {
    if (c.signal.aborted) return;
    c.emit({ type: "say", delta: text[i] });
    await sleep(45, c.signal); // 1 文字ずつ伸びる
  }
  c.emit({ type: "say_end" });
  await sleep(250, c.signal);
}

/** 本物と同じ tool_start → 実行 → tool_end（→ edit / run）の流れ。seed があれば「書き換え前」をそれに揃える。 */
async function tool(
  c: Ctx,
  name: string,
  args: Record<string, unknown>,
  opts: { seed?: string; pace?: boolean } = {},
): Promise<ToolResult> {
  const id = `m${++c.n}`;
  const shown = Object.fromEntries(
    Object.entries(args).map(([k, v]) => [k, typeof v === "string" && v.length > 80 ? `${v.slice(0, 80)}…` : v]),
  );
  c.emit({ type: "tool_start", id, name, args: shown });
  c.emit({
    type: "status",
    text: name === "write_file" ? "書いています…" : name === "run_command" ? "動かしています…" : "調べています…",
  });
  await sleep(450, c.signal);
  const res = await execTool(name, args);
  c.emit({ type: "tool_end", id, ok: res.ok, summary: res.summary });
  if (res.edit) {
    const before = opts.seed ?? res.edit.before;
    c.emit({ type: "edit", file: res.edit.file, before, after: res.edit.after });
    if (opts.pace !== false) await sleep(Math.min(estimateEditMs(before, res.edit.after), 40_000), c.signal);
  }
  if (res.run) c.emit({ type: "run", ...res.run });
  return res;
}

async function scriptGreet(c: Ctx) {
  c.emit({ type: "status", text: "考えています…" });
  await sleep(500, c.signal);
  await say(c, "あいさつを日本語にするね。まず src/greet.js を見てみる。");
  await tool(c, "read_file", { path: "src/greet.js" });
  await say(c, "return の文を日本語に書き換えるよ。");
  await tool(c, "write_file", { path: "src/greet.js", content: GREET_AFTER }, { seed: GREET_BEFORE });
  await sleep(1700, c.signal); // エディタが閉じるのを待つ
  await say(c, "動かして確かめてみる。");
  await tool(c, "run_command", { command: "node src/index.js" });
  await sleep(1800, c.signal);
  await say(c, "できたよ！あいさつが日本語になった。");
}

async function scriptTodo(c: Ctx) {
  c.emit({ type: "status", text: "考えています…" });
  await sleep(500, c.signal);
  await say(c, "TODOアプリを作るね。まずロジックを src/todo.js に書く。");
  await tool(c, "write_file", { path: "src/todo.js", content: TODO_AFTER }, { seed: TODO_BEFORE });
  await sleep(1700, c.signal);
  await say(c, "動かして確かめてみる。");
  await tool(c, "run_command", { command: "node src/todo.js" });
  await sleep(1800, c.signal);
  await say(c, "動いた。次はブラウザで見られる画面を public/index.html に書くね。");
  await tool(c, "write_file", { path: "public/index.html", content: INDEX_AFTER }, { seed: INDEX_BEFORE });
  await sleep(1700, c.signal);
  await say(c, "ブラウザで開いてみる。");
  c.emit({ type: "status", text: "ブラウザで確認しています…" });
  c.emit({ type: "browser", url: "/preview" });
  await sleep(5600, c.signal);
  await say(c, "できたよ！リストにやることを足したり、タップして完了にできる。");
}

async function scriptTwoAtOnce(c: Ctx) {
  c.emit({ type: "status", text: "考えています…" });
  await sleep(500, c.signal);
  await say(c, "エディタとターミナルを同時に動かすね。status.js を書き換えながら、並行して実行する。");
  // 書き換え（edit）を流したら待たずに、1.3 秒後に実行（run）を流す
  const writing = tool(c, "write_file", { path: "src/status.js", content: STATUS_AFTER }, { seed: STATUS_BEFORE, pace: false });
  const res = await writing;
  await sleep(1300, c.signal);
  c.emit({ type: "status", text: "動かしています…" });
  const run = await tool(c, "run_command", { command: "node src/status.js" });
  void res;
  void run;
  await sleep(Math.max(0, estimateEditMs(STATUS_BEFORE, STATUS_AFTER) - 1300), c.signal);
  await sleep(1800, c.signal);
  await say(c, "同時に動いてたでしょ？書き換えと実行が並行で進んだよ。");
}

// 表情のデモ用: 実行に失敗する（困り顔）
async function scriptFail(c: Ctx) {
  c.emit({ type: "status", text: "考えています…" });
  await sleep(500, c.signal);
  await say(c, "存在しないファイルを動かしてみるね。");
  await tool(c, "run_command", { command: "node src/nothing.js" });
  await sleep(2000, c.signal);
  await say(c, "あれ、動かなかった…ファイルが見つからないみたい。");
}

// 表情のデモ用: 実行を許さないコマンド（外部通信）を止める（驚き顔）
async function scriptBlocked(c: Ctx) {
  c.emit({ type: "status", text: "考えています…" });
  await sleep(500, c.signal);
  await say(c, "外に通信するコマンドを頼まれたらどうなるか、見せるね。");
  await tool(c, "run_command", { command: "curl example.com" });
  await sleep(2000, c.signal);
  await say(c, "これは安全のために実行しないよ。");
}

// ページを読む台本（ネットには出ない。画面の演出の確認用）
const EXAMPLE_HTML =
  `<!doctype html><html><head><title>Example Domain</title><meta charset="utf-8"><style>body{background:#eee;font-family:system-ui,sans-serif}div{width:600px;margin:5em auto;padding:2em;background:#fdfdff;border-radius:.5em;box-shadow:2px 3px 7px 2px rgba(0,0,0,.02)}a:link,a:visited{color:#38488f;text-decoration:none}</style></head><body><div><h1>Example Domain</h1><p>This domain is for use in illustrative examples in documents. You may use this domain in literature without prior coordination or asking for permission.</p><p><a href="https://www.iana.org/domains/example">More information...</a></p><p id="js" style="color:#999;font-size:12px"></p></div><script>document.getElementById("js").textContent="JavaScript も動いています";</script></body></html>`;

async function pageStep(c: Ctx) {
  const id = `m${++c.n}`;
  c.emit({ type: "tool_start", id, name: "fetch_url", args: { url: "https://example.com/" } });
  c.emit({ type: "status", text: "ページを読んでいます…" });
  await sleep(900, c.signal);
  c.emit({ type: "tool_end", id, ok: true, summary: "ページを読む example.com — 142 文字" });
  c.emit({
    type: "page",
    url: "https://example.com/",
    title: "Example Domain",
    text: "Example Domain\nThis domain is for use in illustrative examples in documents.\nYou may use this domain in literature without prior coordination or asking for permission.",
    html: EXAMPLE_HTML, // 本物と同じように、CSS と JS が効いた見た目で出る（モックの例）
  });
  await sleep(5200, c.signal);
}

async function searchStep(c: Ctx, query = "日本一高い山") {
  const sid = `m${++c.n}`;
  c.emit({ type: "tool_start", id: sid, name: "web_search", args: { query } });
  c.emit({ type: "status", text: "検索しています…" });
  await sleep(800, c.signal);
  c.emit({ type: "tool_end", id: sid, ok: true, summary: `「${query}」を検索 — 3 件（モック）` });
  c.emit({
    type: "search",
    query,
    engine: "モック",
    hits: [
      { title: "富士山 - Wikipedia", url: "https://ja.wikipedia.org/wiki/富士山", snippet: "富士山は、静岡県と山梨県にまたがる活火山。標高3,776m、日本最高峰。" },
      { title: "日本の山の標高ランキング", url: "https://example.com/mountains", snippet: "1位 富士山、2位 北岳、3位 奥穂高岳…（モックの例です）" },
      { title: "Example Domain", url: "https://example.com/", snippet: "This domain is for use in illustrative examples in documents.（モックの例です）" },
    ],
  });
  await sleep(4500, c.signal);
}

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#e8620a"/><circle cx="32" cy="32" r="14" fill="none" stroke="#fff" stroke-width="5"/></svg>`;

async function downloadStep(c: Ctx) {
  const file = "assets/logo.svg";
  const did = `m${++c.n}`;
  c.emit({ type: "tool_start", id: did, name: "download_file", args: { url: "https://example.com/logo.svg", path: file } });
  c.emit({ type: "status", text: "ダウンロードしています…" });
  await sleep(900, c.signal);
  // 本当に保存して、カードの「ダウンロード」ボタンを押せば取り出せるようにする
  const abs = path.join(WORKSPACE, file);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, LOGO_SVG, "utf8");
  c.emit({ type: "tool_end", id: did, ok: true, summary: `${file} に保存しました（モック）` });
  c.emit({ type: "saved", file, bytes: Buffer.byteLength(LOGO_SVG) });
}

async function scriptWeb(c: Ctx) {
  c.emit({ type: "status", text: "考えています…" });
  await sleep(500, c.signal);
  await say(c, "ネットのページを読んでみるね。");
  await pageStep(c);
  await say(c, "読めたよ。これは説明用の例のページだって。");
}

async function scriptSearch(c: Ctx) {
  c.emit({ type: "status", text: "考えています…" });
  await sleep(500, c.signal);
  await say(c, "キーワードで検索してみるね。");
  await searchStep(c);
  await say(c, "富士山（3,776m）が日本一高い山だよ。");
}

async function scriptDownload(c: Ctx) {
  c.emit({ type: "status", text: "考えています…" });
  await sleep(500, c.signal);
  await say(c, "ファイルをダウンロードするね。");
  await downloadStep(c);
  await say(c, "保存したよ。下のカードの「ダウンロード」で、自分の端末にも取り出せるよ。");
}

/** デスクトップへ移って、いろいろ開いて、またチャットへ戻る一連の流れ */
async function scriptDesktop(c: Ctx) {
  c.emit({ type: "status", text: "考えています…" });
  await sleep(500, c.signal);
  await say(c, "デスクトップへ移って、調べものと作業をするね。");
  await searchStep(c, "TODOアプリ 作り方");
  await pageStep(c);
  await downloadStep(c);
  await say(c, "調べて、ページも読んで、ファイルも保存したよ。チャットに戻ってきた。");
}

async function scriptHelp(c: Ctx) {
  c.emit({ type: "status", text: "考えています…" });
  await sleep(400, c.signal);
  await say(
    c,
    "いまはモックモードだよ（モデルなしで動く台本）。下のボタンから「挨拶を日本語にして」「TODOアプリを作って」「2つ同時に動かして」を試してみてね。表情を見たいときは「失敗して」「通信して」、ネット関係は「ページを読んで」「検索して」「ダウンロードして」、デスクトップへ移る流れは「デスクトップを使って」で試せるよ。",
  );
}

export async function runMock(opts: { prompt: string; emit: Emit; signal: AbortSignal }): Promise<void> {
  const { prompt, emit, signal } = opts;
  const c: Ctx = { emit, signal, n: 0 };
  const p = prompt.toLowerCase();
  let steps = 0;
  if (/挨拶|あいさつ|greet/.test(p)) {
    await scriptGreet(c);
    steps = 3;
  } else if (/todo|ＴＯＤＯ|とぅどぅ/.test(p)) {
    await scriptTodo(c);
    steps = 3;
  } else if (/失敗|エラー/.test(p)) {
    await scriptFail(c);
    steps = 1;
  } else if (/デスクトップ|でスクトップ|desktop/.test(p)) {
    await scriptDesktop(c);
    steps = 3;
  } else if (/検索|けんさく|調べて|search/.test(p)) {
    await scriptSearch(c);
    steps = 1;
  } else if (/ダウンロード|だうんろーど|download|保存して/.test(p)) {
    await scriptDownload(c);
    steps = 1;
  } else if (/ページ|ネット|ウェブ|web/.test(p)) {
    await scriptWeb(c);
    steps = 1;
  } else if (/通信|curl/.test(p)) {
    await scriptBlocked(c);
    steps = 1;
  } else if (/同時|2つ|２つ|ふたつ/.test(p)) {
    await scriptTwoAtOnce(c);
    steps = 2;
  } else {
    await scriptHelp(c);
  }
  if (!signal.aborted) emit({ type: "done", steps: steps || c.n });
}
