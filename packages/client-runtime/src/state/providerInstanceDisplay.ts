import {
  defaultInstanceIdForDriver,
  PROVIDER_DISPLAY_NAMES,
  type ProviderDriverKind,
  type ServerProvider,
} from "@t3tools/contracts";
import { graphemeCutIndex } from "@t3tools/shared/String";

function humanizeSlug(slug: string): string {
  return slug
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function resolveProviderInstanceDisplayName(
  snapshot: Pick<ServerProvider, "instanceId" | "driver" | "displayName">,
): string {
  const trimmedSnapshotName = snapshot.displayName?.trim();
  const kindLabel = PROVIDER_DISPLAY_NAMES[snapshot.driver] ?? humanizeSlug(snapshot.driver);
  if (trimmedSnapshotName && trimmedSnapshotName !== kindLabel) return trimmedSnapshotName;
  if (snapshot.instanceId !== defaultInstanceIdForDriver(snapshot.driver)) {
    const humanized = humanizeSlug(snapshot.instanceId);
    if (humanized.length > 0) return humanized;
  }
  return trimmedSnapshotName || kindLabel;
}

/**
 * The account behind an instance, for showing beside its models: the user's own instance name
 * (when it is not just the provider's name) and the signed-in identity the provider reports.
 * Undefined when the instance carries nothing beyond the provider name.
 */
export function resolveProviderAccountLabel(
  snapshot: Pick<ServerProvider, "instanceId" | "driver" | "displayName" | "auth">,
): string | undefined {
  const kindLabel = PROVIDER_DISPLAY_NAMES[snapshot.driver] ?? humanizeSlug(snapshot.driver);
  const instanceName = resolveProviderInstanceDisplayName(snapshot);
  const customName = instanceName !== kindLabel ? instanceName : undefined;
  const identity =
    snapshot.auth.status === "unauthenticated"
      ? undefined
      : snapshot.auth.email?.trim() || snapshot.auth.label?.trim();
  const parts = [customName, identity].filter(
    (part): part is string => part !== undefined && part.length > 0,
  );
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/** Whole user-perceived characters: a flag, a joined or skin-toned emoji, or a letter with its marks. */
export function providerInstanceGlyphs(text: string): string[] {
  const characters = Array.from(text);
  const ends = [...characters.keys(), characters.length].filter(
    (end) => end > 0 && (end === characters.length || graphemeCutIndex(characters, end) === end),
  );
  // Marks left behind by stripped punctuation, as in "#️⃣ Work", have no letter to show.
  return ends
    .map((end, index) => characters.slice(ends[index - 1] ?? 0, end).join(""))
    .filter((glyph) => !/^[\p{M}\u200d]+$/u.test(glyph));
}

export function providerInstanceInitials(label: string): string {
  // Punctuation separates words so "Codex (hub)" reads CH, not C(. An apostrophe
  // inside a word stays ("Theo's Codex" is TC); a quoting one does not
  // ("Codex 'hub'" is CH). A single camel-case word splits at its humps, so
  // "ClaudeProx" is CP, but "ClaudeProx Work" keeps its own words and is CW.
  const toWords = (text: string) =>
    text
      .split(/\s+/u)
      .map((word) => word.replace(/^['’]+|['’]+$/gu, ""))
      .filter(Boolean);
  let words = toWords(label.normalize("NFC").replace(/[^\P{P}'’]+/gu, " "));
  if (words.length === 1) words = toWords(words[0]!.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"));
  if (words.length === 0) return "";
  if (words.length === 1)
    return providerInstanceGlyphs(words[0]!).slice(0, 2).join("").toUpperCase();
  return words
    .slice(0, 2)
    .map((word) => providerInstanceGlyphs(word)[0]?.toUpperCase() ?? "")
    .join("");
}

export function normalizeProviderAccentColor(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return /^#[0-9a-fA-F]{6}$/u.test(trimmed) ? trimmed : undefined;
}

export function providerAccentForegroundColor(accentColor: string) {
  const linearChannel = (offset: number) => {
    const value = Number.parseInt(accentColor.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * linearChannel(1) + 0.7152 * linearChannel(3) + 0.0722 * linearChannel(5);
  const blackContrast = (luminance + 0.05) / 0.05;
  const whiteContrast = 1.05 / (luminance + 0.05);
  return blackContrast >= whiteContrast ? "#000000" : "#ffffff";
}

export function shouldShowInstanceBadge(
  entry: {
    readonly driverKind: ProviderDriverKind;
    readonly accentColor?: string | undefined;
    readonly acpRegistryAgentId?: string | undefined;
    readonly enabled: boolean;
  },
  entries: Iterable<{
    readonly driverKind: ProviderDriverKind;
    readonly acpRegistryAgentId?: string | undefined;
    readonly enabled: boolean;
  }>,
): boolean {
  if (normalizeProviderAccentColor(entry.accentColor)) return true;
  let sharedProviderCount = 0;
  for (const candidate of entries) {
    if (candidate.driverKind !== entry.driverKind) continue;
    // Historical threads still need to distinguish accounts that are all disabled.
    if (entry.enabled && !candidate.enabled) continue;
    if (
      entry.driverKind === "acpRegistry" &&
      candidate.acpRegistryAgentId !== entry.acpRegistryAgentId
    ) {
      continue;
    }
    if (++sharedProviderCount > 1) return true;
  }
  return false;
}

/** Who a usage figure belongs to: the instance's account, else its name, else the bare id. */
export function resolveUsageInstanceLabel(
  instanceId: string,
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "displayName" | "auth">>,
): string {
  const snapshot = providers.find((provider) => provider.instanceId === instanceId);
  if (snapshot === undefined) return instanceId;
  return resolveProviderAccountLabel(snapshot) ?? resolveProviderInstanceDisplayName(snapshot);
}

export type UsageCostBasis = "reported" | "estimated" | "unpriced" | "mixed";

/** Reported by the provider, estimated from model prices, unpriced, or a mix of these. */
export function resolveUsageCostBasis(totals: {
  readonly records: number;
  readonly providerReportedRecords: number;
  readonly unpricedRecords: number;
}): UsageCostBasis {
  if (totals.records === 0 || totals.unpricedRecords >= totals.records) return "unpriced";
  if (totals.providerReportedRecords >= totals.records) return "reported";
  if (totals.providerReportedRecords === 0 && totals.unpricedRecords === 0) return "estimated";
  return "mixed";
}

export interface UsageAccountRow {
  readonly key: string;
  readonly attribution: "account" | "shared" | "unattributed";
  /** Account names; several for a shared folder, none when unattributed. */
  readonly names: readonly string[];
  /** Set only when the rows span environments, so equal names stay distinguishable. */
  readonly environmentLabel: string | undefined;
  readonly costUsd: number;
  readonly totalTokens: number;
  readonly costBasis: UsageCostBasis;
}

/**
 * One provider's usage split by account, for a usage screen. Empty when no row names an account,
 * which is what a server that predates attribution reports.
 */
export function resolveUsageAccountRows(
  provider: string,
  accounts: ReadonlyArray<{
    readonly key: string;
    readonly environmentId: string;
    readonly provider: string;
    readonly instanceIds: readonly string[];
    readonly attribution: "account" | "shared" | "unattributed";
    readonly costUsd: number;
    readonly totalTokens: number;
    readonly records: number;
    readonly providerReportedRecords: number;
    readonly unpricedRecords: number;
  }>,
  providersByEnvironment: ReadonlyMap<
    string,
    ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "displayName" | "auth">>
  >,
  environmentLabels: ReadonlyMap<string, string>,
): readonly UsageAccountRow[] {
  const rows = accounts.filter((account) => account.provider === provider);
  if (!rows.some((account) => account.attribution !== "unattributed")) return [];
  const multipleEnvironments = new Set(rows.map((account) => account.environmentId)).size > 1;
  return rows.map((account) => {
    const providers = providersByEnvironment.get(account.environmentId) ?? [];
    return {
      key: account.key,
      attribution: account.attribution,
      names: account.instanceIds.map((id) => resolveUsageInstanceLabel(id, providers)),
      environmentLabel: multipleEnvironments
        ? (environmentLabels.get(account.environmentId) ?? account.environmentId)
        : undefined,
      costUsd: account.costUsd,
      totalTokens: account.totalTokens,
      costBasis: resolveUsageCostBasis(account),
    };
  });
}
