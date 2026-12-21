// Monaco を CDN ではなく自前で配信する（オフラインでも動き、Vercel でもそのまま配れる）
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pkg = path.dirname(require.resolve("monaco-editor/package.json"));
const src = path.join(pkg, "min", "vs");
const dest = path.join(here, "..", "public", "monaco", "vs");
if (!existsSync(src)) throw new Error("monaco-editor が見つかりません: " + src);
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });
console.log("monaco → public/monaco/vs");
