import { useGT } from "gt-react";
import { CheckIcon, LayersIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";

type WindowSummary = { id: number; title: string; focused: boolean };

type WindowsBridge = {
  listWindows?: () => Promise<ReadonlyArray<WindowSummary>>;
  focusWindow?: (windowId: number) => Promise<boolean>;
};

function readBridge(): WindowsBridge | undefined {
  return (window as unknown as { desktopBridge?: WindowsBridge }).desktopBridge;
}

export function canSwitchWindows(): boolean {
  const bridge = readBridge();
  return typeof bridge?.listWindows === "function" && typeof bridge.focusWindow === "function";
}

/** Lists every open VENATOR window and focuses the chosen one. */
export function WindowSwitcherMenu() {
  const gt = useGT();
  const [windows, setWindows] = useState<ReadonlyArray<WindowSummary>>([]);

  const refresh = () => {
    void readBridge()
      ?.listWindows?.()
      .then(setWindows)
      .catch(() => setWindows([]));
  };

  return (
    <Menu onOpenChange={(open) => open && refresh()}>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label={gt`Windows`}
            data-rail-id="windows"
            className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <LayersIcon className="size-4" />
      </MenuTrigger>
      <MenuPopup side="right" align="end">
        {windows.map((entry) => (
          <MenuItem
            key={entry.id}
            data-window-id={entry.id}
            onClick={() => void readBridge()?.focusWindow?.(entry.id)}
          >
            <CheckIcon className={cn("size-4", !entry.focused && "invisible")} />
            <span className="max-w-64 truncate">{entry.title || gt`Untitled window`}</span>
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
