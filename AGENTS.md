# AGENTS.md

Guidance for coding agents that work in this repository.

## Project

A Buzz desktop plugin (plugin API version 1) that adds the agent type
"Kimi". Kimi agents run in one local `kimi acp` process on the owner's own
`kimi login` account (no API key) and use the Buzz tools over loopback MCP.
The README describes the behavior, the install and the security model. Keep
it true when you change behavior. The repository is adapted from
buzz-plugin-opencode (Apache-2.0, see NOTICE).

| Path | Purpose |
| --- | --- |
| `manifest.json` | Plugin manifest. The `host` block is the whole native grant. |
| `src/` | Plugin source (TypeScript). Imports buzz-app modules unchanged through `@buzz/*`. |
| `src/kimi.ts`, `src/sessions.ts` | Put in place of Goose's `goose.ts` and `sessions.ts` at build time (`vite.config.ts`, `SWAPS`); see NOTICE. |
| `src/kimi.ts` | Also holds `KimiWire`: it makes Kimi's background compaction look synchronous to the shared client, and keeps each session's session-open thinking level, which a cleared pick is set back to. |
| `src/setup.ts` | What Kimi offers, read with a short-lived `kimi acp`: the model list (`readKimiModels`) and each model's thinking levels. A good result stands for `MODELS_TTL_MS`. |
| `src/models.ts` | The cached model list, from `readKimiModels`. Kimi has no model-list command. |
| `src/recorder.ts`, `src/history.ts` | Harness-neutral tap on an ACP process's JSON-RPC, the local activity record built on it, and the sessions and usage read from that record. Name no harness in them: other ACP plugins copy them. |
| `src/provider.tsx` | The app's provider row and dialog: what a setup check of `src/setup.ts` found. It shows; it never writes Kimi's setup and holds no credentials. |
| `src/session-read.ts`, `src/transcript.ts` | Shared copies: the session log, the short-lived `session/load` read with its limits, and a replay's turns with the record's times. Keep their code the same as the other ACP plugin's, except import paths and formatting. |
| `src/activity.tsx` | The Activity tab, from the app's own components: the read first, the record for the running session and as the fallback. |
| `src/constants.ts` | `BUZZ_APP_REV`, the buzz-app revision the bundle is built from. |
| `src/settings-icon.ts`, `icon.png` | The plugin's icon in Settings, which the app does not draw for an external plugin. |
| `scripts/build-plugin.mjs`, `scripts/link-toolchain`, `vite.config.ts` | Build: checks the clone, type-checks, bundles one `dist/plugin.js`. |
| `smoke/run.mjs`, `smoke/entry.ts` | End-to-end smoke: the plugin's own adapter and the app's shared ACP client against a real `kimi acp` (start, a turn, model and thinking picks, compaction). Two small model calls on the owner's Kimi account; no Buzz, no stub. |
| `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `mise.toml` | Pinned packages and tools; 14-day minimum release age. |
| `scripts/check` | All repository checks. The Git hooks call it. |
| `scripts/setup-hooks`, `.githooks/` | Generic hooks and helpers, copied from a template. |
| `.githooks/<hook>.d/` | This repository's own hook checks. |

## Setup and checks

1. Run `scripts/setup-hooks` once after you clone.
2. Set up the build once: README, section "Build".
3. Run `scripts/check --quick` while you work, and `scripts/check` before
   you push. The full check builds the plugin and runs the smoke run, which
   needs `kimi` on PATH and makes two small model calls on the owner's Kimi
   account.

Never use `--no-verify`, and never change `core.hooksPath` or other Git
settings. Do not edit the files that come from the hook template:
`.githooks/*` (outside the `*.d/` folders), `.githooks/lib/` and
`scripts/setup-hooks`.

## Rules

- `dist/plugin.js` must stay one ES module with no imports. React and
  Cordis come from the app (`ctx.react`); `vite.config.ts` fails the build
  on any import left in the bundle.
- Every `react` import resolves to `src/react-host.ts`. It forwards to the
  app's React after `bindReact(ctx.react)`, so the bundled buzz-app
  components share the app's hooks. The pinned `react` package must have
  the same version as the app's React; `bindReact` stops on a mismatch.
- The views bundle buzz-app components, not copies, so they look as the
  app's own agents do. The build drops their CSS: the class names are
  content hashes that the app's stylesheet of the same revision already
  has. On each new `BUZZ_APP_REV`, check the New agent dialog and the
  agent's Settings tab live in that app version.
- The manifest grant is security-relevant. `scripts/check` accepts only
  the exact grant in `MANIFEST_HOST_GRANT`. Change both together, on
  purpose, and never add network origins.
- Kimi has no steer on ACP: a message sent mid-turn runs as the next turn.
  Do not fake one.
- Kimi compacts in the background. The wire (`KimiWire`) holds the
  `/compact` response until Kimi's report chunk ("Compaction completed",
  or a failure prefix), then releases it behind a chunk that says exactly
  "Compaction complete", the only text the shared client takes as success.
- Kimi keeps a chosen thinking level across models and takes no "default"
  value. A cleared pick is set to the session-open level that the wire kept.
- Saved session prompts stay under the `kimi` key. The Goose runtime asks
  for the `goose` key, and `promptsAsKimi` in `src/sessions.ts` maps it.
- No text that an owner sees may say "goose". The runtime's console logs
  still say "goose"; `src/bundled/goose/runtime.ts` is bundled unchanged.
- Do not change the manifest `id` (`cy.kimi`), the type id (`kimi`) or the
  storage keys. Saved agents match on them.
- The turn logic is buzz-app's Goose runtime (`bundled/goose/runtime.ts`,
  `run.ts`, `settings.ts`), bundled unchanged. Never copy it into `src/`.
  Change Kimi behavior in the two swapped modules only, and keep every
  export name that the Goose modules import from the files they replace.
  The build fails when a swapped original is still in the bundle.
- Import buzz-app modules unchanged. Never edit the buzz-app clone, and never
  install packages in it: every package the build uses comes from this repo's
  lockfile. A new app release goes through `BUZZ_APP_REV`, a new build, the
  smoke run and a live check in that app version.
- A package that a buzz-app module needs goes into `package.json` with an
  exact version that is at least 14 days old. Never lower the minimum
  release age.
- Keep NOTICE true: each file adapted from buzz-app or buzz-plugin-opencode
  names its source in a header comment and in NOTICE.
- The smoke run makes model calls on the owner's Kimi account: keep it to
  the two it makes, and never read or write Kimi's config or sessions beyond
  the throwaway session it opens and deletes.
