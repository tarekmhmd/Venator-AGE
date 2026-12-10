import { collectLimitAccounts, type LimitAccount } from "@t3tools/shared/usageLimits";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { areLimitAccountsValueEqual } from "../components/usage/usagePopover.logic";
import { environmentPresentations } from "./presentation";

/**
 * Value-stable projection of subscription usage limits across connected environments.
 * Reads only pushed provider statuses (no RPC polling) and keeps object identity across
 * `checkedAt`-only polls so always-mounted surfaces (like UsageStrip) do not re-render.
 * Value equality covers the fields rendered by UsageStrip and UsagePopover.
 */
export const environmentUsageLimitsAtom = Atom.make((get): readonly LimitAccount[] => {
  const presentations = get(environmentPresentations.presentationsWithProvidersAtom);
  const next = collectLimitAccounts(presentations);
  const previous = Option.getOrNull(get.self<readonly LimitAccount[]>());
  return previous !== null && areLimitAccountsValueEqual(previous, next) ? previous : next;
}).pipe(Atom.withLabel("web-environment-usage-limits"));
