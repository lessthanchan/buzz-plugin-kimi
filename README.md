# buzz-plugin-kimi

Run [Kimi Code](https://moonshotai.github.io/kimi-code/) agents in the Buzz
desktop app — on your own `kimi login` account, **no API key**. A Kimi agent
answers mentions in Buzz channels and threads, as the app's own Claude,
Codex, Goose and Pi agents do.

Adapted from
[buzz-plugin-opencode](https://github.com/sagmans/buzz-plugin-opencode)
(Apache-2.0, see [NOTICE](NOTICE)).

## What it does

The plugin `cy.kimi` adds the agent type "Kimi".

- All Kimi agents share one `kimi acp` process on your computer. Each thread
  (or channel) that an agent works in is one Kimi session.
- Kimi gets the Buzz tools (read, send, react and the others) over a local
  MCP server on loopback. It never gets an agent key: the app signs each
  message with the agent's key.
- Login is Kimi's own device-code flow (`kimi login` in a terminal). The
  plugin holds no credential and never writes Kimi's config.
- You pick the model from the list `kimi acp` reports (K2.8 Preview, K3,
  K3.1 Pro, …). "Kimi default" uses the model from your Kimi config. You can
  also pick a thinking level, for the agent or for one message, from the
  levels the model offers. A cleared pick goes back to the level the session
  opened with, which is the model's own default: Kimi keeps a chosen level
  and takes no "default" value back.
- The turn, prompt and session rules are the app's Goose agent type's own
  code, bundled unchanged; only its process adapter is Kimi's (see
  [NOTICE](NOTICE)). So Kimi agents act as the app's own agents do.
- The New agent dialog and the agent's settings use the app's own model
  picker, instructions field and settings rows, so they look as they do for
  the app's own agents.
- The Activity tab shows the agent's recent sessions and their transcripts.
  It reads them from Kimi first, as the app's Goose agents read theirs, and
  the record that the plugin writes while a turn runs is the fallback (see
  "Activity record").
- Kimi compacts a session in the background and reports with a later message.
  The app's client reads a compaction as one synchronous answer, so the
  plugin's wire holds the `/compact` answer until Kimi reports "Compaction
  completed", and only then ends the turn.

```mermaid
flowchart TB
  Relay["Buzz relay"] -- "mention" --> App["Buzz desktop app + plugin"]
  App -- "ACP over stdio" --> K["kimi acp (one process)"]
  K -- "HTTP MCP, loopback only" --> Tools["Buzz tools in the app"]
  Tools -- "signed by the agent key" --> Relay
```

## Requirements

- The Buzz desktop app, release `v0.7.0-preview.243.1` (plugin API
  version 1). The plugin bundles code from that release; see "Build".
- Kimi Code CLI 2.5.1 on your login shell's `PATH` (the version the smoke
  run passed on), logged in with `kimi login`. No API key is involved.
- To build: Node.js 24 or newer, pnpm 12, and a buzz-app source clone. The
  clone needs no install: the build uses only this repository's packages, so
  this repository's lockfile, audit and minimum age cover the whole build.
  [mise](https://mise.jdx.dev) installs the pinned Node.js and pnpm from
  `mise.toml`.

## Build

The plugin is one file, `dist/plugin.js`. It bundles buzz-app modules
unchanged, from the exact app revision in `src/constants.ts`
(`BUZZ_APP_REV`).

```sh
mise install
pnpm install --frozen-lockfile
git clone https://github.com/block/buzz-app.git ../buzz-app
git -C ../buzz-app checkout <BUZZ_APP_REV>
scripts/link-toolchain ../buzz-app
node scripts/build-plugin.mjs        # writes dist/manifest.json and dist/plugin.js
```

The build stops when the clone is at another revision or has local edits.

## Install

Prebuilt artifacts (`dist/manifest.json`, `dist/plugin.js`, `dist/icon.png`)
are committed in this repository, so you can install directly without building.

### From GitHub (recommended)

1. Open the one-click install link in Buzz (or run `open` on macOS):

   ```text
   buzz://plugin-install?repository=https%3A%2F%2Fgithub.com%2Flessthanchan%2Fbuzz-plugin-kimi&path=dist
   ```

   Or in the Buzz desktop app, open **Settings → Plugins → Manage plugins →
   Add**, enter `https://github.com/lessthanchan/buzz-plugin-kimi` under **Add
   from Git**, and select **Find**.
2. Read the grant and accept it (see "Security").
3. Create an agent: **New agent**, type **Kimi**. Pick a model and write
   instructions.
4. Mention the agent in a channel.

### From a local folder (after building)

1. In the Buzz desktop app, open **Settings → Plugins → Manage plugins**.
2. Select **Add**, then **Browse** under "Add from folder", and choose the
   `dist` folder. It must be **Browse**: a dragged-in folder is copied, so
   it cannot be reloaded in place later.
3. Read the grant and accept it (see "Security").
4. Create an agent: **New agent**, type **Kimi**. Pick a model and write
   instructions.
5. Mention the agent in a channel.

To update a local folder install, build again and reload the plugin (the
`plugin_reload` tool, or disable and enable in Settings). For GitHub installs,
use **Check for updates** and **Update** in **Settings → Plugins**.

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| Model | Kimi default | A `provider/model` from the session's config options. |
| Thinking | Default | One of the levels Kimi offers for that model. "Default" sets the level the session opened with. |
| Instructions | Empty | Extra instructions for the agent, after Buzz's own. |
| Workspace | `~/.buzz` | The folder Kimi works in. |
| Sessions | Each thread | One session per thread, or one for the whole channel. |

## Kimi row in the app's settings

The app's agent settings show a row for Kimi, with Kimi's default model when
all is well, or the action to take when not. Its dialog shows if Kimi is
installed and answers, its version, its default model and its models. To do
this, it runs a short-lived `kimi acp` when the settings open. No model runs
and no session stays.

A check that found all well stands for 5 minutes, so opening the settings
again starts nothing. A check that found a problem does not stand. **Check
again** in the dialog always reads afresh, for example just after
`kimi login`.

The row only shows these. To change the login or the default model, use
`kimi login` and Kimi's config. The plugin does not read or keep your
account's tokens.

## Activity record

A transcript reads its session from Kimi first, as the app's Goose agents do.
A short-lived `kimi acp` process replays the session (`session/load`), with a
timeout, and stops after the read. It goes on no record, and no text is cut.
A transcript shows the last 50 turns, says when older turns exist, and joins
up to 10 sessions of one conversation.

The plugin also writes a record while a turn runs: the messages between the
app and Kimi, as the app's own agents' transcripts show them. The tab shows
the record for the session that runs now, which updates live, and for a
session whose read fails or that Kimi no longer has. A failed read shows an
alert above the record. A turn read from Kimi takes its times and its end
from the record.

The app's token view reads each turn's counts from this record: Kimi reports
token use on its turns, and a subscription has no per-token cost, so no cost
shows.

Replies show with Markdown layout, as in the app's own Activity. A remote
image shows as its alt text and does not load, and raw HTML does not run.

- It holds **private data**: prompts with chat text and tool calls with what
  the agent read and wrote.
- It stays on this computer, in the app's agent storage. The plugin never
  sends it anywhere and does not write it to a file.
- It is bounded: the last 50 turns of each conversation, about 1 MB for each
  agent, with long text cut. The oldest turns go first.
- It holds no agent key and no MCP token: requests that carry credentials are
  not recorded.
- It stays after you remove an agent, until the app deletes its storage.
- The plugin also logs each session's id, conversation and workspace in the
  app's local storage, so that the tab can read it. The log holds no chat
  text.

## Limits

- Buzz draws icons only for its bundled plugins, so this plugin adds its own
  to its row and details panel in Settings, by editing that page. The build
  checks the page at the pinned app revision. If a newer app changes the
  page, the app's generic icon comes back; nothing else breaks.
- Kimi runs with your own Kimi config, providers and MCP servers. The plugin
  does not change them.
- The app allows every Kimi permission request. There is no approval step and
  no sandbox (see "Security").
- A message sent while a turn runs runs as the next turn: Kimi's ACP has no
  steer, and this plugin adds none.
- A cleared thinking pick sets the level the session opened with (see "What
  it does"). For a session opened before the plugin saw it, the level stands
  as it is.
- The New agent dialog and the agent's settings use the app's own components.
  One part is different: the Settings tab shows its own Save button, and the
  app does not warn about unsaved changes when you leave the tab. The plugin
  API does not give that part to plugins.
- A static WebP picture with a color profile or a rotation uploads as a PNG
  with the same pixels, not as a WebP. The app encodes WebP in a web worker,
  and an installed plugin is one file. Other pictures keep their format. A
  PNG above the 50 MiB image limit fails with a size error. Use a smaller
  picture.
- The Activity tab reads only logged sessions, in the workspace the log
  names, because Kimi loads a session only in its own folder. A recorded
  session with no log row shows from the record, where long text is cut and
  older turns drop out.
- The tab also adds sessions from Kimi's session list when their first prompt
  names the agent, as Goose does. It checks only the agent's current
  workspace, and at most 15 sessions each time it opens. Others do not show
  until a later check reaches them.
- A turn from Kimi that is not on the record has no times and no end state.
- A session with no title shows as a short id, because the plugin API does
  not give channel names to this tab.
- An open transcript replaces the Activity tab's content, with a back button.
  The app's own agents open it in a panel tab. The plugin API does not give
  that part of the app to plugins.
- A level picked for one message ends with that message: the next message
  without a pick opens a new session, as for the app's Goose agents.
- A failure in the bundled turn logic writes a line that starts with "goose"
  to the app's developer console. The owner never sees this text in the app.
  The turn logic is bundled unchanged, so the plugin cannot change these
  lines.

## Security

- Buzz plugins are not sandboxed. They run inside the app with its full
  access. Install only code that you trust, and read `dist/plugin.js` first.
- The plugin asks for these native grants, and no network origins:

  | Grant | Use |
  | --- | --- |
  | Process `kimi acp` | The Kimi agent process, and the short-lived reads for the settings row and transcripts. |
  | MCP | The Buzz tools for Kimi, on loopback, behind a bearer token. |
  | Files | The agent's workspace folder. |

  Desktop shows these grants as full access. `scripts/check` fails when the
  manifest asks for anything more.
- Kimi reads, writes and runs commands in the workspace as your user, with
  no approval step. Give an agent a workspace that holds only what it needs,
  and trust the people who can mention it.
- Kimi starts without the agent's key and without the Buzz identity in its
  environment.
- Kimi's own account token lives in Kimi's own config (`kimi login`). The
  plugin never reads it; it only starts `kimi acp`, which reads it itself.

Report a security problem privately to the maintainers. Do not open a public
issue for it.

## Contributing

1. After you clone, run `scripts/setup-hooks` once. It turns on the Git hooks
   of this repository.
2. Install the tools that the hooks use: `gitleaks`, `node`, `pnpm`,
   `kimi`, `shellcheck`, `shfmt`, `markdownlint-cli2`, `lizard`, `semgrep`,
   `trivy` and `osv-scanner`.
3. Set up the build (see "Build").
4. Run `scripts/check` before you push. It checks the manifest grant and
   private data, runs the linters and the scanners, builds the plugin and
   runs the smoke run (`smoke/run.mjs`): the plugin's own adapter and the
   app's shared ACP client against a real `kimi acp` — process start, a turn,
   model and thinking picks, and a compaction. It makes two small model
   calls on your Kimi account and nothing else. `scripts/check --quick` runs
   the fast part.
5. Sign each commit and add a sign-off: `git commit -s -S`. The commit
   message rules are in `.githooks/GIT_CONVENTION.md`.

All checks must pass before you push. Never use `--no-verify`.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). Parts of the
plugin come from Buzz (block/buzz-app) and from buzz-plugin-opencode; NOTICE
lists them.
