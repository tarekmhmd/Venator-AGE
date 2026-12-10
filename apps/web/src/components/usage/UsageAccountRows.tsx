import type { EnvironmentId, ServerProvider, UsageProviderKind } from "@t3tools/contracts";
import {
  resolveUsageAccountRows,
  type UsageCostBasis,
} from "@t3tools/client-runtime/state/provider-instance-display";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import type { AccountTotals } from "@t3tools/shared/usageMerge";
import { useGT, useLocale } from "gt-react";

import { cn } from "~/lib/utils";

/** One provider's usage split by account, under its row on the usage page. */
export function UsageAccountRows(props: {
  readonly provider: UsageProviderKind;
  readonly accounts: readonly AccountTotals[];
  readonly metric: "tokens" | "cost";
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly environmentLabels: ReadonlyMap<EnvironmentId, string>;
  readonly className?: string;
}) {
  const gt = useGT();
  const locale = useLocale();
  const rows = resolveUsageAccountRows(
    props.provider,
    props.accounts,
    props.providersByEnvironment,
    props.environmentLabels,
  );
  if (rows.length === 0) return null;
  const basisLabel: Record<UsageCostBasis, string> = {
    reported: gt`reported`,
    estimated: gt`estimated`,
    unpriced: gt`unpriced`,
    mixed: gt`partly estimated`,
  };

  return (
    <ul aria-label={gt`Usage by account`} className={cn("flex flex-col gap-0.5", props.className)}>
      {rows.map((row) => {
        const name =
          row.attribution === "account"
            ? (row.names[0] ?? "")
            : row.attribution === "shared"
              ? gt`${{ accounts: row.names.join(" + ") }} (shared folder)`
              : gt`Unknown account`;
        return (
          <li
            key={row.key}
            data-usage-account={row.attribution}
            className="flex items-baseline justify-between gap-4 pl-4 text-xs text-muted-foreground"
          >
            <span className="min-w-0 truncate">
              {row.environmentLabel ? `${name} · ${row.environmentLabel}` : name}
            </span>
            <span className="shrink-0 tabular-nums">
              {props.metric === "cost"
                ? `${formatUsd(row.costUsd, locale)} · ${basisLabel[row.costBasis]}`
                : formatTokens(row.totalTokens, locale)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
