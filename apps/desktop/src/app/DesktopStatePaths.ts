import * as Option from "effect/Option";

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(t3Home: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(t3Home)) {
    return Option.none();
  }
  const trimmed = t3Home.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly t3Home: Option.Option<string>;
  readonly venatorHome?: Option.Option<string>;
}): string {
  const configured = Option.orElse(
    normalizeConfiguredBaseDir(input.venatorHome ?? Option.none()),
    () => normalizeConfiguredBaseDir(input.t3Home),
  );
  return Option.getOrElse(configured, () => input.joinPath(input.homeDirectory, ".venator"));
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly t3Home: Option.Option<string>;
  readonly venatorHome?: Option.Option<string>;
}): string {
  const configured = Option.orElse(
    normalizeConfiguredBaseDir(input.venatorHome ?? Option.none()),
    () => normalizeConfiguredBaseDir(input.t3Home),
  );
  const useDevSubdir = input.isDevelopment && Option.isNone(configured);
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}
