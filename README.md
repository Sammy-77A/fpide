# fpide

A small, RAM-frugal IDE in your browser: file tree, code editor, and an AI panel running **free-pi's free models** — paid for by free-pi's own ad bar, embedded exactly as their official DeepSeek Harness plugin does.

MIT licensed.

## Requirements

| | |
|---|---|
| Node.js | **22.15 or newer** (24 recommended). `node -v` before blaming the app. |
| Browser | **Chromium** — Chrome, Edge, Brave or Arc. Firefox and Safari cannot report whether the ad bar is covered, so free-pi refuses model calls there. |
| free-pi account | A GitHub sign-in on the FreePi bar, once per browser. The models and the daily allowance are free. |
| Windows | The native folder picker (`Shell.Application.BrowseForFolder`) and the desktop shortcut are Windows-only. The rest runs anywhere. |

```
npm install
npm start          # builds the client, then serves on http://127.0.0.1:7420
```

Optional environment:

| Variable | Default | Meaning |
|---|---|---|
| `FPIDE_ROOT` | current directory | folder the tree and the agent work in |
| `FPIDE_PORT` | `7420` | loopback port |
| `FPIDE_HOME` | `~/.fpide` | where the install key and agent sessions live |
| `FPIDE_GATEWAY` | `https://api.freepi.ai` | gateway (point it at a mock for offline tests) |

## First run

1. Open <http://127.0.0.1:7420> in Chrome, Edge or Brave (Chromium — the bar needs `IntersectionObserver.isVisible`).
2. Press **Sign in with GitHub** in the FreePi bar above the composer.
3. Send a message. Until you sign in, the panel answers: *"Not signed in yet…"*.

## How the ad deal is kept

The bar is not re-implemented here. It is `https://api.freepi.ai/dsh/frame?install_id=…` in an iframe, the same URL the official plugin embeds. It owns sign-in, the ad, and the "is this really on screen" heartbeat, and the gateway refuses model requests without it. `~/.fpide/install.json` holds the `fpi_…` install secret; only its SHA-256 prefix (the `install_id`) reaches the page.

Model calls go to `https://api.freepi.ai/v1/chat/completions` through the pi agent SDK, using that install secret — never the CLI's token.

## Features

**Sessions.** The left column lists the conversations in this folder (name or first message, age, message count) with
the live one pinned to the top and marked `active`. Click a row to resume it, `+ new` for a fresh one, ✎ (or a
double-click) to rename — names go into the session file via `appendSessionInfo`, so the CLI sees them too. ⑂ forks a
session (copies its history into a new one and switches to it), ✕ deletes it — two clicks, and the live session is
refused so the app is never left without its conversation.

**Tool approvals.** With `Ask before bash, edit and write` on (the default), every such call waits for an **Allow / Deny**
card in the transcript. Deny blocks the call and the agent is told why; read-only tools never ask. The hook is a pi
`tool_call` extension, and the switch lives in the gear menu.

**Models.** The dropdown choice is written to `settings.json` and reused for every later session (new, resumed,
forked, other workspace) — it used to fall back to the catalog default on each rebuild, which is why a reply could
come from a model you had not picked. If the gateway answers with a different upstream model than the id requested,
the panel header shows `· served by <model>` and the transcript gets one notice, so the label never lies again.

**Settings.** Gear menu: tool approvals on/off and the thinking level (off/low/medium/high). Both persist in
`~/.fpide/settings.json` and apply immediately — thinking level on the live session, approvals on the next call.

**Sessions.** Type `/` in the composer for an autocomplete of everything discoverable from `~/.agents/skills`,
`~/.claude/skills`, `~/.fpide/agent/skills` and the workspace's own `.agents/skills`. `/name args` sends the skill's
SKILL.md in pi's own `<skill name=… location=…>` block, the same shape `/skill:name` produces in the CLI.

**Account + credits.** The header chip shows your handle; the chevron opens the breakdown: free credits left today,
bonus wallet, purchased, premium, spend against the cap, refill time, request count, plus dashboard and buy-credits
links. `GET /me/stats` only answers a *user session token* — never the install key the bar uses for inference — so the
popover offers a one-click **Link account** (GitHub device code, the same flow the CLI uses). The token is stored in
`~/.fpide/account-token.json`, so the balance is there from then on. Model calls never depend on it: the bar pays.

**Workspace.** The path chip in the header opens the native Windows folder picker
(`Shell.Application.BrowseForFolder`, owned by a topmost hidden form so it opens in front of the browser). Switching
rebinds the tree, the session list and the agent, and the choice is saved to `~/.fpide/settings.json`.

**Files.** Right-click anything in the tree for **New file**, **New folder**, **Rename** and **Delete** (the two
buttons in the tree header create at the workspace root). Names are edited in place — `Enter` commits, `Esc`
cancels. Everything stays inside the workspace: absolute paths, `..` and `.git` are refused by the server, and a
delete asks first. A file created here opens straight away.

**Tabs.** Opening a file adds a tab instead of replacing the editor. The dot on a tab means unsaved changes, and it
survives switching tabs — the draft lives in the tab, not in the editor, and *dirty* is decided by comparing the draft
with what is on disk. `Ctrl+S` saves, `Ctrl+W` closes, `Ctrl+Tab` / `Ctrl+Shift+Tab` cycle, middle-click closes.
Renaming or deleting a file updates or closes its tab, and renaming a folder rewrites the paths of the tabs under it.

**Layout.** Drag the 5px bars between the panes to resize the file tree and the agent panel (double-click a bar to
reset; widths and the tree's collapsed state persist in `localStorage`). The ☰ button in the header — or `Ctrl+B` —
collapses the file tree entirely when you want the whole window for code.

**Feedback.** Every state change raises a toast for three seconds: model switch, workspace change, save, skill
activation, session rename/resume/new, balance refresh.

**Desktop shortcut.** `npm run shortcut` writes `%Desktop%pide.lnk` pointing at `start-fpide.vbs`, which runs
`scripts/launch.mjs` with no console window: it starts the server only if the port is free, waits for it, then opens
the app in your browser.

## Layout of the code

```
server/
  config.ts    paths, port, gateway, tool list
  install.ts   fpi_ install secret + public install_id
  fsops.ts     sandboxed tree / read / write inside FPIDE_ROOT
  models.ts    model catalog from /client-version, writes ~/.fpide/agent/models.json
  agent.ts     pi SDK session (lazy), event mapping, SSE chat
  index.ts     node:http server: API + static bundle
  skills.ts    SKILL.md discovery + the pi skill block
  account.ts   /me/stats balance (install key only)
  workspace.ts native folder picker + workspace switch
client/src/
  app.tsx      layout and state
  tree.tsx     lazy folder tree
  sessions.tsx session list, resume, inline rename
  editor.tsx   CodeMirror 6, imported on first file open
  panel.tsx    transcript, tool cards, slash menu, composer
  slash.tsx    skill autocomplete
  account.tsx  handle chip + credit popover
  toast.tsx    toast host
  bar.tsx      the FreePi bar iframe
```

## Measured RAM (Windows, this machine)

| | MB |
|---|---|
| Node server, idle (no agent loaded) | ~66 |
| Node server + pi SDK session | ~133 |
| The page in a browser that is already open | ~137–171 |
| Electron equivalent | ~440–570 |

The SDK and CodeMirror are both dynamically imported, so an idle app pays neither.

## Features

- File tree with create/rename/delete, tabs with per-tab drafts and save (`Ctrl+S`), and an agent panel with streaming answers.
- **Answers are rendered markdown** — GFM tables with borders and a header row, fenced code blocks, lists, quotes,
  headings, inline code, links that open in a new tab. `marked` + `DOMPurify` load on the first answer (45 kB, lazy)
  and every answer is sanitised before it reaches the DOM.
- **A live working line** while a turn runs: rotating spinner, the current phase (`Thinking` → `Running bash` →
  `Writing`), animated dots, elapsed seconds, and a `stop` control right there. It disappears the moment the answer
  lands.
- **Diff cards**: `edit` calls render pi's own diff (`-1 alpha` / `+1 ALPHA` / ` 2 beta`); `write` calls render the new file as additions. File changes open expanded, shell noise stays collapsed.
- **Stop**: the Send button becomes Stop while a turn runs; it aborts the run server-side (`/api/abort` → `session.abort()`) and the transcript gets a `stopped` marker.
- Model dropdown fed by the gateway's live catalog.

## Sign-in, and why it survives restarts

Three separate things, none re-done at launch:

| what | where it lives | survives restarts |
|---|---|---|
| FreePi bar sign-in (pays for model calls) | the browser's storage for `api.freepi.ai`, bound to this install's key | yes, as long as you use the same browser profile |
| The install key itself | `~/.fpide/install.json` + a backup copy | yes — verified across restarts, deletion and a corrupted file |
| Balance sign-in (credits menu only) | `~/.fpide/account-token.json` | yes, until you unlink it |

So: open the shortcut, the bar is already signed in, the balance is already there. A *different* browser (or cleared
site data) means signing in on the bar once more — that session belongs to the browser, not to the app.

## Licence

MIT — see [LICENSE](LICENSE). This project is not affiliated with free-pi; it is a third-party client for
free-pi's gateway, built to the same arrangement their official DeepSeek Harness plugin uses (an install key plus the
officially hosted ad bar). free-pi's own terms still apply to the service.

## Known limits

- **Not signed in yet on this machine** — the end-to-end completion through the bar is the one path still untested.
- The FreePi bar ellipsizes its own body text below ~560px of frame width; the panel is sized 572px so it reads in full, and drops to 470px under a 1280px window.
- One turn at a time; no image input, no streaming diff previews before a write is applied.
- Rebuilding the client no longer breaks an open page (old hashed chunks are kept and the editor reloads itself once),
  but a *server* restart still ends any turn in flight — the panel then says so and offers **Retry**.
- Tool cards and diffs are not restored with the transcript, so a reloaded conversation shows the prose without the
  commands that produced it.
- A session file only exists once it has a message; an untouched new session is listed from memory and disappears if
  the server restarts before you send anything.
- Transcripts are restored **text only** — your messages and the replies, not the tool cards or diffs. They come back
  on a refresh, after a **server restart** (the newest session file for the workspace is read straight off disk, so no
  agent runtime has to start just to show history), and even in the middle of an answer: the panel re-attaches to the
  running turn, shows the text so far as *streaming*, and keeps asking until the turn ends.
- Tabs are per page load: there is no "restore what was open" yet, and switching tabs remounts the editor, so undo
  history and cursor position start fresh for that tab (the text itself is kept).
- The gateway allows one request per session at a time (`429 concurrent`); the panel simply waits its turn.
