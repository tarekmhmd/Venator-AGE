import {
  agentSessionKey,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type AgentSessionListResult,
  type AgentSessionSummary,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";

const importSessions = vi.hoisted(() => vi.fn());
const openCommandPaletteMock = vi.hoisted(() => vi.fn());
const refreshAtom = vi.hoisted(() => vi.fn());
const mockState = vi.hoisted(() => ({
  projects: [] as Array<{
    readonly id: ProjectId;
    readonly environmentId: EnvironmentId;
    readonly title: string;
    readonly workspaceRoot: string;
  }>,
  scans: [] as Array<{
    readonly environmentId: EnvironmentId;
    readonly data: {
      readonly scannedAt: string;
      readonly candidates: ReadonlyArray<{
        readonly path: string;
        readonly title: string;
        readonly projectId?: ProjectId;
        readonly sources: ReadonlyArray<"claudeAgent" | "codex" | "pi" | "t3code">;
        readonly threadCount: number;
        readonly lastActiveAt: string | null;
        readonly alreadyImported: boolean;
      }>;
    } | null;
    readonly error: string | null;
    readonly isPending: boolean;
    readonly refresh: () => void;
  }>,
  listResult: null as unknown as AsyncResult.AsyncResult<AgentSessionListResult, unknown>,
  canOperate: true,
}));

vi.mock("@effect/atom-react", async (original) => {
  const actual = await original<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomValue: (() => mockState.listResult) as never,
  };
});

vi.mock(import("../state/use-atom-command"), () => ({
  useAtomCommand: (() => importSessions) as never,
}));

vi.mock(import("../commandPaletteBus"), async (original) => ({
  ...(await original()),
  openCommandPalette: openCommandPaletteMock,
}));

vi.mock(import("../hooks/useHandleNewThread"), async (original) => ({
  ...(await original()),
  useHandleNewThread: (() => ({
    activeThread: null,
    activeDraftThread: null,
    defaultProjectRef: null,
    handleNewThread: vi.fn(),
  })) as never,
}));

vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => mockState.projects as never,
}));

vi.mock(import("../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [{ environmentId: EnvironmentId.make("environment-1"), label: "This machine" }],
  })) as never,
}));

vi.mock(import("../onboarding/useProjectScans"), () => ({
  useProjectScans: () => mockState.scans as never,
}));

vi.mock(import("../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: (() => mockState.canOperate) as never,
}));

import { RegistryContext } from "@effect/atom-react";
import { ImportThreadsDialogHost, openImportThreadsDialog } from "./ImportThreadsDialog";

const environmentId = EnvironmentId.make("environment-1");
const projectId = ProjectId.make("project-1");

const sampleSessions: ReadonlyArray<AgentSessionSummary> = [
  {
    sessionKey: agentSessionKey("claudeAgent", "11111111-1111-4111-8111-111111111111"),
    provider: "claudeAgent",
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    providerSessionId: "11111111-1111-4111-8111-111111111111",
    title: "Review the policy engine",
    model: "claude-opus-4-5",
    createdAt: "2026-01-01T09:00:00.000Z",
    updatedAt: "2026-01-01T10:00:00.000Z",
    messageCount: 12,
    omittedMessageCount: 0,
    canContinue: true,
    continueUnavailableReason: null,
    continueThreadId: ThreadId.make("import:claudeAgent:11111111-1111-4111-8111-111111111111"),
    copyThreadIds: [],
  },
  {
    sessionKey: agentSessionKey("t3code_t3", "t3-thread-1"),
    provider: "t3code",
    providerInstanceId: ProviderInstanceId.make("t3code_t3"),
    providerSessionId: "t3-thread-1",
    title: "Migrate the sidebar",
    model: "gpt-5.4",
    createdAt: "2026-01-02T09:00:00.000Z",
    updatedAt: "2026-01-02T10:00:00.000Z",
    messageCount: 4,
    omittedMessageCount: 0,
    canContinue: false,
    continueUnavailableReason: "unsupported_source",
    continueThreadId: null,
    copyThreadIds: [ThreadId.make("copy-1")],
  },
  {
    sessionKey: agentSessionKey("codex", "codex-session-1"),
    provider: "codex",
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerSessionId: "codex-session-1",
    title: "Fix build pipeline",
    model: "gpt-5.4",
    createdAt: "2026-01-03T09:00:00.000Z",
    updatedAt: "2026-01-03T10:00:00.000Z",
    messageCount: 6,
    omittedMessageCount: 0,
    canContinue: true,
    continueUnavailableReason: null,
    continueThreadId: null,
    copyThreadIds: [],
  },
];

function setup(options?: {
  readonly projects?: typeof mockState.projects;
  readonly scans?: typeof mockState.scans;
  readonly listResult?: typeof mockState.listResult;
  readonly canOperate?: boolean;
}) {
  importSessions.mockReset();
  openCommandPaletteMock.mockReset();
  refreshAtom.mockReset();
  mockState.canOperate = options?.canOperate ?? true;
  mockState.projects = options?.projects ?? [
    {
      id: projectId,
      environmentId,
      title: "VENATOR",
      workspaceRoot: "/repo",
    },
  ];
  mockState.scans = options?.scans ?? [];
  mockState.listResult =
    options?.listResult ??
    AsyncResult.success({
      projectId,
      sessions: sampleSessions,
      sourceErrors: [
        {
          source: "t3code",
          code: "unsupported_schema",
          path: "/old/.t3/userdata/statev2.sqlite",
          message: "T3 Code database does not match the expected statev2 schema.",
        },
      ],
      listedAt: "2026-01-03T12:00:00.000Z",
    });
}

function renderHost() {
  return render(
    <RegistryContext.Provider value={{ refresh: refreshAtom } as never}>
      <ImportThreadsDialogHost />
    </RegistryContext.Provider>,
  );
}

describe("ImportThreadsDialog", () => {
  it("lists individual sessions with badges, statuses, source warnings, and filters them", async () => {
    setup();
    await using screen = await renderHost();

    await act(() => openImportThreadsDialog({ environmentId, projectId }));

    await expect.element(page.getByRole("dialog", { name: "Import threads" })).toBeVisible();
    await expect.element(page.getByText("Review the policy engine")).toBeVisible();
    await expect.element(page.getByText("Migrate the sidebar")).toBeVisible();
    await expect.element(page.getByText("Fix build pipeline")).toBeVisible();
    await expect.element(page.getByText("Claude Code", { exact: true })).toBeVisible();
    await expect.element(page.getByText("T3 Code", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Codex", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Already continued")).toBeVisible();
    await expect.element(page.getByText("Already copied")).toBeVisible();
    await expect.element(page.getByText("Copy only")).toBeVisible();
    await expect
      .element(page.getByText("T3 Code database does not match the expected statev2 schema."))
      .toBeVisible();

    await page.getByRole("searchbox", { name: "Filter sessions" }).fill("pipeline");
    await expect.element(page.getByText("Fix build pipeline")).toBeVisible();
    await expect.element(page.getByText("Migrate the sidebar")).not.toBeInTheDocument();

    expect(screen.container.isConnected).toBe(true);
  });

  it("disables Continue for copy-only T3 Code sessions and supports explicit duplicate-copy confirmation", async () => {
    setup();
    importSessions
      .mockResolvedValueOnce({
        _tag: "Success",
        value: {
          importedCount: 0,
          skippedCount: 0,
          alreadyCopiedCount: 1,
          importedThreadIds: [],
          alreadyCopiedThreadIds: [ThreadId.make("copy-1")],
        },
      })
      .mockResolvedValueOnce({
        _tag: "Success",
        value: {
          importedCount: 1,
          skippedCount: 0,
          alreadyCopiedCount: 0,
          importedThreadIds: [ThreadId.make("copy-2")],
          alreadyCopiedThreadIds: [],
        },
      });
    const onImported = vi.fn();
    await using _screen = await renderHost();

    await act(() => openImportThreadsDialog({ environmentId, projectId, onImported }));

    await page.getByRole("checkbox", { name: /Migrate the sidebar/ }).click();
    await expect
      .element(page.getByRole("button", { name: "Continue original session" }))
      .toBeDisabled();
    await expect
      .element(page.getByRole("button", { name: "Copy into a new conversation" }))
      .toBeEnabled();

    await page.getByRole("button", { name: "Copy into a new conversation" }).click();
    await expect.element(page.getByRole("button", { name: "Create another copy" })).toBeVisible();
    expect(importSessions).toHaveBeenNthCalledWith(1, {
      environmentId,
      input: {
        projectId,
        expectedWorkspaceRoot: "/repo",
        sessionIds: [agentSessionKey("t3code_t3", "t3-thread-1")],
        mode: "copy",
      },
    });

    await page.getByRole("button", { name: "Create another copy" }).click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(importSessions).toHaveBeenNthCalledWith(2, {
      environmentId,
      input: {
        projectId,
        expectedWorkspaceRoot: "/repo",
        sessionIds: [agentSessionKey("t3code_t3", "t3-thread-1")],
        mode: "copy",
        allowDuplicateCopy: true,
      },
    });
  });

  it("continues selected resumable sessions via agentSessions.import in continue mode", async () => {
    setup();
    importSessions.mockResolvedValue({
      _tag: "Success",
      value: {
        importedCount: 1,
        skippedCount: 0,
        importedThreadIds: [ThreadId.make("import:codex:codex-session-1")],
      },
    });
    const onImported = vi.fn();
    await using _screen = await renderHost();

    await act(() => openImportThreadsDialog({ environmentId, projectId, onImported }));

    await page.getByRole("checkbox", { name: /Fix build pipeline/ }).click();
    await page.getByRole("button", { name: "Continue original session" }).click();

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(importSessions).toHaveBeenCalledWith({
      environmentId,
      input: {
        projectId,
        expectedWorkspaceRoot: "/repo",
        sessionIds: [agentSessionKey("codex", "codex-session-1")],
        mode: "continue",
      },
    });
    expect(onImported).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "continue",
        projectId,
      }),
    );
  });

  it("offers Add project and keeps actions disabled when no VENATOR project exists", async () => {
    setup({ projects: [], scans: [] });
    await using _screen = await renderHost();

    await act(() => openImportThreadsDialog());

    await expect
      .element(page.getByRole("button", { name: "Continue original session" }))
      .toBeDisabled();
    await expect
      .element(page.getByRole("button", { name: "Copy into a new conversation" }))
      .toBeDisabled();
    await page.getByRole("button", { name: "Add project" }).click();
    expect(openCommandPaletteMock).toHaveBeenCalledWith({ open: "add-project" });
  });

  it("shows a truncation hint when older sessions are not listed", async () => {
    setup({
      listResult: AsyncResult.success({
        projectId,
        sessions: sampleSessions,
        sourceErrors: [],
        listedAt: "2026-01-03T12:00:00.000Z",
        truncated: true,
        totalCount: 150,
      }),
    });
    await using _screen = await renderHost();

    await act(() => openImportThreadsDialog({ environmentId, projectId }));

    await expect
      .element(page.getByText("Showing 3 of 150. Older sessions are not listed."))
      .toBeVisible();
  });

  it("disables Continue and Copy with a reason when orchestration operate scope is missing", async () => {
    setup({ canOperate: false });
    await using _screen = await renderHost();

    await act(() => openImportThreadsDialog({ environmentId, projectId }));

    await page.getByRole("checkbox", { name: /Fix build pipeline/ }).click();
    await expect
      .element(page.getByRole("button", { name: "Copy into a new conversation" }))
      .toBeDisabled();
    await expect
      .element(page.getByRole("button", { name: "Continue original session" }))
      .toBeDisabled();
    await expect
      .element(page.getByText("This connection does not have permission to import threads."))
      .toBeVisible();
  });

  it("keeps the dialog open with an inline summary on partial failure and refreshes the list", async () => {
    setup();
    importSessions.mockResolvedValue({
      _tag: "Success",
      value: {
        importedCount: 1,
        skippedCount: 2,
        alreadyCopiedCount: 0,
        importedThreadIds: [ThreadId.make("copy-2")],
        alreadyCopiedThreadIds: [],
        alreadyCopiedSessionKeys: [],
      },
    });
    await using _screen = await renderHost();

    await act(() => openImportThreadsDialog({ environmentId, projectId }));

    await page.getByRole("checkbox", { name: /Fix build pipeline/ }).click();
    await page.getByRole("checkbox", { name: /Migrate the sidebar/ }).click();
    await page.getByRole("button", { name: "Copy into a new conversation" }).click();

    await expect.element(page.getByRole("dialog", { name: "Import threads" })).toBeVisible();
    await expect
      .element(page.getByText("1 session imported, 2 could not be imported. See the server log."))
      .toBeVisible();
    expect(refreshAtom).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog open with an error when zero sessions were imported", async () => {
    setup();
    importSessions.mockResolvedValue({
      _tag: "Success",
      value: {
        importedCount: 0,
        skippedCount: 1,
        importedThreadIds: [],
      },
    });
    await using _screen = await renderHost();

    await act(() => openImportThreadsDialog({ environmentId, projectId }));

    await page.getByRole("checkbox", { name: /Fix build pipeline/ }).click();
    await page.getByRole("button", { name: "Continue original session" }).click();

    await expect.element(page.getByRole("dialog", { name: "Import threads" })).toBeVisible();
    await expect
      .element(page.getByText("1 selected session could not be imported. See the server log."))
      .toBeVisible();
    expect(refreshAtom).toHaveBeenCalledTimes(1);
  });

  it("never includes newly copied sessions in the duplicate-copy confirmation retry", async () => {
    setup();
    const t3Key = agentSessionKey("t3code_t3", "t3-thread-1");
    importSessions
      .mockResolvedValueOnce({
        _tag: "Success",
        value: {
          importedCount: 1,
          skippedCount: 0,
          alreadyCopiedCount: 1,
          importedThreadIds: [ThreadId.make("copy-codex")],
          alreadyCopiedThreadIds: [ThreadId.make("copy-1")],
          alreadyCopiedSessionKeys: [t3Key],
        },
      })
      .mockResolvedValueOnce({
        _tag: "Success",
        value: {
          importedCount: 1,
          skippedCount: 0,
          alreadyCopiedCount: 0,
          importedThreadIds: [ThreadId.make("copy-t3-2")],
          alreadyCopiedThreadIds: [],
          alreadyCopiedSessionKeys: [],
        },
      });
    await using _screen = await renderHost();

    await act(() => openImportThreadsDialog({ environmentId, projectId }));

    await page.getByRole("checkbox", { name: /Fix build pipeline/ }).click();
    await page.getByRole("checkbox", { name: /Migrate the sidebar/ }).click();
    await page.getByRole("button", { name: "Copy into a new conversation" }).click();

    await expect.element(page.getByRole("button", { name: "Create another copy" })).toBeVisible();
    await page.getByRole("button", { name: "Create another copy" }).click();

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(importSessions).toHaveBeenNthCalledWith(2, {
      environmentId,
      input: {
        projectId,
        expectedWorkspaceRoot: "/repo",
        sessionIds: [t3Key],
        mode: "copy",
        allowDuplicateCopy: true,
      },
    });
  });

  it("asks nothing instead of falling back to all sessionIds when server reports no already-copied keys", async () => {
    setup();
    importSessions.mockResolvedValueOnce({
      _tag: "Success",
      value: {
        importedCount: 1,
        skippedCount: 0,
        alreadyCopiedCount: 1,
        importedThreadIds: [ThreadId.make("copy-codex")],
        alreadyCopiedThreadIds: [ThreadId.make("copy-unknown")],
      },
    });
    await using _screen = await renderHost();

    await act(() => openImportThreadsDialog({ environmentId, projectId }));

    await page.getByRole("checkbox", { name: /Fix build pipeline/ }).click();
    await page.getByRole("button", { name: "Copy into a new conversation" }).click();

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  it("blocks closing while an import is running and only closes the dialog instance that started it", async () => {
    setup();
    let resolveFirst: ((value: unknown) => void) | undefined;
    importSessions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );
    await using _screen = await renderHost();

    await act(() => openImportThreadsDialog({ environmentId, projectId }));

    await page.getByRole("checkbox", { name: /Fix build pipeline/ }).click();
    await page.getByRole("button", { name: "Continue original session" }).click();

    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await expect.element(page.getByRole("button", { name: "Close" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog", { name: "Import threads" })).toBeVisible();

    // Opening a new dialog instance while the previous request is still in flight
    // must not be closed when the earlier request finishes.
    await act(() => openImportThreadsDialog({ environmentId, projectId }));
    await act(() => {
      resolveFirst?.({
        _tag: "Success",
        value: {
          importedCount: 1,
          skippedCount: 0,
          importedThreadIds: [ThreadId.make("import:codex:codex-session-1")],
        },
      });
    });

    await expect.element(page.getByRole("dialog", { name: "Import threads" })).toBeVisible();
  });
});
