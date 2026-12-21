// 画面（Vercel）→ モデル/サーバー（別ホスト）は KAZU_BACKEND で繋ぐ。
// ブラウザからは同じオリジンの /api と /preview に見える（CORS を気にしなくてよい）。
const backend = (process.env.KAZU_BACKEND || "http://localhost:8787").replace(/\/$/, "");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  compress: false, // SSE をまとめて送らず、流れるまま届ける
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${backend}/api/:path*` },
      { source: "/preview", destination: `${backend}/preview` },
      { source: "/preview/:path*", destination: `${backend}/preview/:path*` },
    ];
  },
};

export default nextConfig;
