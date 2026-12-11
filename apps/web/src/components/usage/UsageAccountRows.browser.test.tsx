import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import type { AccountTotals } from "@t3tools/shared/usageMerge";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { UsageAccountRows } from "./UsageAccountRows";

const environmentId = EnvironmentId.make("primary");

const claude = (instanceId: string, displayName: string, email: string): ServerProvider => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make("claudeAgent"),
  displayName,
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated", email },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
});

const account = (overrides: Partial<AccountTotals>): AccountTotals => ({
  key: "k",
  environmentId,
  provider: "claude",
  instanceIds: [],
  attribution: "unattributed",
  costUsd: 0,
  totalTokens: 0,
  records: 1,
  providerReportedRecords: 0,
  unpricedRecords: 0,
  costShare: 0,
  tokenShare: 0,
  ...overrides,
});

it("lists each account's cost with where the figure comes from", async () => {
  await using _ = await render(
    <UsageAccountRows
      provider="claude"
      metric="cost"
      accounts={[
        account({
          key: "personal",
          instanceIds: [ProviderInstanceId.make("claudeAgent")],
          attribution: "account",
          costUsd: 3,
        }),
        account({
          key: "work",
          instanceIds: [ProviderInstanceId.make("claude_work")],
          attribution: "account",
          costUsd: 7,
          providerReportedRecords: 1,
        }),
        account({ key: "unknown", costUsd: 1 }),
      ]}
      providersByEnvironment={
        new Map([
          [
            environmentId,
            [
              claude("claudeAgent", "Claude", "me@example.com"),
              claude("claude_work", "Work", "me@work.example"),
            ],
          ],
        ])
      }
      environmentLabels={new Map()}
    />,
  );

  const list = page.getByRole("list", { name: "Usage by account" });
  await expect.element(list).toBeVisible();
  await expect.element(list.getByText("me@example.com")).toBeVisible();
  await expect.element(list.getByText("Work · me@work.example")).toBeVisible();
  await expect.element(list.getByText("Unknown account")).toBeVisible();
  await expect.element(list.getByText("$7.00 · reported")).toBeVisible();
  await expect.element(list.getByText("$3.00 · estimated")).toBeVisible();
});

it("renders nothing for a server that does not attribute usage", async () => {
  await using _ = await render(
    <UsageAccountRows
      provider="claude"
      metric="tokens"
      accounts={[account({ key: "old", totalTokens: 10 })]}
      providersByEnvironment={new Map()}
      environmentLabels={new Map()}
    />,
  );
  await expect
    .element(page.getByRole("list", { name: "Usage by account" }))
    .not.toBeInTheDocument();
});
