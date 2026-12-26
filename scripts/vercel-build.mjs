// `npm run vercel-build` (Vercel runs it instead of `build`): the files visitors load directly go to public/, where
// Vercel sends them without asking the Python server. On a computer server/server.py sends them itself.
import { cpSync, rmSync } from "node:fs";

for (const dir of ["css", "js", "assets"]) {
  rmSync(`public/${dir}`, { recursive: true, force: true });
  cpSync(dir, `public/${dir}`, { recursive: true });
}
