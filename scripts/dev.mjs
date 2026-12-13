// `npm run dev`: starts the platform server (server/server.py) and Next.js together.
// Next.js shows the platform on http://localhost:3000 through the rewrites in next.config.ts.
// Options are passed on to Next.js, e.g. `npm run dev -- -p 3001`.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const configFile = join(root, "server", "config.json");
const config = existsSync(configFile) ? JSON.parse(readFileSync(configFile, "utf8")) : {};
const port = process.env.AUTOLAXY_PORT || String(config.port || 8000);
const env = { ...process.env, AUTOLAXY_PORT: port };

let platform = null;
let next = null;
let stopping = false;

function kill(child) {
  if (!child || child.exitCode !== null) return;
  // On Windows, kill() would leave the programs started by the child running.
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill();
}

function stop(code) {
  if (stopping) return;
  stopping = true;
  kill(next);
  kill(platform);
  process.exit(code);
}

async function platformIsUp() {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/config`, { signal: AbortSignal.timeout(1000) });
    return (r.headers.get("server") || "").startsWith("Autolaxy");
  } catch {
    return false;
  }
}

// Newest change to the server's Python files, in seconds: a server started before it runs older code.
function codeTime() {
  const dir = join(root, "server");
  return Math.floor(Math.max(...readdirSync(dir).filter((f) => f.endsWith(".py")).map((f) => statSync(join(dir, f)).mtimeMs)) / 1000);
}

if (await platformIsUp()) {
  console.log(`AUTOLAXY server already running on port ${port}, using it.`);
  const running = await fetch(`http://127.0.0.1:${port}/api/config`).then((r) => r.json()).then((c) => c.code).catch(() => 0);
  if (!running || running < codeTime()) {
    console.warn(
      "\n  ⚠  This AUTOLAXY server was started before the latest changes to server/*.py, so it runs the old code." +
        "\n     Stop it (close its window, or end its python process) and run `npm run dev` again.\n",
    );
  }
} else {
  const python = process.platform === "win32" ? "python" : "python3";
  platform = spawn(python, ["-u", join("server", "server.py")], { cwd: root, env, stdio: ["ignore", "inherit", "inherit"] });
  platform.on("error", (e) => {
    console.error(`Could not start the AUTOLAXY server: ${e.message}. Is Python installed?`);
    stop(1);
  });
  platform.on("exit", (code) => {
    if (stopping) return;
    console.error("The AUTOLAXY server stopped (see the message above).");
    stop(code || 1);
  });
  const limit = Date.now() + 15000;
  while (!(await platformIsUp())) {
    if (Date.now() > limit) {
      console.error(`The AUTOLAXY server does not answer on port ${port}.`);
      stop(1);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}

// -H localhost: only this computer can open the site. Without it Next.js answers the whole network, and since its
// requests reach server.py as local ones, anyone there could use the password-free test sign-in (dev_login).
next = spawn(process.execPath,
  [join(root, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "localhost", ...process.argv.slice(2)],
  { cwd: root, env, stdio: "inherit" });
next.on("exit", (code) => stop(code ?? 0));

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(0)); // Ctrl+C, closed terminal
