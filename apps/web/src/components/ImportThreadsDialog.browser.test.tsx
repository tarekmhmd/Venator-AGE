import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import "~/index.css";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../test/render";

const importThreads = vi.hoisted(() => vi.fn());
const newThread = vi.hoisted(() => vi.fn());

vi.mock(import("../state/use-atom-command"), () => ({
  useAtomCommand: (() => importThreads) as never,
}));
vi.mock(import("../hooks/useHandleNewThread"), async (original) => ({
  ...(await original()),
  useNewThreadHandler: (() => newThread) as never,
}));
vi.mock(import("../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [{ environmentId: EnvironmentId.make("environment-1"), label: "This machine" }],
  })) as never,
}));
vi.mock(import("../onboarding/useProjectScans"), () => ({
  useProjectScans: (() => []) as never,
}));

import {
  ImportThreadsDialogHost,
  openImportThreadsDialog,
  type ImportableThread,
} from "./ImportThreadsDialog";

const environmentId = EnvironmentId.make("environment-1");
const projectId = ProjectId.make("project-1");

const threads: ReadonlyArray<ImportableThread> = [
  {
    id: "thread-t3",
    source: "t3code",
    title: "Migrate the sidebar",
    preview: "Build the import dialog",
    updatedAt: "2026-01-02T10:00:00.000Z",
    model: "gpt-5.4",
    messageCount: 4,
    environmentId,
    projectId,
    workspaceRoot: "/repo",
    messages: [
      { role: "user", text: "Build the import dialog" },
      { role: "assistant", text: "Sure, starting now." },
      { role: "user", text: "Keep the original untouched" },
      { role: "assistant", text: "Understood." },
    ],
  },
  {
    id: "thread-claude",
    source: "claudeAgent",
    title: "Review the policy engine",
    preview: "Check the desktop policy",
    updatedAt: "2026-01-01T10:00:00.000Z",
    model: "claude-opus-5-5",
    messageCount: 2,
    environmentId,
    projectId,
    workspaceRoot: "/repo",
  },
  {
    id: "thread-antigravity",
    source: "antigravity",
    title: "Prototype the settings page",
    preview: "Sketch the settings layout",
    updatedAt: "2025-12-31T10:00:00.000Z",
    model: null,
    messageCount: 1,
    environmentId,
    projectId,
    workspaceRoot: "/repo",
  },
];

describe("ImportThreadsDialog", () => {
  it("opens and displays discovered threads from every supported agent", async () => {
    await using screen = await render(<ImportThreadsDialogHost />);

    await act(() => openImportThreadsDialog({ threads }));

    await expect.element(page.getByRole("dialog", { name: "Import threads" })).toBeVisible();
    await expect.element(page.getByText("Migrate the sidebar")).toBeVisible();
    await expect.element(page.getByText("Review the policy engine")).toBeVisible();
    await expect.element(page.getByText("Prototype the settings page")).toBeVisible();
    await expect.element(page.getByText("Claude Code")).toBeVisible();
    await expect.element(page.getByText("Antigravity")).toBeVisible();
    await expect.element(page.getByText("T3 Code")).toBeVisible();

    await page.getByRole("searchbox", { name: "Filter threads" }).fill("settings");
    await expect.element(page.getByText("Prototype the settings page")).toBeVisible();
    await expect.element(page.getByText("Migrate the sidebar")).not.toBeInTheDocument();

    expect(screen.container.isConnected).toBe(true);
  });

  it("continues the original thread through agentSessionImport", async () => {
    importThreads.mockReset();
    importThreads.mockResolvedValue({
      _tag: "Success",
      value: { importedCount: 1, skippedCount: 0 },
    });
    const onImported = vi.fn();
    const snapshot = structuredClone(threads);
    await using _screen = await render(<ImportThreadsDialogHost />);

    await act(() => openImportThreadsDialog({ threads, onImported }));

    const checkbox = page.getByRole("checkbox", { name: /Migrate the sidebar/ });
    const handle = await checkbox.element();
    const rect = handle.getBoundingClientRect();
    const style = getComputedStyle(handle);
    console.log(
      "DEBUG_BOX",
      JSON.stringify({
        rect: { width: rect.width, height: rect.height, top: rect.top, left: rect.left },
        display: style.display,
        width: style.width,
        height: style.height,
        visibility: style.visibility,
        opacity: style.opacity,
        hidden: handle.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
        sameDocument: handle.ownerDocument === document,
        sheets: [...document.styleSheets]
          .map((sheet) => sheet.href ?? "inline")
          .filter((href) => href.includes("css") || href === "inline")
          .slice(0, 6),
        hasInlineFlexRule: [...document.styleSheets].some((sheet) => {
          try {
            return [...sheet.cssRules].some((rule) => rule.cssText.includes("inline-flex"));
          } catch {
            return false;
          }
        }),
        parentDisplay: getComputedStyle(handle.parentElement!).display,
        bodyChildCount: document.body.childElementCount,
      }),
    );
    await checkbox.click();
    await page.getByRole("button", { name: "Continue original thread" }).click();

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(importThreads).toHaveBeenCalledTimes(1);
    expect(importThreads).toHaveBeenCalledWith({
      environmentId,
      input: { projectId, expectedWorkspaceRoot: "/repo" },
    });
    expect(onImported).toHaveBeenCalledWith({
      workflow: "continue",
      threads: [expect.objectContaining({ id: "thread-t3" })],
    });
    // The discovery payload is input only: continuing never rewrites or deletes it.
    expect(threads).toEqual(snapshot);
  });

  it("imports context into a new draft without touching the original thread", async () => {
    importThreads.mockReset();
    newThread.mockReset();
    newThread.mockResolvedValue({
      draftId: "draft-1",
      threadId: "thread-1",
    });
    const onImported = vi.fn();
    const snapshot = structuredClone(threads);
    await using _screen = await render(<ImportThreadsDialogHost />);

    await act(() => openImportThreadsDialog({ threads, onImported }));

    await page.getByRole("checkbox", { name: /Migrate the sidebar/ }).click();
    await page.getByRole("button", { name: "Import context into new conversation" }).click();

    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(newThread).toHaveBeenCalledTimes(1);
    expect(newThread).toHaveBeenCalledWith(expect.objectContaining({ environmentId, projectId }), {
      prompt: expect.stringContaining("Build the import dialog"),
    });
    expect(newThread.mock.calls[0]?.[1]?.prompt).toContain("Keep the original untouched");
    expect(newThread.mock.calls[0]?.[1]?.prompt).toContain(
      "The original thread has not been modified or deleted.",
    );
    // The new-conversation path is local to VENATOR; it does not import or mutate the source.
    expect(importThreads).not.toHaveBeenCalled();
    expect(onImported).toHaveBeenCalledWith({
      workflow: "new-conversation",
      threads: [expect.objectContaining({ id: "thread-t3" })],
    });
    expect(threads).toEqual(snapshot);
  });
});
