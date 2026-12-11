import type { ServerProvider, ServerProviderUsageWindow } from "@t3tools/contracts";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts";
import {
  type LimitAccount,
  remainingPercent,
  sortUsageWindows,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";

export type UsageStripTone = "error" | "warning" | null;

export interface UsageWindowProjection {
  readonly id: string;
  readonly label: string;
  readonly window: ServerProviderUsageWindow;
  readonly remaining: number;
  readonly displayPercent: number;
  readonly tone: UsageStripTone;
}

export interface UsageAccountProjection {
  readonly key: string;
  readonly driver: ServerProvider["driver"];
  readonly label: string;
  readonly secondaryLabel: string | null;
  readonly accentColor: string | undefined;
  readonly windows: readonly UsageWindowProjection[];
  readonly worstRemaining: number;
  readonly tone: UsageStripTone;
  readonly account: LimitAccount;
}

export interface UsageStripItem {
  readonly key: string;
  readonly driver: ServerProvider["driver"];
  readonly label: string;
  readonly accentColor: string | undefined;
  readonly windows: readonly {
    readonly id: string;
    readonly displayPercent: number;
  }[];
  readonly tone: UsageStripTone;
}

export interface UsageStripProjection {
  readonly items: readonly UsageStripItem[];
  readonly overflowCount: number;
  readonly worstTone: UsageStripTone;
}

export function usageLimitTone(remaining: number): UsageStripTone {
  if (remaining <= 10) return "error";
  if (remaining <= 20) return "warning";
  return null;
}

function worstToneOf(a: UsageStripTone, b: UsageStripTone): UsageStripTone {
  if (a === "error" || b === "error") return "error";
  if (a === "warning" || b === "warning") return "warning";
  return null;
}

function accountPrimaryLabel(account: LimitAccount): string {
  const displayName = account.displayName?.trim();
  if (displayName) return displayName;
  return PROVIDER_DISPLAY_NAMES[account.driver] ?? account.driver;
}

function accountSecondaryLabel(account: LimitAccount): string | null {
  const parts: Array<string> = [];
  if (account.plan?.trim()) parts.push(account.plan.trim());
  if (account.email?.trim() && account.email.trim() !== account.displayName?.trim()) {
    parts.push(account.email.trim());
  }
  if (parts.length === 0 && account.sourceLabel?.trim()) {
    parts.push(account.sourceLabel.trim());
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function projectUsageAccounts(
  accounts: readonly LimitAccount[],
  showUsed: boolean,
): readonly UsageAccountProjection[] {
  const projected: Array<UsageAccountProjection> = [];
  for (const account of accounts) {
    const rawWindows = sortUsageWindows(account.driver, account.limits.windows);
    if (rawWindows.length === 0) continue;

    let worstRemaining = 100;
    let accountTone: UsageStripTone = null;
    const windows: Array<UsageWindowProjection> = [];

    for (const window of rawWindows) {
      const remaining = remainingPercent(window);
      const tone = usageLimitTone(remaining);
      if (remaining < worstRemaining) worstRemaining = remaining;
      accountTone = worstToneOf(accountTone, tone);
      windows.push({
        id: window.id,
        label: window.label,
        window,
        remaining,
        displayPercent: usageLimitDisplayPercent(remaining, showUsed),
        tone,
      });
    }

    projected.push({
      key: account.key,
      driver: account.driver,
      label: accountPrimaryLabel(account),
      secondaryLabel: accountSecondaryLabel(account),
      accentColor: account.accentColor,
      windows,
      worstRemaining,
      tone: accountTone,
      account,
    });
  }
  return projected;
}

export function projectUsageStripItems(
  accounts: readonly UsageAccountProjection[],
  maxVisibleAccounts = 4,
  maxWindowsPerAccount = 2,
): UsageStripProjection {
  const visible = accounts.slice(0, Math.max(1, maxVisibleAccounts));
  const overflowCount = Math.max(0, accounts.length - visible.length);
  let worstTone: UsageStripTone = null;
  for (const account of accounts) {
    worstTone = worstToneOf(worstTone, account.tone);
  }
  const items: Array<UsageStripItem> = visible.map((account) => ({
    key: account.key,
    driver: account.driver,
    label: account.label,
    accentColor: account.accentColor,
    windows: account.windows.slice(0, Math.max(1, maxWindowsPerAccount)).map((window) => ({
      id: window.id,
      displayPercent: window.displayPercent,
    })),
    tone: account.tone,
  }));
  return { items, overflowCount, worstTone };
}

function areWindowsValueEqual(
  prev: readonly ServerProviderUsageWindow[],
  next: readonly ServerProviderUsageWindow[],
): boolean {
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (!a || !b) return false;
    if (
      a.id !== b.id ||
      a.kind !== b.kind ||
      a.label !== b.label ||
      a.usedPercent !== b.usedPercent ||
      a.resetsAt !== b.resetsAt ||
      a.windowDurationMins !== b.windowDurationMins
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Compares collected limit accounts by display value, deliberately ignoring `checkedAt`
 * timestamps so stamp-only polls never trigger re-renders in persistent UI surfaces.
 */
export function areLimitAccountsValueEqual(
  prev: readonly LimitAccount[],
  next: readonly LimitAccount[],
): boolean {
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (!a || !b) return false;
    if (
      a.key !== b.key ||
      a.driver !== b.driver ||
      a.displayName !== b.displayName ||
      a.email !== b.email ||
      a.plan !== b.plan ||
      a.accentColor !== b.accentColor ||
      a.sourceLabel !== b.sourceLabel ||
      a.limits.needsUsageAccess !== b.limits.needsUsageAccess ||
      a.limits.unavailable !== b.limits.unavailable ||
      a.limits.zeroSpendCap !== b.limits.zeroSpendCap
    ) {
      return false;
    }
    if (!areWindowsValueEqual(a.limits.windows, b.limits.windows)) {
      return false;
    }
  }
  return true;
}
