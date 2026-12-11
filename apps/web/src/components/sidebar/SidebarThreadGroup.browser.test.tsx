import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { groupDifferences } from "@t3tools/client-runtime/state/thread-groups";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { DEFAULT_SERVER_SETTINGS, ServerSettings } from "@t3tools/contracts/settings";
import { DndContext } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { ThreadGroupDestination } from "../Sidebar.logic";
import { SidebarThreadGroup } from "./SidebarThreadGroup";

const GROUP_ID = "release-train";

function makeThread(id: string, title: string): EnvironmentThreadShell {
  return {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-1"),
    projectId: ProjectId.make("proj-1"),
    title,
    group: { id: GROUP_ID, name: "Release train" },
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    latestRun: null,
    lastVisitedAt: null,
    runtime: null,
    blockedOnThreadWait: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingGuestMessageCount: 0,
    hasActionableProposedPlan: false,
    modelSelection: { instanceId: "replay", model: "replay" },
    pullRequests: [],
    linkedPullRequest: null,
    branchPullRequest: null,
    lineage: { relationshipToParent: null, sideChat: false, workflowStep: false },
    parentThreadId: null,
  } as unknown as EnvironmentThreadShell;
}

function makeMembers() {
  return [makeThread("thread-1", "First thread"), makeThread("thread-2", "Second thread")];
}

function makeOutline(collapsed: boolean) {
  const members = makeMembers();
  return {
    id: `group:active:${GROUP_ID}`,
    group: { id: GROUP_ID, name: "Release train" },
    members,
    partial: false,
    section: "active" as const,
    differences: groupDifferences(members, () => "env-1:proj-1"),
    active: false,
    collapsed,
    sharedWakeAt: null,
  };
}

function makeDestination(): ThreadGroupDestination {
  return {
    projectRef: scopeProjectRef(EnvironmentId.make("env-1"), ProjectId.make("proj-1")),
    projectLabel: "Vanator",
    environmentLabel: null,
  };
}

function GroupHarness(props: {
  collapsed: boolean;
  onEdit: (action: "rename" | "dissolve") => void;
  onPin: (outlineId: string) => void;
  onNewThread: (projectRef: ThreadGroupDestination["projectRef"]) => void;
  onToggle: () => void;
}) {
  const outline = makeOutline(props.collapsed);
  return (
    <DndContext>
      <SortableContext items={[outline.id]}>
        <ul>
          <SidebarThreadGroup
            outline={outline}
            canEdit
            canSettle
            canPin
            onPin={props.onPin}
            draggable={false}
            contextDrag={false}
            onToggle={props.onToggle}
            onSettle={vi.fn()}
            timestampFormat="locale"
            snoozeNow="2026-01-01T00:00:00.000Z"
            onSnooze={vi.fn()}
            onWake={vi.fn()}
            onEdit={props.onEdit}
            newThreadDestinations={() => [makeDestination()]}
            onNewThread={props.onNewThread}
          />
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function renderGroup() {
  const callbacks = {
    onEdit: vi.fn<(action: "rename" | "dissolve") => void>(),
    onPin: vi.fn<(outlineId: string) => void>(),
    onNewThread: vi.fn<(projectRef: ThreadGroupDestination["projectRef"]) => void>(),
    onToggle: vi.fn(),
  };
  const element = (nextCollapsed: boolean) => (
    <GroupHarness {...callbacks} collapsed={nextCollapsed} />
  );
  return { callbacks, element };
}

it("renders the group name, count and tree icon, and toggles collapsed state", async () => {
  const { callbacks, element } = renderGroup();
  await using screen = await render(element(false));
  const header = screen.getByRole("button", { name: /^Release train/ });

  await expect.element(header).toHaveAttribute("aria-expanded", "true");
  expect(header.element().textContent).toContain("Release train");
  expect(header.element().textContent).toContain("2");
  expect(header.element().querySelector("svg.lucide-list-tree")).not.toBeNull();

  await userEvent.click(header);
  expect(callbacks.onToggle).toHaveBeenCalledTimes(1);

  await screen.rerender(element(true));
  await expect.element(header).toHaveAttribute("aria-expanded", "false");
  expect(header.element().querySelector("svg.lucide-list-tree")).not.toBeNull();
  expect(
    header.element().querySelector("svg.lucide-chevron-down")?.getAttribute("class"),
  ).toContain("-rotate-90");
});

it("offers rename, ungroup without deleting threads, pin and new thread actions", async () => {
  const { callbacks, element } = renderGroup();
  await using screen = await render(element(false));
  const menuTrigger = screen.getByRole("button", { name: "Group actions for Release train" });

  const openMenu = async () => {
    await userEvent.click(menuTrigger);
    const rename = page.getByRole("menuitem", { name: "Rename group" });
    await expect.element(rename).toBeVisible();
    return rename;
  };

  const rename = await openMenu();
  await expect.element(page.getByRole("menuitem", { name: "New thread in group" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Pin group" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Ungroup threads" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: /delete/i })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("menuitem", { name: "Rename group" }));
  expect(callbacks.onEdit).toHaveBeenCalledWith("rename");
  await expect.element(rename).not.toBeInTheDocument();

  await openMenu();
  await userEvent.click(page.getByRole("menuitem", { name: "Ungroup threads" }));
  expect(callbacks.onEdit).toHaveBeenCalledWith("dissolve");

  await openMenu();
  await userEvent.click(page.getByRole("menuitem", { name: "Pin group" }));
  expect(callbacks.onPin).toHaveBeenCalledWith(`group:active:${GROUP_ID}`);

  await openMenu();
  await userEvent.click(page.getByRole("menuitem", { name: "New thread in group" }));
  expect(callbacks.onNewThread).toHaveBeenCalledWith(makeDestination().projectRef);
});

const decodeServerSettings = Schema.decodeSync(ServerSettings);

it("enables thread groups by default", () => {
  expect(DEFAULT_SERVER_SETTINGS.threadGroupsEnabled).toBe(true);
  expect(decodeServerSettings({}).threadGroupsEnabled).toBe(true);
});
