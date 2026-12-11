// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite has no Effect API, so this read-only scan is synchronous end to end and checks paths with the sync node:fs/node:path calls.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

/**
 * VENATOR imports history from an external T3 Code installation without owning
 * that installation. T3 Code may be closed, open, or in the middle of a write,
 * so every read here is a short-lived SQLite read-only connection. Nothing in
 * this module writes, migrates, checkpoints, or deletes the source database.
 */

export interface T3CodeThreadSummary {
  readonly threadId: string;
  readonly projectId: string | null;
  readonly title: string;
  readonly updatedAt: string;
  readonly model: string | null;
  readonly messageCount: number;
  readonly preview: string;
}

export interface T3CodeThreadMessage {
  readonly role: string;
  readonly text: string;
  readonly createdAt: string;
}

export interface T3CodeThreadTranscript {
  readonly threadId: string;
  readonly messages: ReadonlyArray<T3CodeThreadMessage>;
}

export interface ScanT3CodeThreadsOptions {
  /** Explicit database path. Defaults to `~/.t3/userdata/state.sqlite`. */
  readonly dbPath?: string | undefined;
  /** Home directory used to resolve the default path. */
  readonly homeDir?: string | undefined;
}

export interface ReadT3CodeThreadTranscriptOptions {
  readonly dbPath?: string | undefined;
  readonly homeDir?: string | undefined;
}

const DEFAULT_T3_CODE_STATE_DATABASE = "state.sqlite";
const MODERN_T3_CODE_STATE_DATABASE = "statev2.sqlite";
const PREVIEW_LENGTH = 200;

interface ThreadTable {
  readonly table: string;
  readonly threadIdColumn: string;
  readonly projectIdColumn: string | null;
  readonly titleColumn: string;
  readonly updatedAtColumn: string;
  readonly deletedAtColumn: string | null;
  readonly modelColumn: string | null;
  readonly modelSelectionColumn: string | null;
  readonly payloadColumn: string | null;
}

interface MessageTable {
  readonly table: string;
  readonly threadIdColumn: string;
  readonly roleColumn: string;
  readonly createdAtColumn: string;
  readonly orderColumn: string;
  readonly textColumn: string | null;
  readonly payloadColumn: string | null;
  readonly contentColumn: string | null;
}

type SqlRow = Readonly<Record<string, unknown>>;

/** The default external T3 Code database, as installed by older T3 Code releases. */
export function defaultT3CodeStateDatabasePath(homeDir = NodeOS.homedir()): string {
  return NodePath.join(homeDir, ".t3", "userdata", DEFAULT_T3_CODE_STATE_DATABASE);
}

/**
 * Resolves the database to read. An explicit path always wins. Otherwise prefer
 * `state.sqlite` and fall back to the newer `statev2.sqlite`, so VENATOR can
 * import from either T3 Code layout without asking the user to move a file.
 */
export function resolveT3CodeStateDatabasePath(input: ScanT3CodeThreadsOptions = {}): string {
  const dbPath = input.dbPath;
  if (dbPath !== undefined && dbPath.trim().length > 0) return NodePath.resolve(dbPath);
  const homeDir = input.homeDir?.trim() || NodeOS.homedir();
  const statePath = defaultT3CodeStateDatabasePath(homeDir);
  if (NodeFS.existsSync(statePath)) return statePath;
  const modernPath = NodePath.join(homeDir, ".t3", "userdata", MODERN_T3_CODE_STATE_DATABASE);
  return NodeFS.existsSync(modernPath) ? modernPath : statePath;
}

function openReadOnly(dbPath: string): NodeSqlite.DatabaseSync | null {
  if (!NodeFS.existsSync(dbPath)) return null;
  let database: NodeSqlite.DatabaseSync | null = null;
  try {
    database = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
    // Belt and braces: the connection cannot write even if a caller later adds one.
    database.exec("PRAGMA query_only = ON");
    database.exec("PRAGMA busy_timeout = 2000");
    return database;
  } catch {
    database?.close();
    return null;
  }
}

function closeQuietly(database: NodeSqlite.DatabaseSync | null): void {
  try {
    database?.close();
  } catch {
    // A read-only scan never has uncommitted work to lose.
  }
}

function tableNames(database: NodeSqlite.DatabaseSync): ReadonlySet<string> {
  const rows = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as ReadonlyArray<SqlRow>;
  return new Set(rows.flatMap((row) => (typeof row.name === "string" ? [row.name] : [])));
}

function tableColumns(database: NodeSqlite.DatabaseSync, table: string): ReadonlySet<string> {
  const rows = database.prepare(`PRAGMA table_info("${table}")`).all() as ReadonlyArray<SqlRow>;
  return new Set(rows.flatMap((row) => (typeof row.name === "string" ? [row.name] : [])));
}

function pickThreadTable(
  database: NodeSqlite.DatabaseSync,
  names: ReadonlySet<string>,
): ThreadTable | null {
  const threadTableCandidates: ReadonlyArray<{
    readonly table: string;
    readonly reader: (columns: ReadonlySet<string>) => ThreadTable | null;
  }> = [
    {
      table: "orchestration_v2_projection_threads",
      reader: (columns) =>
        columns.has("thread_id")
          ? {
              table: "orchestration_v2_projection_threads",
              threadIdColumn: "thread_id",
              projectIdColumn: columns.has("project_id") ? "project_id" : null,
              titleColumn: columns.has("title") ? "title" : "thread_id",
              updatedAtColumn: columns.has("updated_at") ? "updated_at" : "created_at",
              deletedAtColumn: columns.has("deleted_at") ? "deleted_at" : null,
              modelColumn: null,
              modelSelectionColumn: null,
              payloadColumn: columns.has("payload_json") ? "payload_json" : null,
            }
          : null,
    },
    {
      table: "projection_threads",
      reader: (columns) =>
        columns.has("thread_id")
          ? {
              table: "projection_threads",
              threadIdColumn: "thread_id",
              projectIdColumn: columns.has("project_id") ? "project_id" : null,
              titleColumn: columns.has("title") ? "title" : "thread_id",
              updatedAtColumn: columns.has("updated_at") ? "updated_at" : "created_at",
              deletedAtColumn: columns.has("deleted_at") ? "deleted_at" : null,
              modelColumn: columns.has("model") ? "model" : null,
              modelSelectionColumn: columns.has("model_selection_json")
                ? "model_selection_json"
                : null,
              payloadColumn: null,
            }
          : null,
    },
    {
      table: "threads",
      reader: (columns) => {
        const threadIdColumn = columns.has("thread_id")
          ? "thread_id"
          : columns.has("id")
            ? "id"
            : columns.has("session_id")
              ? "session_id"
              : null;
        if (threadIdColumn === null) return null;
        return {
          table: "threads",
          threadIdColumn,
          projectIdColumn: columns.has("project_id") ? "project_id" : null,
          titleColumn: columns.has("title") ? "title" : threadIdColumn,
          updatedAtColumn: columns.has("updated_at")
            ? "updated_at"
            : columns.has("created_at")
              ? "created_at"
              : threadIdColumn,
          deletedAtColumn: columns.has("deleted_at") ? "deleted_at" : null,
          modelColumn: columns.has("model") ? "model" : null,
          modelSelectionColumn: columns.has("model_selection_json") ? "model_selection_json" : null,
          payloadColumn: columns.has("payload_json") ? "payload_json" : null,
        };
      },
    },
  ];

  for (const candidate of threadTableCandidates) {
    if (!names.has(candidate.table)) continue;
    const table = candidate.reader(tableColumns(database, candidate.table));
    if (table === null) continue;
    const countRow = database
      .prepare(`SELECT COUNT(*) AS count FROM "${candidate.table}"`)
      .get() as SqlRow | undefined;
    if (Number(countRow?.count ?? 0) > 0) return table;
  }
  return null;
}

function pickMessageTable(
  database: NodeSqlite.DatabaseSync,
  names: ReadonlySet<string>,
): MessageTable | null {
  const candidates: ReadonlyArray<{
    readonly table: string;
    readonly reader: (columns: ReadonlySet<string>) => MessageTable | null;
  }> = [
    {
      table: "orchestration_v2_projection_messages",
      reader: (columns) =>
        columns.has("thread_id") && columns.has("role")
          ? {
              table: "orchestration_v2_projection_messages",
              threadIdColumn: "thread_id",
              roleColumn: "role",
              createdAtColumn: columns.has("created_at") ? "created_at" : "message_id",
              orderColumn: columns.has("message_id") ? "message_id" : "rowid",
              textColumn: columns.has("text") ? "text" : null,
              payloadColumn: columns.has("payload_json") ? "payload_json" : null,
              contentColumn: columns.has("content") ? "content" : null,
            }
          : null,
    },
    {
      table: "projection_thread_messages",
      reader: (columns) =>
        columns.has("thread_id") && columns.has("role")
          ? {
              table: "projection_thread_messages",
              threadIdColumn: "thread_id",
              roleColumn: "role",
              createdAtColumn: columns.has("created_at") ? "created_at" : "message_id",
              orderColumn: columns.has("message_id") ? "message_id" : "rowid",
              textColumn: columns.has("text") ? "text" : null,
              payloadColumn: columns.has("payload_json") ? "payload_json" : null,
              contentColumn: columns.has("content") ? "content" : null,
            }
          : null,
    },
    {
      table: "messages",
      reader: (columns) => {
        const threadIdColumn = columns.has("thread_id")
          ? "thread_id"
          : columns.has("session_id")
            ? "session_id"
            : null;
        if (threadIdColumn === null || !columns.has("role")) return null;
        return {
          table: "messages",
          threadIdColumn,
          roleColumn: "role",
          createdAtColumn: columns.has("created_at")
            ? "created_at"
            : columns.has("timestamp")
              ? "timestamp"
              : "rowid",
          orderColumn: columns.has("message_id")
            ? "message_id"
            : columns.has("id")
              ? "id"
              : "rowid",
          textColumn: columns.has("text") ? "text" : columns.has("message") ? "message" : null,
          payloadColumn: columns.has("payload_json") ? "payload_json" : null,
          contentColumn: columns.has("content") ? "content" : null,
        };
      },
    },
  ];

  for (const candidate of candidates) {
    if (!names.has(candidate.table)) continue;
    const table = candidate.reader(tableColumns(database, candidate.table));
    if (table === null) continue;
    const countRow = database
      .prepare(`SELECT COUNT(*) AS count FROM "${candidate.table}"`)
      .get() as SqlRow | undefined;
    if (Number(countRow?.count ?? 0) > 0) return table;
  }
  return null;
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

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function modelFromPayload(payload: Readonly<Record<string, unknown>> | null): string | null {
  if (payload === null) return null;
  const direct = stringValue(payload.model);
  if (direct !== null) return direct;
  const selection = payload.modelSelection;
  if (typeof selection === "object" && selection !== null && !Array.isArray(selection)) {
    return stringValue((selection as Readonly<Record<string, unknown>>).model);
  }
  return null;
}

function modelForThread(row: SqlRow, table: ThreadTable): string | null {
  if (table.modelColumn !== null) {
    const direct = stringValue(row[table.modelColumn]);
    if (direct !== null) return direct;
  }
  if (table.modelSelectionColumn !== null) {
    const selected = modelFromPayload(parseJsonObject(row[table.modelSelectionColumn]));
    if (selected !== null) return selected;
  }
  if (table.payloadColumn !== null) {
    return modelFromPayload(parseJsonObject(row[table.payloadColumn]));
  }
  return null;
}

function messageText(row: SqlRow, table: MessageTable): string | null {
  if (table.textColumn !== null) {
    const text = stringValue(row[table.textColumn]);
    if (text !== null) return text;
  }
  if (table.payloadColumn !== null) {
    const payload = parseJsonObject(row[table.payloadColumn]);
    const text = payload === null ? null : stringValue(payload.text);
    if (text !== null) return text;
  }
  if (table.contentColumn !== null) {
    const content = row[table.contentColumn];
    if (typeof content === "string") return stringValue(content);
    if (Array.isArray(content)) {
      const joined = content
        .flatMap((block) => {
          if (typeof block === "string") return [block];
          if (typeof block === "object" && block !== null && "text" in block) {
            const text = stringValue((block as { readonly text?: unknown }).text);
            return text === null ? [] : [text];
          }
          return [];
        })
        .join("\n")
        .trim();
      return joined.length > 0 ? joined : null;
    }
  }
  return null;
}

function previewText(text: string): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  return singleLine.length <= PREVIEW_LENGTH
    ? singleLine
    : `${singleLine.slice(0, PREVIEW_LENGTH - 1).trimEnd()}…`;
}

function scanThreads(
  database: NodeSqlite.DatabaseSync,
  limit: number,
): ReadonlyArray<T3CodeThreadSummary> {
  const names = tableNames(database);
  const threadTable = pickThreadTable(database, names);
  if (threadTable === null) return [];
  const messageTable = pickMessageTable(database, names);

  const where =
    threadTable.deletedAtColumn === null ? "" : `WHERE "${threadTable.deletedAtColumn}" IS NULL`;
  const threadRows = database
    .prepare(
      `SELECT * FROM "${threadTable.table}" ${where}
       ORDER BY "${threadTable.updatedAtColumn}" DESC
       LIMIT ?`,
    )
    .all(limit) as ReadonlyArray<SqlRow>;

  const messageCounts = new Map<string, number>();
  const previews = new Map<string, string>();
  if (messageTable !== null && threadRows.length > 0) {
    const countRows = database
      .prepare(
        `SELECT "${messageTable.threadIdColumn}" AS thread_id, COUNT(*) AS message_count
         FROM "${messageTable.table}"
         GROUP BY "${messageTable.threadIdColumn}"`,
      )
      .all() as ReadonlyArray<SqlRow>;
    for (const row of countRows) {
      const threadId = stringValue(row.thread_id);
      if (threadId !== null) messageCounts.set(threadId, Number(row.message_count ?? 0));
    }

    const previewRows = database
      .prepare(
        `SELECT * FROM "${messageTable.table}"
         WHERE lower("${messageTable.roleColumn}") = 'user'
         ORDER BY "${messageTable.createdAtColumn}" ASC, "${messageTable.orderColumn}" ASC
         LIMIT 5000`,
      )
      .all() as ReadonlyArray<SqlRow>;
    for (const row of previewRows) {
      const threadId = stringValue(row[messageTable.threadIdColumn]);
      if (threadId === null || previews.has(threadId)) continue;
      const text = messageText(row, messageTable);
      if (text !== null) previews.set(threadId, previewText(text));
    }
  }

  return threadRows.map((row) => {
    const threadId = stringValue(row[threadTable.threadIdColumn]) ?? "";
    const projectId =
      threadTable.projectIdColumn === null ? null : stringValue(row[threadTable.projectIdColumn]);
    const title =
      stringValue(row[threadTable.titleColumn]) ?? (threadId.length > 0 ? threadId : "Untitled");
    const updatedAt = stringValue(row[threadTable.updatedAtColumn]) ?? "";
    return {
      threadId,
      projectId,
      title,
      updatedAt,
      model: modelForThread(row, threadTable),
      messageCount: messageCounts.get(threadId) ?? 0,
      preview: previews.get(threadId) ?? "",
    };
  });
}

function transcriptMessages(
  database: NodeSqlite.DatabaseSync,
  threadId: string,
): ReadonlyArray<T3CodeThreadMessage> {
  const names = tableNames(database);
  const messageTable = pickMessageTable(database, names);
  if (messageTable === null) return [];

  const rows = database
    .prepare(
      `SELECT * FROM "${messageTable.table}"
       WHERE "${messageTable.threadIdColumn}" = ?
       ORDER BY "${messageTable.createdAtColumn}" ASC, "${messageTable.orderColumn}" ASC`,
    )
    .all(threadId) as ReadonlyArray<SqlRow>;

  return rows.flatMap((row) => {
    const role = stringValue(row[messageTable.roleColumn])?.toLowerCase();
    const text = messageText(row, messageTable);
    if (role === undefined || text === null) return [];
    const createdAt = stringValue(row[messageTable.createdAtColumn]) ?? "";
    return [{ role, text, createdAt }];
  });
}

/** Scans external T3 Code thread summaries without modifying the source database. */
export function scanT3CodeThreads(
  options: ScanT3CodeThreadsOptions = {},
): ReadonlyArray<T3CodeThreadSummary> {
  const dbPath = resolveT3CodeStateDatabasePath(options);
  const limit = 10_000;
  const database = openReadOnly(dbPath);
  if (database === null) return [];
  try {
    return scanThreads(database, limit);
  } catch {
    // A missing, unreadable, locked, or partially migrated database is not an error:
    // the import dialog simply has nothing to offer from T3 Code.
    return [];
  } finally {
    closeQuietly(database);
  }
}

/** Reads one external T3 Code thread's messages in chronological order. */
export function readT3CodeThreadTranscript(
  options: ReadT3CodeThreadTranscriptOptions,
  threadId: string,
): ReadonlyArray<T3CodeThreadMessage> {
  if (threadId.trim().length === 0) return [];
  const dbPath = resolveT3CodeStateDatabasePath(options);
  const database = openReadOnly(dbPath);
  if (database === null) return [];
  try {
    return transcriptMessages(database, threadId.trim());
  } catch {
    return [];
  } finally {
    closeQuietly(database);
  }
}

/** Convenience form of `readT3CodeThreadTranscript` that also returns the thread ID. */
export function readT3CodeThreadTranscriptResult(
  options: ReadT3CodeThreadTranscriptOptions,
  threadId: string,
): T3CodeThreadTranscript {
  return { threadId, messages: readT3CodeThreadTranscript(options, threadId) };
}
