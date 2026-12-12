// @effect-diagnostics nodeBuiltinImport:off -- tests construct fixture SQLite databases with node:sqlite and compare raw file bytes/mtime.
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqlite from "node:sqlite";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import * as T3CodeDatabaseReader from "./T3CodeDatabaseReader.ts";

function createStateV2Fixture(
  dbPath: string,
  options: {
    readonly workspaceRoot: string;
    readonly otherWorkspaceRoot?: string;
    readonly messageCount?: number;
    readonly walMode?: boolean;
    readonly extraThreads?: ReadonlyArray<{
      readonly threadId: string;
      readonly projectId?: string;
      readonly title: string;
      readonly updatedAt: string;
      readonly archivedAt?: string | null;
      readonly deletedAt?: string | null;
      readonly payload?: Record<string, unknown>;
      readonly messageText?: string;
    }>;
  },
) {
  const database = new NodeSqlite.DatabaseSync(dbPath);
  try {
    if (options.walMode) {
      database.exec("PRAGMA journal_mode = WAL");
    }
    database.exec(`
      CREATE TABLE projection_projects (
        project_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        workspace_root TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE TABLE orchestration_v2_projection_threads (
        thread_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT,
        deleted_at TEXT,
        payload_json TEXT NOT NULL
      );
      CREATE TABLE orchestration_v2_projection_messages (
        message_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
    `);

    const insertProject = database.prepare(
      `INSERT INTO projection_projects (project_id, title, workspace_root, deleted_at)
       VALUES (?, ?, ?, NULL)`,
    );
    insertProject.run("proj-1", "Fixture Repo", options.workspaceRoot);
    if (options.otherWorkspaceRoot !== undefined) {
      insertProject.run("proj-2", "Other Repo", options.otherWorkspaceRoot);
    }

    const insertThread = database.prepare(
      `INSERT INTO orchestration_v2_projection_threads
       (thread_id, project_id, title, created_at, updated_at, archived_at, deleted_at, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insertThread.run(
      "thread-1",
      "proj-1",
      "Investigate import flow",
      "2026-08-01T10:00:00.000Z",
      "2026-08-02T12:00:00.000Z",
      null,
      null,
      JSON.stringify({
        modelSelection: { instanceId: "codex", model: "gpt-5.4" },
        worktreePath: null,
        branch: null,
      }),
    );

    // Deleted thread should be ignored.
    insertThread.run(
      "thread-deleted",
      "proj-1",
      "Deleted thread",
      "2026-08-01T10:00:00.000Z",
      "2026-08-02T12:00:00.000Z",
      null,
      "2026-08-03T00:00:00.000Z",
      JSON.stringify({}),
    );

    const insertMessage = database.prepare(
      `INSERT INTO orchestration_v2_projection_messages
       (message_id, thread_id, role, created_at, payload_json)
       VALUES (?, ?, ?, ?, ?)`,
    );
    const totalMessages = options.messageCount ?? 2;
    for (let index = 0; index < totalMessages; index += 1) {
      const role = index % 2 === 0 ? "user" : "assistant";
      const minute = String(index % 60).padStart(2, "0");
      const hour = String(10 + Math.floor(index / 60)).padStart(2, "0");
      insertMessage.run(
        `msg-${String(index).padStart(4, "0")}`,
        "thread-1",
        role,
        `2026-08-01T${hour}:${minute}:00.000Z`,
        JSON.stringify({ text: `${role} message ${index}` }),
      );
    }

    for (const [index, extra] of (options.extraThreads ?? []).entries()) {
      insertThread.run(
        extra.threadId,
        extra.projectId ?? "proj-1",
        extra.title,
        "2026-08-01T10:00:00.000Z",
        extra.updatedAt,
        extra.archivedAt ?? null,
        extra.deletedAt ?? null,
        JSON.stringify(extra.payload ?? {}),
      );
      if (extra.messageText !== undefined) {
        insertMessage.run(
          `extra-msg-${index}`,
          extra.threadId,
          "user",
          extra.updatedAt,
          JSON.stringify({ text: extra.messageText }),
        );
      }
    }
  } finally {
    database.close();
  }
}

it.layer(NodeServices.layer)("T3CodeDatabaseReader", (it) => {
  it.effect(
    "reads a fixture statev2.sqlite via a temp copy without modifying source bytes or mtime",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3code-reader-test-" });
        const dbPath = path.join(tempDir, "statev2.sqlite");
        const workspaceRoot = path.join(tempDir, "repo");
        yield* fs.makeDirectory(workspaceRoot, { recursive: true });

        createStateV2Fixture(dbPath, { workspaceRoot, messageCount: 205, walMode: true });

        const beforeEntries = (yield* fs.readDirectory(tempDir)).toSorted();
        const beforeBytes = yield* fs.readFile(dbPath);
        const beforeMtime = Option.getOrUndefined((yield* fs.stat(dbPath)).mtime)?.getTime();

        const threads = yield* T3CodeDatabaseReader.readT3CodeDatabase(dbPath);

        const afterEntries = (yield* fs.readDirectory(tempDir)).toSorted();
        const afterBytes = yield* fs.readFile(dbPath);
        const afterMtime = Option.getOrUndefined((yield* fs.stat(dbPath)).mtime)?.getTime();

        expect(afterEntries).toEqual(beforeEntries);
        expect(Buffer.compare(Buffer.from(afterBytes), Buffer.from(beforeBytes))).toBe(0);
        expect(afterMtime).toBe(beforeMtime);

        expect(threads).toHaveLength(1);
        expect(threads[0]).toMatchObject({
          threadId: "thread-1",
          workspaceRoot,
          title: "Investigate import flow",
          model: "gpt-5.4",
          originalProviderInstanceId: "codex",
          messageCount: 205,
          omittedMessageCount: 5,
        });
        expect(threads[0]?.messages).toHaveLength(200);
        expect(threads[0]?.messages[0]?.text).toBe("user message 0");
        expect(threads[0]?.messages.at(-1)?.text).toBe("user message 204");
      }),
  );

  it.effect("caches unchanged DB reads so a second scan or list does not re-copy", () =>
    Effect.gen(function* () {
      const realFs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* realFs.makeTempDirectoryScoped({ prefix: "t3code-cache-test-" });
      const dbPath = path.join(tempDir, "statev2.sqlite");
      const workspaceRoot = path.join(tempDir, "repo");
      yield* realFs.makeDirectory(workspaceRoot, { recursive: true });

      createStateV2Fixture(dbPath, { workspaceRoot, messageCount: 4 });

      let dbCopyCalls = 0;
      const countingFs = FileSystem.FileSystem.of({
        ...realFs,
        copyFile: (fromPath, toPath) => {
          if (fromPath === dbPath) dbCopyCalls += 1;
          return realFs.copyFile(fromPath, toPath);
        },
      });

      const cache = T3CodeDatabaseReader.createT3CodeDatabaseCache();
      const firstProjects = yield* T3CodeDatabaseReader.readT3CodeDatabaseProjects(dbPath, {
        cache,
      }).pipe(Effect.provideService(FileSystem.FileSystem, countingFs));
      const secondProjects = yield* T3CodeDatabaseReader.readT3CodeDatabaseProjects(dbPath, {
        cache,
      }).pipe(Effect.provideService(FileSystem.FileSystem, countingFs));

      expect(firstProjects).toHaveLength(1);
      expect(secondProjects).toEqual(firstProjects);
      expect(dbCopyCalls).toBe(1);

      const firstHeaders = yield* T3CodeDatabaseReader.readT3CodeDatabaseThreads(dbPath, {
        cache,
        cacheScopeKey: workspaceRoot,
        includeMessages: false,
      }).pipe(Effect.provideService(FileSystem.FileSystem, countingFs));
      const secondHeaders = yield* T3CodeDatabaseReader.readT3CodeDatabaseThreads(dbPath, {
        cache,
        cacheScopeKey: workspaceRoot,
        includeMessages: false,
      }).pipe(Effect.provideService(FileSystem.FileSystem, countingFs));

      expect(firstHeaders.threads).toHaveLength(1);
      expect(firstHeaders.threads[0]?.messages).toEqual([]);
      expect(firstHeaders.threads[0]?.messageCount).toBe(4);
      expect(secondHeaders).toEqual(firstHeaders);
      expect(dbCopyCalls).toBe(2);
    }),
  );

  it.effect(
    "filters by project in SQL before LIMIT and excludes archived threads, forks, and side chats",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3code-filter-test-" });
        const dbPath = path.join(tempDir, "statev2.sqlite");
        const repoA = path.join(tempDir, "repo-a");
        const repoB = path.join(tempDir, "repo-b");
        yield* fs.makeDirectory(repoA, { recursive: true });
        yield* fs.makeDirectory(repoB, { recursive: true });

        createStateV2Fixture(dbPath, {
          workspaceRoot: repoA,
          otherWorkspaceRoot: repoB,
          messageCount: 2,
          extraThreads: [
            {
              threadId: "thread-a-2",
              projectId: "proj-1",
              title: "Repo A second",
              updatedAt: "2026-08-05T12:00:00.000Z",
              messageText: "second A",
            },
            {
              threadId: "thread-a-3",
              projectId: "proj-1",
              title: "Repo A third",
              updatedAt: "2026-08-06T12:00:00.000Z",
              messageText: "third A",
            },
            {
              threadId: "thread-archived",
              projectId: "proj-1",
              title: "Archived thread",
              updatedAt: "2026-08-09T12:00:00.000Z",
              archivedAt: "2026-08-10T00:00:00.000Z",
              messageText: "archived",
            },
            {
              threadId: "thread-fork",
              projectId: "proj-1",
              title: "Forked thread",
              updatedAt: "2026-08-09T12:00:00.000Z",
              payload: {
                lineage: {
                  parentThreadId: "thread-1",
                  relationshipToParent: "fork",
                  rootThreadId: "thread-1",
                },
              },
              messageText: "forked",
            },
            {
              threadId: "thread-sidechat",
              projectId: "proj-1",
              title: "Side chat",
              updatedAt: "2026-08-09T12:00:00.000Z",
              payload: {
                lineage: {
                  parentThreadId: null,
                  relationshipToParent: null,
                  rootThreadId: "thread-sidechat",
                  sideChat: true,
                },
              },
              messageText: "side chat",
            },
            {
              threadId: "thread-b-1",
              projectId: "proj-2",
              title: "Repo B older thread",
              updatedAt: "2026-08-01T01:00:00.000Z",
              messageText: "hello B",
            },
          ],
        });

        // Repo B's thread is older than Repo A's 3 threads, yet limit: 1 still finds it
        // because project filtering happens in SQL before LIMIT.
        const repoBResult = yield* T3CodeDatabaseReader.readT3CodeDatabaseThreads(dbPath, {
          matchWorkspaceRoot: (root) => Effect.succeed(root === repoB),
          includeMessages: false,
          limit: 1,
        });
        expect(repoBResult.totalCount).toBe(1);
        expect(repoBResult.truncated).toBe(false);
        expect(repoBResult.threads.map((t) => t.threadId)).toEqual(["thread-b-1"]);

        // Repo A has 3 eligible threads (archived/fork/sideChat excluded); limit: 2 truncates cleanly.
        const repoAResult = yield* T3CodeDatabaseReader.readT3CodeDatabaseThreads(dbPath, {
          matchWorkspaceRoot: (root) => Effect.succeed(root === repoA),
          includeMessages: false,
          limit: 2,
        });
        expect(repoAResult.totalCount).toBe(3);
        expect(repoAResult.truncated).toBe(true);
        expect(repoAResult.threads.map((t) => t.threadId)).toEqual(["thread-a-3", "thread-a-2"]);

        const projectSummaries = yield* T3CodeDatabaseReader.readT3CodeDatabaseProjects(dbPath);
        const byRoot = new Map(projectSummaries.map((p) => [p.workspaceRoot, p.threadCount]));
        expect(byRoot.get(repoA)).toBe(3);
        expect(byRoot.get(repoB)).toBe(1);
      }),
  );

  it.effect("tolerates ENOENT on sidecars and retries the copy once on transient failure", () =>
    Effect.gen(function* () {
      const realFs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* realFs.makeTempDirectoryScoped({ prefix: "t3code-retry-test-" });
      const dbPath = path.join(tempDir, "statev2.sqlite");
      const workspaceRoot = path.join(tempDir, "repo");
      yield* realFs.makeDirectory(workspaceRoot, { recursive: true });

      createStateV2Fixture(dbPath, { workspaceRoot, messageCount: 2 });

      let dbAttempts = 0;
      const flakyFs = FileSystem.FileSystem.of({
        ...realFs,
        copyFile: (fromPath, toPath) => {
          if (fromPath === dbPath) {
            dbAttempts += 1;
            if (dbAttempts === 1) {
              return Effect.fail(
                PlatformError.systemError({
                  _tag: "Busy",
                  module: "FileSystem",
                  method: "copyFile",
                  pathOrDescriptor: fromPath,
                  description: "transient copy race",
                }),
              );
            }
          }
          return realFs.copyFile(fromPath, toPath);
        },
      });

      const threads = yield* T3CodeDatabaseReader.readT3CodeDatabase(dbPath).pipe(
        Effect.provideService(FileSystem.FileSystem, flakyFs),
      );
      expect(dbAttempts).toBe(2);
      expect(threads).toHaveLength(1);
      expect(threads[0]?.threadId).toBe("thread-1");
    }),
  );

  it.effect("reports T3CodeUnsupportedSchemaError for non-statev2 databases", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3code-schema-test-" });
      const dbPath = path.join(tempDir, "statev2.sqlite");

      const legacyDb = new NodeSqlite.DatabaseSync(dbPath);
      try {
        legacyDb.exec("CREATE TABLE legacy_threads (id TEXT PRIMARY KEY, title TEXT)");
      } finally {
        legacyDb.close();
      }

      const error = yield* Effect.flip(T3CodeDatabaseReader.readT3CodeDatabase(dbPath));
      expect(error._tag).toBe("T3CodeUnsupportedSchemaError");
      expect(error.databasePath).toBe(dbPath);
    }),
  );
});
