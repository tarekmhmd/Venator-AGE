import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  resolveProviderAccountLabel,
  resolveUsageAccountRows,
  resolveUsageCostBasis,
  resolveUsageInstanceLabel,
} from "./providerInstanceDisplay.ts";

const claude = (
  overrides: Partial<Pick<ServerProvider, "instanceId" | "displayName" | "auth">> = {},
) => ({
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driver: ProviderDriverKind.make("claudeAgent"),
  displayName: "Claude",
  auth: { status: "authenticated" as const, label: "Claude Pro Subscription" },
  ...overrides,
});

describe("resolveProviderAccountLabel", () => {
  it("names the signed-in account of a default instance", () => {
    expect(resolveProviderAccountLabel(claude())).toBe("Claude Pro Subscription");
  });

  it("prefers the account email over the plan label", () => {
    expect(
      resolveProviderAccountLabel(
        claude({
          auth: { status: "authenticated", label: "Claude Pro Subscription", email: "a@b.c" },
        }),
      ),
    ).toBe("a@b.c");
  });

  it("keeps the user's own instance name beside the account", () => {
    expect(
      resolveProviderAccountLabel(
        claude({ instanceId: ProviderInstanceId.make("claude_work"), displayName: "Work" }),
      ),
    ).toBe("Work · Claude Pro Subscription");
  });

  it("drops an identity the provider no longer vouches for", () => {
    expect(
      resolveProviderAccountLabel(
        claude({ auth: { status: "unauthenticated", label: "Claude Pro Subscription" } }),
      ),
    ).toBeUndefined();
  });

  it("is undefined when only the provider name is known", () => {
    expect(resolveProviderAccountLabel(claude({ auth: { status: "unknown" } }))).toBeUndefined();
  });
});

describe("resolveUsageInstanceLabel", () => {
  it("names usage by the instance's account", () => {
    expect(resolveUsageInstanceLabel("claudeAgent", [claude()])).toBe("Claude Pro Subscription");
  });

  it("falls back to the instance name when no account is known", () => {
    expect(
      resolveUsageInstanceLabel("claudeAgent", [claude({ auth: { status: "unknown" } })]),
    ).toBe("Claude");
  });

  it("keeps the id of an instance this environment no longer lists", () => {
    expect(resolveUsageInstanceLabel("claude_old", [claude()])).toBe("claude_old");
  });
});

describe("resolveUsageCostBasis", () => {
  it.each([
    [{ records: 4, providerReportedRecords: 4, unpricedRecords: 0 }, "reported"],
    [{ records: 4, providerReportedRecords: 0, unpricedRecords: 0 }, "estimated"],
    [{ records: 4, providerReportedRecords: 0, unpricedRecords: 4 }, "unpriced"],
    [{ records: 4, providerReportedRecords: 1, unpricedRecords: 1 }, "mixed"],
    [{ records: 0, providerReportedRecords: 0, unpricedRecords: 0 }, "unpriced"],
  ] as const)("labels %o as %s", (totals, basis) => {
    expect(resolveUsageCostBasis(totals)).toBe(basis);
  });
});

describe("resolveUsageAccountRows", () => {
  const account = (
    overrides: Partial<Parameters<typeof resolveUsageAccountRows>[1][number]> = {},
  ) => ({
    key: "k",
    environmentId: "env-a",
    provider: "claude",
    instanceIds: ["claudeAgent"],
    attribution: "account" as const,
    costUsd: 1,
    totalTokens: 10,
    records: 1,
    providerReportedRecords: 0,
    unpricedRecords: 0,
    ...overrides,
  });
  const providers = new Map([
    [
      "env-a",
      [
        claude(),
        claude({
          instanceId: ProviderInstanceId.make("claude_work"),
          displayName: "Work",
          auth: { status: "authenticated", email: "w@b.c" },
        }),
      ],
    ],
  ]);

  it("names each account of the provider", () => {
    const rows = resolveUsageAccountRows(
      "claude",
      [
        account(),
        account({ key: "w", instanceIds: ["claude_work"] }),
        account({ key: "x", provider: "codex", instanceIds: ["codex"] }),
      ],
      providers,
      new Map(),
    );
    expect(rows.map((row) => row.names)).toEqual([["Claude Pro Subscription"], ["Work · w@b.c"]]);
    expect(rows.every((row) => row.environmentLabel === undefined)).toBe(true);
  });

  it("shows nothing when no row names an account", () => {
    expect(
      resolveUsageAccountRows(
        "claude",
        [account({ instanceIds: [], attribution: "unattributed" })],
        providers,
        new Map(),
      ),
    ).toEqual([]);
  });

  it("adds the environment when rows span environments", () => {
    const rows = resolveUsageAccountRows(
      "claude",
      [account(), account({ key: "b", environmentId: "env-b" })],
      providers,
      new Map([["env-a", "Desktop"]]),
    );
    expect(rows.map((row) => row.environmentLabel)).toEqual(["Desktop", "env-b"]);
    expect(rows[1]?.names).toEqual(["claudeAgent"]);
  });
});
