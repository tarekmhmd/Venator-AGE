import { useGT } from "gt-react";
import {
  AppWindowIcon,
  BotIcon,
  DownloadIcon,
  ImageIcon,
  KeyboardIcon,
  LayoutGridIcon,
  PaletteIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { openImportThreadsDialog } from "./ImportThreadsDialog";

type RailDestination = {
  id: string;
  label: string;
  icon: ReactNode;
  to: string;
  hash?: string;
  match: (pathname: string, hash: string) => boolean;
};

function isAppearanceHash(hash: string, expected: string) {
  return hash === expected;
}

export function CustomizationRail() {
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();
  const location = useLocation();
  const lastNonSettingsRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers the last non-settings router path so toggling an active rail icon returns to the workspace
  useEffect(() => {
    if (!location.pathname.startsWith("/settings")) {
      const hash = location.hash ? `#${location.hash}` : "";
      lastNonSettingsRef.current = `${location.pathname}${location.searchStr ?? ""}${hash}`;
    }
  }, [location.pathname, location.searchStr, location.hash]);

  const destinations: RailDestination[] = [
    {
      id: "background",
      label: gt`Background`,
      icon: <ImageIcon className="size-4" />,
      to: "/settings/appearance",
      hash: "chat-background",
      match: (pathname, hash) =>
        pathname === "/settings/appearance" && isAppearanceHash(hash, "chat-background"),
    },
    {
      id: "themes",
      label: gt`Themes`,
      icon: <PaletteIcon className="size-4" />,
      to: "/settings/appearance",
      hash: "theme",
      match: (pathname, hash) =>
        pathname === "/settings/appearance" && isAppearanceHash(hash, "theme"),
    },
    {
      id: "appearance",
      label: gt`Appearance`,
      icon: <SlidersHorizontalIcon className="size-4" />,
      to: "/settings/appearance",
      hash: "appearance-surface",
      match: (pathname, hash) =>
        pathname === "/settings/appearance" && isAppearanceHash(hash, "appearance-surface"),
    },
    {
      id: "layout",
      label: gt`Layout`,
      icon: <LayoutGridIcon className="size-4" />,
      to: "/settings/appearance",
      hash: "layout",
      match: (pathname, hash) =>
        pathname === "/settings/appearance" && isAppearanceHash(hash, "layout"),
    },
    {
      id: "keyboard-shortcuts",
      label: gt`Keyboard shortcuts`,
      icon: <KeyboardIcon className="size-4" />,
      to: "/settings/keybindings",
      match: (pathname) => pathname === "/settings/keybindings",
    },
    {
      id: "general-settings",
      label: gt`General settings`,
      icon: <SettingsIcon className="size-4" />,
      to: "/settings/general",
      match: (pathname) => pathname === "/settings/general",
    },
    {
      id: "profiles-agents",
      label: gt`Profiles & agents`,
      icon: <BotIcon className="size-4" />,
      to: "/settings/providers",
      match: (pathname) => pathname === "/settings/providers",
    },
  ];

  const currentHash = location.hash?.replace(/^#/, "") ?? "";
  const currentPath = location.pathname;

  const goToDestination = (destination: RailDestination) => {
    const active = destination.match(currentPath, currentHash);
    if (active) {
      const fallback = lastNonSettingsRef.current ?? "/";
      void router.navigate({ to: fallback as never, replace: false });
      return;
    }

    if (destination.hash) {
      void navigate({ to: destination.to, hash: destination.hash });
    } else {
      void navigate({ to: destination.to, hash: undefined });
    }
  };

  const canOpenNewWindow =
    typeof (window as unknown as { desktopBridge?: { openNewWindow?: () => unknown } })
      .desktopBridge?.openNewWindow === "function";

  return (
    <nav
      aria-label={gt`Customization & Settings`}
      data-customization-rail=""
      className="hidden h-full w-11 shrink-0 flex-col items-center gap-1 border-r border-border/60 bg-sidebar/95 px-1.5 py-2 sm:flex"
    >
      <div className="flex w-full flex-col items-center gap-1">
        {destinations.map((destination) => {
          const active = destination.match(currentPath, currentHash);
          return (
            <SharedTooltipTrigger
              key={destination.id}
              side="right"
              align="center"
              label={destination.label}
              render={
                <button
                  type="button"
                  aria-label={destination.label}
                  aria-current={active ? "page" : undefined}
                  data-active={active ? "true" : "false"}
                  data-rail-id={destination.id}
                  onClick={() => goToDestination(destination)}
                  className={cn(
                    "flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors",
                    "hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    active && "bg-accent text-foreground shadow-sm",
                  )}
                >
                  {destination.icon}
                </button>
              }
            />
          );
        })}
      </div>

      <div className="mt-auto flex w-full flex-col items-center gap-1 pt-2">
        <SharedTooltipTrigger
          side="right"
          align="center"
          label={gt`Import threads`}
          render={
            <button
              type="button"
              aria-label={gt`Import threads`}
              data-rail-id="import-threads"
              onClick={() => openImportThreadsDialog()}
              className={cn(
                "flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors",
                "hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              )}
            >
              <DownloadIcon className="size-4" />
            </button>
          }
        />
        {canOpenNewWindow ? (
          <SharedTooltipTrigger
            side="right"
            align="center"
            label={gt`New window`}
            render={
              <button
                type="button"
                aria-label={gt`New window`}
                data-rail-id="new-window"
                onClick={() => {
                  void (
                    window as unknown as {
                      desktopBridge?: { openNewWindow?: () => unknown };
                    }
                  ).desktopBridge?.openNewWindow?.();
                }}
                className={cn(
                  "flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors",
                  "hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                )}
              >
                <AppWindowIcon className="size-4" />
              </button>
            }
          />
        ) : null}
      </div>
    </nav>
  );
}
