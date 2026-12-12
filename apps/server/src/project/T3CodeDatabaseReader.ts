// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite has no Effect wrapper for ad-hoc read-only temp copies.
import * as NodeSqlite from "node:sqlite";

import { ProviderInstanceId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const T3_STATEV2_DATABASE = "statev2.sqlite";
const MAX_T3_THREADS_PER_DATABASE = 5_000;
const MAX_T3_MESSAGES_PER_THREAD = 200;
const T3_DB_CACHE_TTL_MS = 30_000;
const MAX_T3_DB_CACHE_ENTRIES = 64;
const HEADER_COUNT_SLICE_SIZE = 50;
const MESSAGE_LOAD_SLICE_SIZE = 10;

export const T3CodeCandidateDirs = Context.Reference<ReadonlyArray<string> | undefined>(
  "t3/project/T3CodeCandidateDirs",
  { defaultValue: () => undefined },
);

export class T3CodeUnsupportedSchemaError extends Schema.TaggedError<T3CodeUnsupportedSchemaError>()(
  "T3CodeUnsupportedSchemaError",
  {
    databasePath: Schema.String,
    reason: Schema.String,
  },
) {
  override get message(): string {
    return `T3 Code database at ${this.databasePath} does not match the expected statev2 schema (${this.reason}).`;
  }
}

export class T3CodeDatabaseReadError extends Schema.TaggedError<T3CodeDatabaseReadError>()(
  "T3CodeDatabaseReadError",
  {
    databasePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Could not read T3 Code database at ${this.databasePath}.`;
  }
}

export type T3CodeDatabaseError = T3CodeUnsupportedSchemaError | T3CodeDatabaseReadError;

export interface T3CodeDatabaseMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly createdAt: string;
}

export interface T3CodeDatabaseThread {
  readonly threadId: string;
  readonly workspaceRoot: string;
  readonly worktreePath: string | null;
  readonly branch: string | null;
  readonly title: string;
  readonly model: string | null;
  readonly originalProviderInstanceId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly messages: ReadonlyArray<T3CodeDatabaseMessage>;
  readonly messageCount: number;
  readonly omittedMessageCount: number;
}

export interface T3CodeDatabaseProjectSummary {
  readonly workspaceRoot: string;
  readonly threadCount: number;
  readonly lastActiveAt: string | null;
}

export interface T3CodeDatabaseThreadsResult {
  readonly threads: ReadonlyArray<T3CodeDatabaseThread>;
  readonly totalCount: number;
  readonly truncated: boolean;
}

export interface T3CodeDatabaseCandidate {
  readonly providerInstanceId: ProviderInstanceId;
  readonly userdataDir: string;
  readonly databasePath: string;
}

interface T3CodeCacheEntry<T> {
  readonly expiresAtMs: number;
  readonly result:
    | { readonly _tag: "Ok"; readonly value: T }
    | { readonly _tag: "UnsupportedSchema"; readonly reason: string };
}

export interface T3CodeDatabaseCache {
  readonly entries: Map<string, T3CodeCacheEntry<unknown>>;
}

export function createT3CodeDatabaseCache(): T3CodeDatabaseCache {
  return { entries: new Map() };
}

const REQUIRED_SCHEMA: ReadonlyArray<{
  readonly table: string;
  readonly columns: ReadonlyArray<string>;
}> = [
  {
    table: "projection_projects",
    columns: ["project_id", "workspace_root", "deleted_at"],
  },
  {
    table: "orchestration_v2_projection_threads",
    columns: [
      "thread_id",
      "project_id",
      "title",
      "created_at",
      "updated_at",
      "deleted_at",
      "payload_json",
    ],
  },
  {
    table: "orchestration_v2_projection_messages",
    columns: ["message_id", "thread_id", "role", "created_at", "payload_json"],
  },
];

const VALID_MESSAGE_PREDICATE = `
  lower(m.role) IN ('user', 'assistant')
  AND json_valid(m.payload_json)
  AND json_type(m.payload_json, '$.text') = 'text'
  AND length(trim(json_extract(m.payload_json, '$.text'))) > 0
`;

function eligibleThreadPredicate(alias: string, hasArchivedAt: boolean): string {
  const archivedClause = hasArchivedAt ? `AND ${alias}.archived_at IS NULL` : "";
  return `
    ${alias}.deleted_at IS NULL
    ${archivedClause}
    AND (
      NOT json_valid(${alias}.payload_json)
      OR (
        json_extract(${alias}.payload_json, '$.archivedAt') IS NULL
        AND json_extract(${alias}.payload_json, '$.lineage.parentThreadId') IS NULL
        AND json_extract(${alias}.payload_json, '$.lineage.relationshipToParent') IS NULL
        AND json_extract(${alias}.payload_json, '$.lineage.sideChat') IS NOT 1
        AND json_extract(${alias}.payload_json, '$.lineage.workflowStep') IS NOT 1
        AND json_type(${alias}.payload_json, '$.forkedFrom') IS NOT 'object'
      )
    )
  `;
}

type SqlRow = Readonly<Record<string, unknown>>;

export function defaultT3CodeCandidateDirs(
  homeDir: string,
  path: Path.Path,
): ReadonlyArray<string> {
  return [path.join(homeDir, ".t3", "userdata"), path.join(homeDir, ".venator", "userdata")];
}

export function t3CodeCandidateForDir(
  userdataDir: string,
  index: number,
  path: Path.Path,
): T3CodeDatabaseCandidate {
  const parentName = path.basename(path.dirname(userdataDir)).replace(/[^a-zA-Z0-9_-]/g, "");
  const suffix =
    parentName === "t3"
      ? "t3"
      : parentName === "venator"
        ? "venator"
        : parentName.length > 0
          ? `${parentName}_${index}`
          : String(index);
  return {
    providerInstanceId: ProviderInstanceId.make(`t3code_${suffix}`),
    userdataDir,
    databasePath: path.join(userdataDir, T3_STATEV2_DATABASE),
  };
}

function parseJsonObject(value: unknown): Readonly<Record<string, unknown>> | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Readonly<Record<string, unknown>>)
      : null;
  } catch {
    return null;
  }
}

function trimmedString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function normalizeIsoTimestamp(value: unknown, fallback: string): string {
  const raw = trimmedString(value);
  if (raw === null) return fallback;
  const parsed = DateTime.make(raw);
  return Option.isSome(parsed) ? DateTime.formatIso(parsed.value) : fallback;
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if ("reason" in error) {
    const reason = (error as { readonly reason?: unknown }).reason;
    if (reason === "NotFound") return true;
    if (typeof reason === "object" && reason !== null && "_tag" in reason) {
      if ((reason as { readonly _tag?: unknown })._tag === "NotFound") return true;
    }
  }
  if ("code" in error && (error as { readonly code?: unknown }).code === "ENOENT") return true;
  if ("cause" in error) return isNotFoundError((error as { readonly cause?: unknown }).cause);
  return false;
}

function classifySqliteError(databasePath: string, cause: unknown): T3CodeDatabaseError {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (/not a database|malformed|no such table|file is encrypted/i.test(message)) {
    return new T3CodeUnsupportedSchemaError({
      databasePath,
      reason: "file is not a valid statev2 SQLite database",
    });
  }
  return new T3CodeDatabaseReadError({ databasePath, cause });
}

function openTempCopy(tempDbPath: string, hasWalWithoutShm: boolean): NodeSqlite.DatabaseSync {
  // Always open the temp copy with query_only. When WAL exists without SHM, SQLite may
  // need to materialize a temp SHM file inside the temp directory to read WAL frames.
  let database: NodeSqlite.DatabaseSync | null = null;
  try {
    database = new NodeSqlite.DatabaseSync(tempDbPath, { readOnly: true });
    database.exec("PRAGMA query_only = ON");
    return database;
  } catch (error) {
    database?.close();
    if (!hasWalWithoutShm) throw error;
    const recoveryDb = new NodeSqlite.DatabaseSync(tempDbPath);
    try {
      recoveryDb.exec("PRAGMA query_only = ON");
      return recoveryDb;
    } catch (recoveryError) {
      recoveryDb.close();
      throw recoveryError;
    }
  }
}

function validateStateV2Schema(
  database: NodeSqlite.DatabaseSync,
):
  | { readonly _tag: "Ok"; readonly hasArchivedAt: boolean }
  | { readonly _tag: "UnsupportedSchema"; readonly reason: string } {
  const tableRows = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as ReadonlyArray<SqlRow>;
  const existingTables = new Set(
    tableRows.flatMap((row) => (typeof row.name === "string" ? [row.name] : [])),
  );
  let hasArchivedAt = false;
  for (const requirement of REQUIRED_SCHEMA) {
    if (!existingTables.has(requirement.table)) {
      return { _tag: "UnsupportedSchema", reason: `missing table ${requirement.table}` };
    }
    const columnRows = database
      .prepare(`PRAGMA table_info("${requirement.table}")`)
      .all() as ReadonlyArray<SqlRow>;
    const existingColumns = new Set(
      columnRows.flatMap((row) => (typeof row.name === "string" ? [row.name] : [])),
    );
    const missingColumns = requirement.columns.filter((column) => !existingColumns.has(column));
    if (missingColumns.length > 0) {
      return {
        _tag: "UnsupportedSchema",
        reason: `table ${requirement.table} missing columns: ${missingColumns.join(", ")}`,
      };
    }
    if (requirement.table === "orchestration_v2_projection_threads") {
      hasArchivedAt = existingColumns.has("archived_at");
    }
  }
  return { _tag: "Ok", hasArchivedAt };
}

function parseThreadHeader(
  row: SqlRow,
  workspaceRoot: string,
  fallbackTimestamp: string,
): Omit<T3CodeDatabaseThread, "messages" | "messageCount" | "omittedMessageCount"> {
  const payload = parseJsonObject(row.payload_json);
  const selection =
    payload !== null &&
    typeof payload.modelSelection === "object" &&
    payload.modelSelection !== null &&
    !Array.isArray(payload.modelSelection)
      ? (payload.modelSelection as Readonly<Record<string, unknown>>)
      : null;
  const createdAt = normalizeIsoTimestamp(row.created_at, fallbackTimestamp);
  const updatedAt = normalizeIsoTimestamp(row.updated_at, createdAt);
  return {
    threadId: trimmedString(row.thread_id)!,
    workspaceRoot,
    worktreePath: trimmedString(payload?.worktreePath),
    branch: trimmedString(payload?.branch),
    title: trimmedString(row.title) ?? "Untitled thread",
    model: trimmedString(selection?.model) ?? trimmedString(payload?.model),
    originalProviderInstanceId:
      trimmedString(selection?.instanceId) ?? trimmedString(payload?.providerInstanceId),
    createdAt,
    updatedAt,
  };
}

const readDatabaseIdentityKey = Effect.fnUntraced(function* (
  fileSystem: FileSystem.FileSystem,
  databasePath: string,
) {
  const dbStats = yield* fileSystem.stat(databasePath).pipe(Effect.option);
  if (Option.isNone(dbStats)) return null;
  const walStats = yield* fileSystem.stat(`${databasePath}-wal`).pipe(Effect.option);
  const dbMtime = Option.match(dbStats.value.mtime, {
    onNone: () => "none",
    onSome: (date) => String(date.getTime()),
  });
  const walPart = Option.match(walStats, {
    onNone: () => "nowal",
    onSome: (info) =>
      `${Number(info.size)}:${Option.match(info.mtime, {
        onNone: () => "none",
        onSome: (date) => String(date.getTime()),
      })}`,
  });
  return `${databasePath}\0${Number(dbStats.value.size)}\0${dbMtime}\0${walPart}`;
});

function getCacheEntry<T>(
  cache: T3CodeDatabaseCache | undefined,
  cacheKey: string | null,
  nowMs: number,
  databasePath: string,
): Effect.Effect<T, T3CodeUnsupportedSchemaError> | null {
  if (cache === undefined || cacheKey === null) return null;
  const entry = cache.entries.get(cacheKey);
  if (entry === undefined) return null;
  if (entry.expiresAtMs <= nowMs) {
    cache.entries.delete(cacheKey);
    return null;
  }
  return entry.result._tag === "Ok"
    ? Effect.succeed(entry.result.value as T)
    : Effect.fail(
        new T3CodeUnsupportedSchemaError({
          databasePath,
          reason: entry.result.reason,
        }),
      );
}

function setCacheEntry<T>(
  cache: T3CodeDatabaseCache | undefined,
  cacheKey: string | null,
  nowMs: number,
  result: T3CodeCacheEntry<T>["result"],
): void {
  if (cache === undefined || cacheKey === null) return;
  if (cache.entries.size >= MAX_T3_DB_CACHE_ENTRIES) {
    for (const [key, entry] of cache.entries.entries()) {
      if (entry.expiresAtMs <= nowMs) cache.entries.delete(key);
    }
    while (cache.entries.size >= MAX_T3_DB_CACHE_ENTRIES) {
      const oldest = cache.entries.keys().next().value;
      if (oldest === undefined) break;
      cache.entries.delete(oldest);
    }
  }
  cache.entries.set(cacheKey, {
    expiresAtMs: nowMs + T3_DB_CACHE_TTL_MS,
    result,
  });
}

/**
 * Copies `databasePath` (plus `-wal`/`-shm` when present, tolerating ENOENT sidecar races)
 * into a scoped temporary directory and runs `use` against the read-only copy.
 * Retries the whole copy once on transient copy/open/read failure.
 */
function withTempDatabaseCopy<A>(
  databasePath: string,
  use: (
    database: NodeSqlite.DatabaseSync,
    hasArchivedAt: boolean,
  ) => Effect.Effect<A, T3CodeDatabaseError>,
): Effect.Effect<A, T3CodeDatabaseError, FileSystem.FileSystem | Path.Path> {
  const attempt = Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* Effect.scoped(
      Effect.gen(function* () {
        const tempDir = yield* fileSystem
          .makeTempDirectoryScoped({ prefix: "venator-t3code-read-" })
          .pipe(Effect.mapError((cause) => new T3CodeDatabaseReadError({ databasePath, cause })));
        const tempDbPath = path.join(tempDir, T3_STATEV2_DATABASE);

        yield* fileSystem
          .copyFile(databasePath, tempDbPath)
          .pipe(Effect.mapError((cause) => new T3CodeDatabaseReadError({ databasePath, cause })));

        const copyOptionalSidecar = (suffix: "-wal" | "-shm") =>
          fileSystem.copyFile(`${databasePath}${suffix}`, `${tempDbPath}${suffix}`).pipe(
            Effect.as(true),
            Effect.catch((cause) =>
              isNotFoundError(cause)
                ? Effect.succeed(false)
                : Effect.fail(new T3CodeDatabaseReadError({ databasePath, cause })),
            ),
          );

        const hasWal = yield* copyOptionalSidecar("-wal");
        const hasShm = yield* copyOptionalSidecar("-shm");

        const database = yield* Effect.acquireRelease(
          Effect.try({
            try: () => openTempCopy(tempDbPath, hasWal && !hasShm),
            catch: (cause) => classifySqliteError(databasePath, cause),
          }),
          (db) =>
            Effect.sync(() => {
              try {
                db.close();
              } catch {
                // Best-effort close of temp copy.
              }
            }),
        );

        const schema = yield* Effect.try({
          try: () => validateStateV2Schema(database),
          catch: (cause) => classifySqliteError(databasePath, cause),
        });
        if (schema._tag === "UnsupportedSchema") {
          return yield* new T3CodeUnsupportedSchemaError({
            databasePath,
            reason: schema.reason,
          });
        }

        return yield* use(database, schema.hasArchivedAt);
      }),
    );
  });

  // Retry the whole copy+read once to recover from a concurrent SQLite checkpoint/write race.
  return attempt.pipe(
    Effect.catchIf(
      (firstError) =>
        firstError._tag !== "T3CodeUnsupportedSchemaError" ||
        firstError.reason.startsWith("file is not a valid"),
      () => attempt,
    ),
  );
}

/**
 * Reads per-workspace thread counts and latest activity timestamps using a single header-level
 * SQL query (no per-thread message loading or JSON parsing of message bodies).
 */
export const readT3CodeDatabaseProjects = Effect.fn(
  "T3CodeDatabaseReader.readT3CodeDatabaseProjects",
)(function* (databasePath: string, options?: { readonly cache?: T3CodeDatabaseCache }) {
  const fileSystem = yield* FileSystem.FileSystem;
  const nowMs = yield* Clock.currentTimeMillis;
  const identityKey =
    options?.cache === undefined ? null : yield* readDatabaseIdentityKey(fileSystem, databasePath);
  const cacheKey = identityKey === null ? null : `projects\0${identityKey}`;
  const cached = getCacheEntry<ReadonlyArray<T3CodeDatabaseProjectSummary>>(
    options?.cache,
    cacheKey,
    nowMs,
    databasePath,
  );
  if (cached !== null) {
    return yield* cached;
  }

  const nowIso = DateTime.formatIso(yield* DateTime.now);
  return yield* withTempDatabaseCopy(databasePath, (database, hasArchivedAt) =>
    Effect.try({
      try: () => {
        const rows = database
          .prepare(
            `SELECT
               p.workspace_root AS workspace_root,
               COUNT(*) AS thread_count,
               MAX(t.updated_at) AS last_active_at
             FROM orchestration_v2_projection_threads AS t
             INNER JOIN projection_projects AS p
               ON p.project_id = t.project_id
              AND p.deleted_at IS NULL
             WHERE ${eligibleThreadPredicate("t", hasArchivedAt)}
               AND EXISTS (
                 SELECT 1
                 FROM orchestration_v2_projection_messages AS m
                 WHERE m.thread_id = t.thread_id
                   AND ${VALID_MESSAGE_PREDICATE}
               )
             GROUP BY p.workspace_root`,
          )
          .all() as ReadonlyArray<SqlRow>;
        const summaries: Array<T3CodeDatabaseProjectSummary> = [];
        for (const row of rows) {
          const workspaceRoot = trimmedString(row.workspace_root);
          const threadCount = Number(row.thread_count ?? 0);
          if (workspaceRoot === null || threadCount <= 0) continue;
          const lastActiveRaw = trimmedString(row.last_active_at);
          summaries.push({
            workspaceRoot,
            threadCount,
            lastActiveAt:
              lastActiveRaw === null ? null : normalizeIsoTimestamp(lastActiveRaw, nowIso),
          });
        }
        return summaries as ReadonlyArray<T3CodeDatabaseProjectSummary>;
      },
      catch: (cause) => classifySqliteError(databasePath, cause),
    }),
  ).pipe(
    Effect.tap((summaries) =>
      Effect.sync(() => {
        setCacheEntry(options?.cache, cacheKey, nowMs, { _tag: "Ok", value: summaries });
      }),
    ),
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (error._tag === "T3CodeUnsupportedSchemaError") {
          setCacheEntry(options?.cache, cacheKey, nowMs, {
            _tag: "UnsupportedSchema",
            reason: error.reason,
          });
        }
      }),
    ),
  );
});

export interface ReadT3CodeThreadsOptions {
  readonly cache?: T3CodeDatabaseCache;
  readonly cacheScopeKey?: string;
  readonly matchWorkspaceRoot?: (workspaceRoot: string) => Effect.Effect<boolean>;
  readonly threadIds?: ReadonlyArray<string>;
  readonly includeMessages?: boolean;
  readonly limit?: number;
}

/**
 * Reads threads from a read-only temp copy of `databasePath`, filtering by project in SQL
 * before applying LIMIT and before loading messages, and yielding between slices.
 */
export const readT3CodeDatabaseThreads = Effect.fn(
  "T3CodeDatabaseReader.readT3CodeDatabaseThreads",
)(function* (databasePath: string, options?: ReadT3CodeThreadsOptions) {
  const fileSystem = yield* FileSystem.FileSystem;
  const includeMessages = options?.includeMessages ?? true;
  const limit = Math.max(1, options?.limit ?? MAX_T3_THREADS_PER_DATABASE);
  const requestedThreadIds =
    options?.threadIds === undefined ? null : Array.from(new Set(options.threadIds));
  if (requestedThreadIds !== null && requestedThreadIds.length === 0) {
    return { threads: [], totalCount: 0, truncated: false } satisfies T3CodeDatabaseThreadsResult;
  }

  const nowMs = yield* Clock.currentTimeMillis;
  const identityKey =
    options?.cache === undefined ? null : yield* readDatabaseIdentityKey(fileSystem, databasePath);
  const threadIdsKey =
    requestedThreadIds === null ? "*" : requestedThreadIds.toSorted().join("\u001f");
  const cacheKey =
    identityKey === null
      ? null
      : `threads\0${includeMessages ? "full" : "headers"}\0${options?.cacheScopeKey ?? "*"}\0${limit}\0${threadIdsKey}\0${identityKey}`;
  const cached = getCacheEntry<T3CodeDatabaseThreadsResult>(
    options?.cache,
    cacheKey,
    nowMs,
    databasePath,
  );
  if (cached !== null) {
    return yield* cached;
  }

  const nowIso = DateTime.formatIso(yield* DateTime.now);
  return yield* withTempDatabaseCopy(databasePath, (database, hasArchivedAt) =>
    Effect.gen(function* () {
      const projectRows = yield* Effect.try({
        try: () =>
          database
            .prepare(
              `SELECT project_id, workspace_root
               FROM projection_projects
               WHERE deleted_at IS NULL`,
            )
            .all() as ReadonlyArray<SqlRow>,
        catch: (cause) => classifySqliteError(databasePath, cause),
      });

      const workspaceRootByProjectId = new Map<string, string>();
      for (const row of projectRows) {
        const projectId = trimmedString(row.project_id);
        const workspaceRoot = trimmedString(row.workspace_root);
        if (projectId === null || workspaceRoot === null) continue;
        if (options?.matchWorkspaceRoot !== undefined) {
          const matches = yield* options.matchWorkspaceRoot(workspaceRoot);
          if (!matches) continue;
        }
        workspaceRootByProjectId.set(projectId, workspaceRoot);
      }
      if (workspaceRootByProjectId.size === 0) {
        return {
          threads: [],
          totalCount: 0,
          truncated: false,
        } satisfies T3CodeDatabaseThreadsResult;
      }

      const matchedProjectIds = Array.from(workspaceRootByProjectId.keys());
      const projectPlaceholders = matchedProjectIds.map(() => "?").join(", ");
      const threadFilterSql =
        requestedThreadIds === null
          ? ""
          : `AND t.thread_id IN (${requestedThreadIds.map(() => "?").join(", ")})`;
      const filterParams: Array<string> = [...matchedProjectIds, ...(requestedThreadIds ?? [])];

      const whereSql = `
        t.project_id IN (${projectPlaceholders})
        ${threadFilterSql}
        AND ${eligibleThreadPredicate("t", hasArchivedAt)}
        AND EXISTS (
          SELECT 1
          FROM orchestration_v2_projection_messages AS m
          WHERE m.thread_id = t.thread_id
            AND ${VALID_MESSAGE_PREDICATE}
        )
      `;

      const totalRow = yield* Effect.try({
        try: () =>
          database
            .prepare(
              `SELECT COUNT(*) AS total
               FROM orchestration_v2_projection_threads AS t
               WHERE ${whereSql}`,
            )
            .get(...filterParams) as SqlRow | undefined,
        catch: (cause) => classifySqliteError(databasePath, cause),
      });
      const totalCount = Number(totalRow?.total ?? 0);
      if (totalCount === 0) {
        return {
          threads: [],
          totalCount: 0,
          truncated: false,
        } satisfies T3CodeDatabaseThreadsResult;
      }

      const threadRows = yield* Effect.try({
        try: () =>
          database
            .prepare(
              `SELECT t.thread_id, t.project_id, t.title, t.created_at, t.updated_at, t.payload_json
               FROM orchestration_v2_projection_threads AS t
               WHERE ${whereSql}
               ORDER BY t.updated_at DESC, t.thread_id ASC
               LIMIT ?`,
            )
            .all(...filterParams, limit) as ReadonlyArray<SqlRow>,
        catch: (cause) => classifySqliteError(databasePath, cause),
      });

      yield* Effect.yieldNow;

      const threads: Array<T3CodeDatabaseThread> = [];
      if (!includeMessages) {
        for (let offset = 0; offset < threadRows.length; offset += HEADER_COUNT_SLICE_SIZE) {
          const slice = threadRows.slice(offset, offset + HEADER_COUNT_SLICE_SIZE);
          const sliceIds = slice.flatMap((row) => {
            const id = trimmedString(row.thread_id);
            return id === null ? [] : [id];
          });
          if (sliceIds.length === 0) continue;
          const countsByThreadId = yield* Effect.try({
            try: () => {
              const placeholders = sliceIds.map(() => "?").join(", ");
              const countRows = database
                .prepare(
                  `SELECT m.thread_id, COUNT(*) AS cnt
                   FROM orchestration_v2_projection_messages AS m
                   WHERE m.thread_id IN (${placeholders})
                     AND ${VALID_MESSAGE_PREDICATE}
                   GROUP BY m.thread_id`,
                )
                .all(...sliceIds) as ReadonlyArray<SqlRow>;
              const map = new Map<string, number>();
              for (const countRow of countRows) {
                const id = trimmedString(countRow.thread_id);
                if (id !== null) map.set(id, Number(countRow.cnt ?? 0));
              }
              return map;
            },
            catch: (cause) => classifySqliteError(databasePath, cause),
          });

          for (const row of slice) {
            const threadId = trimmedString(row.thread_id);
            const projectId = trimmedString(row.project_id);
            if (threadId === null || projectId === null) continue;
            const workspaceRoot = workspaceRootByProjectId.get(projectId);
            if (workspaceRoot === undefined) continue;
            const messageCount = countsByThreadId.get(threadId) ?? 0;
            if (messageCount === 0) continue;
            const header = parseThreadHeader(row, workspaceRoot, nowIso);
            threads.push({
              ...header,
              messages: [],
              messageCount,
              omittedMessageCount: Math.max(0, messageCount - MAX_T3_MESSAGES_PER_THREAD),
            });
          }

          if (offset + HEADER_COUNT_SLICE_SIZE < threadRows.length) {
            yield* Effect.yieldNow;
          }
        }
      } else {
        const messageStatement = database.prepare(
          `SELECT role, created_at, payload_json
           FROM orchestration_v2_projection_messages
           WHERE thread_id = ?
           ORDER BY created_at ASC, message_id ASC`,
        );

        for (let offset = 0; offset < threadRows.length; offset += MESSAGE_LOAD_SLICE_SIZE) {
          const slice = threadRows.slice(offset, offset + MESSAGE_LOAD_SLICE_SIZE);
          const sliceThreads = yield* Effect.try({
            try: () => {
              const batch: Array<T3CodeDatabaseThread> = [];
              for (const row of slice) {
                const threadId = trimmedString(row.thread_id);
                const projectId = trimmedString(row.project_id);
                if (threadId === null || projectId === null) continue;
                const workspaceRoot = workspaceRootByProjectId.get(projectId);
                if (workspaceRoot === undefined) continue;

                const header = parseThreadHeader(row, workspaceRoot, nowIso);
                const rawMessages = messageStatement.all(threadId) as ReadonlyArray<SqlRow>;
                const allMessages: Array<T3CodeDatabaseMessage> = [];
                for (const messageRow of rawMessages) {
                  const role = trimmedString(messageRow.role)?.toLowerCase();
                  if (role !== "user" && role !== "assistant") continue;
                  const messagePayload = parseJsonObject(messageRow.payload_json);
                  const text = trimmedString(messagePayload?.text);
                  if (text === null) continue;
                  allMessages.push({
                    role,
                    text,
                    createdAt: normalizeIsoTimestamp(messageRow.created_at, header.createdAt),
                  });
                }
                if (allMessages.length === 0) continue;

                let retainedMessages: ReadonlyArray<T3CodeDatabaseMessage> = allMessages;
                let omittedMessageCount = 0;
                if (allMessages.length > MAX_T3_MESSAGES_PER_THREAD) {
                  const firstUser = allMessages.find((message) => message.role === "user");
                  const tail = allMessages.slice(-MAX_T3_MESSAGES_PER_THREAD);
                  retainedMessages =
                    firstUser === undefined || tail.includes(firstUser)
                      ? tail
                      : [firstUser, ...allMessages.slice(-(MAX_T3_MESSAGES_PER_THREAD - 1))];
                  omittedMessageCount = allMessages.length - retainedMessages.length;
                }

                batch.push({
                  ...header,
                  messages: retainedMessages,
                  messageCount: allMessages.length,
                  omittedMessageCount,
                });
              }
              return batch;
            },
            catch: (cause) => classifySqliteError(databasePath, cause),
          });
          threads.push(...sliceThreads);

          if (offset + MESSAGE_LOAD_SLICE_SIZE < threadRows.length) {
            yield* Effect.yieldNow;
          }
        }
      }

      const limitDropped = Math.max(0, totalCount - threadRows.length);
      return {
        threads,
        totalCount: threads.length + limitDropped,
        truncated: limitDropped > 0,
      } satisfies T3CodeDatabaseThreadsResult;
    }),
  ).pipe(
    Effect.tap((result) =>
      Effect.sync(() => {
        setCacheEntry(options?.cache, cacheKey, nowMs, { _tag: "Ok", value: result });
      }),
    ),
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (error._tag === "T3CodeUnsupportedSchemaError") {
          setCacheEntry(options?.cache, cacheKey, nowMs, {
            _tag: "UnsupportedSchema",
            reason: error.reason,
          });
        }
      }),
    ),
  );
});

/**
 * Copies `databasePath` (plus `-wal`/`-shm` when present) into a scoped temporary directory
 * and reads the copy in read-only mode so the original database files are never opened or touched.
 */
export const readT3CodeDatabase = Effect.fn("T3CodeDatabaseReader.readT3CodeDatabase")(function* (
  databasePath: string,
  options?: ReadT3CodeThreadsOptions,
) {
  const result = yield* readT3CodeDatabaseThreads(databasePath, {
    ...options,
    includeMessages: options?.includeMessages ?? true,
  });
  return result.threads;
});
