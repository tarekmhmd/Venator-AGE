import { useAtomValue } from "@effect/atom-react";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { environmentUsageLimitsAtom } from "../../state/usageLimits";
import { Popover, PopoverTrigger } from "../ui/popover";
import { barColor } from "./UsageLimits";
import { UsagePopoverPopup } from "./UsagePopover";
import {
  projectUsageAccounts,
  projectUsageStripItems,
  type UsageStripTone,
} from "./usagePopover.logic";

function toneTextClass(tone: UsageStripTone): string | undefined {
  if (tone === "error") return "text-destructive";
  if (tone === "warning") return "text-warning";
  return undefined;
}

/**
 * Compact bottom usage bar (A5) that opens the usage limits popover (A4).
 * Subscribes only to pushed provider usage limits (zero extra RPC polling).
 */
export function UsageStrip({ className }: { readonly className?: string }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const rawAccounts = useAtomValue(environmentUsageLimitsAtom);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);

  const accounts = projectUsageAccounts(rawAccounts, showUsed);
  if (accounts.length === 0) return null;

  const strip = projectUsageStripItems(accounts);
  const summaryText = strip.items
    .map(
      (item) =>
        `${item.label} ${item.windows.map((entry) => `${entry.displayPercent}%`).join(" ")}`,
    )
    .join(", ");
  const triggerAriaLabel = showUsed
    ? gt`Usage limits: Used ${summaryText}`
    : gt`Usage limits: Left ${summaryText}`;

  return (
    <div
      className={cn("mt-1.5 flex w-full min-w-0 justify-center", className)}
      data-slot="usage-strip"
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={triggerAriaLabel}
              className={cn(
                "surface-glass inline-flex max-w-full min-w-0 items-center gap-2 overflow-hidden rounded-full border border-border/60 px-3 py-1 text-2xs leading-4 text-muted-foreground shadow-xs transition-colors hover:border-border hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                open && "border-border text-foreground",
              )}
              data-slot="usage-strip-trigger"
            />
          }
        >
          <span className="shrink-0 font-medium text-foreground/80">
            {showUsed ? <T>Used</T> : <T>Left</T>}
          </span>
          <span className="flex min-w-0 items-center gap-2.5 overflow-hidden">
            {strip.items.map((item) => {
              const color = normalizeProviderAccentColor(item.accentColor) ?? barColor(item.driver);
              return (
                <span
                  key={item.key}
                  className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap"
                >
                  <span
                    aria-hidden
                    className="size-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  <span className="hidden max-w-24 truncate sm:inline">{item.label}</span>
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 font-medium text-foreground tabular-nums",
                      toneTextClass(item.tone),
                    )}
                  >
                    {item.windows.map((entry) => (
                      <span key={entry.id}>{`${entry.displayPercent}%`}</span>
                    ))}
                  </span>
                </span>
              );
            })}
            {strip.overflowCount > 0 ? (
              <span
                className={cn(
                  "shrink-0 text-3xs font-medium text-muted-foreground tabular-nums",
                  toneTextClass(strip.worstTone),
                )}
              >
                {`+${strip.overflowCount}`}
              </span>
            ) : null}
          </span>
        </PopoverTrigger>
        {open ? (
          <UsagePopoverPopup
            accounts={accounts}
            showUsed={showUsed}
            onNavigate={() => setOpen(false)}
          />
        ) : null}
      </Popover>
    </div>
  );
}
