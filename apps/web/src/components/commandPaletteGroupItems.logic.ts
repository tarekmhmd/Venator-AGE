import type { EnvironmentPresentation } from "@t3tools/client-runtime/connection";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadGroups } from "@t3tools/client-runtime/state/thread-groups";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

export interface CommandPaletteGroupEntry {
  readonly id: string;
  readonly name: string;
  readonly memberCount: number;
  readonly firstThread: {
    readonly environmentId: EnvironmentId;
    readonly id: ThreadId;
    readonly title: string;
  };
}

export interface CommandPaletteThreadGroupsState {
  readonly hasCapableEnvironment: boolean;
  readonly anyEnabled: boolean;
  readonly groups: readonly CommandPaletteGroupEntry[];
}

export function deriveCommandPaletteThreadGroups(
  threads: readonly EnvironmentThreadShell[],
  environments: readonly Pick<EnvironmentPresentation, "serverConfig">[],
  options?: Parameters<typeof filterVisibleThreadListThreads>[1],
): CommandPaletteThreadGroupsState {
  let hasCapableEnvironment = false;
  let anyEnabled = false;

  for (const environment of environments) {
    const config = environment.serverConfig;
    if (!config?.environment.capabilities.threadGroups) continue;
    hasCapableEnvironment = true;
    if (config.settings.threadGroupsEnabled) {
      anyEnabled = true;
    }
  }

  if (!hasCapableEnvironment || !anyEnabled) {
    return {
      hasCapableEnvironment,
      anyEnabled,
      groups: [],
    };
  }

  const grouped = threadGroups(filterVisibleThreadListThreads(threads, options));
  const groups: Array<CommandPaletteGroupEntry> = [];
  for (const members of grouped.values()) {
    const first = members[0];
    if (!first?.group) continue;
    groups.push({
      id: first.group.id,
      name: first.group.name,
      memberCount: members.length,
      firstThread: {
        environmentId: first.environmentId,
        id: first.id,
        title: first.title,
      },
    });
  }
  groups.sort((a, b) => a.name.localeCompare(b.name));

  return {
    hasCapableEnvironment,
    anyEnabled,
    groups,
  };
}
