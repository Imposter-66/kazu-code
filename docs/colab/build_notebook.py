"""kazu-mini.ipynb を作る。`python3 build_notebook.py` で、同じ場所に出力する。
セルの中身はこのファイルの CELLS に書いてある（編集してからもう一度実行すると、ノートブックが作り直される）。"""
import json, pathlib, textwrap

CELLS = []
def md(s): CELLS.append(("markdown", textwrap.dedent(s).strip("\n")))
def code(s): CELLS.append(("code", textwrap.dedent(s).strip("\n")))

md("""
# kazu-mini — ゼロから作る小さなモデル（Colab）

最初から（ランダムな重みから）学習させる、約 3000 万パラメータの小さな日本語モデルです。流れはこの順です。

1. 文章を集める（日本語の Wikipedia ＋ コード）
2. トークナイザ（文字の区切り方）を作る
3. 事前学習（日本語とコードの下地を作る）
4. ツールの使い方の学習（kazu の作業記録＋手作りの例）
5. 保存（Hugging Face へ送る）

**期待していいこと／いけないこと**
- 無料の GPU 数時間で作れる大きさなので、**物知りにも賢くもなりません**。日本語の文はたどたどしく、事実はよく間違えます。
- この段階の目標は、「自分で作ったモデルが、決まった形でツールを呼べる」ところまでの道を、通しで動かすことです。
- 本物の作業は、しばらく qwen3:8b のままです。

**始める前に**
- 上のメニュー「ランタイム」→「ランタイムのタイプを変更」→ **T4 GPU**
- 上から順に実行。途中で止まっても、保存した続きから再開できます（Colab は数時間で切れます）。
- Google ドライブにつなぐと（次のセルで聞かれます）、切れても学習結果が残ります。
""")

code("""
# 1. 道具を入れる（1〜2分）
!pip -q install transformers datasets sentencepiece huggingface_hub
""")

code("""
# 2. 設定。ここだけ変えれば、大きさや学習時間を変えられます
import os, time, json, math, random, glob, re, sys
TEST = os.environ.get("KAZU_MINI_TEST") == "1"     # 動作確認用（ふだんは使わない）

# --- モデルの大きさ（約 3400 万パラメータ）---
VOCAB    = 16000
D_MODEL  = 512
N_LAYER  = 8
N_HEAD   = 8
D_FF     = 1408
CTX      = 512          # 一度に見られる長さ（トークン）

# --- 学習の量 ---
PRETRAIN_MINUTES = 100        # 事前学習にかける時間（分）。長いほど少し賢くなる
JA_CHARS   = 250_000_000      # 日本語の文章の量（文字）
CODE_CHARS = 120_000_000      # コードの量（文字）
BATCH_TOKENS = 65536          # 1 回の更新で見るトークン数
LR = 6e-4

if TEST:   # 動作確認だけ（CPU で数十秒）
    VOCAB, D_MODEL, N_LAYER, N_HEAD, D_FF, CTX = 1200, 64, 2, 4, 128, 320
    PRETRAIN_MINUTES, BATCH_TOKENS, LR = 0.2, 2048, 3e-3

WORK = "/tmp/kazu-mini-test" if TEST else "/content/kazu-mini"
# Google ドライブにつなぐ（切れても残るように）。いやなら、この 4 行を消してください
if not TEST:
    from google.colab import drive
    drive.mount("/content/drive")
    WORK = "/content/drive/MyDrive/kazu-mini"
os.makedirs(WORK, exist_ok=True)
print("保存先:", WORK)

import torch
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
use_amp = DEVICE == "cuda"
print("デバイス:", DEVICE, torch.cuda.get_device_name(0) if DEVICE == "cuda" else "（GPU が使えていません。ランタイムのタイプを T4 GPU にしてください）")
""")

md("""
## 3. 文章を集める
日本語の Wikipedia と、コードを、Hugging Face のデータセットから流し読みして `corpus.jsonl` に貯めます（初回だけ。10〜25 分）。
- データセットの名前や中身は変わることがあります。取れなかったものは飛ばして、取れたものだけで進みます。日本語が 1 つも取れないときは、止まって知らせます。
- コードのうち、JavaScript / HTML / Python をたくさん入れたいときは、Hugging Face のトークン（`hf_…`）を入れてください（`bigcode/the-stack-smol` は、サイトで利用条件に同意したアカウントだけが読めます）。トークンは画面にもファイルにも残しません。
""")

code("""
# 3. 文章を集める
import getpass
from datasets import load_dataset

CORPUS = f"{WORK}/corpus.jsonl"

def _text_of(row):
    for k in ("text", "content", "code", "body"):
        v = row.get(k)
        if isinstance(v, str) and v.strip():
            return v
    return None

def take(sources, budget, tag, out, token=None):
    \"\"\"sources: [(name, config, {extra kwargs})]。取れた最初の 1 つを使い、budget 文字までを out に書く\"\"\"
    for name, cfg, extra in sources:
        try:
            ds = load_dataset(name, cfg, split="train", streaming=True, token=token, **extra)
            n = got = 0
            for row in ds:
                t = _text_of(row)
                if not t or len(t) < 80:
                    continue
                t = t[:20000]
                out.write(json.dumps({"t": t, "k": tag}, ensure_ascii=False) + "\\n")
                n += len(t); got += 1
                if n >= budget:
                    break
            if got:
                print(f"  {tag}: {name} から {got} 件 / {n/1e6:.0f}M 文字")
                return n
        except Exception as e:
            print(f"  {tag}: {name} は使えませんでした（{type(e).__name__}: {str(e)[:90]}）")
    return 0

if os.path.exists(CORPUS) and os.path.getsize(CORPUS) > 0:
    print("集め済みの", CORPUS, "を使います（作り直すなら、ファイルを消してください）")
elif TEST:
    # 動作確認: このリポジトリの文章で代用
    srcs = glob.glob("/home/claude/kazu/**/*.md", recursive=True) + glob.glob("/home/claude/kazu/server/src/*.ts") + glob.glob("/home/claude/kazu/web/lib/*.ts")
    with open(CORPUS, "w") as out:
        for p in srcs:
            if "node_modules" in p: continue
            t = open(p, encoding="utf8", errors="ignore").read()
            if len(t) > 80: out.write(json.dumps({"t": t[:20000], "k": "test"}, ensure_ascii=False) + "\\n")
else:
    hf_token = getpass.getpass("Hugging Face のトークン（なければ、そのまま Enter）: ").strip() or None
    JA = [("wikimedia/wikipedia", "20231101.ja", {}), ("range3/wiki40b-ja", None, {}), ("izumi-lab/wikipedia-ja-20230720", None, {})]
    CODE = []
    if hf_token:
        for d in ("data/javascript", "data/html", "data/python", "data/typescript", "data/css"):
            CODE.append(("bigcode/the-stack-smol", None, {"data_dir": d}))
    CODE += [("codeparrot/codeparrot-clean", None, {}), ("nampdn-ai/tiny-codes", None, {})]
    with open(CORPUS, "w") as out:
        ja = take(JA, JA_CHARS, "ja", out, hf_token)
        if ja == 0:
            raise SystemExit("日本語の文章が 1 つも取れませんでした。上のメッセージを見て、データセット名を変えてください。")
        code_n = 0
        if hf_token:   # the-stack-smol は言語ごとに別。同じ量ずつ取る
            per = CODE_CHARS // 5
            for d in CODE[:5]:
                code_n += take([d], per, "code", out, hf_token)
        if code_n == 0:
            code_n = take(CODE[-2:] if hf_token else CODE, CODE_CHARS, "code", out, hf_token)
        print("コードは", "取れました" if code_n else "取れませんでした（日本語だけで進みます）")
print("corpus:", os.path.getsize(CORPUS) / 1e6, "MB")
""")

md("## 4. トークナイザ（文字の区切り方）を作る")

code("""
# 4. トークナイザ。特別な印（会話やツール呼び出しの区切り）も、ここで 1 つの文字として登録する
import sentencepiece as spm

SPECIALS = ["<|system|>", "<|user|>", "<|assistant|>", "<|tool|>", "<|end|>", "<tool_call>", "</tool_call>"]
SP_PREFIX = f"{WORK}/tok"
if not os.path.exists(SP_PREFIX + ".model"):
    TXT = f"{WORK}/tok_train.txt"
    with open(CORPUS) as f, open(TXT, "w") as g:
        for i, line in enumerate(f):
            t = json.loads(line)["t"][:3000].replace("\\n", " ⏎ ")   # 改行も 1 つの文字として覚える
            g.write(t + "\\n")
            if i > 400_000: break
    spm.SentencePieceTrainer.train(
        input=TXT, model_prefix=SP_PREFIX, vocab_size=VOCAB, model_type="bpe",
        character_coverage=0.9995, byte_fallback=True, user_defined_symbols=SPECIALS,
        pad_id=3, unk_id=0, bos_id=1, eos_id=2, input_sentence_size=1_500_000, shuffle_input_sentence=True,
        split_digits=True, allow_whitespace_only_pieces=True, remove_extra_whitespaces=False, normalization_rule_name="identity",
        hard_vocab_limit=False)
sp = spm.SentencePieceProcessor(model_file=SP_PREFIX + ".model")
V = sp.get_piece_size()
ID = {s: sp.piece_to_id(s) for s in SPECIALS}
print("語彙:", V, " 特別な印:", ID)

NL = "⏎"
def enc(text):  # 改行は ⏎ に置き換えてから区切る
    return sp.encode(text.replace("\\n", NL))
def dec(ids):
    return sp.decode(list(ids)).replace(NL, "\\n")
print(enc("こんにちは\\nHello <|end|>"), "→", dec(enc("こんにちは\\nHello <|end|>")))
""")

md("## 5. 文章を数字に直して、まとめて保存")

code("""
# 5. 数字（トークン）の列にして、1 本の長い列として保存
import numpy as np
BIN = f"{WORK}/train.bin"
if not os.path.exists(BIN):
    arr = []
    total = 0
    with open(CORPUS) as f:
        buf = []
        for line in f:
            buf.append(json.loads(line)["t"].replace("\\n", NL))
            if len(buf) >= 2000:
                for ids in sp.encode(buf): arr.append(np.array(ids + [2], dtype=np.uint16)); total += len(ids) + 1
                buf = []
        if buf:
            for ids in sp.encode(buf): arr.append(np.array(ids + [2], dtype=np.uint16)); total += len(ids) + 1
    np.concatenate(arr).tofile(BIN)
    del arr
data = np.memmap(BIN, dtype=np.uint16, mode="r")
n_val = max(CTX * 8, len(data) // 100)
train_data, val_data = data[:-n_val], data[-n_val:]
print(f"トークン: 学習 {len(train_data)/1e6:.1f}M / 確認用 {len(val_data)/1e6:.2f}M")
if len(train_data) < CTX * 4: raise SystemExit("文章が少なすぎます")
""")

md("## 6. モデルを作って、事前学習（ここが一番長い）")

code("""
# 6. モデル（Llama と同じ作り。あとで GGUF にして Ollama で動かせる形）
from transformers import LlamaConfig, LlamaForCausalLM
cfg = LlamaConfig(vocab_size=V, hidden_size=D_MODEL, intermediate_size=D_FF, num_hidden_layers=N_LAYER,
                  num_attention_heads=N_HEAD, num_key_value_heads=max(1, N_HEAD // 2), max_position_embeddings=CTX,
                  rms_norm_eps=1e-5, rope_theta=10000.0, tie_word_embeddings=True,
                  bos_token_id=1, eos_token_id=2, pad_token_id=3, attention_dropout=0.0)
model = LlamaForCausalLM(cfg).to(DEVICE)
print(f"パラメータ: {sum(p.numel() for p in model.parameters())/1e6:.1f}M")
""")

code("""
# 6'. 事前学習ループ。時間で区切る（PRETRAIN_MINUTES）。10 分ごとに保存して、切れたら続きから
CK = f"{WORK}/pretrain.pt"
use_amp = DEVICE == "cuda"
scaler = torch.amp.GradScaler(enabled=use_amp)
decay = [p for n, p in model.named_parameters() if p.dim() >= 2]
nodecay = [p for n, p in model.named_parameters() if p.dim() < 2]
opt = torch.optim.AdamW([{"params": decay, "weight_decay": 0.1}, {"params": nodecay, "weight_decay": 0.0}], lr=LR, betas=(0.9, 0.95), fused=(DEVICE == "cuda"))

MICRO = 16 if DEVICE == "cuda" else 4
ACCUM = max(1, BATCH_TOKENS // (MICRO * CTX))
rng = np.random.default_rng(0)

def get_batch(src, bs):
    ix = rng.integers(0, len(src) - CTX - 1, size=bs)
    x = np.stack([src[i:i + CTX] for i in ix]).astype(np.int64)
    y = np.stack([src[i + 1:i + 1 + CTX] for i in ix]).astype(np.int64)
    return torch.from_numpy(x).to(DEVICE), torch.from_numpy(y).to(DEVICE)

@torch.no_grad()
def val_loss(n=20):
    model.eval(); ls = []
    for _ in range(n):
        x, y = get_batch(val_data, MICRO)
        with torch.autocast(DEVICE, dtype=torch.float16, enabled=use_amp):
            ls.append(model(x, labels=y).loss.item())
    model.train(); return sum(ls) / len(ls)

spent, step = 0.0, 0     # すでに学習に使った秒数と、更新の回数（再開用）
if os.path.exists(CK):
    st = torch.load(CK, map_location=DEVICE)
    model.load_state_dict(st["model"]); opt.load_state_dict(st["opt"]); spent, step = st["spent"], st["step"]
    print(f"保存した続きから再開: {step} 回 / {spent/60:.0f} 分")
def save_ck():
    torch.save({"model": model.state_dict(), "opt": opt.state_dict(), "spent": spent, "step": step}, CK + ".tmp"); os.replace(CK + ".tmp", CK)

TOTAL = PRETRAIN_MINUTES * 60
t_last_save = time.time(); t_run = time.time(); spent0 = spent
model.train()
while spent < TOTAL:
    frac = spent / TOTAL
    lr = LR * min(1.0, (step + 1) / 200) * (0.1 + 0.9 * 0.5 * (1 + math.cos(math.pi * frac)))
    for g in opt.param_groups: g["lr"] = lr
    for _ in range(ACCUM):
        x, y = get_batch(train_data, MICRO)
        with torch.autocast(DEVICE, dtype=torch.float16, enabled=use_amp):
            loss = model(x, labels=y).loss / ACCUM
        scaler.scale(loss).backward()
    scaler.unscale_(opt); torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
    scaler.step(opt); scaler.update(); opt.zero_grad(set_to_none=True)
    step += 1
    spent = spent0 + (time.time() - t_run)
    if step % (5 if TEST else 100) == 0:
        print(f"更新 {step:5d} | {spent/60:5.1f}分 | 損失 {loss.item()*ACCUM:.3f} | 確認用 {val_loss():.3f} | lr {lr:.1e}")
    if time.time() - t_last_save > (3600 if TEST else 600):
        save_ck(); t_last_save = time.time()
save_ck()
print("事前学習おわり。確認用の損失:", round(val_loss(), 3), "（小さいほどよい。日本語の小モデルで 3.0 前後なら、ふつうの出来）")
""")

code("""
# 7. 試しに書かせてみる（事前学習だけでは、続きを書くだけです）
@torch.no_grad()
def generate(prompt, n=80, temp=0.8, top_k=40, stop=None):
    ids = [1] + enc(prompt)
    x = torch.tensor([ids], device=DEVICE)
    model.eval()
    for _ in range(n):
        with torch.autocast(DEVICE, dtype=torch.float16, enabled=use_amp):
            logits = model(x[:, -CTX:]).logits[0, -1].float()
        logits = logits / max(temp, 1e-4)
        v, _ = torch.topk(logits, min(top_k, logits.numel())); logits[logits < v[-1]] = -float("inf")
        nxt = torch.multinomial(torch.softmax(logits, -1), 1)
        x = torch.cat([x, nxt[None]], 1)
        if stop is not None and nxt.item() == stop: break
    model.train()
    return dec(x[0, 1:].tolist())

for p in ["日本で一番高い山は", "def hello():", "<!doctype html>"]:
    print("▶", p, "\\n", generate(p, 60), "\\n")
""")

md("""
## 8. ツールの使い方を教える（追加学習）
事前学習のあとは、会話の形（`<|user|>…<|end|><|assistant|>…`）と、ツールの呼び方（`<tool_call>{…}</tool_call>`）を教えます。
- 手作りの例（ファイルを作る・読む・一覧・コマンド・ふつうの質問）を、自動で何千個か作ります。
- kazu の画面の「学習データ」→「よいものを取り出す」で保存した JSONL があれば、ここでアップロードします（なくても進みます）。
""")

code("""
# 8. ツール学習用のデータを作る
SFT_SYSTEM = "あなたはkazu。コードを書き換えるAIです。ツール: list_dir, read_file, write_file, run_command。必要なときは <tool_call>{\\"name\\":…,\\"arguments\\":{…}}</tool_call> の形で呼ぶ。"
WRITE_INSTR = lambda f: f"{f} の全文だけを出力してください。説明・前置き・コードフェンス（```）は付けず、ファイルの中身そのものだけを書いてください。既存のファイルを直すときは、直した後の全文を書いてください。"

def call(name, **args): return {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": name, "arguments": args}}]}
def U(t): return {"role": "user", "content": t}
def A(t): return {"role": "assistant", "content": t}
def T(t): return {"role": "tool", "content": t}

rnd = random.Random(1)
# 学習に使う名前・言い方と、力試し（評価）にだけ使う名前・言い方を、分けておく（ここが重なると、覚えただけかどうか分からない）
TRAIN_WORDS = ["index","app","main","game","memo","timer","calc","sample","test","hello","note","todo","clock","gacha","janken","blog","shop","menu","chat","map","list","form",
               "slider","card","data","draw","paint","music","weather","profile","login","counter","stopwatch","dice","score","lesson","diary","recipe","budget","album"]
EVAL_WORDS  = ["quiz","util","puzzle","bmi","omikuji","shiritori","calendar","tetris","fortune","wallet"]
SUFFIX = ["", "", "", "2", "_v2", "-app", "_old", "1"]
EXTS = ["html", "html", "js", "js", "py", "py", "css"]
TITLES = ["ストップウォッチ","TODO リスト","カウンター","メモ帳","じゃんけん","電卓","時計","ガチャ","クイズ","天気メモ","家計簿","日記","レシピ帳","単語帳","サイコロ","おみくじ","タイマー","スコア表","名刺","ブログ"]
EVAL_TITLES = ["しりとり","BMI 計算","カレンダー","占い","パズル"]

CONS = list("bdfghjklmnprstwyz") + ["ch", "sh", "ts", "ky", "ry"]
VOW = list("aiueo")
def pseudo(r): return "".join(r.choice(CONS) + r.choice(VOW) for _ in range(r.randint(2, 4)))      # kotasu のような、存在しない名前
def letters(r): return "".join(r.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(r.randint(3, 8)))  # xmqpd のような、でたらめな名前
def word(r, real):
    x = r.random()
    return r.choice(real) if x < 0.3 else pseudo(r) if x < 0.7 else letters(r)   # 名前を覚えさせず、「写す」ことを覚えさせる
def fname(words, r=None, exts=None):
    r = r or rnd
    return word(r, words) + r.choice(SUFFIX) + "." + r.choice(exts or EXTS)

def html_body(t): return (f"<!doctype html>\\n<html lang=\\"ja\\">\\n<head>\\n<meta charset=\\"utf-8\\">\\n<title>{t}</title>\\n<style>\\nbody {{ font-family: sans-serif; margin: 2rem; }}\\nbutton {{ padding: .5rem 1rem; }}\\n</style>\\n</head>\\n<body>\\n<h1>{t}</h1>\\n<button id=\\"btn\\">押す</button>\\n<p id=\\"out\\">0</p>\\n<script>\\nlet n = 0;\\ndocument.getElementById('btn').onclick = () => {{\\n  n++;\\n  document.getElementById('out').textContent = n;\\n}};\\n</script>\\n</body>\\n</html>\\n")
def py_body(t): return f"# {t}\\n\\ndef main():\\n    print('{t}')\\n\\n\\nif __name__ == '__main__':\\n    main()\\n"
def js_body(t): return f"// {t}\\nfunction main() {{\\n  console.log('{t}');\\n}}\\n\\nmain();\\n"
def css_body(t): return f"/* {t} */\\nbody {{\\n  font-family: sans-serif;\\n  margin: 2rem;\\n  background: #fafafa;\\n}}\\n\\nh1 {{\\n  color: #e8620a;\\n}}\\n"
def body_for(path, t):
    ext = path.rsplit(".", 1)[1]
    return {"html": html_body, "py": py_body, "js": js_body, "css": css_body}[ext](t)

CREATE = ["{p} に{t}を作って", "{t}の{p}を作成して", "{p} を作って。{t}です", "{t}を{p}として書いて", "{p} を新しく作って（{t}）", "{p} という名前で{t}を作ってください",
          "{t}がほしい。{p} に書いて", "{p} に{t}のコードを書いて", "{t}を作りたい。ファイル名は {p} で", "{p} を作成。内容は{t}"]
READ = ["{p} を読んで", "{p} の中身を教えて", "{p} には何が書いてある？", "{p} を見せて", "{p} を開いて中身を確認して", "{p} の内容は？", "{p} がどうなってるか見て"]
LIST = ["ファイルの一覧を見せて", "どんなファイルがある？", "いまあるファイルは？", "フォルダの中を見せて", "ls して", "ここに何がある？", "ファイル一覧"]
RUN  = ["{p} を実行して", "{p} を動かして", "{p} を走らせて", "{p} を実行してみて", "{p} を起動して"]
EDIT = ["{p} のタイトルを「{t}」に変えて", "{p} を直して。見出しを{t}にしたい", "{p} の見出しを{t}に変更して", "{p} を書き換えて、{t}にして"]
# 評価だけに使う言い方（学習には出てこない）
E_CREATE = ["{p} に{t}を書いてほしい", "{t}ってやつを {p} でお願い", "{p} 作成してもらえる？ 内容は{t}", "{p} へ{t}を実装して"]
E_READ   = ["{p} の中身を見たい", "{p} って何が入ってる？", "{p} を確認させて", "{p} をちょっと見てほしい"]
E_LIST   = ["このフォルダに何がある？", "中身の一覧がほしい", "何のファイルが置いてある？"]
E_RUN    = ["{p} をうごかしてみて", "{p} を実行してほしい", "{p} を試しに走らせて"]

READ_V = ["読んで", "見せて", "開いて", "確認して", "教えて", "表示して", "チェックして", "見て"]
RUN_V = ["実行して", "動かして", "走らせて", "起動して", "実行してみて", "テストして"]
MORE_READ = [t.format(v=v) for v in READ_V for t in ("{{p}} を{v}", "{{p}} の中身を{v}", "{{p}} の内容を{v}")]
MORE_RUN = [t.format(v=v) for v in RUN_V for t in ("{{p}} を{v}", "{{p}} {v}")]
READ += MORE_READ; RUN += MORE_RUN
LIST += ["ファイルを一覧にして", "ディレクトリの中身は？", "何が置いてあるか見せて", "いま何のファイルがある？", "ファイルを全部見せて", "フォルダの一覧を出して"]

def run_cmd(path): return ("node " if path.endswith(".js") else "python3 ") + path
examples = []   # (messages, 「中身を書く」の追加例 or None)
for _ in range(4200):
    p = fname(TRAIN_WORDS); t = rnd.choice(TITLES)
    if p.endswith(".py") or p.endswith(".js") or p.endswith(".html") or p.endswith(".css"):
        ask = rnd.choice(CREATE).format(p=p, t=t)
        msgs = [U(ask), call("write_file", path=p), T(f"{p} を書き込みました"), A(rnd.choice([f"{p} を作りました。", f"{p} に書きました。確認してください。", f"できました。{p} に保存しました。"]))]
        examples.append((msgs, (p, body_for(p, t), [U(ask), call("write_file", path=p)])))
for _ in range(900):
    p = fname(TRAIN_WORDS); c = rnd.choice(["const a = 1;", "print('hi')", "<p>こんにちは</p>", "console.log(42)", "body { margin: 0; }"])
    examples.append(([U(rnd.choice(READ).format(p=p)), call("read_file", path=p), T(c), A(rnd.choice([f"{p} には「{c}」と書いてあります。", f"中身は「{c}」です。"]))], None))
for _ in range(500):
    fs_ = rnd.sample([fname(TRAIN_WORDS) for _ in range(8)], 3)
    examples.append(([U(rnd.choice(LIST)), call("list_dir", path="."), T("\\n".join(fs_)), A("あるのは " + "、".join(fs_) + " です。")], None))
for _ in range(600):
    p = rnd.choice([fname(TRAIN_WORDS) for _ in range(4)])
    p = p if not p.endswith(".css") else p.replace(".css", ".py")
    out = rnd.choice(["42", "hello", "完了", "OK", "0"])
    examples.append(([U(rnd.choice(RUN).format(p=p)), call("run_command", command=run_cmd(p)), T(out), A(rnd.choice([f"実行しました。出力は「{out}」です。", f"動かしたら「{out}」と出ました。"]))], None))
# 「読んでから直す」例（kazu がファイルを書き換えるときの流れ）
for _ in range(700):
    p = fname(TRAIN_WORDS); t = rnd.choice(TITLES)
    old = body_for(p, rnd.choice(TITLES)); ask = rnd.choice(EDIT).format(p=p, t=t)
    new = body_for(p, t)
    msgs = [U(ask), call("read_file", path=p), T(old), call("write_file", path=p), T(f"{p} を書き込みました"), A(f"{p} を直しました。")]
    examples.append((msgs, (p, new, [U(ask), call("read_file", path=p), T(old), call("write_file", path=p)])))
QA = [("日本で一番高い山は？", "富士山です。標高は3776メートルです。"), ("日本の首都は？", "東京です。"), ("1+1は？", "2です。"), ("こんにちは", "こんにちは。何を作りますか？"),
      ("あなたは誰？", "kazuです。コードを書き換えるAIです。"), ("ありがとう", "どういたしまして。"), ("JavaScriptとは？", "ウェブページを動かすためのプログラミング言語です。"),
      ("Pythonとは？", "読みやすい書き方が特徴のプログラミング言語です。"), ("HTMLとは？", "ウェブページの骨組みを書くための言語です。"), ("地球は何番目の惑星？", "太陽から3番目の惑星です。"),
      ("CSSとは？", "ウェブページの見た目を整えるための言語です。"), ("できることを教えて", "ファイルを読む、書く、一覧を見る、コマンドを動かす、ができます。"), ("おはよう", "おはようございます。今日は何をしましょう？"),
      ("日本で一番長い川は？", "信濃川です。"), ("1年は何日？", "365日です。うるう年は366日です。")]
for _ in range(400):
    q, a = rnd.choice(QA); examples.append(([U(q), A(a)], None))

# kazu の作業記録（任意）
TRACES = []
tp = os.environ.get("KAZU_TRACES")
if not tp and not TEST:
    try:
        from google.colab import files
        print("kazu の「学習データ」から取り出した .jsonl があれば選んでください（なければキャンセル）")
        up = files.upload(); tp = next(iter(up)) if up else None
    except Exception: tp = None
if tp and os.path.exists(tp):
    for line in open(tp):
        try: j = json.loads(line)
        except Exception: continue
        ms = j.get("messages", [])
        if len(ms) < 3 or ms[0]["role"] != "system": continue
        clean = []
        for m in ms[1:]:
            c = (m.get("content") or "")[:1500]
            clean.append({**{k: v for k, v in m.items() if k != "content"}, "content": c})
        TRACES.append(([m for m in clean], None) if "tools" in j else (clean, None))
    print("kazu の作業記録:", len(TRACES), "件")

def render(msgs, system=SFT_SYSTEM):
    \"\"\"会話を 1 本のトークン列にする。学習するのは assistant の部分だけ（labels の -100 は、学習しない印）\"\"\"
    ids, lab = [1], [-100]
    def add(text_ids, learn):
        ids.extend(text_ids); lab.extend(text_ids if learn else [-100] * len(text_ids))
    add([ID["<|system|>"]] + enc(system) + [ID["<|end|>"]], False)
    for m in msgs:
        if m["role"] == "user":
            add([ID["<|user|>"]] + enc(m["content"]) + [ID["<|end|>"]], False)
        elif m["role"] == "tool":
            add([ID["<|tool|>"]] + enc(m["content"]) + [ID["<|end|>"]], False)
        elif m["role"] == "assistant":
            if m.get("tool_calls"):
                fn = m["tool_calls"][0]["function"]
                body = json.dumps({"name": fn["name"], "arguments": fn["arguments"]}, ensure_ascii=False)
                add([ID["<|assistant|>"]], False)
                add([ID["<tool_call>"]] + enc(body) + [ID["</tool_call>"], ID["<|end|>"]], True)
            else:
                add([ID["<|assistant|>"]], False)
                add(enc(m["content"]) + [ID["<|end|>"]], True)
    return ids, lab

sft = []
for msgs, w in examples:
    sft.append(render(msgs))
    if w:   # 「ファイルの全文だけを書く」例（kazu のライブ書き込みと同じ形）
        path, body, ctx = w
        sft.append(render(ctx + [U(WRITE_INSTR(path)), A(body)]))
for msgs, _ in TRACES * 3:
    try: sft.append(render(msgs))
    except Exception: pass
n_all = len(sft)
sft = [(i, l) for i, l in sft if len(i) <= CTX]
random.Random(2).shuffle(sft)
print(f"ツール学習の例: {len(sft)} 件（長すぎて除いたもの {n_all - len(sft)} 件）")
if len(sft) < 100: raise SystemExit("ツール学習の例が少なすぎます。CTX を大きくするか、作業記録の長さを確認してください")
""")

code("""
# 8'. ツール学習（追加学習）。時間は数分
# いつも「事前学習のあと」のモデルから始める（ツール学習を何度やり直しても、二重にならない）
st0 = torch.load(f"{WORK}/pretrain.pt", map_location=DEVICE)
model.load_state_dict(st0["model"]); del st0
scaler = torch.amp.GradScaler(enabled=use_amp)
SFT_EPOCHS = 1 if TEST else 4
SFT_LR = 3e-3 if TEST else 1.5e-4
sft_opt = torch.optim.AdamW(model.parameters(), lr=SFT_LR, betas=(0.9, 0.95), weight_decay=0.0)
BS = 4 if TEST else 16
steps_total = SFT_EPOCHS * (len(sft) // BS)
k = 0
model.train()
for ep in range(SFT_EPOCHS):
    random.Random(ep).shuffle(sft)
    for i in range(0, len(sft) - BS + 1, BS):
        batch = sft[i:i + BS]; L = max(len(a) for a, _ in batch)
        x = torch.tensor([a + [3] * (L - len(a)) for a, _ in batch], device=DEVICE)
        y = torch.tensor([b + [-100] * (L - len(b)) for _, b in batch], device=DEVICE)
        att = torch.tensor([[1] * len(a) + [0] * (L - len(a)) for a, _ in batch], device=DEVICE)
        for g in sft_opt.param_groups: g["lr"] = SFT_LR * 0.5 * (1 + math.cos(math.pi * k / max(1, steps_total)))
        with torch.autocast(DEVICE, dtype=torch.float16, enabled=use_amp):
            loss = model(input_ids=x, attention_mask=att, labels=y).loss
        scaler.scale(loss).backward(); scaler.unscale_(sft_opt); torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        scaler.step(sft_opt); scaler.update(); sft_opt.zero_grad(set_to_none=True); k += 1
        if k % (5 if TEST else 50) == 0: print(f"ツール学習 {ep+1}/{SFT_EPOCHS} 更新 {k}/{steps_total} 損失 {loss.item():.3f}")
torch.save({"model": model.state_dict()}, f"{WORK}/sft.pt")
print("ツール学習おわり")
""")

code("""
# 9. 試す。ツールを呼べるか（<tool_call>…</tool_call> が出るか）を数えます
def chat(user, system=SFT_SYSTEM, n=120):
    ids = [1, ID["<|system|>"]] + enc(system) + [ID["<|end|>"], ID["<|user|>"]] + enc(user) + [ID["<|end|>"], ID["<|assistant|>"]]
    x = torch.tensor([ids], device=DEVICE); model.eval()
    with torch.no_grad():
        for _ in range(n):
            with torch.autocast(DEVICE, dtype=torch.float16, enabled=use_amp):
                lg = model(x[:, -CTX:]).logits[0, -1].float()
            nxt = lg.argmax().item()
            x = torch.cat([x, torch.tensor([[nxt]], device=DEVICE)], 1)
            if nxt == ID["<|end|>"]: break
    model.train()
    return sp.decode(x[0, len(ids):].tolist()).replace(NL, "\\n")

def judge(q, a, want):
    want_file = re.search(r"[\\w-]+\\.(?:html|js|py|css)", q)   # 依頼にあるファイル名が、呼び出しの path / command に入っているか
    if want is None: return "<tool_call>" not in a
    return f'"name": "{want}"' in a and (want_file is None or want_file.group(0) in a)

tests = [("memo.html にメモ帳を作って", "write_file"), ("app.js を読んで", "read_file"), ("ファイルの一覧を見せて", "list_dir"), ("main.py を実行して", "run_command"), ("日本で一番高い山は？", None),
         # 学習で見ていない言い方・名前
         ("quiz.html にクイズゲームを書いてほしい", "write_file"), ("util.js の中身を見たい", "read_file"), ("このフォルダに何がある？", "list_dir")]
ok = 0
for q, want in tests:
    a = chat(q); good = judge(q, a, want)
    ok += good; print("✓" if good else "✗", q, "→", a[:140].replace("\\n", " "))
print(f"手で作った問題: {ok}/{len(tests)} 合格\\n")

# 自動の力試し。名前も言い方も、学習には出てこないものだけで作る
ev = random.Random(99); EV = []
for _ in range(16): p = fname(EVAL_WORDS, ev); EV.append(("作る", ev.choice(E_CREATE).format(p=p, t=ev.choice(EVAL_TITLES)), "write_file"))
for _ in range(12): p = fname(EVAL_WORDS, ev, ["html", "js", "py"]); EV.append(("読む", ev.choice(E_READ).format(p=p), "read_file"))
for _ in range(6):  EV.append(("一覧", ev.choice(E_LIST), "list_dir"))
for _ in range(8):  p = fname(EVAL_WORDS, ev, ["js", "py"]); EV.append(("実行", ev.choice(E_RUN).format(p=p), "run_command"))
score = {}
for kind, q, want in EV:
    good = judge(q, chat(q), want); r = score.setdefault(kind, [0, 0]); r[0] += good; r[1] += 1
    if not good and r[1] - r[0] <= 2: print("✗", kind, q, "→", chat(q)[:110].replace("\\n", " "))
for k, (g, n) in score.items(): print(f"見ていない言い方 {k}: {g}/{n}")
print(f"合計: {sum(g for g, n in score.values())}/{len(EV)}（ツールの種類とファイル名の両方が合っているもの）")
""")

md("""
## 10. 保存して、Hugging Face へ送る
- `kazu-mini` フォルダに、モデルと `tokenizer.model` を保存します（ドライブにつないでいれば、そこに残ります）。
- Hugging Face に送ると、次のステップ（GGUF にして Ollama で動かす）で使えます。トークンは画面にもファイルにも残しません。送りたくなければ、最後のセルは実行しなくて大丈夫です。
""")

code("""
# 10. 保存
OUT = f"{WORK}/kazu-mini"
os.makedirs(OUT, exist_ok=True)
model.save_pretrained(OUT, safe_serialization=True)
import shutil; shutil.copy(SP_PREFIX + ".model", f"{OUT}/tokenizer.model")
json.dump({"specials": ID, "ctx": CTX, "system": SFT_SYSTEM}, open(f"{OUT}/kazu.json", "w"), ensure_ascii=False)
print("保存しました:", OUT, os.listdir(OUT))
""")

code("""
# 10'. Hugging Face へ送る（任意）。リポジトリは「非公開」で作ります
from huggingface_hub import HfApi
tok = getpass.getpass("Hugging Face のトークン（write 権限。送らないなら Enter）: ").strip()
if tok:
    api = HfApi(token=tok); me = api.whoami()["name"]
    repo = f"{me}/kazu-mini"
    api.create_repo(repo, private=True, exist_ok=True)
    api.upload_folder(folder_path=OUT, repo_id=repo)
    print("送りました（非公開）: https://huggingface.co/" + repo)
else:
    print("送らずに終わります")
""")

nb = {
    "cells": [
        {"cell_type": t, "metadata": {}, "source": s.splitlines(True),
         **({"outputs": [], "execution_count": None} if t == "code" else {})}
        for t, s in CELLS
    ],
    "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
                 "accelerator": "GPU", "colab": {"provenance": [], "gpuType": "T4"}},
    "nbformat": 4, "nbformat_minor": 5,
}
here = pathlib.Path(__file__).parent
(here / "kazu-mini.ipynb").write_text(json.dumps(nb, ensure_ascii=False, indent=1), encoding="utf8")
# テスト用に、コードセルだけを順に実行できる .py も作る（リポジトリには入れない）
if __import__("os").environ.get("EMIT_PY"):
    (pathlib.Path(__import__("os").environ["EMIT_PY"])).write_text("\n\n".join("# ---- cell ----\n" + s for t, s in CELLS if t == "code"), encoding="utf8")
print("書きました:", here / "kazu-mini.ipynb", len(CELLS), "セル")
