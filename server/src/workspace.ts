import path from "node:path";
import { fileURLToPath } from "node:url";

export const WORKSPACE = path.resolve(
  process.env.KAZU_WORKSPACE ?? fileURLToPath(new URL("../../sandbox", import.meta.url)),
);
