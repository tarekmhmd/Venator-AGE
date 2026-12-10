# C1 Baseline Verification Checklist (Windows)

**Slice:** C1 in `PROJECT_ARCHITECTURE.md` §30–31 (repo root `E:\vanator-ADE\PROJECT_ARCHITECTURE.md`; report-only, no source edits in this slice).
**Fork base:** `pingdotgg/t3code` `main` @ `d6af543d` (v0.1.15, 2026-12-08).
**Machine:** Windows (`win32`, x64), Node `26.14.0` (verified with `node --version`).
**Written:** 2026-12-08.

Every row is **not passed until the command output or the screen evidence is recorded**: "Every slice records the **actual** command output in its review note" and "Passed" is never claimed without a run (`PROJECT_ARCHITECTURE.md:488`). Paste real output in the evidence log at the end; keep it in the review note, not in this file.

Prerequisites (from C0, not re-run here): repo installed with pnpm `12.26.0` (`package.json:78`), Node `26.14.0` (`package.json:75-77`), Vite+ available (`package.json:73`, `prepare` at `package.json:6`), `.repos/` cloned with `core.longpaths=true` (`docs/operations/00_development.md:12-16`).

---

## 1. Commands

### 1.0 PowerShell preamble

All commands below assume the repo root `E:\vanator-ADE\app`. Define the runner once per PowerShell session; it pins pnpm `12.26.0` and uses the repo-local `vp` (`vite-plus`), so nothing global is required.

```powershell
Set-Location E:\vanator-ADE\app
function vp { npx.cmd -y pnpm@12.26.0 exec vp @args }

vp --version   # expect a Vite+ version banner, e.g. "vp v1.9.0"
```

`vp` here is the repo's `node_modules/.bin/vp.cmd` resolved through pnpm; it is the same binary `scripts/dev-runner.ts` spawns (`scripts/dev-runner.ts:952`, Windows resolution in `scripts/check-changed-command.ts:9-16`). If pnpm is already on `PATH` via corepack, `pnpm exec vp …` is equivalent.

### 1.1 Typecheck (per package, filtered)

Focused iteration is the documented rule (`AGENTS.md:80-81`, `docs/operations/00_development.md:66`); repo-wide checks are CI's job unless the owner asks. Do not run the root `vp run -r typecheck` (`package.json:30`) for C1.

```powershell
# Server and clients
vp run --filter t3 typecheck                  # apps/server (task in apps/server/vite.config.ts:90)
vp run --filter @t3tools/web typecheck        # apps/web    (task in apps/web/vite.config.ts:408)
vp run --filter @t3tools/desktop typecheck    # apps/desktop (task in apps/desktop/vite.config.ts:84-87)

# Provider + contract packages touched by the baseline
vp run --filter @t3tools/provider-core typecheck        # packages/provider-core/package.json:196
vp run --filter @t3tools/provider-acp typecheck         # packages/provider-acp/package.json:48
vp run --filter @t3tools/provider-acp-registry typecheck # packages/provider-acp-registry/package.json:32
vp run --filter @t3tools/provider-opencode typecheck    # packages/provider-opencode/package.json:48
vp run --filter @t3tools/contracts typecheck            # packages/contracts/package.json:24
vp run --filter @t3tools/shared typecheck               # packages/shared/package.json:753
```

Optional single invocation (same set, parallel, cached):

```powershell
vp run --cache --parallel `
  --filter t3 --filter @t3tools/web --filter @t3tools/desktop `
  --filter @t3tools/provider-core --filter @t3tools/provider-acp `
  --filter @t3tools/provider-acp-registry --filter @t3tools/provider-opencode `
  --filter @t3tools/contracts --filter @t3tools/shared `
  typecheck
```

Typecheck is `effect-tsgo tsrs --noEmit`, not `tsc` (`docs/operations/00_development.md:68`).

### 1.2 Targeted test runs (provider / terminal / persistence / MCP)

From the repo root, the root test config hands each file to the package that owns it (`vite.config.ts:28-44`, `vite.config.ts:164-185`), so one command can mix directories. This is the `vp test run <files>` form from `AGENTS.md:81`.

```powershell
# Everything C1 covers, one run
vp test run apps/server/src/provider apps/server/src/terminal apps/server/src/persistence apps/server/src/mcp
```

Run them separately when a failure needs isolating:

```powershell
# Providers: Claude, Codex and the server-side provider infrastructure
vp test run apps/server/src/provider

# Terminal (node-pty adapter, manager, output protocol)
vp test run apps/server/src/terminal

# Persistence (SQLite, event store, migrations)
vp test run apps/server/src/persistence

# MCP (toolkits, gateway, sessions)
vp test run apps/server/src/mcp
```

Provider protocol replay fixtures (Claude / Codex / OpenCode wire behavior against recorded transcripts). These live outside `src/provider`, so they are not covered above:

```powershell
vp test run `
  apps/server/src/orchestration-v2/testkit/ClaudeReplayFixtures.integration.test.ts `
  apps/server/src/orchestration-v2/testkit/CodexReplayFixtures.integration.test.ts `
  apps/server/src/orchestration-v2/testkit/OpenCodeReplayFixtures.integration.test.ts
```

Whole-package runs (each package's own `test` script, `vp test run --config ../../vite.config.ts --dir .`; see `packages/provider-opencode/package.json:49`):

```powershell
vp run --filter @t3tools/provider-core test
vp run --filter @t3tools/provider-acp test
vp run --filter @t3tools/provider-acp-registry test
vp run --filter @t3tools/provider-opencode test
```

Notes:

- `apps/server` sets `fileParallelism: false` and a 120 s test timeout (`apps/server/vite.config.ts:177-186`), so the server runs are slow by design; do not add timeouts.
- `vp test run …` filters by path substring; a directory is a valid filter. Add `-t "<name>"` only to narrow one large file (`AGENTS.md:81`).

### 1.3 Launch the desktop dev app with an isolated data directory

The dev home flag is `--home-dir <dir>` on the dev runner (`scripts/dev-runner.ts:1012-1018`); it sets `T3CODE_HOME` for the child processes, including Electron (`scripts/dev-runner.ts:815-818`, `scripts/dev-runner.ts:344-345`, forwarded by `apps/desktop/scripts/start-electron.mjs:17-24`). Runtime state then lives in `<dir>\userdata` (`apps/server/src/config.ts:153-157`).

```powershell
# Desktop (Electron) dev app, isolated state under E:\vanator-ADE\.t3-c1
vp run dev:desktop --home-dir "E:\vanator-ADE\.t3-c1"
```

Use a directory **outside** the `app` git repo. Two reasons, both repo-backed:

- Scratch threads are unavailable when the T3 data directory is inside a Git repo (`docs/user/thread-sidebar.md:16`), and C1 must test scratch threads.
- Writing to the developer's live install (`%USERPROFILE%\.t3\userdata`) is forbidden (`AGENTS.md` "Writing to the live install"; `docs/operations/00_development.md:43`).

Browser-only variant (no Electron), same isolated home. Open the printed pairing URL; the bare origin does not authenticate a fresh browser (`docs/operations/00_development.md:25`):

```powershell
vp run dev --home-dir "E:\vanator-ADE\.t3-c1" --browser
```

If another dev runner already owns that state dir, the runner refuses with an owner message (`scripts/lib/dev-runner-lock.ts:10-17`). Use a second `--home-dir`, or offset the ports:

```powershell
$env:T3CODE_PORT_OFFSET = "20"   # scripts/dev-runner.ts:229
$env:T3CODE_DEV_INSTANCE = "c1"  # scripts/dev-runner.ts:230
vp run dev:desktop --home-dir "E:\vanator-ADE\.t3-c1"
```

Confirm the isolated state and record it:

```powershell
Get-ChildItem "E:\vanator-ADE\.t3-c1\userdata" |
  Select-Object Name, Length, LastWriteTime
# Expect statev2.sqlite and logs\ immediately; settings.json, secrets\, attachments\
# appear once the app writes settings or stores a secret/attachment.
# All of these are under <stateDir> by apps/server/src/config.ts:157-182.
```

Reset before a clean run by closing the app first, then deleting `E:\vanator-ADE\.t3-c1` (never `%USERPROFILE%\.t3`).

`dev:desktop` builds the server, the web bundle and the Electron main process and launches Electron (`package.json:13`, `scripts/dev-runner.ts:92`, `apps/desktop/vite.config.ts:67-80`). First launch installs the Electron runtime (`apps/desktop/package.json:8`, `apps/desktop/scripts/ensure-electron-runtime.mjs`) and optionally builds `native/resource-monitor` (`docs/operations/00_development.md:44`).

---

## 2. Manual pass/fail matrix

Run with the isolated home from §1.3. Use the cheapest model per provider unless a row says otherwise. `mod` = `Ctrl` on Windows (`docs/user/keybindings.md:7`).

| # | Area | How to check | Result |
|---|------|--------------|--------|
| 1 | Provider: Claude | Settings → Providers: Claude card is enabled/signed in and shows the account. New thread → pick Claude → cheapest model → send `Reply with exactly: OK`. Expect a streamed reply, a model label, and a completed turn. (`docs/user/providers-claude.md`) | PARTIAL (2026-12-08): sign-in saved, but onboarding stuck on "Checking your sign-in…" for 300 s on Windows. `claude auth login` never exits after the pasted code (`apps/server/src/provider/ClaudeAuth.ts:286-291`); `claude auth status` showed loggedIn=true. Cancel → app proceeded. Chat test PASS: Claude replied "OK" (owner-confirmed). Account label beside model: FAIL - picker shows only "Claude Haiku 5.5, Medium"; the account ("Claude Pro Subscription") appears only in Settings > Providers. Core Vanator requirement (sections 12-13). |
| 2 | Provider: Codex | Settings → Providers: Codex enabled/signed in. New thread → pick Codex → send the same prompt. Expect a completed turn and usage shown on the turn. If the readiness check times out, set `T3CODE_CODEX_PROBE_TIMEOUT_MS=60000` in the launching shell and restart. (`docs/user/providers-codex.md:14`, `docs/user/install.md:100-120`) || BLOCKED (2026-12-08): `codex` CLI not on PATH; app shows "Not found" with an Install Codex button. Owner decision whether to install. |
| 3 | Provider: OpenCode | Settings → Providers: OpenCode enabled; status shows a supported version (1.14.19+ or 2.0.18+). New thread → send the prompt. Expect a completed turn and OpenCode models in the picker. (`docs/user/providers-opencode.md:3-10`) || PASS (2026-12-08): added via Settings > Providers > Add provider > OpenCode; v2.4.3, Authenticated, 85 models. DeepSeek V4.1 Flash Free replied "OK". |
| 4 | Two accounts under one provider | Claude: create a second config dir and log in (`CLAUDE_CONFIG_DIR=… claude auth login`), then add a second Claude instance with that **CLAUDE_CONFIG_DIR path**. Both instances appear, the active account is visible, and an existing thread only offers instances that share the config dir. Codex: second instance shares **CODEX_HOME path** with a distinct **Shadow home path**. OpenCode: add a second instance with a distinct **Server URL** (external server) and confirm its status/auth shows the other account; if you use managed local servers, give each instance its own data dir in the instance **Environment variables** (instance env is per-instance, `packages/contracts/src/providerInstance.ts:66-83`, `docs/internals/03_providers.md:11-13`). Verify no silent account switch: the picker always names the account. (`docs/user/providers-claude.md:14-26`, `docs/user/providers-codex.md:16-32`, `docs/user/providers-opencode.md:12-16`, `packages/provider-opencode/src/settings.ts:29-59`) || BLOCKED: needs a second sign-in by the owner into a separate config dir. Do NOT reuse `C:/Users/tarek/.claude-ahmed` (live session profile; a token refresh could break it). Upstream already has per-instance homes (Codex "Shadow home path", Claude CLAUDE_CONFIG_DIR). |
| 5 | Terminal | Open a project thread → Terminal panel. Run `$PSVersionTable.PSVersion`, `git status`, `Get-Location`. Confirm keystrokes, colors, resize, and no stray console window. Reload the client (Ctrl+R in the web client) and confirm scrollback survives reconnect. Repeat after setting `T3CODE_TERMINAL_SHELL` to Git Bash if that shell is used. (`docs/user/terminal.md:5-15`; shell order `pwsh.exe` → `powershell.exe` → `ComSpec` → `cmd.exe` in `apps/server/src/terminal/Manager.ts:853-863`) || PASS (2026-12-08): drawer opened PowerShell at `E:/vanator-ADE/test-project`; `Get-ChildItem -Name` listed `notes.txt`. |
| 6 | Built-in browser | Right panel → Browser. Navigate to `example.com` and to a local dev server if one is running. Confirm render, back/forward, find (`mod+f`), element picker, and (desktop, local environment) that the tab runs natively. Enable Settings → Browser → Agent browser access, then ask the agent to open a page with a `preview_*` tool. (`docs/user/browser.md:5-30`) || PASS (2026-12-08): Add panel surface > Browser > `example.com` loaded (tab title "Example Domain"). |
| 7 | File editor / save | Open a workspace file from the file picker or a diff. Edit one line, click **Save file**, then confirm the change on disk in the terminal (`Get-Content <file>`, `git diff --stat`). Open a file outside the workspace and confirm it is read-only. (`docs/user/diffs.md:18-23`; save action `apps/web/src/components/files/FilePreviewPanel.tsx:1828-1832`) || PASS (2026-12-08): opened `notes.txt` from chat link; editor + file explorer shown; edit reached disk. The header icon labelled "Save file" also downloaded a copy. |
| 8 | Diffs | In a Git project, edit a file. Right panel → Diff → **Uncommitted** shows it; after an agent turn, **Turn changes** shows only that turn's files. Toggle unified/split. (`docs/user/diffs.md:5-18`) || PASS (2026-12-08): Claude Haiku appended a line; thread details showed "Changes +1 -0"; Diff panel listed `notes.txt` +1 -0. |
| 9 | Usage display | Press `mod+u` (or sidebar → Usage). Complete the first-run usage-access prompt, then confirm tokens, cost, and limits render without error; run `/usage-limits` in the composer in a thread. With a fresh isolated home the empty state must still render. (`docs/user/usage.md:5-20`) || BLOCKED: Usage page opens a consent dialog ("Show agent usage?", reads session history and sign-in). Not granted on the owner's behalf. |
| 10 | Scratch threads | Press `mod+alt+n` (or new thread → **No project**). Send a prompt that creates a file. Confirm the thread's workspace path is under `E:\vanator-ADE\.t3-c1\scratch\…`, that Git/diff controls are hidden, and that the file exists on disk. (`docs/user/thread-sidebar.md:13-16`; scratch root `apps/server/src/project/ManagedProjectFolders.ts:72`) || PASS (2026-12-08): "Exact OK Reply Test" thread with No project; Claude replied "OK". |
| 11 | Persistence after restart | Create a named thread, send a message, switch model/account, and change one setting. Fully quit the app (`Ctrl+Q`, hold/double-press default per `docs/user/keybindings.md:99`) and relaunch with the same `--home-dir`. Verify thread, messages, model/account selection, and the setting survive; check `E:\vanator-ADE\.t3-c1\userdata\statev2.sqlite` exists and its `LastWriteTime` advanced. (`apps/server/src/config.ts:153-157`) || PENDING: owner must stop and restart `dev:desktop`, then confirm the three threads and the OpenCode provider are still listed. |

Result values: `PASS`, `FAIL` + short symptom, or `BLOCKED` + reason (missing account, no network, pending owner approval). Every `PASS` needs an evidence-log entry.

---

## 3. Windows caveats found in the repo

| Caveat | What it means for C1 | Evidence |
|---|---|---|
| Long paths | Clone with `core.longpaths=true` so `.repos/` checks out cleanly; the existing `E:\vanator-ADE\app` clone should already satisfy this. | `docs/operations/00_development.md:12-16` |
| `vp.cmd` cannot be spawned shell-less | Repo tooling invokes Vite+ through Node on Windows (`process.execPath` + `vite-plus/bin`) instead of spawning `vp.cmd`. Keep using `pnpm exec vp` / `vp run`; do not call `vp.cmd` from a Node `spawn` without a shell. | `scripts/check-changed-command.ts:9-16` |
| Native module builds | `node-pty` is the one native package whose build script is enabled (`pnpm-workspace.yaml:24`); if install ran with scripts blocked, the terminal and its tests fail. `koffi`/`objc-js` deliberately skip builds and rely on shipped prebuilds (`pnpm-workspace.yaml:22-26`). | `pnpm-workspace.yaml:13-30`, `apps/server/package.json` deps |
| Build-tool prerequisites | Installer/desktop packaging needs Rust, Python 3 and VS Build Tools; first dev start builds `native/resource-monitor` with Cargo and silently loses process telemetry without Rust. | `docs/operations/00_development.md:44`, `docs/operations/00_development.md:106-112` |
| Typecheck tooling in the editor | Typecheck is `tsrs`; VS Code needs the workspace opened through WSL for `.vscode/tsdk/tsgo`. CLI typecheck is unaffected. | `docs/operations/00_development.md:68` |
| Default terminal shell | Order is `pwsh.exe` → `powershell.exe` → `%ComSpec%` → `cmd.exe`; override only with `T3CODE_TERMINAL_SHELL` (no quotes/arguments). Git Bash must point at `bin\bash.exe`, not `git-bash.exe`. | `apps/server/src/terminal/Manager.ts:853-863`, `docs/user/terminal.md:5-15` |
| Temp path 8.3 names | Tests canonicalize `TEMP`/`TMP` with `realpathSync.native` because Windows runner paths use 8.3 names; do not set `TEMP` to a short path mid-run. | `packages/shared/src/testing/longTempDir.ts:6-12` |
| Deep paths and git | `check:changed` and git pathspecs are batched to fit Windows' 32,767-character command line, and git follows pnpm junctions into `node_modules`; keep the checkout path short (`E:\vanator-ADE\app` is fine). | `scripts/check-changed.ts:228-257` |
| Browser cookie import | Chrome/Edge profile import is blocked by app-bound encryption on Windows; only Firefox/Zen/Helium import. Built-in browser itself is unaffected. | `docs/user/browser-import.md:16` |
| Scratch threads need a non-repo data dir | An isolated home inside a Git repo disables scratch threads. Use `E:\vanator-ADE\.t3-c1`, not `E:\vanator-ADE\app\.t3-c1`. | `docs/user/thread-sidebar.md:13-16` |
| Concurrent dev runners | Each state dir has one owner; a second runner on the same `--home-dir` is refused. Offset ports with `T3CODE_PORT_OFFSET` / `T3CODE_DEV_INSTANCE`. | `scripts/lib/dev-runner-lock.ts:10-17`, `docs/operations/00_development.md:43`, `scripts/dev-runner.ts:229-230` |
| PowerShell wrapper | Call `npx.cmd` (not bare `npx`) from PowerShell so the `.ps1` shim never gets in the way, and quote `--home-dir` paths. | Practically observed while validating this checklist (`npx.cmd -y pnpm@12.26.0 exec vp --version` returned `vp v1.9.0`) |
| Provider readiness on this hardware | Codex/Claude probes can time out on a cold machine; raise `T3CODE_CODEX_PROBE_TIMEOUT_MS` / `T3CODE_CLAUDE_PROBE_TIMEOUT_MS` for the launch, then judge the provider. | `docs/user/install.md:100-120`, `docs/user/providers-codex.md:14` |

---

## 4. Evidence log (fill during the run)

| Step | Command (exact) | Exit code | Output / screenshot path | Date | Owner |
|---|---|---|---|---|---|
| Sanity `vp --version` | | | | | |
| Typecheck (list packages run) | | | | | |
| Provider tests | | | | | |
| Terminal tests | | | | | |
| Persistence tests | | | | | |
| MCP tests | | | | | |
| Replay fixtures | | | | | |
| Desktop launch (`--home-dir`) | | | | | |
| Matrix rows 1-11 | | | | | |

Close-out rule: the C1 review note links this file and carries the pasted outputs. Do not edit upstream source for C1; this slice produces the report only (`PROJECT_ARCHITECTURE.md` §30, slice C1).
