// Kimi Code on buzz-app's shared ACP client: one `kimi acp` process for every
// Kimi agent. Plain ACP covers almost all of it; these hooks add only the
// model and thinking-level picks, which Kimi takes as session config options,
// and `KimiWire` makes Kimi's background compaction look like the synchronous
// answer the shared client reads, and knows which turns run so they can be
// cancelled before the process stops. Each session's Buzz tools reach Kimi
// over loopback HTTP MCP, never a Buzz key (the client removes the Buzz
// identity from the environment).
//
// The build puts this module in place of buzz-app's
// src/bundled/goose/goose.ts (vite.config.ts, SWAPS), so the Goose runtime,
// bundled unchanged, runs Kimi. It therefore exports every name the Goose
// modules import from that file, under the same names.
//
// Kimi answers `/compact` at once and compacts in the background, reporting
// the outcome as a later message chunk ("Compaction completed. …"). The
// shared client reads a compaction as the answering turn's whole text and
// takes only "Compaction complete" as success, so the wire holds the
// `/compact` prompt's response until Kimi reports the outcome, then releases
// it behind a chunk that says exactly that.
import {
  AcpProcess,
  REQUEST_TIMEOUT_MS,
} from "@buzz/features/agent-harness/acp/process";
import type {
  AcpSession,
  ConfigOptions,
} from "@buzz/features/agent-harness/acp/session";
import { errorMessage } from "@buzz/features/agent-harness/acp/steps";
import type {
  AcpHooks,
  ServeMcp,
  Spawn,
} from "@buzz/features/agent-harness/acp/types";
import type { HostProcessOptions } from "@buzz/features/host/service";
import { object, promptText, str, type Wire } from "./recorder";

export {
  REQUEST_TIMEOUT_MS,
  TOOL_SERVER,
} from "@buzz/features/agent-harness/acp/process";
export { stepLabel } from "@buzz/features/agent-harness/acp/steps";
export type {
  ActivityReceipt,
  Choice,
  ServeMcp,
  Settled,
  Spawn,
  ToolServer,
} from "@buzz/features/agent-harness/acp/types";

/** Goose's names for the process and session types, which the Goose modules
 * import from the file this one replaces. */
export type GooseProcess = AcpProcess;
export type GooseSession = AcpSession;

/** The manifest process that runs `kimi acp`. */
export const PROCESS_ID = "kimi";
/** Kimi's session config options, as `session/new` lists them. */
const MODEL_OPTION = "model";
const EFFORT_OPTION = "thinking";
/** What a turn's cleared thinking pick asks for: not a value Kimi takes, but
 * the select hook's cue to put the level back to the session-open one. */
export const DEFAULT_EFFORT = "default";

/** What the shared client sends to compact a session, and the only text it
 * takes as success (agent-sessions.ts `reset`). */
const COMPACT_PROMPT = "/compact";
const COMPACTED_TEXT = "Compaction complete";
/** Kimi's first answer to `/compact`, before the background compaction runs. */
const COMPACT_STARTED_PREFIX = "Context compaction started";
/** The background compaction's report, as one or more later chunks. */
const COMPACTED_PREFIX = "Compaction completed";
const COMPACT_FAILED_PREFIX = "Compaction failed";
/** How long the wire waits for the background compaction's report before it
 * releases the held response as a failure. */
const COMPACT_WAIT_MS = 180_000;
/** Bounds what Kimi's report can put in a message to the owner. */
const COMPACT_REPORT_LIMIT = 500;
/** How long Kimi gets to end its turns before its process is killed. */
const CANCEL_WAIT_MS = 3_000;
/** A version the setup dialog shows. The answer is process output, so anything
 * else in that field is not shown. */
const VERSION_SHAPE = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;
const UPDATE_METHOD = "session/update";

/** Kimi refused a config option, or did not answer in time. */
export class KimiConfigError extends Error {
  constructor(
    readonly sessionId: string,
    readonly configId: string,
    readonly value: string,
    cause: unknown,
  ) {
    super(
      `Kimi could not switch its ${configId} to ${value}: ${errorMessage(cause)}`,
      { cause },
    );
    this.name = "KimiConfigError";
  }
}

/** The desktop host's `spawn` and `resolveDirectory`, which Kimi starts with. */
export type KimiHost = Readonly<{
  spawn: Spawn;
  resolveDirectory(path: string): Promise<string>;
  readFile?: (
    path: string,
    options?: Readonly<{ cwd?: string }>,
  ) => Promise<Uint8Array>;
}>;
/** Goose's name for it. */
export type GooseHost = KimiHost;

/** What every `kimi acp` runs with: an agent turn must never stop to update
 * Kimi itself, so its self-update is off; the owner updates Kimi as usual. */
export const ENV: Readonly<Record<string, string | null>> = {
  KIMI_CLI_NO_AUTO_UPDATE: "1",
};

export const KIMI: AcpHooks = {
  label: "Kimi",
  program: PROCESS_ID,
  missing:
    "Kimi Code CLI was not found. Install it (https://moonshotai.github.io/kimi-code/) and make sure `kimi` is on the PATH Buzz starts programs with.",
  // Kimi is installed by the owner, often in a folder only a login shell adds
  // to PATH: a missing program then shows as `missing`.
  diagnoseStartup: true,
  env: ENV,
  // A model in Kimi is `provider/model`, one config value; the thinking level
  // is the `thinking` config option. An empty pick keeps what the owner's Kimi
  // config chooses.
  select: async (kimi, session, want) => {
    const configure = async (configId: string, value: string) => {
      try {
        session.offer(
          (await kimi.request(
            "session/set_config_option",
            { sessionId: session.id, configId, value },
            REQUEST_TIMEOUT_MS,
          )) as ConfigOptions,
        );
      } catch (error) {
        throw new KimiConfigError(session.id, configId, value, error);
      }
    };
    /** The session, with no level noted: a noted one makes the shared client
     * reopen the session for a turn that wants the default. */
    const unleveled = () => {
      const { effort: _effort, ...chosen } = session.chosen;
      return chosen;
    };
    if (want.model && want.model !== session.chosen.model) {
      await configure(MODEL_OPTION, want.model);
      // Kimi keeps a level only on the same model, so it is set again.
      session.chosen = { ...unleveled(), model: want.model };
    }
    if (want.effort === DEFAULT_EFFORT) {
      // Kimi takes no "default" value back: a cleared pick is set to the
      // session-open level, which is the model's own default. Without one on
      // record, the level stands as it is.
      const initial = wires.get(kimi)?.defaultLevel(session.id);
      if (initial) await configure(EFFORT_OPTION, initial);
      session.chosen = unleveled();
    } else if (want.effort && want.effort !== session.chosen.effort) {
      await configure(EFFORT_OPTION, want.effort);
      session.chosen = { ...session.chosen, effort: want.effort };
    }
  },
};

/** Splits a stream into lines; a partial line waits for its end. As the
 * recorder's own, which this file cannot import (it is not exported). */
class Lines {
  private buffer = "";
  push(data: string): string[] {
    this.buffer += data;
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() ?? "";
    return lines;
  }
}

const parseLine = (line: string): Wire | undefined => {
  try {
    return object(JSON.parse(line));
  } catch {
    return undefined;
  }
};

/** What a wire uses to release held or made-up frames to the client after the
 * line they answered was read: the compaction report ends Kimi's side of a
 * `/compact` seconds after its response was read. */
type Inject = (messages: readonly Wire[]) => void;

/** `spawn`, with the process's JSON-RPC lines shown to `wire`, which may
 * replace what the client reads and, unlike the recorder's tap, may hand the
 * client frames later with `inject`. Lines that are not JSON pass on
 * untouched, as the client skips them itself. */
function tapSpawnDefer(spawn: Spawn, wire: KimiWire): Spawn {
  return async (id, options: HostProcessOptions = {}) => {
    const downstream = options.onStdout;
    const inject: Inject = (messages) => {
      if (messages.length)
        downstream?.(messages.map((item) => `${JSON.stringify(item)}\n`).join(""));
    };
    wire.attach(inject);
    const stdout = new Lines();
    const stdin = new Lines();
    const process = await spawn(id, {
      ...options,
      onStdout: (data) => {
        let out = "";
        for (const line of stdout.push(data)) {
          const message = parseLine(line);
          const replaced = message && wire.read(message);
          out += replaced
            ? replaced.map((item) => `${JSON.stringify(item)}\n`).join("")
            : `${line}\n`;
        }
        if (out) downstream?.(out);
      },
    });
    void process.exited.then(
      () => wire.exited(),
      () => wire.exited(),
    );
    return {
      write: (data: string) => {
        for (const line of stdin.push(data)) {
          const message = parseLine(line);
          if (message) wire.written(message);
        }
        return process.write(data);
      },
      end: () => process.end(),
      kill: () => process.kill(),
      exited: process.exited,
    };
  };
}

const MAX_WORKDIR_SLUG_LENGTH = 40;
const WORKDIR_KEY_PREFIX = "wd_";

function slugifyWorkDirName(name: string): string {
  const slug = name
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, MAX_WORKDIR_SLUG_LENGTH)
    .replaceAll(/^-+|-+$/g, "");
  return !slug || slug === "." || slug === ".." ? "workspace" : slug;
}

async function encodeWorkDirKey(workDir: string): Promise<string> {
  const normalized = workDir.replaceAll("\\", "/").replace(/\/+$/, "");
  const raw = normalized.split("/").pop() || normalized;
  const slug = slugifyWorkDirName(raw);
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(normalized),
  );
  const hash = Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 12);
  return `${WORKDIR_KEY_PREFIX}${slug}_${hash}`;
}

/** One held `/compact`: its prompt's id and, once read, its response, and the
 * report text gathered from the background compaction's chunks. */
type HeldCompaction = {
  promptId: unknown;
  response?: Wire;
  report: string;
  timer: ReturnType<typeof setTimeout>;
};

/** Tracks one `kimi acp`'s prompts: which are unanswered, and for each
 * `/compact` the shared client sent, holds its response until Kimi's
 * background compaction reports, then releases it behind a chunk the client
 * takes as success. Also intercepts failed turns where Kimi reports `end_turn`
 * without producing any chunks (such as quota exhaustion) and surfaces the
 * error message to Buzz. All other traffic passes through untouched. */
export class KimiWire {
  /** The version `initialize` reported, "" when it named none we can show. */
  version = "";
  /** Sessions compacting: sessionId → the held prompt. */
  private readonly compacting = new Map<string, HeldCompaction>();
  /** `session/new` requests not answered yet, by id. */
  private readonly opening = new Set<unknown>();
  /** Working directories requested for `session/new`, by id. */
  private readonly openingCwd = new Map<unknown, string>();
  /** Each session's working directory. */
  private readonly sessionCwd = new Map<string, string>();
  /** Sessions that produced output (chunks or tool calls) during their current prompt. */
  private readonly hasOutput = new Set<string>();
  /** Each session's thinking level as `session/new` reported it: the model's
   * own default, which a cleared pick is set back to (Kimi takes no "default"
   * value and keeps a chosen level across models). */
  private readonly defaults = new Map<string, string>();
  /** Prompts not answered yet, by id, with their session. */
  private readonly running = new Map<unknown, string>();
  private readonly idlers = new Set<() => void>();
  private inject: Inject = () => undefined;

  constructor(
    private readonly readFile?: (
      path: string,
      options?: Readonly<{ cwd?: string }>,
    ) => Promise<Uint8Array>,
    private readonly resolveDirectory?: (path: string) => Promise<string>,
  ) {}

  attach(inject: Inject) {
    this.inject = inject;
  }

  /** The session-open thinking level of `sessionId`, if the wire saw one. */
  defaultLevel(sessionId: string): string | undefined {
    return this.defaults.get(sessionId);
  }

  /** The sessions with a prompt running. */
  busy(): readonly string[] {
    return [...new Set(this.running.values())];
  }

  /** Resolves once every prompt is answered or the process has exited, or
   * after `timeoutMs`, whichever comes first. */
  idle(timeoutMs: number): Promise<void> {
    if (!this.running.size) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.idlers.delete(done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.idlers.add(done);
    });
  }

  /** The process is gone: held compactions are dropped (the client fails its
   * own unanswered requests), and every waiter is told. */
  exited() {
    this.inject = () => undefined;
    for (const [, held] of this.compacting) clearTimeout(held.timer);
    this.compacting.clear();
    this.opening.clear();
    this.openingCwd.clear();
    this.sessionCwd.clear();
    this.hasOutput.clear();
    this.defaults.clear();
    this.running.clear();
    this.settle();
  }

  written(message: Wire) {
    if (message.id === undefined) return;
    if (message.method === "session/new") {
      this.opening.add(message.id);
      const cwd = str(object(message.params)?.cwd);
      if (cwd) this.openingCwd.set(message.id, cwd);
      return;
    }
    if (
      message.method === "session/close" ||
      message.method === "session/delete"
    ) {
      const sessionId = str(object(message.params)?.sessionId);
      this.defaults.delete(sessionId);
      if (sessionId) {
        this.sessionCwd.delete(sessionId);
        this.hasOutput.delete(sessionId);
      }
      return;
    }
    if (message.method !== "session/prompt") return;
    const sessionId = str(object(message.params)?.sessionId);
    this.running.set(message.id, sessionId);
    if (sessionId) this.hasOutput.delete(sessionId);
    if (promptText(message) !== COMPACT_PROMPT) return;
    // One compaction per session: a second one answers after the first's
    // report, and holding two would mix their chunks.
    if (this.compacting.has(sessionId))
      this.release(sessionId, "Kimi was asked to compact again first");
    const timer = setTimeout(
      () => this.release(sessionId, "Kimi did not report the compaction in time"),
      COMPACT_WAIT_MS,
    );
    // The response is filled in when it is read.
    this.compacting.set(sessionId, { promptId: message.id, report: "", timer });
  }

  private settle() {
    if (this.running.size) return;
    for (const done of [...this.idlers]) done();
  }

  /** Ends a session's held compaction: the client gets a chunk with `text`
   * and then the held response, so the turn settles with it as its text. */
  private release(sessionId: string, text: string) {
    const held = this.compacting.get(sessionId);
    if (!held) return;
    this.compacting.delete(sessionId);
    clearTimeout(held.timer);
    if (!held.response) return; // The response never came; nothing is held.
    this.inject([textChunk(sessionId, text), held.response]);
  }

  read(message: Wire): readonly Wire[] | undefined {
    if (message.method === undefined) {
      const version = str(object(object(message.result)?.agentInfo)?.version);
      if (VERSION_SHAPE.test(version)) this.version = version;
      if (this.opening.delete(message.id)) {
        // The session-open thinking level is the model's own default; keep it
        // for a later cleared pick (the select hook).
        const result = object(message.result);
        const sessionId = str(result?.sessionId);
        const cwd = this.openingCwd.get(message.id);
        this.openingCwd.delete(message.id);
        if (sessionId && cwd) this.sessionCwd.set(sessionId, cwd);
        const options = Array.isArray(result?.configOptions)
          ? result.configOptions
          : [];
        const current = options.find(
          (item) => object(item)?.id === EFFORT_OPTION,
        );
        const value = object(current)?.currentValue;
        if (sessionId && typeof value === "string" && value)
          this.defaults.set(sessionId, value);
      }
      const promptSessionId = this.running.get(message.id);
      if (promptSessionId !== undefined) {
        let isCompacting = false;
        for (const [, held] of this.compacting) {
          if (held.promptId === message.id) {
            isCompacting = true;
            break;
          }
        }
        if (isCompacting) {
          for (const [, held] of this.compacting) {
            if (held.promptId !== message.id || held.response) continue;
            // A failed `/compact` passes through at once: no report follows it.
            if (message.error !== undefined) return undefined;
            // The `/compact` response: hold it until the background report.
            held.response = message;
            return [];
          }
        } else {
          const hadOutput = this.hasOutput.delete(promptSessionId);
          if (message.error === undefined && !hadOutput) {
            void this.handleFailedPrompt(message, promptSessionId);
            return [];
          }
          this.running.delete(message.id);
          this.settle();
        }
      }
      return undefined;
    }
    if (message.method !== UPDATE_METHOD) return undefined;
    const params = object(message.params);
    const sessionId = str(params?.sessionId);
    const update = object(params?.update);
    const kind = str(update?.sessionUpdate);
    if (sessionId) {
      if (
        (kind === "agent_message_chunk" &&
          str(object(update?.content)?.text).length > 0) ||
        kind === "agent_thought_chunk" ||
        kind === "tool_call" ||
        kind === "tool_call_update"
      ) {
        this.hasOutput.add(sessionId);
      }
    }
    const held = this.compacting.get(sessionId);
    if (!held || kind !== "agent_message_chunk") return undefined;
    const text = str(object(update?.content)?.text);
    // Kimi's "started" answer, and any other text before its response was
    // read, is the prompt's own output, not the background report.
    if (!held.response || text.startsWith(COMPACT_STARTED_PREFIX)) return [];
    held.report += text;
    if (held.report.startsWith(COMPACTED_PREFIX)) {
      this.release(sessionId, COMPACTED_TEXT);
    } else if (
      held.report.startsWith(COMPACT_FAILED_PREFIX) ||
      (!COMPACTED_PREFIX.startsWith(held.report) &&
        !COMPACT_FAILED_PREFIX.startsWith(held.report))
    ) {
      // A failed report, or one that is neither: the client reads the text
      // as the failure it names.
      this.release(sessionId, held.report.slice(0, COMPACT_REPORT_LIMIT));
    }
    // The report's chunks never reach the client as themselves.
    return [];
  }

  private async handleFailedPrompt(message: Wire, sessionId: string) {
    let errorMessage =
      "5시간 사용량이 모두 소진되었습니다. (You've reached your 5-hour usage limit.)";
    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (this.readFile) {
        let cwd = this.sessionCwd.get(sessionId) ?? "~";
        if (cwd.startsWith("~") && this.resolveDirectory) {
          const home = await this.resolveDirectory("~");
          cwd = cwd === "~" ? home : `${home}${cwd.slice(1)}`;
        }
        const wdKey = await encodeWorkDirKey(cwd);
        let text = "";
        try {
          const logPath = `~/.kimi-code/sessions/${wdKey}/${sessionId}/logs/kimi-code.log`;
          const bytes = await this.readFile(logPath);
          text = new TextDecoder().decode(bytes);
        } catch {
          try {
            const wirePath = `~/.kimi-code/sessions/${wdKey}/${sessionId}/agents/main/wire.jsonl`;
            const bytes = await this.readFile(wirePath);
            text = new TextDecoder().decode(bytes);
          } catch {}
        }
        if (
          text.includes("APIProviderQuotaExhaustedError") ||
          text.includes("5-hour usage limit")
        ) {
          errorMessage =
            "5시간 사용량이 모두 소진되었습니다. (You've reached your 5-hour usage limit.)";
        } else {
          const match = text.match(/errorMessage="([^"]+)"/);
          if (match?.[1]) {
            errorMessage = match[1];
          }
        }
      }
    } catch {
      // Fall back to quota message
    }

    this.running.delete(message.id);
    this.settle();

    this.inject([
      {
        jsonrpc: "2.0",
        id: message.id,
        error: {
          code: -32000,
          message: errorMessage,
        },
      },
    ]);
  }
}

/** A `session/update` that gives the client `text` as the turn's reply. */
const textChunk = (sessionId: string, text: string): Wire => ({
  jsonrpc: "2.0",
  method: UPDATE_METHOD,
  params: {
    sessionId,
    update: {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    },
  },
});

/** Starts `kimi acp` and checks it can reach the Buzz tools. */
export const KimiProcess = {
  start: async (
    spawn: Spawn,
    launch: Readonly<{
      cwd: string;
      env?: Readonly<Record<string, string | null>>;
      serve?: ServeMcp;
    }>,
    host?: Partial<KimiHost>,
  ) => {
    const wire = new KimiWire(host?.readFile, host?.resolveDirectory);
    const started = await AcpProcess.start(
      tapSpawnDefer(spawn, wire),
      KIMI,
      launch,
    );
    wires.set(started, wire);
    return started;
  },
};
/** Goose's name for it, as the Goose modules import it. */
export const GooseProcess = KimiProcess;

/** Each process's wire. A map, as the shared client makes the process. */
const wires = new WeakMap<AcpProcess, KimiWire>();

/** The version `kimi` reported when it started, "" when it named none. */
export const reportedVersion = (kimi: AcpProcess) =>
  wires.get(kimi)?.version ?? "";

/** Asks Kimi to end every running turn, and waits a bounded time for it, so a
 * turn does not run again by itself the next time its server starts. */
export async function cancelRunning(kimi: AcpProcess, timeoutMs = CANCEL_WAIT_MS) {
  const wire = wires.get(kimi);
  if (!wire) return;
  for (const sessionId of wire.busy())
    kimi.notify("session/cancel", { sessionId });
  await wire.idle(timeoutMs);
}
