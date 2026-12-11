import { EnvironmentId, ProviderDriverKind } from "@t3tools/contracts";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import {
  areLimitAccountsValueEqual,
  projectUsageAccounts,
  projectUsageStripItems,
  usageLimitTone,
} from "./usagePopover.logic";

function makeAccount(overrides?: Partial<LimitAccount>): LimitAccount {
  return {
    key: "claude:acct-1",
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude Personal",
    email: "alice@example.com",
    plan: "Max",
    accentColor: "#aeb6c2",
    environments: [{ environmentId: EnvironmentId.make("env-1"), label: "Local" }],
    sourceLabel: null,
    redeem: null,
    limits: {
      checkedAt: "2026-12-10T16:00:00.000Z",
      windows: [
        {
          id: "session",
          kind: "session",
          label: "5-hour session",
          usedPercent: 66,
          resetsAt: "2026-12-10T19:00:00.000Z",
          windowDurationMins: 300,
        },
        {
          id: "weekly",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 13,
          resetsAt: "2026-12-15T00:00:00.000Z",
          windowDurationMins: 10080,
        },
      ],
    },
    ...overrides,
  };
}

describe("usagePopover.logic", () => {
  it("computes error and warning tones from remaining percent", () => {
    expect(usageLimitTone(10)).toBe("error");
    expect(usageLimitTone(11)).toBe("warning");
    expect(usageLimitTone(20)).toBe("warning");
    expect(usageLimitTone(21)).toBeNull();
  });

  it("projects used vs left percentages and skips accounts without windows", () => {
    const empty = makeAccount({
      key: "empty",
      limits: { checkedAt: "2026-12-10T16:00:00.000Z", windows: [] },
    });
    const active = makeAccount();

    const used = projectUsageAccounts([empty, active], true);
    expect(used).toHaveLength(1);
    expect(used[0]?.windows.map((w) => w.displayPercent)).toEqual([66, 13]);
    expect(used[0]?.secondaryLabel).toBe("Max · alice@example.com");

    const left = projectUsageAccounts([active], false);
    expect(left[0]?.windows.map((w) => w.displayPercent)).toEqual([34, 87]);
  });

  it("caps visible strip accounts and reports overflow count and worst tone", () => {
    const accounts = projectUsageAccounts(
      [
        makeAccount({ key: "a1", displayName: "One" }),
        makeAccount({ key: "a2", displayName: "Two" }),
        makeAccount({ key: "a3", displayName: "Three" }),
        makeAccount({
          key: "a4",
          displayName: "Four",
          limits: {
            checkedAt: "2026-12-10T16:00:00.000Z",
            windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 95 }],
          },
        }),
      ],
      true,
    );

    const strip = projectUsageStripItems(accounts, 3, 2);
    expect(strip.items.map((item) => item.label)).toEqual(["One", "Two", "Three"]);
    expect(strip.items[0]?.windows.map((w) => w.displayPercent)).toEqual([66, 13]);
    expect(strip.overflowCount).toBe(1);
    expect(strip.worstTone).toBe("error");
  });

  it("treats checkedAt-only polls as value-equal and detects window changes", () => {
    const first = [makeAccount()];
    const sameValuesNewStamp = [
      makeAccount({
        limits: {
          ...makeAccount().limits,
          checkedAt: "2026-12-10T16:05:00.000Z",
        },
      }),
    ];
    const changedPercent = [
      makeAccount({
        limits: {
          ...makeAccount().limits,
          windows: [
            {
              id: "session",
              kind: "session",
              label: "5-hour session",
              usedPercent: 67,
              resetsAt: "2026-12-10T19:00:00.000Z",
              windowDurationMins: 300,
            },
            ...makeAccount().limits.windows.slice(1),
          ],
        },
      }),
    ];

    expect(areLimitAccountsValueEqual(first, sameValuesNewStamp)).toBe(true);
    expect(areLimitAccountsValueEqual(first, changedPercent)).toBe(false);
  });
});
