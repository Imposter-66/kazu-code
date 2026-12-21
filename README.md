# kazu code

コードを直接書き換えるコーディングAI「kazu」のWebアプリ。必要なときだけエディタ／ターミナル／ブラウザを開いて作業し、終わったら閉じる。

## 起動
```
npm install
npm run dev:mock   # モデルなし（台本）。http://localhost:3000
npm run dev        # 本物のモデル（Ollama）
npm run build && npm run start
```

## 環境変数（server）
| 名前 | 意味 |
|---|---|
| KAZU_MOCK=1 | 台本モード |
| OLLAMA_URL / KAZU_MODEL | モデルの接続先（既定 http://127.0.0.1:11434 / qwen2.5-coder:7b） |
| KAZU_WORKSPACE | sandbox のパス |
| KAZU_TOKEN | 設定すると x-kazu-token ヘッダ必須（不一致は 401） |

## デプロイ
- web: Vercel（Root Directory = `web`、環境変数 `KAZU_BACKEND` にサーバーのURL）
- server + Ollama: 別ホスト（`/api` と `/preview` は web の rewrites 経由）

顔・手の画像は `web/public/kazu-face.png` / `kazu-hand.png` を差し替えるだけで変わる。
