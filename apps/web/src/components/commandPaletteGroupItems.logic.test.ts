import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { deriveCommandPaletteThreadGroups } from "./commandPaletteGroupItems.logic";

function makeThread(
  id: string,
  title: string,
  group: { id: string; name: string } | null,
): EnvironmentThreadShell {
  return {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-1"),
    projectId: ProjectId.make("proj-1"),
    title,
    group: group ? { id: group.id, name: group.name } : null,
    archivedAt: null,
    parentThreadId: null,
    lineage: {
      relationshipToParent: null,
      sideChat: false,
      workflowStep: false,
    },
  } as unknown as EnvironmentThreadShell;
}

function makeEnv(capable: boolean, enabled: boolean) {
  return {
    serverConfig: {
      environment: { capabilities: { threadGroups: capable } },
      settings: { threadGroupsEnabled: enabled },
    },
  } as unknown as Parameters<typeof deriveCommandPaletteThreadGroups>[1][number];
}

describe("deriveCommandPaletteThreadGroups", () => {
  it("reports incapable when no environment advertises capabilities.threadGroups", () => {
    const result = deriveCommandPaletteThreadGroups(
      [makeThread("t1", "Alpha", { id: "g1", name: "Group A" })],
      [makeEnv(false, false)],
    );
    expect(result).toEqual({
      hasCapableEnvironment: false,
      anyEnabled: false,
      groups: [],
    });
  });

  it("returns no groups when capable but disabled", () => {
    const result = deriveCommandPaletteThreadGroups(
      [makeThread("t1", "Alpha", { id: "g1", name: "Group A" })],
      [makeEnv(true, false)],
    );
    expect(result).toEqual({
      hasCapableEnvironment: true,
      anyEnabled: false,
      groups: [],
    });
  });

  it("collects visible groups sorted alphabetically with member counts when enabled", () => {
    const result = deriveCommandPaletteThreadGroups(
      [
        makeThread("t1", "First Z", { id: "g-z", name: "Zeta" }),
        makeThread("t2", "First A", { id: "g-a", name: "Alpha" }),
        makeThread("t3", "Second A", { id: "g-a", name: "Alpha" }),
        makeThread("t4", "Ungrouped", null),
      ],
      [makeEnv(true, true)],
    );

    expect(result.hasCapableEnvironment).toBe(true);
    expect(result.anyEnabled).toBe(true);
    expect(result.groups).toEqual([
      {
        id: "g-a",
        name: "Alpha",
        memberCount: 2,
        firstThread: {
          environmentId: EnvironmentId.make("env-1"),
          id: ThreadId.make("t2"),
          title: "First A",
        },
      },
      {
        id: "g-z",
        name: "Zeta",
        memberCount: 1,
        firstThread: {
          environmentId: EnvironmentId.make("env-1"),
          id: ThreadId.make("t1"),
          title: "First Z",
        },
      },
    ]);
  });

  it("handles mixed environments where one machine is enabled and another is capable but disabled", () => {
    const result = deriveCommandPaletteThreadGroups(
      [
        makeThread("t1", "Enabled thread", { id: "g-a", name: "Alpha" }),
        makeThread("t2", "Disabled machine thread (group stripped by shell)", null),
      ],
      [makeEnv(true, true), makeEnv(true, false)],
    );

    expect(result.hasCapableEnvironment).toBe(true);
    expect(result.anyEnabled).toBe(true);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]?.name).toBe("Alpha");
    expect(result.groups[0]?.memberCount).toBe(1);
  });
});
