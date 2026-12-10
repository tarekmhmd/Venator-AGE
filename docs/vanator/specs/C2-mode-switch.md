# Slice C2 Implementation Spec — Chat/Code Mode Switch & Chat Layout

**Status:** Draft for review · **Slice:** C2 (`PROJECT_ARCHITECTURE.md` §5, §8, §24, §30)
**Labels:** Every claim is marked **VERIFIED** (read in `E:\vanator-ADE\app` @ commit `d6af543d`) or **PROPOSED** (new design).

---

## 0. Architectural Premise

- **VERIFIED** (`apps/web/src/routes/_chat.tsx:12-31`, `apps/web/src/components/ThreadRouteView.tsx:72-77,200-260`): `/_chat` renders `<ThreadRouteView>` directly (not via child route components) so server threads and promoted drafts reuse a single mounted `<ChatView>` instance.
- **VERIFIED** (`apps/web/src/components/ui/sidebar.tsx:776-787`): `<SidebarInset>` uses Tailwind `peer-data-[variant=inset]:*` classes that depend on `<SidebarInset>` remaining a direct sibling of `<Sidebar>` inside `<SidebarProvider>`.
- **VERIFIED** (`apps/web/src/components/ChatView.tsx:477-498,3840-4655`): `<ChatView>` owns all thread hooks (projection, draft store, composer, streaming, approvals, voice, timeline, shortcuts, panels).
- **PROPOSED:** Mode (`chat` | `code`) is a **presentation layer over the same mounted `<ChatView>`**, never a separate route or duplicate chat view. `<ChatLayout>` is a zero-DOM-wrapper React Context provider mounted in `routes/_chat.tsx` so `<ChatView>` never unmounts on mode switches and `<SidebarInset>` keeps its `peer-*` relationship with `<Sidebar>`.

---

## 1. Files to Create (`PROPOSED`)

All new code lives under `apps/web/src/vanator/` per fork rule (`PROJECT_ARCHITECTURE.md` §5).

| File path | Responsibility |
|---|---|
| `apps/web/src/vanator/workspaceModeStore.ts` | Zustand store for `WorkspaceMode = "chat" \| "code"` (extensible to `"ide"` in Slice I1). Reads/writes `localStorage` key `"vanator:workspace-mode:v1"` via `parsePersistedWorkspaceMode` (pure helper). Exports `useWorkspaceModeStore`, `useWorkspaceMode`, `setWorkspaceMode`, `WORKSPACE_MODE_STORAGE_KEY`. |
| `apps/web/src/vanator/workspaceModeStore.test.ts` | Pure unit tests for `parsePersistedWorkspaceMode`, default fallback on missing/corrupt storage, and `setWorkspaceMode` persistence without touching upstream storage keys. |
| `apps/web/src/vanator/modelLocality.ts` | Pure helper `classifyModelLocality(entry, modelSlug, instanceConfig): "local" \| "cloud"`. Checks loopback host in `ServerProvider.auth.endpoint`, `ProviderInstanceConfig.environment` (`ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL`, `OLLAMA_HOST`), and `ServerProviderModel.subProvider` / slug prefixes (`ollama`, `lmstudio`, `llama`, `local`). |
| `apps/web/src/vanator/modelLocality.test.ts` | Table-driven unit tests for loopback endpoints, env overrides, OpenCode local prefixes, and cloud defaults. |
| `apps/web/src/vanator/ModeSwitch.tsx` | Compact two-segment control (`Chat` · `Code`) rendered in the sidebar header. Uses `role="radiogroup"` / `role="radio"`, `useGT()`/`<T>` (`gt-react`), `[-webkit-app-region:no-drag]`, and `data-vanator-mode-switch`. Calls `setWorkspaceMode(...)` only — never navigates. |
| `apps/web/src/vanator/ChatLayout.tsx` | Exports `<ChatLayout>` (zero-DOM-wrapper `ChatLayoutContext.Provider` reading `useWorkspaceMode()`, returning `{children}` directly in Code mode), `useChatLayoutMode()`, and `<ChatModeHeader>` (assistant-style top bar for Chat mode: clean thread title, `<ModelAccountBadge>`, optional quiet project pill, and reserved empty `data-vanator-chat-status-slot` for Slices V1 voice status & D5 desktop-control chip). |
| `apps/web/src/vanator/ModelAccountBadge.tsx` | Header chip shown in Chat mode displaying: `ProviderInstanceIcon` (**VERIFIED** `components/chat/ProviderInstanceIcon.tsx`), explicit account label (`ProviderInstanceEntry.displayName`, **VERIFIED** `apps/web/src/providerInstances.ts:29-44`), active model display name (`getTriggerDisplayModelName`, **VERIFIED** `components/chat/providerIconUtils.ts`), and `Local` / `Cloud` `Badge` (`components/ui/badge.tsx`). Clicking calls `onOpenModelPicker` (`composerRef.current?.openModelPicker()`, **VERIFIED** `components/chat/ChatComposer.tsx:387`). |
| `apps/web/src/vanator/ModeSwitch.browser.test.tsx` | Browser test verifying mode switch over a live fake-environment thread (see §5). |

---

## 2. Upstream Touchpoints (`PROPOSED`, minimal)

Only **4 upstream files** are touched. `SidebarChrome.tsx`, `AppSidebarLayout.tsx`, `ThreadRouteView.tsx`, `ChatComposer.tsx`, `DraftHeroHeadline.tsx`, `uiStateStore.ts`, `rightPanelStore.ts`, `terminalUiStateStore.ts`, `composerDraftStore.ts`, and `packages/contracts/*` remain **untouched**.

### 2.1 `apps/web/src/components/Sidebar.tsx`
- **VERIFIED** lines `3244-3277` (`handleNewThreadClick`), line `3287` (`<SidebarChromeHeader isElectron={isElectron} />`), line `3535` (`newThreadDisabled={projects.length === 0}`).
- **VERIFIED** `apps/web/src/components/sidebar/SidebarChrome.tsx:66-127` & `apps/web/src/components/threadSidebarWidth.ts:8-17`: `SidebarChromeHeader` is a 52px Electron `drag-region` whose width is probed by `SidebarBrandWidthProbe` to compute `sidebarMinimumWidth` (min 208px). Placing a segmented control horizontally inside `SidebarChromeHeader` would break window dragging and minimum-width calculation.
- **PROPOSED minimal change:**
  1. Render `<ModeSwitch />` directly below `<SidebarChromeHeader isElectron={isElectron} />` (before `<SidebarContent>`, ~line 3288) so it stays pinned in the sidebar header at full sidebar width without touching `SidebarChrome.tsx` or `AppSidebarLayout.tsx`.
  2. In `handleNewThreadClick` (lines 3244-3277): when `workspaceMode === "chat"` and `!event?.shiftKey` and no project scope is pinned (`scopedProjectGroups.length === 0`), invoke `useScratchProject().startScratchThread(scratchEnvId)` (**VERIFIED** `apps/web/src/hooks/useScratchProject.ts:83-92`) if `scratchEnvId !== null`, else fall through to upstream logic.
  3. At line 3535: `newThreadDisabled={projects.length === 0 && !(workspaceMode === "chat" && scratchEnvId !== null)}`.
- **Justification:** Satisfies §24 (mode switch in sidebar header) and §8 (Chat mode defaults new threads to a scratch workspace). Code mode executes the exact upstream branch.

### 2.2 `apps/web/src/routes/_chat.tsx`
- **VERIFIED** lines `12-31` (`ChatRouteLayout` renders `<ThreadRouteView target={shownTarget} background={modalOpen} />`).
- **PROPOSED minimal change:** Wrap `<ThreadRouteView ... />` inside `<ChatLayout>...</ChatLayout>` (import from `../vanator/ChatLayout`).
- **Justification:** Designated registration slot from `PROJECT_ARCHITECTURE.md` §30 (row C2). Because `<ChatLayout>` renders no wrapper DOM element, `<SidebarInset>` stays a direct sibling of `<Sidebar>` and `<ThreadRouteView>` never remounts on mode change.

### 2.3 `apps/web/src/routes/_chat.index.tsx`
- **VERIFIED** lines `37-92` (`IndexDraftLanding` auto-starts a draft in `mostRecentProject` via `handleNewThread(projectRef, { replace: true })`, or renders `<NoProjectsHero />` if none).
- **PROPOSED minimal change:** Read `workspaceMode = useWorkspaceMode()` and `useScratchProject()`. When `workspaceMode === "chat"` and `scratchTargetEnvId !== null`, open the scratch project (`openScratchProject(scratchTargetEnvId)`) and start a replaced draft there instead of `mostRecentProject` (falling back to upstream `mostRecentProject` / `<NoProjectsHero />` if scratch is unavailable or fails).
- **Justification:** Satisfies §8 ("defaults to a scratch workspace") when opening `/` in Chat mode. Code mode is 100% unchanged.

### 2.4 `apps/web/src/components/ChatView.tsx`
- **VERIFIED** regions in `ChatView.tsx`:
  - `1296`: `const rightPanelOpen = rightPanelState.isOpen;`
  - `1810-1815`: `openFileAttachment` opens attachment in `useRightPanelStore`.
  - `2089-2097`: `showComposerContextStrip` controls `<BranchToolbar>` and `permissionsShownInStrip` (`4286-4288`).
  - `2274`: `detailsCardThread = embedded ? null : activeThreadRef` feeds `chatCanvasStore` (reserves 280px for inline Thread Details card, **VERIFIED** `components/chat/canvasStore.ts:52`).
  - `2334-2352`: `useProactivePanels` auto-opens diff/PR in right panel on turn completion.
  - `2470, 2479, 3080, 4274, 4344`: reads `terminalUiState.terminalOpen` for composer focus, shortcut context, and composer props.
  - `3122-3204`: `useChatShortcuts` (`terminalShortcuts`, `rightPanelShortcuts`, `"rightPanel.close"`) and `desktopBridge.onMenuAction` right-panel handlers.
  - `3848, 3887-3909`: `<header data-chat-header>`, `panelLayoutControls`, `threadPanelHeaderControl`, `<ChatHeader>`.
  - `3979-3981, 4039`: `ThreadTimeline` optional callbacks `onRunShellCommand` and `onOpenToolDiff` (**VERIFIED** optional at `components/chat/MessagesTimeline.tsx:302,336`).
  - `4453-4524`: `<ThreadDetailsPanel>`.
  - `4538-4551`: `<ChatTerminalDrawers>`.
  - `4557-4626`: `<ChatRightPanel>`.
- **PROPOSED minimal change:** Add `const isChatMode = useChatLayoutMode() === "chat" && !embedded;` and apply boolean guards only:
  1. `const rightPanelOpen = !isChatMode && rightPanelState.isOpen;` (line 1296) and `const effectiveTerminalOpen = !isChatMode && Boolean(terminalUiState.terminalOpen);` (used at lines 2470, 2479, 3080, 4274, 4344, 4541).
  2. `showComposerContextStrip` gated with `!isChatMode &&` (line 2089) — automatically hides `<BranchToolbar>` (lines 4347-4412) and sets `permissionsShownInStrip={false}` (lines 4286-4288), which automatically restores Permissions ownership to `<ComposerControlsBar>` (**VERIFIED** `components/chat/composerControlsOwnership.ts:6-30`).
  3. `detailsCardThread = embedded || isChatMode ? null : activeThreadRef` (line 2274) and gate `<ThreadDetailsPanel>` (line 4453) with `!isChatMode`.
  4. `useProactivePanels` `enabled` gated with `&& !isChatMode` (line 2336).
  5. Gate `terminalShortcuts`, `rightPanelShortcuts`, `"rightPanel.close"` in `useChatShortcuts` (lines 3137-3143) and `desktopBridge.onMenuAction` right-panel actions (line 3198) with `!isChatMode`.
  6. Gate `panelLayoutControls`, `threadPanelHeaderControl` (lines 3848, 3887-3888), `<ChatTerminalDrawers>` (line 4538), `<ChatRightPanel>` (line 4557), and timeline `onRunShellCommand` / `onOpenToolDiff` (lines 3979, 4039) with `!isChatMode`.
  7. In `<header data-chat-header>` (lines 3889-3908): render `<ChatModeHeader ... />` when `isChatMode`, else `<ChatHeader ... />` untouched.
  8. In `openFileAttachment` (lines 1810-1815): if `isChatMode`, delegate to `downloadFileAttachment(attachment)` instead of opening a hidden right panel.
- **Justification:** Hiding via CSS alone would leave `WorkspaceTitlebarControls` (`position: fixed`, **VERIFIED** `PanelLayoutControls.tsx:259`), `useProactivePanels`, terminal PTYs, `permissionsShownInStrip`, and composer auto-focus broken. When `isChatMode === false`, every expression evaluates identically to upstream.

### 2.5 Entries to record in `docs/vanator/UPSTREAM_TOUCHPOINTS.md` (during implementation)
| Upstream file | Slice | Why | Size of change |
|---|---|---|---|
| `apps/web/src/components/Sidebar.tsx` | C2 | Mount `<ModeSwitch />` under `SidebarChromeHeader`; default New Thread to scratch in Chat mode | ~15 lines |
| `apps/web/src/routes/_chat.tsx` | C2 | Wrap `<ThreadRouteView>` in zero-DOM `<ChatLayout>` provider | ~4 lines |
| `apps/web/src/routes/_chat.index.tsx` | C2 | Default `/` draft landing to scratch workspace in Chat mode | ~18 lines |
| `apps/web/src/components/ChatView.tsx` | C2 | Gate dev panels, `BranchToolbar`, proactive panels, panel shortcuts, and swap header to `<ChatModeHeader>` when `isChatMode` | ~35 lines |

---

## 3. State Model & Invariance Proof

### 3.1 Mode State Model (`PROPOSED`)
- **Type:** `export type WorkspaceMode = "chat" | "code";`
- **Store:** Standalone Zustand store in `apps/web/src/vanator/workspaceModeStore.ts` (follows upstream `uiStateStore.ts:377`, `rightPanelStore.ts`, `terminalUiStateStore.ts` Zustand convention without touching `uiStateStore.ts` or `packages/contracts/src/settings.ts`).
- **Persistence:** `window.localStorage` key `"vanator:workspace-mode:v1"` (plain JSON string `"\"chat\""` or `"\"code\""`). Writes synchronously on `setWorkspaceMode` inside `try/catch` (SSR/quota-safe, matching `hooks/useLocalStorage.ts:64-71`).
- **Default value:** `"code"` when key is absent or invalid (keeps all existing upstream browser tests green; see Risk §6.1).
- **Per-window vs global:**
  - **VERIFIED** (`apps/web/src/hooks/useLocalStorage.ts:135-153`): `localStorage` is shared across same-origin windows/tabs, and live cross-window sync only occurs when a `window.addEventListener("storage", ...)` listener is registered.
  - **PROPOSED:** **Persisted default, per-window live state.** Each window initializes from `localStorage` on boot and persists changes back to `localStorage` (surviving Electron restarts), but does **not** subscribe to cross-window `storage` events — so toggling Window A to Chat mode never abruptly hides panels in Window B mid-edit.

### 3.2 Proof: Switching Mode Keeps Thread, Model, and Account

1. **Same Thread & Mounted `ChatView`:**
   - **VERIFIED** (`apps/web/src/routes/_chat.tsx:14-26`): `shownTarget` comes solely from router params via `useShownThreadRouteTarget()` (`apps/web/src/hooks/useShownThreadRouteTarget.ts:18-31`).
   - **PROPOSED:** `ModeSwitch` calls `setWorkspaceMode(next)` only and performs no router navigation. `<ChatLayout>` renders `<ChatLayoutContext value={mode}>{children}</ChatLayoutContext>` (no conditional branch swapping `<ThreadRouteView>`'s component type or key).
   - **VERIFIED** (`apps/web/src/components/ThreadRouteView.tsx:201-208,253-258`): `<ChatView>` keeps the same React key (`target.draftId` or `nextHandoffKey?.key`), so the mounted `<ChatView>` and `<ChatComposer>` fibers survive intact (preserving scroll position, Tiptap draft text, attachments, optimistic messages, and in-flight streams).

2. **Same Model & Account (`ProviderInstanceId`):**
   - **VERIFIED** (`apps/web/src/components/ChatView.tsx:767-778,1583-1602`, `apps/web/src/components/chat/useComposerProviderModel.ts:55-86`): Active account (`selectedProviderEntry.instanceId`) and model (`activeUsageModel` / `selectedModel`) are derived solely from:
     1. `useComposerDraftStore` (`draftsByThreadKey[targetKey].activeProvider` & `modelSelectionByProvider`, persisted under `t3code:composer-drafts:v1`, **VERIFIED** `apps/web/src/composerDraftStore.ts:119`), and
     2. `serverThread.modelSelection` / `activeRuntime.providerInstanceId` (for server threads) or `draftThread` / `activeProjectDefaultModelSelection` (for drafts).
   - **VERIFIED** (`apps/web/src/components/chat/useComposerSelection.ts:98-140`): Model/account writes happen only via explicit user picks (`onProviderModelSelect`).
   - **PROPOSED:** `setWorkspaceMode` never writes to `useComposerDraftStore`, `threadEnvironment.updateMetadata`, or `useComposerSelection`. Both `<ModelAccountBadge>` (Chat mode header) and `<ComposerModelPicker>` (composer footer) read the exact same `selectedProviderEntry` and `activeUsageModel` derived in `ChatView`.

3. **Lossless Panel State Across `Code → Chat → Code`:**
   - **VERIFIED** (`apps/web/src/rightPanelStore.ts:145,168-175`, `apps/web/src/terminalUiStateStore.ts:13-22`): Right panel tabs (`byThreadKey`) and terminal drawers (`terminalUiStateByThreadKey`) live in independent persisted Zustand stores keyed by `scopedThreadKey`.
   - **PROPOSED:** Chat mode gates rendering (`!isChatMode`) without mutating either store, so returning to Code mode restores the exact previous diff/file/browser/terminal layout.

---

## 4. Chat Mode vs Code Mode Matrix

**Code Mode Invariant (`PROPOSED`):** When `mode === "code"`, `<ChatLayout>` renders `{children}` with zero extra DOM nodes, and every `!isChatMode` guard in `ChatView`, `Sidebar`, and `_chat.index` evaluates to the exact upstream path. Code mode is **DOM- and pixel-identical to upstream** (barring the `<ModeSwitch />` in the sidebar header).

| Surface | Code Mode (**VERIFIED** upstream) | Chat Mode (**PROPOSED**) |
|---|---|---|
| **Sidebar thread list** | All projects & threads (`Sidebar.tsx:3687-4056`) | **Shown (same threads)** — any thread can be opened in either mode |
| **Sidebar header** | `SidebarChromeHeader` + `SidebarThreadHeader` | Same + `<ModeSwitch />` directly under `SidebarChromeHeader` |
| **Sidebar "New thread" & `/` index** | Most recent / scoped project (`Sidebar.tsx:3244-3277`, `_chat.index.tsx:48-76`) | Defaults to scratch workspace via `useScratchProject` (`useScratchProject.ts:83-92`); Shift+click still creates in current project |
| **Header bar** | `<ChatHeader>` breadcrumb + `WorkspaceTitlebarControls` / `PanelLayoutControls` (`ChatView.tsx:3848,3887-3909`) | `<ChatModeHeader>`: clean thread title, `<ModelAccountBadge>` (icon + account name + model + Local/Cloud badge), quiet project pill if non-scratch, reserved status slot (V1/D5). Panel toggle buttons **hidden**. |
| **Conversation timeline** | `<ThreadTimeline>` + `<ChatBannerLane>` + `<ThreadFind>` (`ChatView.tsx:3913-4084`) | **Shown** (same timeline, streaming, approvals, read-aloud, citations); `onRunShellCommand` and `onOpenToolDiff` omitted |
| **Composer & voice** | `<ChatComposer>` with `ComposerSpeechButton`, `ReadAloudBar`, `ComposerModelPicker`, attachments, permissions (`ChatComposer.tsx:4235-4734`) | **Shown unchanged**; permissions remain in `ComposerControlsBar` / `ComposerModelPicker` footer (`composerControlsOwnership.ts:6-30`) |
| **Git / worktree strip** | `<BranchToolbar>` (`ChatView.tsx:4347-4412`) | **Hidden** (`showComposerContextStrip = false`) |
| **Thread details panel** | `<ThreadDetailsPanel>` inline/popover (`ChatView.tsx:4453-4524`) | **Hidden**; `detailsCardThread = null` so conversation centers cleanly |
| **Bottom terminal drawer** | `<ChatTerminalDrawers>` (`ChatView.tsx:4538-4551`) | **Hidden** (store state preserved) |
| **Right panel (Diff / Files / Browser / Terminal / PR / Issue)** | `<ChatRightPanel>` (`ChatView.tsx:4557-4626`) + `useProactivePanels` (`2334-2352`) | **Hidden** + proactive panels disabled (store state preserved); `<PreviewSessionSync>` (`4433-4435`) stays mounted |
| **Panel/terminal shortcuts & desktop menu actions** | `terminalShortcuts`, `rightPanelShortcuts`, `rightPanel.close`, `desktopBridge.onMenuAction` (`ChatView.tsx:3137-3204`) | **Disabled** while in Chat mode (restored in Code mode) |
| **Draft empty hero** | `<DraftHeroHeadline>` (`ChatView.tsx:4119`, shows `"What should we work on?"` for scratch, **VERIFIED** `DraftHeroHeadline.tsx:370-371`) | **Reused as-is** (already assistant-style for scratch drafts) |

---

## 5. Test Plan (`PROPOSED`)

Follows `docs/internals/15_testing.md` (**VERIFIED**):
- **Keep bar** (`15_testing.md:8-14`): Put pure logic in fast unit tests (`*.test.ts`); commit a single focused `*.browser.test.tsx` because mode switching wires real Zustand stores, router, `<Sidebar>`, and `<ChatView>` hooks together.
- **Browser test rules** (`15_testing.md:24-46`):
  - Use `await using screen = await render(...)` from `apps/web/test/render.tsx` (**VERIFIED** `render.tsx:78-119`, lint `t3code/require-disposable-render`).
  - Use `expect.element(...)` and `vi.waitFor(...)` — never sleeps, `requestAnimationFrame`, `Date.now()`, or per-test timeouts (`15_testing.md:22-27`).
  - Import `~/components/ChatView` at top-level so React Compiler's first transform doesn't eat test budget (**VERIFIED** `ChatView.modelPick.browser.test.tsx:9-11`).
  - Mock only the connection driver using `installFakeEnvironment` from `apps/web/test/fakeEnvironment.ts` (**VERIFIED** `ChatView.modelPick.browser.test.tsx:14-36`).
  - Reset `localStorage` and `useWorkspaceModeStore` in a `setup()` helper at the top of each test (no module-level mutable state or lifecycle hooks, `15_testing.md:35`).

### 5.1 Unit Tests (`vp test run --project unit`)
1. `apps/web/src/vanator/workspaceModeStore.test.ts`:
   - Missing or corrupt `localStorage` value falls back to `"code"`.
   - `setWorkspaceMode("chat")` updates state and writes `"vanator:workspace-mode:v1"` without modifying `"t3code:ui-state:v1"`.
2. `apps/web/src/vanator/modelLocality.test.ts`:
   - Loopback `auth.endpoint` (`http://127.0.0.1:11434`, `http://localhost:8080`, `http://[::1]:11434`) → `"local"`.
   - Instance env `ANTHROPIC_BASE_URL=http://localhost:4000` → `"local"`.
   - OpenCode model with `subProvider: "ollama"` or slug `"ollama/qwen3.5:4b"` → `"local"`.
   - Standard `claudeAgent` / `codex` / `antigravity` without loopback endpoint → `"cloud"`.

### 5.2 Browser Tests (`vp test run --project browser`)
One file: `apps/web/src/vanator/ModeSwitch.browser.test.tsx` (using `AppRoot` + `installFakeEnvironment`, mirroring `ChatView.modelPick.browser.test.tsx:39-63`):
1. **Mode switch preserves thread, model, account, and draft text:** Seed a server thread with explicit `modelSelection` (non-default account instance + model) and open right panel + terminal state in stores; type unsent text in composer; click `Chat` in `<ModeSwitch>` → assert route pathname unchanged, timeline message still visible, `<ChatModeHeader>` displays account display name + model + `Cloud` badge, `<BranchToolbar>` / `[data-panel-layout-controls]` / right panel / terminal drawer are absent, composer retains typed text, and zero `thread.model-selection.set` RPC commands fired. Click `Code` → assert right panel, terminal drawer, and `<ChatHeader>` return with identical thread/model/account.
2. **Chat mode suppresses panel shortcuts & proactive panels:** In Chat mode, trigger `rightPanel.toggle` / `terminal.toggle` shortcut → panels do not appear.
3. **Persistence across remount:** Switch to `Chat`, unmount `AppRoot`, remount fresh `AppRoot` → boots in `Chat` mode from `localStorage`.

### 5.3 Verification Gates
- `vp run typecheck` across `@t3tools/web`.
- `vp test run` on `workspaceModeStore.test.ts`, `modelLocality.test.ts`, `ModeSwitch.browser.test.tsx`, plus existing `ChatView.modelPick.browser.test.tsx` and `AppSidebarLayout.browser.test.tsx` to verify zero regressions in Code mode.
- Manual Windows desktop verification: before/after screenshots of Code mode (confirming visual parity), Chat mode with scratch thread, and multi-account Claude/Codex switching.

---

## 6. Risks & Open Questions

1. **Default mode on first launch (OPEN QUESTION):** This spec proposes `"code"` as the initial default so all existing upstream browser tests (`ChatView.*.browser.test.tsx`, `AppSidebarLayout.browser.test.tsx`) stay green untouched. If the owner wants fresh installs to open in `"chat"` mode, we should either default to `"chat"` in production and pin `"code"` in `apps/web/test/render.tsx`, or confirm `"code"` default.
2. **Agent browser (`preview_*`) & file previews in Chat mode (RISK / OPEN QUESTION):** `PROJECT_ARCHITECTURE.md` §21.1 expects Chat/assistant tasks (e.g. webmail) to use `preview_*`. Hiding `<ChatRightPanel>` in Chat mode keeps dev panels out, while keeping `<PreviewSessionSync>` mounted (`ChatView.tsx:4433`) preserves headless/agent browser sessions — **but** the user cannot see an interactive browser tab without switching to Code mode (unless `<ThreadPreviewMiniPlayerHost>` floats or Chat mode allows `preview`-kind right-panel surfaces). Decide whether Chat mode should permit `preview` surfaces or show a `"Browser open · Switch to Code"` chip.
3. **Local vs Cloud heuristic limits (RISK):** **VERIFIED** (`packages/contracts/src/server.ts:84-104,269-349`): `ServerProvider` and `ServerProviderModel` have no boolean `isLocal` field. Inspecting `auth.endpoint`, `ProviderInstanceConfig.environment`, and `subProvider`/slug covers Ollama, LM Studio, llama-server, and loopback `ANTHROPIC_BASE_URL`, but an OpenCode custom provider with an arbitrary non-standard name (Slice C3) could misclassify as `"cloud"` until C3 validates exact OpenCode snapshot payloads.
4. **Mode switch visibility when sidebar is collapsed (RISK):** **VERIFIED** (`AppSidebarLayout.tsx:489`): `<Sidebar>` uses `collapsible="offcanvas"`, so `mod+b` hides `<ModeSwitch />`. Acceptable for C2 (mirrors upstream sidebar controls), or optionally add a compact mode pill / command-palette toggle in a follow-up.
5. **Lint & React Compiler constraints (RISK):** **VERIFIED** (`apps/web/package.json`, `docs/internals/15_testing.md:27,31`, `ChatView.tsx:420`): `apps/web` enforces React Compiler, `t3code/no-untranslated-copy` (all UI copy must use `gt-react`), `t3code/no-unreasoned-state-sync`, and `t3code/require-disposable-render`. Any new file under `apps/web/src/vanator/` must comply.
6. **`ChatView.tsx` upstream merge surface (RISK):** **VERIFIED** `ChatView.tsx` is 4,666 lines and high-churn upstream. Keeping edits to single-line `!isChatMode` boolean guards and offloading all new JSX/logic to `apps/web/src/vanator/` keeps rebases/merges mechanical.
