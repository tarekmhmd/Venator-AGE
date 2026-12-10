import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { FlaskConicalIcon, ListTreeIcon } from "lucide-react";

import { buildThreadRouteParams } from "../threadRoutes";
import { useThreadShells } from "../state/entities";
import { useEnvironments } from "../state/environments";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteGroup,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";
import { deriveCommandPaletteThreadGroups } from "./commandPaletteGroupItems.logic";

export function useCommandPaletteGroupItems(): CommandPaletteSubmenuItem | null {
  const { environments } = useEnvironments();
  const threads = useThreadShells();
  const navigate = useNavigate();
  const gt = useGT();

  const { hasCapableEnvironment, anyEnabled, groups } = deriveCommandPaletteThreadGroups(
    threads,
    environments,
  );
  if (!hasCapableEnvironment) return null;

  const submenuGroups: Array<CommandPaletteGroup> = [];

  if (anyEnabled && groups.length > 0) {
    submenuGroups.push({
      value: "thread-groups-jump",
      label: gt`Jump to group`,
      items: groups.map((group) => ({
        kind: "action",
        value: `thread-group:jump:${group.id}`,
        title: group.name,
        description:
          group.memberCount === 1 ? gt`1 thread` : gt`${{ count: group.memberCount }} threads`,
        searchTerms: [group.name, group.firstThread.title, "group", "jump"],
        icon: <ListTreeIcon className={ITEM_ICON_CLASS} />,
        run: async () => {
          await navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(
              scopeThreadRef(group.firstThread.environmentId, group.firstThread.id),
            ),
          });
        },
      })),
    });
  }

  submenuGroups.push({
    value: "thread-groups-labs",
    label: gt`Labs`,
    items: [
      {
        kind: "action",
        value: "thread-group:open-labs",
        title: gt`Open Labs: Thread groups`,
        description: anyEnabled
          ? gt`Manage Thread groups in Settings → Labs`
          : gt`Turn on Thread groups in Settings → Labs to group related threads`,
        searchTerms: ["labs", "settings", "thread groups", "enable", "beta"],
        icon: <FlaskConicalIcon className={ITEM_ICON_CLASS} />,
        run: async () => {
          await navigate({
            to: "/settings/labs",
            hash: "thread-groups",
          });
        },
      },
    ],
  });

  return {
    kind: "submenu",
    value: "action:thread-groups",
    searchTerms: ["thread groups", "groups", "labs", "multi-model", "sub-threads", "jump to group"],
    title: gt`Thread groups`,
    description: anyEnabled ? undefined : gt`Off in Labs`,
    icon: <ListTreeIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <ListTreeIcon className={ADDON_ICON_CLASS} />,
    groups: submenuGroups,
  };
}
