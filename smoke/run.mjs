// The smoke run: bundles smoke/entry.ts with the shared ACP client from the
// pinned buzz-app clone and the plugin's own src/kimi.ts, then runs it against
// a real `kimi acp` on this computer. It makes two small model calls on the
// owner's Kimi account (one turn, one compaction) and nothing else; it never
// touches Buzz, the owner's other Kimi sessions, or any credential.
//
//   node smoke/run.mjs
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { build } from "vite";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(here, "..");
const buzzSrc = resolve(realpathSync(resolve(root, "buzz-app")), "src");
const entry = resolve(here, "entry.ts");
const out = mkdtempSync(join(tmpdir(), "buzz-plugin-kimi-smoke-"));

/** A buzz-app module's package imports resolve from this repository's
 * node_modules, not the clone's, as the plugin build does (vite.config.ts,
 * ownDependencies). A package not declared here is left external; rolldown
 * tree-shakes what the smoke never runs. */
const ownDependencies = {
  name: "smoke-own-dependencies",
  enforce: "pre",
  async resolveId(source, importer, options) {
    if (!importer) return null;
    if (/^(?:[./]|node:|\0|virtual:)/.test(source)) return null;
    if (source.startsWith("@buzz/")) return null;
    if (!importer.includes("buzz-app")) return null;
    const found = await this.resolve(source, entry, { ...options, skipSelf: true });
    if (!found) console.error(`smoke: externalizing ${source} (imported by ${importer})`);
    return found ?? { id: source, external: true };
  },
};

await build({
  configFile: false,
  logLevel: "silent",
  plugins: [ownDependencies],
  resolve: {
    alias: [{ find: /^@buzz\//, replacement: `${buzzSrc}/` }],
  },
  build: {
    target: "node20",
    outDir: out,
    ssr: entry,
    rollupOptions: {
      output: { entryFileNames: "entry.mjs", format: "es" },
    },
  },
  ssr: {
    // One self-contained file: nothing is external at run time.
    noExternal: [/./],
  },
});

const run = spawnSync(process.execPath, [join(out, "entry.mjs")], {
  stdio: "inherit",
  timeout: 300_000,
});
process.exit(run.status ?? 1);
