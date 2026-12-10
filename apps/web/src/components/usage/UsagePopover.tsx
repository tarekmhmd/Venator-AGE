import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { PopoverPopup } from "../ui/popover";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { barColor, LimitWindows } from "./UsageLimits";
import type { UsageAccountProjection, UsageStripTone } from "./usagePopover.logic";

function toneTextClass(tone: UsageStripTone): string | undefined {
  if (tone === "error") return "text-destructive";
  if (tone === "warning") return "text-warning";
  return undefined;
}

function CompactAccountRow({
  account,
  now,
}: {
  readonly account: UsageAccountProjection;
  readonly now: number;
}) {
  const m = useMessages();
  const color = normalizeProviderAccentColor(account.accentColor) ?? barColor(account.driver);
  const primaryWindow = account.windows[0];
  const resetsIn = primaryWindow ? formatResetsIn(primaryWindow.window, now, m, "in") : null;

  return (
    <div
      className="flex flex-col gap-1.5 rounded-md border border-border/60 bg-background/60 px-2.5 py-2"
      data-slot="usage-popover-compact-row"
    >
      <div className="flex items-center gap-2 text-xs">
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
        <span className="min-w-0 truncate font-medium text-foreground">{account.label}</span>
        {resetsIn ? (
          <span className="ms-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
            {resetsIn}
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-1">
        {account.windows.map((entry) => {
          const fillPercent = Math.max(0, Math.min(100, entry.displayPercent));
          return (
            <div
              key={entry.id}
              className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-2 text-2xs"
            >
              <span className="truncate text-muted-foreground">{entry.label}</span>
              <span className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted/60">
                <span
                  className="absolute inset-y-0 start-0 rounded-full"
                  style={{
                    width: `${fillPercent}%`,
                    backgroundColor:
                      entry.tone === "error"
                        ? "var(--destructive)"
                        : entry.tone === "warning"
                          ? "var(--warning)"
                          : color,
                  }}
                />
              </span>
              <span
                className={cn(
                  "shrink-0 font-medium tabular-nums text-foreground",
                  toneTextClass(entry.tone),
                )}
              >
                {`${entry.displayPercent}%`}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DetailedAccountCard({
  account,
  now,
}: {
  readonly account: UsageAccountProjection;
  readonly now: number;
}) {
  const color = normalizeProviderAccentColor(account.accentColor) ?? barColor(account.driver);
  return (
    <div
      className="flex flex-col gap-2 rounded-md border border-border/60 bg-background/60 px-2.5 py-2"
      data-slot="usage-popover-detailed-card"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium text-foreground">{account.label}</div>
          {account.secondaryLabel ? (
            <div className="truncate text-2xs text-muted-foreground">{account.secondaryLabel}</div>
          ) : null}
        </div>
      </div>
      <LimitWindows
        driver={account.driver}
        accentColor={account.accentColor}
        windows={account.windows.map((entry) => entry.window)}
        now={now}
        compact
      />
    </div>
  );
}

export function UsagePopoverPopup({
  accounts,
  showUsed,
  onNavigate,
}: {
  readonly accounts: readonly UsageAccountProjection[];
  readonly showUsed: boolean;
  readonly onNavigate: () => void;
}) {
  const gt = useGT();
  const mode = useClientSettings((settings) => settings.usagePopoverMode);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);

  const handleModeChange = (values: string[]) => {
    const next = values[0];
    if (next === "compact" || next === "detailed") {
      updateClientSettings({ usagePopoverMode: next });
    }
  };

  const handleMetricChange = (values: string[]) => {
    const next = values[0];
    if (next === "used" || next === "left") {
      updateClientSettings({ usageLimitsShowUsed: next === "used" });
    }
  };

  return (
    <PopoverPopup
      side="top"
      align="center"
      sideOffset={8}
      width="lg"
      padding="compact"
      aria-label={gt`Usage limits`}
      className="max-w-[calc(100vw-1.5rem)]"
      data-slot="usage-popover"
    >
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-foreground">
            <T>Usage limits</T>
          </span>
          <ToggleGroup
            variant="segmented"
            value={[mode]}
            onValueChange={handleModeChange}
            aria-label={gt`Usage popover density`}
          >
            <Toggle value="compact">
              <T>Compact</T>
            </Toggle>
            <Toggle value="detailed">
              <T>Detailed</T>
            </Toggle>
          </ToggleGroup>
        </div>

        <div className="flex max-h-[min(24rem,60dvh)] flex-col gap-2 overflow-y-auto">
          {mode === "compact"
            ? accounts.map((account) => (
                <CompactAccountRow key={account.key} account={account} now={now} />
              ))
            : accounts.map((account) => (
                <DetailedAccountCard key={account.key} account={account} now={now} />
              ))}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
          <ToggleGroup
            variant="segmented"
            value={[showUsed ? "used" : "left"]}
            onValueChange={handleMetricChange}
            aria-label={gt`Usage display mode`}
          >
            <Toggle value="used">
              <T>Used</T>
            </Toggle>
            <Toggle value="left">
              <T>Left</T>
            </Toggle>
          </ToggleGroup>

          <Link
            to="/usage"
            onClick={onNavigate}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <T>Open usage</T>
            <ArrowUpRightIcon className="size-3.5" aria-hidden />
          </Link>
        </div>
      </div>
    </PopoverPopup>
  );
}
