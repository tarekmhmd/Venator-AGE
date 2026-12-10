# I1 — IDE layout (design spec)

Status: **PROPOSED** design for slice I1. Read-only research; no source changed.
Authority: `E:\vanator-ADE\PROJECT_ARCHITECTURE.md` §24 and §30 row I1/I2.
Fork rule: new code under `apps/web/src/vanator/ide/`; upstream touched only at the one registration point in §5.

Labels: **VERIFIED** = read in this checkout at the cited path and lines; **PROPOSED** = design decision, not present in code. Nothing here is implemented or tested.

## 1. Evidence base (all VERIFIED)

| File | Lines read | What it establishes |
|---|---|---|
| `apps/web/src/components/files/FileExplorerPane.tsx` | 9–116 | Resizable `<aside>` shell; children are the actual tree. |
| `apps/web/src/components/files/FileBrowserPanel.tsx` | 1–71, 174–220 | File tree, search, open/refresh callbacks. |
| `apps/web/src/components/files/FilePreviewPanel.tsx` | 155–182, 2056–2114 | One-file editor/preview + explorer + save path. |
| `apps/web/src/components/ThreadTerminalDrawer.tsx` | 116–145, 1339–1368, 1602–1630 | Terminal drawer props and drag-height model. |
| `apps/web/src/components/PersistentThreadTerminals.tsx` | 31–144, 221–355 | Stateful wrapper that feeds the drawer. |
| `apps/web/src/components/chat/ChatTerminalDrawers.tsx` | 23–106 | How upstream keeps drawers mounted per thread. |
| `apps/web/src/components/chat/RightPanelSurfaceContent.tsx` | 41–102, 106–334 | Right-panel surface → component dispatch. |
| `apps/web/src/components/RightPanelTabs.tsx` | 139–198 | Existing tab strip + resize props. |
| `apps/web/src/components/chat/ChatRightPanel.tsx` | 1–51 | Chat-specific wrapper around `RightPanelTabs`. |
| `apps/web/src/components/DiffPanel.tsx` | 270–339, 570–624, 1685–1714, 1963 | Diff/Git surface, git scope, refresh, review comments. |
| `apps/web/src/components/preview/PreviewPanel.tsx` | 1–63 | Browser preview props and desktop-only fallback. |
| `apps/web/src/rightPanelStore.ts` | 24–125, 168–315, 1203–1260 | Surface kinds, tabs, file-tab semantics. |
| `apps/web/src/hooks/useResizableWidth.ts` | 8–35 | Width hook used by explorer/panel. |
| `apps/web/src/AppRoot.tsx` | 10–19 | Global atom registry + i18n providers. |
| `apps/web/src/components/ChatView.tsx` | 477–498, 3732–3786, 4539–4653 | How upstream composes right panel, terminals, providers. |
| `apps/web/src/routes/_chat.tsx` | 12–48 | The single mount slot a mode switch must branch at. |
| `apps/web/src/threadRoutes.ts` | 8–16 | `ThreadRouteTarget` shape. |
| `docs/internals/15_testing.md` | 7–46 | Browser-test keep bar and conventions. |
| `apps/web/src/components/files/FileBrowserPanel.browser.test.tsx` | 41–105 | Mock/render convention for the tree. |
| `apps/web/src/components/ThreadTerminalDrawer.browser.test.tsx` | 18–24, 337–369, 480–482 | Provider wrapping and full-prop fixture. |

## 2. Existing components to reuse (props and required context)

### 2.1 Explorer shell — `FileExplorerPane` (VERIFIED)

`apps/web/src/components/files/FileExplorerPane.tsx:17-33` props: `resizable: boolean` (required), `children: ReactNode` (required), optional `storageKey` (default `t3code.fileExplorerWidth`), `defaultWidth` (256), `defaultWidthFraction`, `minWidth` (160), `resizeLabel`. It renders an `<aside aria-label="File explorer">` (`:45-70`), needs a **row-shaped parent** (reads `host.parentElement` for responsive width at `:47-65`), and uses `useGT()` (`:34`), `useResizableWidth({ edge: "left" })` and `RightPanelResizeHandle` (`:37-112`). It holds no environment/thread state — it is pure layout.

### 2.2 File tree — `FileBrowserPanel` (default export) (VERIFIED)

Props (`FileBrowserPanel.tsx:57-71`): `environmentId`, `cwd`, `projectName`, `selectedPath: string | null`, `selectedPathRevealId: number`, `onOpenFile(relativePath, tabMode?: FileTabMode)`, optional `onOpenFilePreview`, `hostFolder`, `onRefreshSelectedFile`, `workspaceMutationId: string | null`, `answersPanelFind`. Context/hooks it reads: `useComposerHandleContext` (`:22,192`), `useFileContextMenu` (`:27,193`), `useFileDownload` (`:50,194`), `useDirectoryEntries(environmentId, cwd)` (`:49,204`), `useProjectPathSearch` query (`:51,207`), `useTheme` (`:25,191`), preview action bus (`:54`). In a browser test these are mocked at the module boundary (`FileBrowserPanel.browser.test.tsx:41-48`).

### 2.3 Center editor + save — `FilePreviewPanel` (default export) (VERIFIED)

Props (`FilePreviewPanel.tsx:160-182`): `environmentId`, `cwd`, `projectName`, optional `projectId`/`attachment`/`onAttachFile`, `relativePath: string | null`, `threadRef`, `composerDraftTarget`, `keybindings`, `availableEditors`, `openInShortcutEnabled`, `revealLine`, `revealRequestId`, `onOpenFile`, `onNavigateFolder`, `folderTrail`, `onPendingChange`, `selectedFilePending`, `workspaceMutationId`. It already composes `FileExplorerPane` + `FileBrowserPanel` as siblings (`:2076-2115`) and wraps its code view in `DiffWorkerPoolProvider` (`:2056-2072`) and its editor in `EditProvider` (`:1179`). Reuse as-is; do not fork its internals.

### 2.4 Bottom terminal drawer (VERIFIED)

`ThreadTerminalDrawer` (default export) props (`ThreadTerminalDrawer.tsx:1339-1368`): `mode?: "drawer" | "panel"`, `threadRef`, `threadId`, `cwd`, optional `worktreePath`, `runtimeEnv`, `visible`, `height`, `composerHeight`, `terminalIds`, `activeTerminalId`, `terminalGroups`, `activeTerminalGroupId`, split/new/close callbacks, `onActiveTerminalChange`, `onCloseTerminal`, `onHeightChange`, `onAddTerminalContext`, `keybindings`, optional label maps. Height is a controlled prop with a drag handle using `--terminal-drawer-drag-height` and a `MIN_DRAWER_HEIGHT = 180`/75%-viewport cap (`:116-145`). It reads `FileMetadataThreadContext` (`:88`).

Prefer the stateful wrapper `PersistentThreadTerminalDrawer` (props: `threadRef`, `threadId`, `active`, `composerHeight`, `launchContext`, four shortcut labels, `keybindings`, `onAddTerminalContext`; `PersistentThreadTerminals.tsx:51-77`). It owns session/UI-store reconciliation (`:89-144`), terminal scope via `useEnvironmentScope(AuthTerminalOperateScope)` (`:79`) and `useThreadTerminalActions` (`:80`). Upstream mounts one per thread via `ChatTerminalDrawers` (`ChatTerminalDrawers.tsx:41-106`); **PROPOSED**: I1 mounts one for the active IDE thread only, `active` = thread is active, so switching modes preserves terminal sessions.

### 2.5 Right panel: tabs and surface dispatch (VERIFIED)

`RightPanelTabs` props (`RightPanelTabs.tsx:139-198`) include `mode: PreviewPanelMode`, `surfaces`, `activeSurfaceId`, `pendingSurfaceIds`, `previewSessions`, `desktopByTabId`, terminal labels, `onActivate`/`onCloseSurface`/`onCloseOtherSurfaces`/`onCloseAllSurfaces`/`onMoveSurfaces`, add-* callbacks (`onAddBrowser`, `onAddTerminal`, `onAddDiff`, `onAddFiles`, `onAddPullRequest(s)`, `onAddDevice`, optional `onAddSideChat`), availability flags, `widthStorageKey`/`defaultWidth`, `keybindings`, `getShortcutContext`, and `children`. `ChatRightPanel.tsx:5-51` is a chat-specific wrapper that chooses inline vs sheet; **PROPOSED**: IDE uses `RightPanelTabs` directly in `mode="inline"` (no chat sheet).

`RightPanelSurfaceContent` props (`RightPanelSurfaceContent.tsx:79-102`) are the full dispatch contract: `surface`, `activeSurfaceId`, `threadRef`, `environmentId`, `visible`, `composerDraftTarget`, `keybindings`, `previewScripts`, `workspaceMutationId`, `workspaceRevision`, `getShortcutContext`, `onSendAnnotation`, `onCloseSurface`, grouped `terminal`/`pullRequest`/`files` props, `issuesSupported`, `sideChatParentPanel`. Upstream passes these explicitly in `ChatView.tsx:3732-3786` — I1 must supply the same shape (§3.1).

### 2.6 Right-panel surfaces (VERIFIED dispatch, `RightPanelSurfaceContent.tsx:106-334`)

| Surface kind (`rightPanelStore.ts:51-125`) | Rendered component | Props of note |
|---|---|---|
| `thread` | `SideThreadPane` (`:258-268`) — the existing chat pane | `parentRef`, `surface`, `parentPanel`, `onClose` |
| `diff` | `DiffPanel` (`:129-140`) | `mode="embedded"`, `composerDraftTarget`, `workspaceMutationId` (upstream passes `workspaceRevision.revision`, `ChatView.tsx:3743`), `visible`; props at `DiffPanel.tsx:270-274` |
| `file` / `files` | `FilePreviewPanel` (`:294-331`) | full prop list at `FilePreviewPanel.tsx:160-182` |
| `preview` | `PreviewPanel` (`:107-119`) | `mode="embedded"`, `threadRef`, `tabId=surface.resourceId`, `configuredUrls`, `visible`, `onSendAnnotation` (`PreviewPanel.tsx:15-25`) |
| `terminal` | `PersistentThreadTerminalPanel` (`:120-128`) | `RightPanelTerminalProps` = `PersistentThreadTerminalPanelProps` minus `visible`/`threadRef`/`surface` (`:53-56`) |

`RIGHT_PANEL_KINDS` (`rightPanelStore.ts:24-38`) contains **no `git` kind**. Git is reached through `DiffPanel`: git scope/unstaged/branch/commit selection (`:493,570-611,626-638`), refresh (`:1693-1708`), inline review comments via `AnnotatableCodeView` (`:1963`). File tabs: `openFile` defaults to `"kept"`, `"preview"` replaces the single preview tab (`rightPanelStore.ts:1203-1243`); `keepFile` strips `tabMode` (`:1244-1260`).

### 2.7 Resizing and ambient providers (VERIFIED)

`useResizableWidth({ storageKey, defaultWidth, minWidth, maxWidth, edge })` persists on drag end and returns `{ width, setWidth, handlers }` (`useResizableWidth.ts:13-35`). `AppAtomRegistryProvider` + `I18nProvider` wrap the whole app (`AppRoot.tsx:10-19`); every atom-backed panel relies on them. `DiffWorkerPoolProvider` is required by `DiffPanel` (`DiffPanel.tsx:96`) but `FilePreviewPanel` wraps its own code view (`FilePreviewPanel.tsx:2056-2072`). `FileMetadataThreadProvider` wraps `ChatView` (`ChatView.tsx:4646-4653`) and is read by the terminal drawer. `ComposerHandleContext` is optional for the tree/preview (hooks return `null`; `ChatView.tsx:652`, `SideThreadPane.tsx:221`).

## 3. Proposed `IdeLayout` component tree (PROPOSED)

```
IdeLayout({ target: ThreadRouteTarget, background?: boolean })   // new: vanator/ide/IdeLayout.tsx
└─ FileMetadataThreadProvider(threadRef, cwd, checkpoints…)
   └─ <div class="ide-row flex min-h-0">                        // row parent required by FileExplorerPane
      ├─ <FileExplorerPane resizable storageKey="t3code:vanator.ideExplorerWidth">
      │   └─ <FileBrowserPanel environmentId cwd projectName selectedPath
      │                         selectedPathRevealId onOpenFile workspaceMutationId/>
      ├─ <div class="ide-editor-column min-w-0 flex-1 flex-col">
      │   ├─ <IdeEditorTabStrip/>                               // NEW, thin; drives rightPanelStore file surfaces
      │   ├─ <FilePreviewPanel …/>                              // reuse as-is (one file + save)
      │   └─ <IdeTerminalDock>                                  // NEW, thin; owns drag height
      │       └─ <PersistentThreadTerminalDrawer active threadRef …/>  // reuse as-is
      └─ <div class="ide-right min-w-0">
          ├─ <RightPanelTabs mode="inline" surfaces activeSurfaceId …>  // reuse as-is
          │   └─ <RightPanelSurfaceContent surface …/>          // reuse as-is (dispatch from §2.6)
```

### 3.1 Prop/context wiring (PROPOSED; every prop below is a verified prop name)

- Resolve the active thread from `target` (`ThreadRouteTarget`, `threadRoutes.ts:8-16`); server targets give `threadRef`, draft targets use `composerDraftTarget` as upstream does (`ChatView.tsx:477-498,3739`). Do not create a new thread store.
- Explorer: `environmentId`/`cwd`/`projectName` from the active thread/project (`useProject`, `useQuietThreadShell` as in `ChatView.tsx:1331-1337`); `onOpenFile` → `rightPanelStore.openFile(ref, relativePath, line, tabMode)` (`rightPanelStore.ts:218-223,1203`) or the stable helper `useRightPanelActions` (`components/chat/useRightPanelActions.ts:93,187-196`).
- Editor: pass all `FilePreviewPanelProps` (§2.3), with `relativePath` from the active file surface (`rightPanelStore.ts:70-80`) and `workspaceMutationId` from the same workspace revision `ChatView` uses (`ChatView.tsx:3742-3743`).
- Terminal: `PersistentThreadTerminalDrawer` props (§2.4); `launchContext` from the active project/worktree, shortcut labels from `keybindings` (`shortcutLabelForCommand` as in `ChatView.tsx:3790`); `onAddTerminalContext` → composer draft (upstream `addTerminalContextToDraftStable`, `ChatView.tsx:3751`).
- Right panel: build `RightPanelTabsProps` (§2.5) and `RightPanelSurfaceContent` props (§2.5) from `rightPanelStore` state plus `useRightPanelActions`; reuse the `files`/`terminal`/`pullRequest` prop groups assembled in `ChatView.tsx:3748-3784`. Availability flags follow `activeProject !== null` etc. (`ChatView.tsx:3788-3796`).
- All panels stay under the existing app-wide `AppAtomRegistryProvider`/`I18nProvider`; no new global provider (PROPOSED). `DiffPanel` is self-wrapped by the dispatch path (`StyledDiffCodeView.tsx:248` wraps `DiffWorkerPoolProvider`) — verify at implementation time whether an extra wrapper is needed; do not assume.

## 4. Gaps (PROPOSED design responses)

| Gap | Evidence | I1 response |
|---|---|---|
| **No multi-tab center editor** | `FilePreviewPanel` shows one `relativePath` (`FilePreviewPanel.tsx:160-182`); `RightPanelTabs` is a right-panel tab strip (`RightPanelTabs.tsx:139-198`). | Add only a thin `IdeEditorTabStrip` driven by existing `file:` surfaces (`rightPanelStore.ts:70-80,1203-1260`). No new editor, no duplicate file state. PROPOSED. |
| **No `git` panel kind** | `RIGHT_PANEL_KINDS` (`rightPanelStore.ts:24-38`). | "Git" in IDE = `diff` surface + PR surfaces; `DiffPanel` supplies git scope/history/review (`DiffPanel.tsx:493,626-638,1963`). No new Git panel in I1. PROPOSED. |
| **Commit action not established in a panel** | No `vcsEnvironment.commit`/commit button found in `DiffPanel.tsx` (searched; only commit *selection* at `:493,626-638` and refresh at `:1693-1708`). | Acceptance "commit without leaving IDE" must be met through the thread/agent chat in I1 (REQUIRES TESTING), or deferred with owner sign-off. Do not invent a commit button/prop. |
| **Browser preview is desktop-only** | `PreviewPanel.tsx:35-49` renders an explanatory fallback when preview is unavailable (and for missing scope). | IDE browser surface reuses `PreviewPanel`; tests must mock availability; manual acceptance on the desktop app. |
| **Explorer is a shell, not a tree** | `FileExplorerPane.tsx:17-33` takes `children`. | Always pair with `FileBrowserPanel`; never render the shell empty. |
| **Terminal height is not a generic resizable** | Own drag-height model (`ThreadTerminalDrawer.tsx:116-145`). | Reuse persistent wrapper; do not force `useResizableWidth` onto the dock. |
| **Tasks/logs panel absent** | No IDE tasks panel exists; I2 owns `TasksPanel` (architecture §30). | Out of I1 scope. |
| **No IDE mode state** | Mode switch is C2. | I1 is a pure view; §5. |

## 5. Single touchpoint and C2 coordination (PROPOSED)

The **only** upstream file I1 needs touched is `apps/web/src/routes/_chat.tsx`: `ChatRouteLayout` renders `<ThreadRouteView target={shownTarget} background={modalOpen} />` at lines 20–22. C2 owns that edit (its spec is `docs/vanator/specs/C2-mode-switch.md`, written in parallel and not edited here).

- C2 adds the mode state/slot and branches that one line: `mode === "ide" ? <IdeLayout target={shownTarget} background={modalOpen} /> : <ThreadRouteView … />` (PROPOSED contract).
- I1 adds only new files under `apps/web/src/vanator/ide/` and exports `IdeLayout` with the `ThreadRouteTarget`-based props in §3. I1 does **not** edit `_chat.tsx`, `ChatView.tsx`, `rightPanelStore.ts`, or any other upstream file.
- If C2 chooses a different slot shape, adapt `IdeLayout`'s props at that boundary — never push IDE-specific branching into upstream components. The touchpoint row in `docs/vanator/UPSTREAM_TOUCHPOINTS.md` is C2's to add.

## 6. Browser-test plan (PROPOSED)

Conventions are **VERIFIED**: `docs/internals/15_testing.md:7-15` (keep bar; browser test only for a real-browser regression, prefer unit tests for logic), `:17-27` (no sleeps/polling/frame waits; `expect.element` or `vi.waitFor`), `:29-46` (`*.browser.test.tsx`, `await using screen = await render(...)`, `router` on by default, no module-level mutable state, `vi.mock` factories must not spread a module that pulls Shiki/diff workers). Working examples: tree mocks at `FileBrowserPanel.browser.test.tsx:41-105`; provider-wrapped full-prop drawer at `ThreadTerminalDrawer.browser.test.tsx:18-24,337-369,480-482`.

One proposed file: `apps/web/src/vanator/ide/IdeLayout.browser.test.tsx` (plus a unit test only for any extracted layout logic). Keep it to real regressions:

1. **Explorer → editor/right-panel wiring**: mock `FileBrowserPanel` and `FilePreviewPanel`, click a tree row, assert the IDE passes the active thread's `environmentId`/`cwd` and `onOpenFile` opens a `file:` surface for the right thread (guards scope/cross-thread leakage). Follows `FileBrowserPanel.browser.test.tsx:68-105`.
2. **Surface dispatch**: seed `useRightPanelStore` with one `file:`, one `diff`, one `preview` and one `thread` surface (pattern: store `setState` as in other browser tests), activate each, assert `RightPanelSurfaceContent` mounts the matching verified child from §2.6. Guards against a fork of the dispatch switch.
3. **Terminal dock follows active thread**: mock `PersistentThreadTerminalDrawer`, assert `active` and `threadRef` change with `target`; guards against terminals attached to the wrong thread on mode switch. Keep only if it fails on a plausible regression, otherwise fold into test 1.
4. **Mode-switch integration is C2's test**, not I1's: assert there that Code mode stays pixel-identical and IDE mode mounts `IdeLayout`. Do not duplicate it here (§5; `15_testing.md:13` "test at one layer").
5. **Manual/real-app proof**: edit + save a file, run a command in the bottom terminal, open a diff and review comment, open browser preview on desktop, then switch modes and back and confirm thread/model/account unchanged. Purely visual layout polish → before/after captures, not a test (`15_testing.md:11,14`).

Run with `vp test run apps/web/src/vanator/ide/IdeLayout.browser.test.tsx` and record actual output; no repo-wide runs (`AGENTS.md` / architecture §31).

## 7. Acceptance mapping (PROPOSED)

Architecture §30 I1: "Edit, save, run tests in terminal, view diff, commit — without leaving IDE view." Edit/save = `FilePreviewPanel`; terminal = persistent drawer; diff/review = `DiffPanel` `embedded`; commit = thread chat (§4, REQUIRES TESTING). Explorer and browser reuse as-is. Tasks/logs remain I2.
