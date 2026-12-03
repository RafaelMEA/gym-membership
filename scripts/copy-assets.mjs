// `tsc` compiles TypeScript only — EJS views, built CSS, JS and gym photos
// stay in src/. app.ts resolves them relative to its own location, so dist/
// needs its own copies or the production build 500s on views and 404s on
// /static and /assets. Run automatically by `npm run build`.
import { cp } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

for (const dir of ["views", "public", "assets"]) {
  const from = path.join(root, "src", dir);
  const to = path.join(root, "dist", dir);
  await cp(from, to, { recursive: true, force: true });
  console.log(`copied src/${dir} -> dist/${dir}`);
}
