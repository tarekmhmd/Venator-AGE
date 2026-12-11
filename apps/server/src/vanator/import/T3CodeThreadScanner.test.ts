// @effect-diagnostics nodeBuiltinImport:off -- fixtures build temporary SQLite databases with node:sqlite, so setup is synchronous.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { describe, expect, it } from "vite-plus/test";

import {
  defaultT3CodeStateDatabasePath,
  readT3CodeThreadTranscript,
  readT3CodeThreadTranscriptResult,
  scanT3CodeThreads,
} from "./T3CodeThreadScanner.ts";

interface Fixture {
  readonly directory: string;
  readonly dbPath: string;
}

function createFixture(): Fixture {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vanator-t3-import-"));
  const dbPath = NodePath.join(directory, "state.sqlite");
  const database = new NodeSqlite.DatabaseSync(dbPath);
  database.exec(`
    CREATE TABLE orchestration_v2_projection_threads (
      thread_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      default_provider TEXT NOT NULL,
      runtime_mode TEXT NOT NULL,
      interaction_mode TEXT NOT NULL,
      active_provider_thread_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT,
      deleted_at TEXT,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE orchestration_v2_projection_messages (
      message_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      run_id TEXT,
      node_id TEXT,
      role TEXT NOT NULL,
      streaming INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
  `);

  const insertThread = database.prepare(`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      created_at, updated_at, deleted_at, payload_json
    ) VALUES (?, ?, ?, 'codex', 'full-access', 'default', ?, ?, ?, ?)
  `);
  insertThread.run(
    "thread-older",
    "project-1",
    "Older conversation",
    "2026-01-01T09:00:00.000Z",
    "2026-01-01T09:30:00.000Z",
    null,
    JSON.stringify({
      modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    }),
  );
  insertThread.run(
    "thread-newer",
    "project-1",
    "Newer conversation",
    "2026-01-02T09:00:00.000Z",
    "2026-01-02T10:00:00.000Z",
    null,
    JSON.stringify({
      modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
    }),
  );
  insertThread.run(
    "thread-deleted",
    "project-1",
    "Deleted conversation",
    "2026-01-03T09:00:00.000Z",
    "2026-01-03T10:00:00.000Z",
    "2026-01-03T11:00:00.000Z",
    "{}",
  );

  const insertMessage = database.prepare(`
    INSERT INTO orchestration_v2_projection_messages (
      message_id, thread_id, role, streaming, created_at, updated_at, payload_json
    ) VALUES (?, ?, ?, 0, ?, ?, ?)
  `);
  const message = (id: string, threadId: string, role: string, text: string, createdAt: string) => {
    insertMessage.run(
      id,
      threadId,
      role,
      createdAt,
      createdAt,
      JSON.stringify({ id, threadId, role, text, createdAt }),
    );
  };
  message("m-1", "thread-newer", "user", "Build the import dialog", "2026-01-02T09:00:00.000Z");
  message("m-2", "thread-newer", "assistant", "Sure, starting now.", "2026-01-02T09:01:00.000Z");
  message("m-3", "thread-newer", "user", "Keep the original untouched", "2026-01-02T09:02:00.000Z");
  message("m-4", "thread-newer", "assistant", "Understood.", "2026-01-02T09:03:00.000Z");
  message("old-1", "thread-older", "user", "An older question", "2026-01-01T09:00:00.000Z");
  message("old-2", "thread-older", "assistant", "An older answer", "2026-01-01T09:01:00.000Z");
  message("deleted-1", "thread-deleted", "user", "Should not appear", "2026-01-03T09:00:00.000Z");

  database.close();
  return { directory, dbPath };
}

function sha256(filePath: string): string {
  return NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(filePath)).digest("hex");
}

function withFixture(run: (fixture: Fixture) => void): void {
  const fixture = createFixture();
  try {
    run(fixture);
  } finally {
    NodeFS.rmSync(fixture.directory, { recursive: true, force: true });
  }
}

describe("T3CodeThreadScanner", () => {
  it("scans thread summaries in read-only mode", () =>
    withFixture(({ dbPath }) => {
      const hashBefore = sha256(dbPath);

      const threads = scanT3CodeThreads({ dbPath });

      expect(threads.map((thread) => thread.threadId)).toEqual(["thread-newer", "thread-older"]);
      expect(threads[0]).toEqual({
        threadId: "thread-newer",
        projectId: "project-1",
        title: "Newer conversation",
        updatedAt: "2026-01-02T10:00:00.000Z",
        model: "claude-opus-5-5",
        messageCount: 4,
        preview: "Build the import dialog",
      });
      expect(threads[1]?.preview).toBe("An older question");
      expect(threads[1]?.model).toBe("gpt-5.4");

      expect(sha256(dbPath)).toBe(hashBefore);
    }));

  it("reads a transcript in chronological order and never mutates the database", () =>
    withFixture(({ dbPath }) => {
      const hashBefore = sha256(dbPath);
      const sidecarsBefore = NodeFS.readdirSync(NodePath.dirname(dbPath)).toSorted();

      const messages = readT3CodeThreadTranscript({ dbPath }, "thread-newer");
      const result = readT3CodeThreadTranscriptResult({ dbPath }, "thread-newer");

      expect(messages).toEqual([
        {
          role: "user",
          text: "Build the import dialog",
          createdAt: "2026-01-02T09:00:00.000Z",
        },
        {
          role: "assistant",
          text: "Sure, starting now.",
          createdAt: "2026-01-02T09:01:00.000Z",
        },
        {
          role: "user",
          text: "Keep the original untouched",
          createdAt: "2026-01-02T09:02:00.000Z",
        },
        {
          role: "assistant",
          text: "Understood.",
          createdAt: "2026-01-02T09:03:00.000Z",
        },
      ]);
      expect(result).toEqual({ threadId: "thread-newer", messages });
      expect(readT3CodeThreadTranscript({ dbPath }, "missing-thread")).toEqual([]);

      expect(sha256(dbPath)).toBe(hashBefore);
      expect(NodeFS.readdirSync(NodePath.dirname(dbPath)).toSorted()).toEqual(sidecarsBefore);
      for (const suffix of ["-wal", "-shm", "-journal"]) {
        expect(NodeFS.existsSync(`${dbPath}${suffix}`)).toBe(false);
      }
    }));

  it("returns an empty list when the database is missing or unreadable", () => {
    const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vanator-t3-missing-"));
    try {
      const missing = NodePath.join(directory, "does-not-exist.sqlite");
      expect(scanT3CodeThreads({ dbPath: missing })).toEqual([]);
      expect(readT3CodeThreadTranscript({ dbPath: missing }, "thread-newer")).toEqual([]);
      expect(scanT3CodeThreads({ homeDir: directory })).toEqual([]);

      const unreadable = NodePath.join(directory, "not-a-database.sqlite");
      NodeFS.writeFileSync(unreadable, "this is not sqlite");
      expect(scanT3CodeThreads({ dbPath: unreadable })).toEqual([]);
      expect(readT3CodeThreadTranscript({ dbPath: unreadable }, "thread-newer")).toEqual([]);
    } finally {
      NodeFS.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("resolves the default external state database without touching T3 Code", () => {
    const homeDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "vanator-t3-home-"));
    try {
      expect(defaultT3CodeStateDatabasePath(homeDir)).toBe(
        NodePath.join(homeDir, ".t3", "userdata", "state.sqlite"),
      );
      expect(scanT3CodeThreads({ homeDir })).toEqual([]);
    } finally {
      NodeFS.rmSync(homeDir, { recursive: true, force: true });
    }
  });
});
