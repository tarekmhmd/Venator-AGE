# D1 — DesktopRuntime spec (design)

**Status:** PROPOSED · read-only research; no source edited, nothing installed, nothing committed.
**Owner:** design sub-agent → implementer: pending assignment.
**Depends on:** C1 (T3 home directory verified) + owner approval of `uv` (`PROJECT_ARCHITECTURE.md:414,459`).
**Feeds:** D2/D3 consume this service; D5's global stop calls `stop()`.

Every claim below is tagged **VERIFIED** (file path + line numbers actually read on this checkout, fork base `d6af543d`) or **PROPOSED**. No APIs are invented; everything the design calls either exists in the tree (cited) or is specified here as new vanator-only code.

## 1. Purpose

A new Effect service `DesktopRuntime` in `apps/server/src/vanator/desktop/` that:

1. On demand, launches a **pinned Windows-MCP 0.9.1** as a stdio MCP child process (no listening port — `ANONYMIZED_TELEMETRY=false`, dangerous tools excluded).
2. Keeps it alive only while the server needs it, and guarantees it dies with the app (Job Object on Windows; `taskkill /T` fallback).
3. Exposes `status`, `start`, `request` (JSON-RPC bridge), `stop`.
4. Owns the `uv`-based install/pin into `<t3-home>/tools` (REQUIRES OWNER APPROVAL).

The child is never added to any agent's `mcpServers`; agents reach desktop tools only through the T3-native `desktop_*` toolkit (D3), which calls `request()` here (`PROJECT_ARCHITECTURE.md:314`).

## 2. Verified code survey (what the server does today)

| Fact | Evidence |
|---|---|
| The server's one spawner is `ChildProcessSpawner`; on Windows commands spawn directly (the Linux-only helper fork is skipped because `HostProcess.Platform !== "linux"`), through a small worker pool because `CreateProcess` blocks on the calling thread | `apps/server/src/process/ProcessLauncher.ts:24-29` (`if ((yield* HostProcess.Platform) !== "linux") return fallback`); `apps/server/src/process/SpawnWorker.ts:13-16` |
| A hardened Windows tree-kill already exists: `killTree(pid)` runs `taskkill.exe /pid <pid> /T /F` via `windowsSystem32Path`, falling back to a direct `process.kill` | `apps/server/src/process/SpawnWorker.ts:490-519` |
| Detached Windows spawn with verbatim args is a `Context.Reference` with a default impl — the pattern for injectable spawners | `apps/server/src/process/windowsVerbatimSpawn.ts:30-42` |
| `<t3-home>` is `ServerConfig.baseDir`; derived paths live in `deriveServerPaths`, but the ACP registry already computes its own `path.join(baseDir, "tools")` without a config change | `apps/server/src/config.ts:94,147-168`; `apps/server/src/terminal/Manager.ts:2088-2089` |
| `uv` is already an accepted package manager in this codebase: the ACP registry installs agents into `<t3-home>/tools/<agentId>/<version>/python[/bin]` with receipt files, using `UV_TOOL_DIR` + `UV_TOOL_BIN_DIR` env and `uv tool list` / `uv tool dir --bin` to verify | `packages/provider-acp-registry/src/server/AcpRegistrySupport.ts:292-293,343-379,1476-1502,1552-1559` |
| The MCP gateway is HTTP-only; the server has **no** stdio MCP client today | `apps/server/src/mcp/McpGateway.ts:1-3`; `docs/research/oss-desktop-uia-gemini.md:18` |
| Service shape to model on: `Context.Service` with `Effect.fn` ops + `Layer.effect` export, on-demand acquire, idle unload, scope use | `apps/server/src/speech/SpeechService.ts:137-166,177-198,1011` |
| Server layers are wired in one big `Layer.provide(...)` list in `server.ts` | `apps/server/src/server.ts:986-1042` |
| Windows-MCP: console script `windows-mcp = "windows_mcp.__main__:main"`, requires Python ≥ 3.14, default transport stdio; `--tools`/`--exclude-tools` CLI filters; telemetry ON by default, disabled with `ANONYMIZED_TELEMETRY=false`; `POSTHOG_API_KEY=""` skips PostHog client init entirely | `_upstream/oss/Windows-MCP/pyproject.toml:11,53-54`; `_upstream/oss/Windows-MCP/CLAUDE.md` (env table); `docs/research/oss-desktop-uia-gemini.md:60,66-67` |
| Job Object `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` kills the whole job (and nested child jobs) when the last handle closes, even if the parent crashes; make the handle non-inheritable | `docs/research/windows-isolation.md:43,115` |
| No Job Object usage exists anywhere in the repo (grep for `JOB_OBJECT|JobObject|job object` returned nothing) and Node's `child_process` exposes no Job Object option — so the Job Object needs **new native code** (options in §5) | PROPOSED conclusion from a repo-wide search; `docs/research/oss-desktop-uia-gemini.md:19` (Rust sidecar precedent: `native/resource-monitor`, `windows = "0.62.2"`, NDJSON over stdio) |

## 3. New files and public interface

All under `apps/server/src/vanator/desktop/` (new directory — ours per `docs/vanator/UPSTREAM_TOUCHPOINTS.md:3`).

| File | Responsibility |
|---|---|
| `DesktopRuntime.ts` | `DesktopRuntime` Context.Service: install resolution, spawn/supervise, health, stop |
| `install.ts` | `ensureInstalled()`: uv availability check, `uv tool install`, receipt validation |
| `jobObject.ts` | Windows Job Object binding (behind an interface so tests can fake it); stub on non-Windows |
| `jsonRpc.ts` | Minimal JSON-RPC 2.0 framing over the child's stdin/stdout (newline-delimited; no MCP SDK dependency) |
| `DesktopRuntime.test.ts` | Fake-child unit tests (§7) |

### Service shape (PROPOSED, modeled on `SpeechService.ts:137-166`)

```ts
// apps/server/src/vanator/desktop/DesktopRuntime.ts
export class DesktopRuntimeError extends
  Schema.TaggedError<DesktopRuntimeError>()("DesktopRuntimeError", {
    reason: Schema.Literals(["not_installed", "install_failed", "uv_unavailable",
      "spawn_failed", "startup_timeout", "child_exited", "stopped", "unsupported_platform"]),
    detail: Schema.String,
  }) {}

export class DesktopRuntime extends Context.Service<
  DesktopRuntime,
  {
    /** Never throws; reports the lifecycle state. */
    readonly status: Effect.Effect<DesktopRuntimeStatus, never>;
    /** Start the child if not running; idempotent; resolves after the MCP `initialize` handshake. */
    readonly start: Effect.Effect<void, DesktopRuntimeError>;
    /** One JSON-RPC call to the child (MCP `tools/call`, `tools/list`, `ping`); used by D3. */
    readonly request: (method: string, params: unknown) =>
      Effect.Effect<unknown, DesktopRuntimeError>;
    /** Idempotent, never fails; safe to call from stop handlers and the D5 hotkey. */
    readonly stop: Effect.Effect<void, never>;
  }
>()("t3/vanator/DesktopRuntime") {}

export const layer = Layer.effect(DesktopRuntime, make); // mirrors SpeechService.ts:1011
```

`DesktopRuntimeStatus` (PROPOSED): `{ state: "uninstalled" | "stopped" | "starting" | "running" | "crashed", pid?: number, startedAt?: number, lastError?: string }` as a Schema in this file (no `packages/contracts` change until a UI surface needs it — that is D5/I2, not D1).

`make` (PROPOSED) follows `SpeechService.ts:177-184`: `Effect.gen` with `HostProcess.Platform`, `ServerConfig.ServerConfig` (for `baseDir`), `Effect.scope` + a finalizer that runs `stop` when the server's scope closes, and a `Ref` holding the child handle.

The JSON-RPC bridge is deliberately inside D1 because no stdio MCP client exists upstream (VERIFIED §2, `McpGateway.ts:1-3`); D3's handlers wrap `request("tools/call", …)` with the PolicyCheckpoint. Framing is plain newline-delimited JSON-RPC 2.0 — Windows-MCP is FastMCP stdio (`CLAUDE.md` "supports stdio, SSE, and streamable HTTP"); the exact stdio framing (newline vs LSP-style headers) is REQUIRES TESTING and lives in `jsonRpc.ts` only.

## 4. Process launch

All values below PROPOSED unless cited.

- **Command:** `<t3-home>/tools/windows-mcp/0.9.1/python/bin/windows-mcp.exe serve --exclude-tools PowerShell,Process,FileSystem,Registry,Scrape`
  - Console script `windows-mcp` installed by `uv tool install` (pyproject `[project.scripts]`, VERIFIED §2); the exe lands in `UV_TOOL_BIN_DIR` (existing ACP pattern, `AcpRegistrySupport.ts:1552-1559`).
  - The exclusion list is fixed by the architecture (`PROJECT_ARCHITECTURE.md:315`) — shell, files, registry, scraping stay with existing T3/agent paths.
  - **`--no-control` is NOT passed** by default: the control overlay/takeover chord is the §23 visibility + user-takeover safety feature. Open question for the owner (§8).
- **Env (child only, additive over a scrubbed parent env):**
  - `ANONYMIZED_TELEMETRY=false` (mandatory, `PROJECT_ARCHITECTURE.md:283`)
  - `POSTHOG_API_KEY=""` (defense in depth: skips PostHog client init entirely — `CLAUDE.md` env table)
  - `UV_TOOL_BIN_DIR`-derived dirs are NOT added to the child's PATH; the exe is invoked by absolute path, so no shim interception.
  - Everything else inherited (`extendEnv: true` in the spawner call), since the child needs the Windows user session.
- **cwd:** `<t3-home>/tools/windows-mcp/0.9.1/` (keeps any relative cache writes inside our managed dir, away from project folders).
- **stdio:** `["pipe", "pipe", "pipe"]` — fd 0/1 are the JSON-RPC channel; fd 2 is drained to `<stateDir>/logs/desktop-mcp.log`-style rotation (same shape as existing `logsDir`, `config.ts:159`) so a chatty stderr can't deadlock the pipe. PROPOSED.
- **Spawn path:** through the existing `ChildProcessSpawner` (i.e. the SpawnWorker pool on Windows, `SpawnWorker.ts:13-16`), not raw `node:child_process`, so a slow AV-delays CreateProcess never blocks the server event loop. The pool's `killTree(pid)` is reused for stop (§6).
- **Platform guard:** on non-Windows the service fails every call with `reason: "unsupported_platform"` (Windows-MCP is Windows-only; `pyproject.toml` classifiers, VERIFIED §2). No Linux/macOS behavior is attempted in D1.

## 5. Job Object — options stated honestly

Requirement (`PROJECT_ARCHITECTURE.md:459`): killing the app kills the child. Node and Effect expose no Job Object API, and no native module in this repo does Job Objects (VERIFIED §2). Options:

1. **RECOMMENDED — tiny N-API addon via napi-rs (Rust).** Exposes `createJob(): Handle`, `assign(handle, pid): boolean`, `close(handle)`, mirroring the existing native Rust precedent (`native/resource-monitor` builds Rust for Windows already, `docs/research/oss-desktop-uia-gemini.md:19`). The server holds a non-inheritable job handle with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`; when the server process exits — clean or crashed — the kernel closes the handle and Windows-MCP dies (`docs/research/windows-isolation.md:43,115`). **REQUIRES OWNER APPROVAL** (new native build dependency).
2. **Alternative — no addon: a small Rust sidecar** that creates the job, assigns the child, and holds the handle; it watches an inherited pipe from the server and exits (closing the handle → kill-on-close) on EOF. Uses the resource-monitor build/packaging pattern end to end, but adds one more always-resident process. REQUIRES OWNER APPROVAL.
3. **Fallback if the owner declines native code:** no Job Object. Stop semantics become: `stop()` → close stdin → `SpawnWorker.killTree(pid)` (`taskkill /T /F`, VERIFIED `SpawnWorker.ts:490-519`), plus the scope finalizer on every controlled server exit path. **Honest limitation:** a hard server crash (or kill -9 of the server) orphans the Python child until it exits on its own. This violates the D1 acceptance row, so it is acceptable only as a temporary state during implementation, not as a release posture.

The service code takes `jobObject.ts`'s two functions behind a small interface, so unit tests run option 3 semantics and a real Windows test verifies option 1 manually (§7).

## 6. Install / pin strategy — REQUIRES OWNER APPROVAL

Mirrors the ACP-registry managed-install pattern verbatim (all PROPOSED, pattern VERIFIED at `AcpRegistrySupport.ts:1552-1559,1476-1502`):

- **Location:** `<t3-home>/tools/windows-mcp/0.9.1/` — `<t3-home>/tools` is already the managed-tools convention (`terminal/Manager.ts:2088-2089`).
- **Install command:** `uv tool install windows-mcp==0.9.1 --python 3.14` run with `UV_TOOL_DIR=<…>/python` and `UV_TOOL_BIN_DIR=<…>/python/bin` set, so the package, entry-point exe, and (via `--python`) the uv-managed CPython 3.14 land inside our pinned tree. `uv` resolves the interpreter on demand (REQUIRES TESTING that `uv tool install --python 3.14` auto-downloads a managed CPython; if not, add `uv python install 3.14` first — same env var `UV_PYTHON_INSTALL_DIR=<t3-home>/caches/uv-python` keeps it under the home, matching `providerStatusCacheDir = <baseDir>/caches` at `config.ts:161`).
- **uv acquisition:** `resolveExecutable("uv", environment)` exactly like the registry does (`AcpRegistrySupport.ts:1531`); if absent → `reason: "uv_unavailable"`. The bundled desktop app must ship or bootstrap `uv` — REQUIRES OWNER APPROVAL (adds `uv` to the installer; `PROJECT_ARCHITECTURE.md:414` already requires approval for uv itself).
- **Pin integrity:** exact version in the install path name; a receipt JSON (version, install timestamp, wheel SHA-256 of the resolved distribution from `uv tool dir` + metadata check) validated on every start, mirroring the registry's receipt re-validation (`AcpRegistrySupport.ts:343-379`). REQUIRES TESTING that `windows-mcp==0.9.1` is on PyPI at all — if it is not, install from the vendored wheel or the pinned commit (`git+https://github.com/CursorTouch/Windows-MCP@2c1c2ac`, commit VERIFIED in `PROJECT_ARCHITECTURE.md:281`); the receipt then records the commit.
- **No auto-update, ever:** the pin is load-bearing for the security posture (excluded tools, telemetry off are version-dependent behaviors). A version bump is a deliberate fork change.
- **Trigger:** lazily on the first `start()` when the install is missing; never at server boot (keeps startup fast and keeps install permission questions out of unrelated sessions). A `serverUninstallManagedBinary`-style cleanup method is deferred to D3+; `uv tool uninstall` via the same env is the manual path.

## 7. Health, stop, and error states

**Health (all PROPOSED):**
- `status` is cheap and never throws: it reports `state`, `pid`, and `lastError` from the `Ref`; "running" means spawned, the MCP `initialize` handshake succeeded, and the child has not exited since.
- A `ping` round-trip (`request("ping", {})`, MCP ping) with a short timeout is available to callers (D3 can probe before first use) but is **not** a background watchdog: no health loop, no polling timer (matches upstream taste: no machinery without a consumer). A dead child is detected synchronously by the exit event, which flips state to `crashed` and fails in-flight `request` calls with `reason: "child_exited"`.
- **No auto-restart** in D1: the D3 toolkit surfaces a stale runtime to the user; the next `start()` relaunches after a crash. Auto-restart policy is a D2+ decision (restart loops under a misbehaving desktop would mask faults).

**Stop sequence (PROPOSED):** idempotent; each step only if the previous failed:
1. Close the child's stdin (FastMCP stdio servers exit cleanly on EOF) and await exit, ≤ 3 s (TestClock-controlled in tests).
2. `SpawnWorker.killTree(pid)` — `taskkill /T /F` covers grandchildren, VERIFIED pattern `SpawnWorker.ts:490-519`.
3. Job Object: when option 1/2 from §5 lands, `stop` additionally ends with job close as belt-and-braces; the kill-on-close guarantee remains independent of this sequence.
4. The scope finalizer (registered in `make`, modeled on `SpeechService.ts:182` scope use) runs this same `stop` whenever the server's scope closes — covering every controlled shutdown path, including server updates and crash-recovery restarts.

**Error states → recovery (PROPOSED):**

| State | Raised as | Recovery |
|---|---|---|
| `uv` not on PATH | `reason: "uv_unavailable"` | user installs/points to uv; surfaced in D3's toolkit error |
| install failed (network, disk, no PyPI package) | `"install_failed"` | retry on next `start()`; receipt untouched until a full successful install |
| version/receipt mismatch | `"not_installed"` | re-run install (path is version-qualified, so a stale dir is left for manual cleanup) |
| spawn error (missing exe, AV block) | `"spawn_failed"` | `start()` fails; `status.state = "stopped"` with `lastError` |
| no MCP initialize response within 15 s | `"startup_timeout"` | child killed via the stop sequence; `state = "crashed"` |
| child exited while a call is in flight | `"child_exited"` | caller sees the error; state `crashed`; next `start()` relaunches |
| non-Windows platform | `"unsupported_platform"` | permanent; no Windows-MCP attempt |

## 8. Upstream touchpoints (for `docs/vanator/UPSTREAM_TOUCHPOINTS.md`)

Minimal — everything else is new vanator files:

| Upstream file | Slice | Why | Size of change |
|---|---|---|---|
| `apps/server/src/server.ts` | D1 | One `Layer.provide(DesktopRuntime.layer …)` entry in the server layer list (the list spans `server.ts:986-1042`; the `SpeechService` entry at `:1023` is the local pattern) | +1-3 lines |
| `apps/server/package.json` | D1 | Only if §5 option 1 (napi-rs addon) is approved: workspace dependency on the new native package | +1 dep |

Not touched: `config.ts` (tools dir computed from `baseDir` inside `vanator/`, as the registry already does), `packages/contracts` (status stays local until a UI needs it), no toolkit registration (that is D3's touchpoint).

## 9. Unit test plan

Patterns cited: `apps/server/src/process/SpawnWorker.test.ts:1-30` (`@effect/vitest` `describe/it.effect`/`it.live`, `NodeServices.layer`, real child via `ChildProcessSpawner` + `node -e` script), `apps/server/src/speech/SpeechService.test.ts:110` (layer assembly with faked settings layers). Tests run against a **fake child**: a `process.execPath -e` script that speaks newline-delimited JSON-RPC over stdio, echoes `process.argv`, and honors a `FAKE_MCP_MODE` env (`ok` | `hang` | `crash` | `slow-init`) — a real OS child, deterministic behavior, no mocking of our code.

| Test | Asserts |
|---|---|
| launch args and env | The child echoes `argv`/env; expect exact exe path under the pinned dir, `--exclude-tools` list verbatim, `ANONYMIZED_TELEMETRY=false`, `POSTHOG_API_KEY=""` |
| idempotent `start` | Two `start()` in sequence yield one child (same pid) and one `initialize` |
| `request` round-trip | `tools/list` returns the fake tool list; concurrent requests are serialized or multiplexed correctly by id (`jsonRpc.ts`) |
| handshake timeout | `slow-init` mode → `startup_timeout`, child killed (exit observed), state `crashed` |
| crash detection | `crash` mode exits after initialize → in-flight `request` fails `child_exited`; `status` = `crashed` |
| `stop` sequence | `hang` mode: stdin close alone times out → `killTree`/process-kill fires; second `stop()` is a no-op |
| scope finalizer | Server scope closed → child exited without an explicit `stop` |
| unsupported platform | Service fails `unsupported_platform` on a faked non-Windows platform (HostProcess layering) |
| install unit tests | Receipt validation, version-mismatch → re-install decision, `UV_TOOL_DIR/BIN_DIR` env correctness — file-system level against a temp dir, `uv` faked by a script |

Timeouts use `TestClock` (pattern: `SpawnWorker.test.ts` via `it.effect`); real-process tests use `it.live`. Manual acceptance stays per the roadmap row: launch real Windows-MCP, verify `netstat` shows no listening port, kill the server hard and confirm the child dies with the Job Object (`PROJECT_ARCHITECTURE.md:459`).

## 10. Open questions for the owner

1. **uv approval + distribution:** approve `uv` (already flagged, `PROJECT_ARCHITECTURE.md:414`) and how it ships (bundled in installer vs. bootstrap on first desktop use).
2. **§5 choice:** napi-rs addon (recommended) vs. Rust sidecar vs. temporary taskkill-only fallback.
3. **`--no-control`:** pass it (disable Windows-MCP's overlay to avoid two UIs fighting) or keep the overlay for §23 visibility? Default in this spec: keep it.
4. **PyPI availability of `windows-mcp==0.9.1`** (REQUIRES TESTING): decides `uv tool install` from PyPI vs. the pinned-commit/vendored-wheel install.
5. **Startup timeout budget:** 15 s is PROPOSED; first-run `uv`/COM init may be slower on cold machines — measure in the manual pass.
