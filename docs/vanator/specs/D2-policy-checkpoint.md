# D2 — PolicyCheckpoint spec (design)

**Status:** PROPOSED · read-only research; no source edited.  
**Owner:** design sub-agent → implementer: Gemini 4 Neon.  
**Depends on:** D1 (DesktopRuntime) for the Windows-MCP process; reuses the MCP approval mechanism that already exists upstream.  
**Source inspected (VERIFIED):** every claim below is tagged VERIFIED (path + lines read) or PROPOSED. No APIs are invented; everything the checkpoint calls already exists in the tree, or is specified here as new vanator-only code in a separate `vanator.sqlite` so upstream migration numbering (currently 133, `apps/server/src/persistence/Migrations.ts:148-283`) never collides (§5 of `PROJECT_ARCHITECTURE.md`).

## 1. Purpose

One central `PolicyCheckpoint` in `apps/server/src/vanator/policy/` that every `desktop_*` tool call passes through before reaching Windows-MCP (§21.1, `PROJECT_ARCHITECTURE.md:319-334`). It classifies the call by risk class, combines the thread's runtime-machine level with an always-confirm "floor", asks for approval via the existing `McpClientInput` mechanism when required, writes an append-only audit record to `vanator.sqlite`, and either forwards the call to Windows-MCP or refuses it. Windows-MCP is never exposed to agents directly (§6 diagram, `PROJECT_ARCHITECTURE.md:143`).

## 2. New files (PROPOSED, to be created)

| File | Responsibility |
|---|---|
| `apps/server/src/vanator/policy/risk.ts` | Risk-class enum, static risk class per `desktop_*` tool, floor predicates |
| `apps/server/src/vanator/policy/decision.ts` | `decide(input): Decision` truth table + `PolicyCheckpoint` service |
| `apps/server/src/vanator/policy/approval.ts` | `requestApproval(...)` wrapper over `McpClientInput.askApproval` |
| `apps/server/src/vanator/policy/errors.ts` | `PolicyError` tagged errors (refusal, unconfirmed, unavailable) |
| `apps/server/src/vanator/audit/AuditStore.ts` | `AuditStore` Context.Service over `vanator.sqlite` |
| `apps/server/src/vanator/audit/migrations.ts` | `vanator.sqlite` migration entries (ids start at 1, independent of upstream) |
| `apps/server/src/vanator/audit/AuditStore.test.ts` | table-driven unit tests (`tool × level × floor`) |
| `apps/server/src/vanator/policy/decision.test.ts` | table-driven unit tests of `decide` |

All `vanator/` code is new-file-only: no upstream file is edited. Registration points (desktop toolkit registry, route list, settings nav) are listed in `docs/vanator/UPSTREAM_TOUCHPOINTS.md` (to be created in Slice C0, `PROJECT_ARCHITECTURE.md:102`).

## 3. Risk classes (PROPOSED, modeled on §23 levels)

Every `desktop_*` tool carries one static risk class:

| Risk class | Meaning | Example tools (§26, `PROJECT_ARCHITECTURE.md:399`) |
|---|---|---|
| `observe` | Read-only inspection; never changes state | `desktop_snapshot`, `desktop_screenshot`, `desktop_display_inventory`, `desktop_control_status`, `desktop_wait`, `desktop_wait_for` |
| `act` | State-changing interaction inside an allowlisted app | `desktop_click`, `desktop_type`, `desktop_scroll`, `desktop_move`, `desktop_shortcut`, `desktop_multi_select`, `desktop_multi_edit`, `desktop_clipboard` |
| `launch` | Start/switch an app | `desktop_app` |
| `system` | Touches machine-wide state outside the workspace | `desktop_power_shell`, `desktop_process`, `desktop_registry`, `desktop_file_system`, `desktop_scrape` (Windows-MCP `--exclude-tools` covers these in D1, §21) |

The checkpoint never adds to Windows-MCP's tool filter; exclusion is D1's job (`PROJECT_ARCHITECTURE.md:315`).

## 4. Permission levels and the always-confirm floor (VERIFIED + PROPOSED)

Levels are T3's existing `RuntimeMode` (`packages/contracts/src/providerPolicy.ts:25-32`): `approval-required` (rank 0) < `auto-accept-edits` (1) < `auto` (2) < `full-access` (3), same ranks in `McpInvocationContext.ts:95-100` and `delegatedTaskModes.ts:16-27`. `DEFAULT_RUNTIME_MODE` is `full-access` (`providerPolicy.ts:32`).

Desktop level mapping (PROPOSED, follows §23 table, `PROJECT_ARCHITECTURE.md:352-358`):

| Level | `desktop_*` allowed without asking | Notes |
|---|---|---|
| `approval-required` | `observe` only | everything else asks |
| `auto-accept-edits` | `observe` + `act` (allowlisted apps) | `launch`/`system` ask |
| `auto` | `observe` + `act` + `launch` (allowlisted apps) | `system` asks |
| `full-access` | all classes | **floor still applies** |

Always-confirm floor — applies at **every** level including `full-access` (`PROJECT_ARCHITECTURE.md:359-367`):

1. Deleting outside the workspace (`files_trash` path; Recycle Bin, §23)
2. Registry and system settings
3. Password/credential fields (UIA `IsPassword`)
4. Payment/checkout UIs
5. Sending messages or email (Send/إرسال/Submit button, `Ctrl+Enter`/`Alt+S`) — §21.1
6. Installing software
7. Destructive shortcuts (`Alt+F4` on unsaved windows, `Ctrl+Shift+Del`, `Shift+Del`)
8. Voice transcript classified as destructive (§18)
9. Any app on the user's sensitive list

Detection is rule-based on tool, args, target-window process, and UIA properties; when uncertain it asks (`PROJECT_ARCHITECTURE.md:370`).

## 5. Decision function signature and truth table

### Signature (PROPOSED)

```ts
// apps/server/src/vanator/policy/decision.ts
export interface DecideInput {
  readonly tool: string;                    // desktop_* name
  readonly args: unknown;                   // tool arguments (for floor detection)
  readonly targetProcess?: string;          // target window process name
  readonly uia?: { readonly isPassword?: boolean; readonly name?: string }; // UIA properties
  readonly level: RuntimeMode;              // thread's desktop level (ceiling-applied client mode)
  readonly voiceOriginated: boolean;        // transcript was voice input
}
export type Decision =
  | { readonly kind: "allow" }
  | { readonly kind: "ask"; readonly key: string; readonly state: string; readonly message: string }
  | { readonly kind: "refuse"; readonly reason: string };
export const decide: (input: DecideInput) => Decision;
```

`level` is the effective desktop level = `clientModeCeiling` (`McpInvocationContext.ts:109-127`) narrowed to the desktop plane, never broader than the thread's `RuntimeMode`. `RuntimeMode` is imported from `@t3tools/contracts` (`providerPolicy.ts:25`).

### Truth table: tool × level × floor (PROPOSED)

Rows: risk class × level. Column "floor?" = any floor predicate true.

| Class | Level | Floor? | Decision |
|---|---|---|---|
| observe | any | no | allow |
| act | approval-required | no | ask |
| act | auto-accept-edits / auto / full-access | no | allow (app allowlisted) |
| act | auto-accept-edits / auto / full-access | yes | ask |
| launch | approval-required / auto-accept-edits | any | ask |
| launch | auto / full-access | no | allow (app allowlisted) |
| launch | auto / full-access | yes | ask |
| system | any | any | ask |

A decline or unconfirmed answer → `refuse`; an unavailable client (no elicitation) → `refuse` with `client_cannot_approve` (the caller can still run observe-only). `askApproval` returns `Approval` = `"accepted" | "declined" | "unconfirmed" | "asked" | "unavailable"` (`McpClientInput.ts:32`).

## 6. Approval reuses the existing MCP mechanism (VERIFIED pattern)

`McpClientInput.askApproval({ key, state, message, pushHooks })` (`McpClientInput.ts:99-170`) sends an MCP elicitation form (`elicitation/create`, `mode: "form"`, `requestedSchema: {}`) and returns `Approval`. `McpHttpServer.withClientInput` (`McpHttpServer.ts:1443-1469`) wraps every tool handler, provides the `McpClientInput` service (a `Ref<InputRequired>` plus `McpProviderSessions`), and returns `input_required` when the handler leaves a request. The pull-request push-hooks flow (`mcp/toolkits/pullRequests/handlers.ts:1261-1309`) shows the exact call pattern: read `answered("push-hooks")` first, then `askApproval(...)` in a loop, handling `accepted` / `declined` / `unavailable` / `unconfirmed`.

The checkpoint calls `requestApproval` (PROPOSED wrapper) which:
1. calls `McpClientInput.answered(key)` — if a reply is already pending, accept/decline/unconfirmed it;
2. if no reply, calls `McpClientInput.askApproval({ key, state, message })`;
3. maps `accepted` → allow + audit `approver = "user"`, `declined`/`unconfirmed`/`unavailable` → refuse + audit `approver = "user"` / `system`.

`state` names what is being approved so an answer counts only for its state (`McpClientInput.ts:96-97`); the checkpoint derives `state` from `{ tool, argsDigest }` so edited targets are re-asked (mirrors `pushHooksRequestState`, handlers.ts:324-329).

## 7. Audit store — `vanator.sqlite` (PROPOSED, schema follows §25, `PROJECT_ARCHITECTURE.md:394`)

Separate SQLite file `<t3-home>/userdata/vanator.sqlite`; migrations are independent of upstream (`PROJECT_ARCHITECTURE.md:101`). `AuditStore` is a `Context.Service` (`PullRequestFilesViewed.ts:45-55` pattern) with `Effect.fn` operations, `PersistenceSqlError | PersistenceDecodeError` errors (`Errors.ts:27-68`), and `nodeSqliteClient` layer (`Sqlite.ts:103-140`, `layerMemory` for `:memory:` tests).

**`desktop_actions` table** (append-only):

| Column | Type | Meaning |
|---|---|---|
| `id` | INTEGER PRIMARY KEY AUTOINCREMENT | sequence |
| `occurred_at` | TEXT NOT NULL | ISO-8601 UTC |
| `thread_id` | TEXT | owning thread |
| `provider_instance_id` | TEXT | account / provider instance |
| `tool` | TEXT NOT NULL | `desktop_*` name |
| `risk_class` | TEXT NOT NULL | observe / act / launch / system |
| `args_digest` | TEXT NOT NULL | SHA-256 of args (args themselves never stored) |
| `decision` | TEXT NOT NULL | allow / ask / refuse |
| `floor_triggered` | INTEGER NOT NULL (0/1) | always-confirm floor matched |
| `approver` | TEXT | user / system / none |
| `result` | TEXT | ok / declined / error |
| `error_message` | TEXT | refusal reason when refuse |

**`consents` table** (§25): `provider_instance_id`, `scope` (e.g. `screenshots`), `granted_at`, `revoked_at`. **`desktop_policy`** (§25): level overrides, app allowlist, sensitive apps. Two-level screenshot consent is D4 (`PROJECT_ARCHITECTURE.md:378`), out of scope for D2 except the schema.

## 8. DesktopRuntime touchpoint (VERIFIED dependency)

D1 owns Windows-MCP: stdio, Job Object kill-on-close, `--exclude-tools PowerShell,Process,FileSystem,Registry,Scrape`, `ANONYMIZED_TELEMETRY=false` (`PROJECT_ARCHITECTURE.md:291-315`, §21). The checkpoint forwards allowed calls to that process; it never opens a port (§23: localhost-only, stdio).

## 9. Upstream touchpoints (PROPOSED, none edited in D2)

| Touchpoint | What changes | Where tracked |
|---|---|---|
| Desktop toolkit registry | register `desktop_*` toolkit after D3 | `UPSTREAM_TOUCHPOINTS.md` |
| Route list / settings nav | policy + audit settings routes | `UPSTREAM_TOUCHPOINTS.md` |
| `packages/contracts` | none (reuses `RuntimeMode`, `ProviderApprovalPushHooks`) | — |
| `statev2.sqlite` | untouched | `PROJECT_ARCHITECTURE.md:25, 393` |

## 10. Table-driven unit tests (PROPOSED, existing patterns cited)

Follow `docs/internals/15_testing.md` (`vp test run <files>`, `@effect/vitest` `describe`/`it.effect`/`assert`). Cite:

- SQLite in-memory layer: `Sqlite.ts:137-140` `layerMemory` (`NodeSqliteClient.layer({ filename: ":memory:" })`); `Migrations.test.ts:42-59` runs migrations against `:memory:`.
- Service test structure: `PullRequestFilesViewed.ts` repository pattern + `Errors.ts` error union; tests provide `NodeSqliteClient.layer({ filename: ":memory:" })` and `Layer.provide(AuditStore.layer, ...)`.
- Approval-flow test: `McpHttpServer.test.ts:651-779` ("a tool asks a sessionless client for approval and reads the answer on the next call") — `answered`/`askApproval`, `input_required`, `structuredContent: { answer: "accepted" | "declined" }`, client-capability matrix (`elicitation: { form: {} }` vs `{ url: {} }` → `unavailable`).

`decision.test.ts`: one `it.effect` per row of the truth table above, asserting `decide(...)` returns the expected `Decision` kind (allow / ask / refuse). `AuditStore.test.ts`: insert via `recordDesktopAction`, query back all columns, assert append-only ordering and that `args_digest` is stored (never raw args). Zero new standalone test files beyond these two co-located files, per the keep bar (`15_testing.md`, "almost never add a new standalone test file").

## 11. Decision flow (PROPOSED)

```
desktop_click {target} → PolicyCheckpoint.decide(input)
  ├─ floor match? → kind: ask (even at full-access)
  ├─ level below class minimum? → kind: ask
  └─ otherwise → kind: allow
if ask → requestApproval(...) via McpClientInput (askApproval)
  ├─ accepted → allow + audit(approver=user)
  ├─ declined/unconfirmed/unavailable → refuse + audit
allow → forward to Windows-MCP (D1) → record outcome in audit
refuse → error to agent, no Windows-MCP call, audit(refuse)
```

Every call, allowed or refused, is audited (`PROJECT_ARCHITECTURE.md:375`).
