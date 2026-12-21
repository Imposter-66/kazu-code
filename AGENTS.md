# AGENTS.md — 踏んだ罠の記録

- reactStrictMode で effect が 2 回走る。アニメのループは「開始済みフラグ」で 2 回目を飛ばさず、完了 ID を記録して、打ち切り後は最初から再開できる形にする（EditorPane / TerminalPane）。
- `next dev` を動かしたまま `next build` しない（.next が壊れて CSS が 404 になる）。ビルド前に dev を止める。
- 書き込みアニメ中にウィンドウが閉じるとモデルが dispose される。try/finally で後始末し、キューは catch で止めない。
- ✕ など button 上で始まったドラッグでは setPointerCapture しない（クリックを奪われる）。
- ファイル保存 API は resolve して sandbox 配下か確認（パストラバーサル）。
- モックも本物と同じイベント列を流す。画面側にモック専用の分岐を作らない。
- Monaco は CDN ではなく `web/public/monaco`（predev/prebuild で自動コピー）から読む。ワーカーの都合で loader の vs パスは絶対 URL にする。
- サーバーのツール ID は依頼ごとに重なる（モックは m1 から）。画面側のキーには依頼番号を付ける。
- sandbox の初期ファイルはモックの台本が依存する。テストで書き換わったら元に戻す。
