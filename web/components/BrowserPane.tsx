"use client";

/** /preview を iframe で表示 */
export function BrowserPane({ nonce }: { nonce: number }) {
  return (
    <div className="browser">
      <div className="browser-bar">
        <span className="browser-dot" />
        <span className="browser-url">localhost / preview</span>
      </div>
      <div className="browser-view">
        <iframe
          key={nonce}
          title="プレビュー"
          src={`/preview?t=${nonce}`}
          sandbox="allow-scripts allow-forms"
        />
      </div>
    </div>
  );
}
