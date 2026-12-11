import { EnvironmentId, ProviderDriverKind } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
  getClientSettings,
} from "../../hooks/useSettings";
import { setTheme } from "../../hooks/useTheme";
import { act, render } from "../../../test/render";
import { UsageStrip } from "./UsageStrip";

const state = vi.hoisted(() => ({
  accounts: [] as LimitAccount[],
  usageLimitsAtom: Symbol("usageLimitsAtom"),
}));

vi.mock("../../state/usageLimits", () => ({
  environmentUsageLimitsAtom: state.usageLimitsAtom,
}));

vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomValue: (atom: unknown, ...rest: ReadonlyArray<unknown>) => {
      if (atom === state.usageLimitsAtom) {
        return state.accounts;
      }
      return (actual.useAtomValue as (...args: ReadonlyArray<unknown>) => unknown)(atom, ...rest);
    },
  };
});

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({
      to,
      children,
      ...rest
    }: AnchorHTMLAttributes<HTMLAnchorElement> & {
      readonly to: string;
      readonly children?: ReactNode;
    }) => (
      <a href={to} {...rest}>
        {children}
      </a>
    ),
  };
});

function sampleAccounts(): LimitAccount[] {
  return [
    {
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
    },
  ];
}

function useUsageStripFixture(accounts: LimitAccount[]) {
  state.accounts = accounts;
  return {
    [Symbol.dispose]() {
      state.accounts = [];
      __resetClientSettingsPersistenceForTests();
    },
  };
}

describe("UsageStrip + UsagePopover", () => {
  it("renders nothing when no provider reports usage limits", async () => {
    using _fixture = useUsageStripFixture([]);
    await using screen = await render(<UsageStrip />);
    expect(screen.container.querySelector('[data-slot="usage-strip"]')).toBeNull();
  });

  it("opens the usage popover and toggles Compact/Detailed and Used/Left", async () => {
    using _fixture = useUsageStripFixture(sampleAccounts());
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      usageLimitsShowUsed: true,
      usagePopoverMode: "compact",
    });

    await using screen = await render(<UsageStrip />);
    const trigger = screen.container.querySelector('[data-slot="usage-strip-trigger"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toContain("Used");
    expect(trigger?.textContent).toContain("66%");
    expect(trigger?.textContent).toContain("13%");

    await act(async () => {
      (trigger as HTMLButtonElement).click();
    });

    await vi.waitFor(() => {
      expect(document.querySelector('[data-slot="usage-popover"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-slot="usage-popover-compact-row"]')).not.toBeNull();
    expect(document.querySelector('[data-slot="usage-popover-detailed-card"]')).toBeNull();

    const detailedButton = Array.from(document.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Detailed",
    );
    expect(detailedButton).not.toBeUndefined();
    await act(async () => {
      detailedButton!.click();
    });

    await vi.waitFor(() => {
      expect(document.querySelector('[data-slot="usage-popover-detailed-card"]')).not.toBeNull();
    });
    expect(getClientSettings().usagePopoverMode).toBe("detailed");

    const leftButton = Array.from(document.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Left",
    );
    expect(leftButton).not.toBeUndefined();
    await act(async () => {
      leftButton!.click();
    });

    await vi.waitFor(() => {
      expect(getClientSettings().usageLimitsShowUsed).toBe(false);
    });
    expect(trigger?.textContent).toContain("Left");
    expect(trigger?.textContent).toContain("34%");
    expect(trigger?.textContent).toContain("87%");
  });

  it("fits cleanly at 360px width under the VENATOR theme without horizontal overflow", async () => {
    using _fixture = useUsageStripFixture(sampleAccounts());
    await page.viewport(360, 800);
    setTheme("venator");
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      usageLimitsShowUsed: true,
      usagePopoverMode: "compact",
    });

    await using screen = await render(
      <div className="w-full px-3">
        <UsageStrip />
      </div>,
    );
    const trigger = screen.container.querySelector('[data-slot="usage-strip-trigger"]');
    expect(trigger).not.toBeNull();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360);
  });

  it("displays Gemini / Antigravity usage windows alongside Claude and Codex in the bottom bar", async () => {
    const accounts: LimitAccount[] = [
      ...sampleAccounts(),
      {
        key: "antigravity:gemini-acct-1",
        driver: ProviderDriverKind.make("antigravity"),
        displayName: "Gemini (Antigravity)",
        email: "dev@example.com",
        plan: "Pro",
        accentColor: "#8c7bd1",
        environments: [{ environmentId: EnvironmentId.make("env-1"), label: "Local" }],
        sourceLabel: null,
        redeem: null,
        limits: {
          checkedAt: "2026-12-10T16:00:00.000Z",
          windows: [
            {
              id: "gemini-5h",
              kind: "session",
              label: "Gemini · 5-hour",
              usedPercent: 25,
              resetsAt: "2026-12-10T21:00:00.000Z",
              windowDurationMins: 300,
            },
            {
              id: "gemini-weekly",
              kind: "weekly",
              label: "Gemini · Weekly",
              usedPercent: 10,
              resetsAt: "2026-12-17T00:00:00.000Z",
              windowDurationMins: 10080,
            },
          ],
        },
      },
    ];
    using _fixture = useUsageStripFixture(accounts);
    await page.viewport(1280, 800);
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      usageLimitsShowUsed: false,
      usagePopoverMode: "compact",
    });

    await using screen = await render(<UsageStrip />);
    const trigger = screen.container.querySelector('[data-slot="usage-strip-trigger"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toContain("Gemini (Antigravity)");
    expect(trigger?.textContent).toContain("75%");
    expect(trigger?.textContent).toContain("90%");
  });
});
