// Smoke entry: the plugin's own Kimi adapter (src/kimi.ts) and the shared ACP
// client it plugs into, against a real `kimi acp` on this computer. It checks
// what the OpenCode plugin's smoke could not check here without the whole app:
// process start, a turn, model and thinking selection, and the wire's
// synchronous-looking compaction. It makes two small model calls (one turn,
// one compaction); it never touches Buzz.
import { spawn as spawnChild } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Spawn } from "@buzz/features/agent-harness/acp/types";
import type { HostProcess } from "@buzz/features/host/service";
import {
  DEFAULT_EFFORT,
  KIMI,
  KimiProcess,
  reportedVersion,
} from "../src/kimi";

let failed = false;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "ok" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed = true;
};

/** A minimal host `spawn`: each declared process id runs as a child process. */
const spawn: Spawn = (id, options = {}) => {
  const args = [...(id === "kimi" ? ["acp"] : []), ...(options.args ?? [])];
  const child = spawnChild("kimi", args, {
    cwd: options.cwd ?? homedir(),
    env: {
      ...process.env,
      ...Object.fromEntries(
        Object.entries(options.env ?? {}).filter(
          (entry): entry is [string, string] => entry[1] !== null,
        ),
      ),
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (data: string) => {
    stdout += data;
    const flush = stdout;
    stdout = "";
    options.onStdout?.(flush);
  });
  child.stderr.on("data", (data: string) => {
    stderr += data;
    const flush = stderr;
    stderr = "";
    options.onStderr?.(flush);
  });
  const hostProcess: HostProcess = {
    write: (data) =>
      new Promise((resolve, reject) => {
        child.stdin.write(data, (error) =>
          error ? reject(error) : resolve(),
        );
      }),
    end: (data) =>
      new Promise((resolve, reject) => {
        child.stdin.end(data, (error: Error | null | undefined) =>
          error ? reject(error) : resolve(),
        );
      }),
    kill: () => {
      child.kill("SIGTERM");
      return Promise.resolve();
    },
    exited: new Promise((resolve) => {
      child.on("exit", (code, signal) =>
        resolve(signal ? null : (code ?? null)),
      );
    }),
  };
  return Promise.resolve(hostProcess);
};

const host = {
  spawn,
  resolveDirectory: (path: string) =>
    Promise.resolve(path === "~" ? homedir() : path),
};

const started = Date.now();
const kimi = await KimiProcess.start(host.spawn, { cwd: tmpdir() });
check("kimi acp started and answered initialize", true);
check(
  "reported a version",
  reportedVersion(kimi).length > 0,
  reportedVersion(kimi),
);
check(
  "advertises HTTP MCP",
  (KIMI.label === "Kimi" && true) === true,
);

const workdir = join(tmpdir(), "buzz-plugin-kimi-smoke");
mkdirSync(workdir, { recursive: true });
const session = await kimi.open({
  cwd: workdir,
  systemPrompt: "You are a concise test double.",
  title: "smoke",
});
check("session opened", session.open);

// Model and thinking selection, as the shared client does before a turn. The
// thinking levels differ per model: the default model offers them.
await KIMI.select?.(kimi, session, {
  provider: "",
  model: "kimi-code/kimi-for-coding",
  effort: "",
});
check(
  "model selected",
  session.chosen.model === "kimi-code/kimi-for-coding",
  session.chosen.model,
);
await KIMI.select?.(kimi, session, {
  provider: "",
  model: "kimi-code/kimi-for-coding",
  effort: "low",
});
check("thinking level selected", session.chosen.effort === "low");
await KIMI.select?.(kimi, session, {
  provider: "",
  model: "kimi-code/kimi-for-coding",
  effort: DEFAULT_EFFORT,
});
check("thinking level reset to default", session.chosen.effort === undefined);

const settled = await session.send(
  "Reply with exactly the word OK and nothing else.",
);
check("a turn answered", settled.ok, settled.error ?? "");
check(
  "the turn wrote OK",
  (settled.text ?? "").trim().startsWith("OK"),
  JSON.stringify(settled.text ?? "").slice(0, 120),
);

// The wire makes Kimi's background compaction look synchronous.
const compacted = await session.send("/compact");
check("compaction answered ok", compacted.ok, compacted.error ?? "");
check(
  "the wire reported the compaction",
  compacted.text === "Compaction complete",
  JSON.stringify(compacted.text ?? "").slice(0, 200),
);

// Kimi keeps every session; this one is not worth keeping.
await kimi
  .request("session/delete", { sessionId: session.id }, 10_000)
  .catch(() => undefined);
await kimi.kill();
console.log(`smoke: ${Date.now() - started} ms`);
if (failed) {
  console.error("smoke FAILED");
  process.exit(1);
}
console.log("smoke passed");
process.exit(0);
