import {
  DEFAULT_MODEL,
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  agentSessionKey,
  defaultInstanceIdForDriver,
  isRuntimeModeAbove,
  resolveProjectProviderInstanceEnabled,
  resolveProviderInstanceEnabled,
  AgentSessionImportProjectChangedError,
  AgentSessionImportProjectNotFoundError,
  AgentSessionImportSelectionRequiredError,
  AgentSessionScanError,
  AgentSessionSource,
  EventId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
  type AgentSessionContinueUnavailableReason,
  type AgentSessionImportInput,
  type AgentSessionImportResult,
  type AgentSessionListInput,
  type AgentSessionListResult,
  type AgentSessionSummary,
  type ModelSelection,
  type OrchestrationProjectShell,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderThread,
  type ServerSettings as ContractServerSettings,
} from "@t3tools/contracts";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ImportedHistory from "../orchestration-v2/importedHistory.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionMaintenance from "../orchestration-v2/ProjectionMaintenance.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import * as ProviderSessionRuntime from "../persistence/ProviderSessionRuntime.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentSessionScanner from "./AgentSessionScanner.ts";
import * as ProjectService from "./ProjectService.ts";

const isProjectionStoreThreadNotFoundError = Schema.is(
  ProjectionStore.ProjectionStoreThreadNotFoundError,
);

const IMPORT_EVENT_PREFIX = "agent-session-import:v2";
const CLAUDE_SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const AgentSessionCopyOrigin = Schema.Struct({
  provider: AgentSessionSource,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: Schema.String,
});

const decodeProviderInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

const decodeCopiedSessionPayload = Schema.decodeUnknownOption(
  Schema.Struct({
    cwd: Schema.optional(Schema.String),
    importMode: Schema.optional(Schema.Literal("copy")),
    copiedFrom: Schema.optional(AgentSessionCopyOrigin),
  }),
);

function continueAvailability(thread: AgentSessionScanner.AgentSessionThread): {
  readonly canContinue: boolean;
  readonly reason: AgentSessionContinueUnavailableReason | null;
} {
  if (thread.source === "t3code") {
    return { canContinue: false, reason: "unsupported_source" };
  }
  if (
    thread.source === "claudeAgent" &&
    !CLAUDE_SESSION_ID_PATTERN.test(thread.providerSessionId)
  ) {
    return { canContinue: false, reason: "invalid_session_id" };
  }
  return { canContinue: true, reason: null };
}

const BUILT_IN_DEFAULT_DRIVERS = new Set<string>(
  Object.keys(DEFAULT_MODEL_BY_PROVIDER).filter((driver) => driver !== "acpRegistry"),
);

function builtInDriverForInstanceId(
  instanceId: ProviderInstanceId,
): ProviderDriverKind | undefined {
  return BUILT_IN_DEFAULT_DRIVERS.has(instanceId) ? ProviderDriverKind.make(instanceId) : undefined;
}

function inferDriverFromModel(model: string | null): ProviderDriverKind | undefined {
  if (model === null) return undefined;
  const normalized = model.trim().toLowerCase();
  if (normalized.startsWith("claude-")) return ProviderDriverKind.make("claudeAgent");
  if (normalized.startsWith("gpt-") || /^o\d/.test(normalized)) {
    return ProviderDriverKind.make("codex");
  }
  if (normalized.startsWith("gemini-")) return ProviderDriverKind.make("antigravity");
  return undefined;
}

function resolveEnabledCopyInstance(
  settings: ContractServerSettings,
  projectId: ProjectId,
  instanceId: ProviderInstanceId,
): { readonly driver: ProviderDriverKind; readonly instanceId: ProviderInstanceId } | null {
  const configured = Object.hasOwn(settings.providerInstances, instanceId)
    ? settings.providerInstances[instanceId]
    : undefined;
  const driver = configured?.driver ?? builtInDriverForInstanceId(instanceId);
  if (driver === undefined) return null;
  if (!resolveProjectProviderInstanceEnabled(settings, projectId, instanceId)) return null;
  return { driver, instanceId };
}

function resolveCopyModelSelection(input: {
  readonly thread: AgentSessionScanner.AgentSessionThread;
  readonly project: OrchestrationProjectShell;
  readonly settings: ContractServerSettings;
}): { readonly driver: ProviderDriverKind; readonly modelSelection: ModelSelection } {
  if (input.thread.source !== "t3code") {
    const driver = ProviderDriverKind.make(input.thread.source);
    const model = input.thread.model ?? DEFAULT_MODEL_BY_PROVIDER[driver] ?? DEFAULT_MODEL;
    return {
      driver,
      modelSelection: { instanceId: input.thread.providerInstanceId, model },
    };
  }
  const originalInstanceId = Option.getOrUndefined(
    decodeProviderInstanceId(input.thread.originalProviderInstanceId),
  );
  if (originalInstanceId !== undefined) {
    const resolved = resolveEnabledCopyInstance(
      input.settings,
      input.project.id,
      originalInstanceId,
    );
    if (resolved !== null) {
      return {
        driver: resolved.driver,
        modelSelection: {
          instanceId: resolved.instanceId,
          model: input.thread.model ?? DEFAULT_MODEL_BY_PROVIDER[resolved.driver] ?? DEFAULT_MODEL,
        },
      };
    }
  }
  const inferredDriver = inferDriverFromModel(input.thread.model);
  if (inferredDriver !== undefined) {
    const inferred = resolveEnabledCopyInstance(
      input.settings,
      input.project.id,
      defaultInstanceIdForDriver(inferredDriver),
    );
    if (inferred !== null) {
      return {
        driver: inferred.driver,
        modelSelection: {
          instanceId: inferred.instanceId,
          model: input.thread.model ?? DEFAULT_MODEL_BY_PROVIDER[inferred.driver] ?? DEFAULT_MODEL,
        },
      };
    }
  }
  if (input.project.defaultModelSelection !== null) {
    const configured = Object.hasOwn(
      input.settings.providerInstances,
      input.project.defaultModelSelection.instanceId,
    )
      ? input.settings.providerInstances[input.project.defaultModelSelection.instanceId]
      : undefined;
    const driver =
      configured?.driver ??
      builtInDriverForInstanceId(input.project.defaultModelSelection.instanceId) ??
      ProviderDriverKind.make("codex");
    return { driver, modelSelection: input.project.defaultModelSelection };
  }
  for (const [instanceId, config] of Object.entries(input.settings.providerInstances)) {
    if (!resolveProviderInstanceEnabled(config)) continue;
    return {
      driver: config.driver,
      modelSelection: {
        instanceId: ProviderInstanceId.make(instanceId),
        model: DEFAULT_MODEL_BY_PROVIDER[config.driver] ?? DEFAULT_MODEL,
      },
    };
  }
  const fallbackDriver = ProviderDriverKind.make("codex");
  return {
    driver: fallbackDriver,
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: DEFAULT_MODEL_BY_PROVIDER[fallbackDriver] ?? DEFAULT_MODEL,
    },
  };
}

class AgentSessionUnresumableSessionError extends Schema.TaggedError<AgentSessionUnresumableSessionError>()(
  "AgentSessionUnresumableSessionError",
  {
    source: AgentSessionSource,
    providerSessionId: Schema.String,
  },
) {
  override get message(): string {
    return `Session '${this.providerSessionId}' from '${this.source}' cannot be resumed.`;
  }
}

class AgentSessionThreadProjectConflictError extends Schema.TaggedError<AgentSessionThreadProjectConflictError>()(
  "AgentSessionThreadProjectConflictError",
  {
    threadId: ThreadId,
    expectedProjectId: ProjectId,
    actualProjectId: ProjectId,
  },
) {
  override get message(): string {
    return `Imported thread '${this.threadId}' belongs to project '${this.actualProjectId}', not '${this.expectedProjectId}'.`;
  }
}

class AgentSessionThreadModifiedError extends Schema.TaggedError<AgentSessionThreadModifiedError>()(
  "AgentSessionThreadModifiedError",
  { threadId: ThreadId },
) {
  override get message(): string {
    return `Imported thread '${this.threadId}' already contains non-imported activity.`;
  }
}

// ACP imports read the history while holding the session-mutation lock, and an agent can
// leave session/resume or initialize unanswered. Longer than session/load's own deadline.
const NATIVE_HISTORY_READ_TIMEOUT = "2 minutes";

/**
 * Whether a thread bound to a native session still lacks its native history.
 * Once a turn has run, the native session also holds that turn's messages, so
 * its history can no longer be imported as run-less items.
 */
export function isNativeHistoryPending(input: {
  readonly historyOrigin: OrchestrationV2AppThread["historyOrigin"];
  readonly hasRun: boolean;
}): boolean {
  return input.historyOrigin !== "v1_import" && !input.hasRun;
}

function dateTime(value: string): DateTime.Utc {
  return DateTime.makeUnsafe(value);
}

const messageEvents = (input: {
  readonly threadId: ThreadId;
  readonly index: number;
  readonly message: ImportedHistory.ImportedHistoryMessage;
}) => ImportedHistory.importedMessageEvents({ prefix: IMPORT_EVENT_PREFIX, ...input });

function historyTruncatedEvent(input: {
  readonly threadId: ThreadId;
  readonly at: DateTime.Utc;
  readonly omittedMessageCount: number;
}): OrchestrationV2DomainEvent {
  const { threadId, at, omittedMessageCount } = input;
  return {
    id: EventId.make(`${IMPORT_EVENT_PREFIX}:history-truncated:${threadId}`),
    type: "turn-item.updated",
    threadId,
    occurredAt: at,
    payload: {
      id: TurnItemId.make(`${IMPORT_EVENT_PREFIX}:history-truncated:${threadId}`),
      threadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: at,
      completedAt: at,
      updatedAt: at,
      type: "system_notice",
      message: `${omittedMessageCount} earlier ${omittedMessageCount === 1 ? "message was" : "messages were"} not imported. This thread keeps the first user message and the most recent history. The original session transcript is unchanged.`,
    },
  };
}

const make = Effect.gen(function* () {
  const scanner = yield* AgentSessionScanner.AgentSessionScanner;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projects = yield* ProjectService.ProjectService;
  const eventSink = yield* EventSink.EventSinkV2;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const runtimes = yield* ProviderSessionRuntime.ProviderSessionRuntimeRepository;
  const registry = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const threadCommands = yield* ThreadCommandExecutor.ThreadCommandExecutor;
  const maintenance = yield* ProjectionMaintenance.ProjectionMaintenanceV2;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const ceiling = settingsService.managedPolicy?.limits?.maxRuntimeMode;
  const loadProject = Effect.fn("AgentSessionImporter.loadProject")(function* (
    projectId: ProjectId,
  ) {
    return yield* projects.getById(projectId).pipe(
      Effect.mapError((cause) => new AgentSessionScanError({ operation: "read-projects", cause })),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(new AgentSessionImportProjectNotFoundError({ projectId })),
          onSome: Effect.succeed,
        }),
      ),
    );
  });

  const loadCopyThreadsBySessionKey = Effect.fn("AgentSessionImporter.loadCopyThreadsBySessionKey")(
    function* (
      projectId: ProjectId,
      runtimeRows: ReadonlyArray<ProviderSessionRuntime.ProviderSessionRuntime>,
    ) {
      const bySessionKey = new Map<string, Array<ThreadId>>();
      for (const runtime of runtimeRows) {
        const decoded = decodeCopiedSessionPayload(runtime.runtimePayload);
        if (
          Option.isNone(decoded) ||
          decoded.value.importMode !== "copy" ||
          decoded.value.copiedFrom === undefined
        ) {
          continue;
        }
        const liveInProject = yield* orchestrator.getThreadRecords(runtime.threadId, []).pipe(
          Effect.map(({ thread }) => thread.projectId === projectId && thread.deletedAt === null),
          Effect.catch((cause) =>
            isProjectionStoreThreadNotFoundError(cause.cause)
              ? Effect.succeed(false)
              : Effect.fail(new AgentSessionScanError({ operation: "read-projects", cause })),
          ),
        );
        if (!liveInProject) continue;
        const key = agentSessionKey(
          decoded.value.copiedFrom.providerInstanceId,
          decoded.value.copiedFrom.providerSessionId,
        );
        const existing = bySessionKey.get(key);
        if (existing === undefined) bySessionKey.set(key, [runtime.threadId]);
        else existing.push(runtime.threadId);
      }
      return bySessionKey;
    },
  );

  const continueSession = Effect.fn("AgentSessionImporter.continueSession")(function* (input: {
    readonly projectId: ProjectId;
    readonly workspaceRoot: string;
    readonly runtimeMode: OrchestrationV2AppThread["runtimeMode"];
    readonly thread: AgentSessionScanner.AgentSessionThread;
    readonly source: AgentSessionScanner.AgentSessionProjectSession["source"];
    readonly worktree: AgentSessionScanner.AgentSessionProjectSession["worktree"];
  }) {
    const { thread, source } = input;
    const threadId = ThreadId.make(
      `import:${source.providerInstanceId}:${source.providerSessionId}`,
    );
    const availability = continueAvailability(thread);
    if (!availability.canContinue) {
      return yield* new AgentSessionUnresumableSessionError({
        source: thread.source,
        providerSessionId: thread.providerSessionId,
      });
    }
    const driver = ProviderDriverKind.make(thread.source);
    // Pi resumes by session file path; its session UUID only names the thread.
    const nativeThreadId = thread.source === "pi" ? source.filePath : thread.providerSessionId;
    const persistRuntime = runtimes.upsert(
      {
        threadId,
        providerName: driver,
        providerInstanceId: thread.providerInstanceId,
        adapterKey: driver,
        runtimeMode: input.runtimeMode,
        status: "stopped",
        lastSeenAt: thread.updatedAt,
        resumeCursor:
          thread.source === "claudeAgent"
            ? { threadId, resume: thread.providerSessionId }
            : { threadId: nativeThreadId },
        runtimePayload: { cwd: input.worktree?.path ?? input.workspaceRoot },
      },
      { onConflict: "ignore" },
    );
    const existing = yield* Effect.option(orchestrator.getThreadRecords(threadId, []));
    if (Option.isSome(existing)) {
      if (existing.value.thread.projectId !== input.projectId) {
        return yield* new AgentSessionThreadProjectConflictError({
          threadId,
          expectedProjectId: input.projectId,
          actualProjectId: existing.value.thread.projectId,
        });
      }
      if (existing.value.thread.historyOrigin !== "v1_import") {
        return yield* new AgentSessionThreadModifiedError({ threadId });
      }
    }
    if (Option.isSome(existing) && existing.value.thread.deletedAt === null) {
      // A transcript can change after the import. A thread without runs holds only
      // imported history, so it takes the changed messages; record the transcript
      // only once the thread holds exactly its messages.
      const current = yield* threadCommands.withLock(
        threadId,
        Effect.gen(function* () {
          const { messages: stored, runs } = yield* orchestrator.getThreadRecords(threadId, [
            "messages",
            "runs",
          ]);
          const changed = thread.messages.flatMap((message, index) =>
            stored[index]?.role === message.role && stored[index]?.text === message.text
              ? []
              : messageEvents({ threadId, index, message }),
          );
          if (changed.length === 0 && stored.length === thread.messages.length) return true;
          if (runs.length > 0) {
            // Turns run here shift positions against a capped transcript window, so match
            // by content: only a transcript message the thread lacks counts as skipped.
            const unmatched = new Map<string, number>();
            for (const { role, text } of stored) {
              const key = `${role}:${text}`;
              unmatched.set(key, (unmatched.get(key) ?? 0) + 1);
            }
            const holdsAll = thread.messages.every(({ role, text }) => {
              const key = `${role}:${text}`;
              const left = unmatched.get(key) ?? 0;
              unmatched.set(key, left - 1);
              return left > 0;
            });
            return holdsAll ? null : false;
          }
          if (stored.length > thread.messages.length) return false;
          const events = [
            ...(thread.omittedMessageCount > 0
              ? [
                  historyTruncatedEvent({
                    threadId,
                    at: existing.value.thread.createdAt,
                    omittedMessageCount: thread.omittedMessageCount,
                  }),
                ]
              : []),
            ...changed,
          ];
          // Import event ids name a message slot, and a slot's later revisions need their own.
          yield* eventSink.write({
            events: yield* Effect.forEach(events, (event) =>
              Effect.map(idAllocator.allocate.event({ threadId }), (id) => ({
                ...event,
                id,
              })),
            ),
          });
          return true;
        }),
      );
      if (current !== true)
        return {
          status: current === false ? ("skipped" as const) : ("unchanged" as const),
          threadId,
        };
      yield* persistRuntime;
      yield* runtimes.recordImportedTranscript({ threadId, source });
      return { status: "recovered" as const, threadId };
    }

    const model = thread.model ?? DEFAULT_MODEL_BY_PROVIDER[driver] ?? DEFAULT_MODEL;
    const providerThreadId = idAllocator.derive.providerThread({
      driver,
      providerInstanceId: thread.providerInstanceId,
      nativeThreadId,
    });
    const createdAt = dateTime(thread.createdAt);
    const updatedAt = dateTime(thread.updatedAt);
    const appThread: OrchestrationV2AppThread = {
      createdBy: "system",
      creationSource: "server",
      id: threadId,
      projectId: input.projectId,
      title: thread.title.trim() === "" ? "Untitled thread" : thread.title,
      providerInstanceId: thread.providerInstanceId,
      modelSelection: { instanceId: thread.providerInstanceId, model },
      runtimeMode: input.runtimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      branch: input.worktree?.branch ?? null,
      worktreePath: input.worktree?.path ?? null,
      linkedPullRequest: null,
      branchPullRequest: null,
      activeProviderThreadId: providerThreadId,
      historyOrigin: "v1_import",
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: threadId,
      },
      forkedFrom: null,
      createdAt,
      updatedAt,
      archivedAt: null,
      settledOverride: "settled",
      settledAt: updatedAt,
      unsettledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      pinnedAt: null,
      pinOrderKey: null,
      activeOrderKey: null,
      lastVisitedAt: null,
      deletedAt: null,
    };
    const providerThread: OrchestrationV2ProviderThread = {
      id: providerThreadId,
      driver,
      providerInstanceId: thread.providerInstanceId,
      providerSessionId: null,
      appThreadId: threadId,
      ownerNodeId: null,
      nativeThreadRef: {
        driver,
        nativeId: nativeThreadId,
        strength: "strong",
      },
      nativeConversationHeadRef: null,
      status: "idle",
      firstRunOrdinal: null,
      lastRunOrdinal: null,
      handoffIds: [],
      forkedFrom: null,
      pendingBackgroundTasks: [],
      createdAt,
      updatedAt,
    };

    const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
      {
        id: EventId.make(`${IMPORT_EVENT_PREFIX}:thread:${threadId}:created`),
        type: "thread.created",
        threadId,
        providerInstanceId: thread.providerInstanceId,
        occurredAt: createdAt,
        payload: appThread,
      },
      ...(thread.omittedMessageCount > 0
        ? [
            historyTruncatedEvent({
              threadId,
              at: createdAt,
              omittedMessageCount: thread.omittedMessageCount,
            }),
          ]
        : []),
      ...thread.messages.flatMap((message, index) => messageEvents({ threadId, index, message })),
      {
        id: EventId.make(`${IMPORT_EVENT_PREFIX}:provider-thread:${providerThreadId}`),
        type: "provider-thread.updated",
        threadId,
        driver,
        providerInstanceId: thread.providerInstanceId,
        occurredAt: updatedAt,
        payload: providerThread,
      },
    ];
    // A deleted thread comes back as its transcript alone. Finish its purge, then create
    // it again in the tombstone: clients reload a thread whose replay holds a creation.
    const committed = Option.isNone(existing)
      ? yield* eventSink.write({ unlessNativeThreadOwned: providerThread, events })
      : yield* threadCommands.withLock(
          threadId,
          Effect.gen(function* () {
            yield* maintenance.purgeDeletedThread(threadId);
            // The purge leaves a thread that a live fork still shows or that queued teardown
            // still reads; its title marks one that ran. That teardown works by thread id,
            // so it must not find the thread restored.
            const kept = yield* orchestrator.getThreadRecords(threadId, []);
            if (
              kept.thread.deletedAt === null ||
              kept.thread.title !== ProjectionMaintenance.DELETED_THREAD_TITLE
            ) {
              return null;
            }
            // The tombstone keeps the first import's creation event, and its id with it.
            return yield* eventSink.write({
              unlessNativeThreadOwned: providerThread,
              events: yield* Effect.forEach(events, (event) =>
                Effect.map(idAllocator.allocate.event({ threadId }), (id) => ({
                  ...event,
                  id,
                })),
              ),
            });
          }),
        );
    if (committed === null) return { status: "skipped" as const, threadId };
    if (committed.length === 0) return { status: "unchanged" as const, threadId };
    yield* persistRuntime;
    yield* runtimes.recordImportedTranscript({ threadId, source });
    return { status: "imported" as const, threadId };
  });

  const copySession = Effect.fn("AgentSessionImporter.copySession")(function* (input: {
    readonly project: OrchestrationProjectShell;
    readonly runtimeMode: OrchestrationV2AppThread["runtimeMode"];
    readonly settings: ContractServerSettings;
    readonly session: AgentSessionScanner.AgentSessionProjectSession;
  }) {
    const { thread, worktree } = input.session;
    const threadId = yield* idAllocator.allocate.thread({ projectId: input.project.id });
    const now = yield* DateTime.now;
    const { driver, modelSelection } = resolveCopyModelSelection({
      thread,
      project: input.project,
      settings: input.settings,
    });

    // Copy threads hold run-less v1_import history with no native provider binding, so the first
    // user turn automatically receives the imported history via ContextHandoffService.prepareLegacyImport
    // and starts a brand-new native session without touching the source transcript.
    const appThread: OrchestrationV2AppThread = {
      createdBy: "user",
      creationSource: "server",
      id: threadId,
      projectId: input.project.id,
      title: thread.title.trim() === "" ? "Untitled thread" : thread.title,
      providerInstanceId: modelSelection.instanceId,
      modelSelection,
      runtimeMode: input.runtimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      branch: worktree?.branch ?? null,
      worktreePath: worktree?.path ?? null,
      linkedPullRequest: null,
      branchPullRequest: null,
      activeProviderThreadId: null,
      historyOrigin: "v1_import",
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: threadId,
      },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      unsettledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      pinnedAt: null,
      pinOrderKey: null,
      activeOrderKey: null,
      lastVisitedAt: null,
      deletedAt: null,
    };

    const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
      {
        id: yield* idAllocator.allocate.event({ threadId }),
        type: "thread.created",
        threadId,
        providerInstanceId: modelSelection.instanceId,
        occurredAt: now,
        payload: appThread,
      },
      ...(thread.omittedMessageCount > 0
        ? [
            historyTruncatedEvent({
              threadId,
              at: dateTime(thread.createdAt),
              omittedMessageCount: thread.omittedMessageCount,
            }),
          ]
        : []),
      ...thread.messages.flatMap((message, index) => messageEvents({ threadId, index, message })),
    ];

    yield* eventSink.write({ events });
    yield* runtimes.upsert({
      threadId,
      providerName: driver,
      providerInstanceId: modelSelection.instanceId,
      adapterKey: driver,
      runtimeMode: input.runtimeMode,
      status: "stopped",
      lastSeenAt: DateTime.formatIso(now),
      resumeCursor: null,
      runtimePayload: {
        cwd: worktree?.path ?? input.project.workspaceRoot,
        importMode: "copy",
        copiedFrom: {
          provider: thread.source,
          providerInstanceId: thread.providerInstanceId,
          providerSessionId: thread.providerSessionId,
        },
      },
    });
    return threadId;
  });

  const listAgentSessions = Effect.fn("AgentSessionImporter.listAgentSessions")(function* (
    input: AgentSessionListInput,
  ) {
    const project = yield* loadProject(input.projectId);
    const [{ sessions: rawSessions, sourceErrors, truncated, totalCount }, runtimeRows] =
      yield* Effect.all([
        scanner.projectSessions(project.workspaceRoot, { includeMessages: false }),
        runtimes
          .list()
          .pipe(
            Effect.mapError(
              (cause) => new AgentSessionScanError({ operation: "read-projects", cause }),
            ),
          ),
      ]);
    const copyThreadIdsBySessionKey = yield* loadCopyThreadsBySessionKey(
      input.projectId,
      runtimeRows,
    );

    const sessions: Array<AgentSessionSummary> = [];
    for (const { thread } of rawSessions) {
      const sessionKey = agentSessionKey(thread.providerInstanceId, thread.providerSessionId);
      const availability = continueAvailability(thread);
      let continueThreadId: ThreadId | null = null;
      if (thread.source !== "t3code") {
        const candidateThreadId = ThreadId.make(
          `import:${thread.providerInstanceId}:${thread.providerSessionId}`,
        );
        const existing = yield* orchestrator.getThreadRecords(candidateThreadId, []).pipe(
          Effect.map(({ thread: existingThread }) =>
            existingThread.projectId === input.projectId && existingThread.deletedAt === null
              ? candidateThreadId
              : null,
          ),
          Effect.catch((cause) =>
            isProjectionStoreThreadNotFoundError(cause.cause)
              ? Effect.succeed(null)
              : Effect.fail(new AgentSessionScanError({ operation: "read-projects", cause })),
          ),
        );
        continueThreadId = existing;
      }
      sessions.push({
        sessionKey,
        provider: thread.source,
        providerInstanceId: thread.providerInstanceId,
        providerSessionId: thread.providerSessionId,
        title: thread.title.trim() === "" ? "Untitled thread" : thread.title,
        model: thread.model,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
        messageCount: thread.messageCount ?? thread.messages.length + thread.omittedMessageCount,
        omittedMessageCount: thread.omittedMessageCount,
        canContinue: availability.canContinue,
        continueUnavailableReason: availability.reason,
        continueThreadId,
        copyThreadIds: copyThreadIdsBySessionKey.get(sessionKey) ?? [],
      });
    }

    return {
      projectId: input.projectId,
      sessions,
      sourceErrors,
      listedAt: DateTime.formatIso(yield* DateTime.now),
      truncated: truncated ?? false,
      ...(totalCount === undefined ? {} : { totalCount }),
    } satisfies AgentSessionListResult;
  });

  const importRecentAgentThreads = Effect.fn("importRecentAgentThreadsV2")(function* (
    input: AgentSessionImportInput,
  ) {
    const mode = input.mode ?? "continue";
    if (mode === "copy" && (input.sessionIds === undefined || input.sessionIds.length === 0)) {
      return yield* new AgentSessionImportSelectionRequiredError({ projectId: input.projectId });
    }
    const project = yield* loadProject(input.projectId);
    if (
      input.expectedWorkspaceRoot !== undefined &&
      normalizeProjectPathForComparison(project.workspaceRoot) !==
        normalizeProjectPathForComparison(input.expectedWorkspaceRoot)
    ) {
      return yield* new AgentSessionImportProjectChangedError({ projectId: input.projectId });
    }
    const selectedSessionIds = input.sessionIds === undefined ? null : new Set(input.sessionIds);
    const matchesSelection = (providerInstanceId: ProviderInstanceId, providerSessionId: string) =>
      selectedSessionIds === null ||
      selectedSessionIds.has(providerSessionId) ||
      selectedSessionIds.has(agentSessionKey(providerInstanceId, providerSessionId));

    const settings =
      ceiling !== undefined || mode === "copy"
        ? yield* settingsService.getSettings.pipe(
            Effect.mapError(
              (cause) => new AgentSessionScanError({ operation: "read-settings", cause }),
            ),
          )
        : null;
    // Imports run in full access, except under a policy ceiling: then in the project's default,
    // which the policy keeps under it, so imported threads never sit above the ceiling.
    const runtimeMode =
      ceiling === undefined || settings === null
        ? DEFAULT_RUNTIME_MODE
        : (() => {
            const resolved = resolveProjectSettings(settings, input.projectId, project).settings
              .defaultRuntimeMode;
            return isRuntimeModeAbove(resolved, ceiling) ? ceiling : resolved;
          })();
    const runtimeRows = yield* runtimes
      .list()
      .pipe(
        Effect.mapError(
          (cause) => new AgentSessionScanError({ operation: "read-projects", cause }),
        ),
      );

    if (mode === "copy") {
      const { sessions } = yield* scanner.projectSessions(project.workspaceRoot, {
        includeMessages: true,
        ...(input.sessionIds === undefined ? {} : { sessionIds: input.sessionIds }),
      });
      const copyThreadIdsBySessionKey = yield* loadCopyThreadsBySessionKey(
        input.projectId,
        runtimeRows,
      );
      const importedThreadIds: Array<ThreadId> = [];
      const alreadyCopiedThreadIds: Array<ThreadId> = [];
      const alreadyCopiedSessionKeys: Array<string> = [];
      let importedCount = 0;
      let skippedCount = 0;
      let alreadyCopiedCount = 0;

      for (const session of sessions) {
        if (
          !matchesSelection(session.thread.providerInstanceId, session.thread.providerSessionId)
        ) {
          continue;
        }
        const sessionKey = agentSessionKey(
          session.thread.providerInstanceId,
          session.thread.providerSessionId,
        );
        const existingCopies = copyThreadIdsBySessionKey.get(sessionKey) ?? [];
        // Known limit: duplicate-copy protection is not atomic across concurrent copy imports.
        if (existingCopies.length > 0 && input.allowDuplicateCopy !== true) {
          alreadyCopiedCount += 1;
          alreadyCopiedThreadIds.push(...existingCopies);
          alreadyCopiedSessionKeys.push(sessionKey);
          continue;
        }
        const copiedThreadId = yield* copySession({
          project,
          runtimeMode,
          settings: settings!,
          session,
        }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not copy an agent session", {
              provider: session.thread.source,
              sessionId: session.thread.providerSessionId,
              cause,
            }).pipe(Effect.as(null)),
          ),
        );
        if (copiedThreadId === null) {
          skippedCount += 1;
          continue;
        }
        const nextCopies = [...existingCopies, copiedThreadId];
        copyThreadIdsBySessionKey.set(sessionKey, nextCopies);
        importedThreadIds.push(copiedThreadId);
        importedCount += 1;
      }

      return {
        importedCount,
        skippedCount,
        alreadyCopiedCount,
        importedThreadIds,
        alreadyCopiedThreadIds,
        alreadyCopiedSessionKeys,
      } satisfies AgentSessionImportResult;
    }

    if (selectedSessionIds !== null) {
      const { sessions } = yield* scanner.projectSessions(project.workspaceRoot, {
        includeMessages: false,
        ...(input.sessionIds === undefined ? {} : { sessionIds: input.sessionIds }),
      });
      const importedThreadIds: Array<ThreadId> = [];
      let importedCount = 0;
      let skippedCount = 0;

      for (const session of sessions) {
        if (
          !matchesSelection(session.thread.providerInstanceId, session.thread.providerSessionId)
        ) {
          continue;
        }
        const result = yield* continueSession({
          projectId: input.projectId,
          workspaceRoot: project.workspaceRoot,
          runtimeMode,
          thread: session.thread,
          source: session.source,
          worktree: session.worktree,
        }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not import an agent session", {
              provider: session.thread.source,
              sessionId: session.thread.providerSessionId,
              cause,
            }).pipe(
              Effect.as({
                status: "skipped" as const,
                threadId: ThreadId.make(
                  `import:${session.source.providerInstanceId}:${session.source.providerSessionId}`,
                ),
              }),
            ),
          ),
        );
        if (result.status === "imported") {
          importedCount += 1;
          importedThreadIds.push(result.threadId);
        } else if (result.status === "skipped") {
          skippedCount += 1;
        } else {
          importedThreadIds.push(result.threadId);
        }
      }

      return {
        importedCount,
        skippedCount,
        importedThreadIds,
      } satisfies AgentSessionImportResult;
    }

    // The thread's project owns its transcripts: a linked worktree import records the worktree as cwd.
    // A deleted thread's transcripts are not imported any more, so the scan reads them again.
    const completedSources = (yield* Effect.forEach(runtimeRows, (runtime) => {
      const imported = AgentSessionScanner.decodeImportedTranscriptPayload(
        runtime.runtimePayload,
      ).pipe(Option.flatMapNullishOr((payload) => payload.importedTranscripts));
      if (Option.isNone(imported) || imported.value.length === 0) return Effect.succeed([]);
      return orchestrator.getThreadRecords(runtime.threadId, []).pipe(
        Effect.map(({ thread }) =>
          thread.projectId === input.projectId && thread.deletedAt === null ? imported.value : [],
        ),
        Effect.catch((cause) =>
          isProjectionStoreThreadNotFoundError(cause.cause)
            ? Effect.succeed([])
            : Effect.fail(new AgentSessionScanError({ operation: "read-projects", cause })),
        ),
      );
    })).flat();
    const outcomes = scanner.recentThreads(project.workspaceRoot, completedSources);
    const importedThreadIds = new Set<ThreadId>();
    let importedCount = 0;
    let skippedCount = 0;

    yield* Stream.runForEach(outcomes, (outcome) =>
      Effect.gen(function* () {
        if (outcome._tag === "Skipped") {
          skippedCount += 1;
          return;
        }
        const source = outcome.source;
        const threadId = ThreadId.make(
          `import:${source.providerInstanceId}:${source.providerSessionId}`,
        );
        if (outcome._tag === "AlreadyImported") {
          importedThreadIds.add(threadId);
          return;
        }
        if (outcome._tag === "Duplicate") {
          if (importedThreadIds.has(threadId)) {
            yield* runtimes.recordImportedTranscript({ threadId, source }).pipe(Effect.ignore);
          }
          return;
        }

        const imported = yield* continueSession({
          projectId: input.projectId,
          workspaceRoot: project.workspaceRoot,
          runtimeMode,
          thread: outcome.thread,
          source,
          worktree: outcome.worktree,
        }).pipe(
          Effect.map(({ status }) => status),
          Effect.catch((cause) =>
            Effect.logWarning("Could not import an agent session", {
              provider: outcome.thread.source,
              sessionId: outcome.thread.providerSessionId,
              cause,
            }).pipe(Effect.as("skipped" as const)),
          ),
        );
        if (imported === "imported") {
          importedThreadIds.add(threadId);
          importedCount += 1;
        } else if (imported === "recovered") {
          importedThreadIds.add(threadId);
        } else if (imported === "skipped") {
          skippedCount += 1;
        }
      }),
    );

    return { importedCount, skippedCount } satisfies AgentSessionImportResult;
  });

  /**
   * Loading a native session replays its history only into the adapter's own
   * snapshot, so copy that snapshot into the thread as run-less history. The
   * `v1_import` origin keeps it in forks and marks the import done, so a call
   * after a failed read repairs the thread and any later call does nothing.
   */
  const importNativeHistory = Effect.fn("importNativeHistoryV2")(function* (input: {
    readonly threadId: ThreadId;
    readonly workspaceRoot: string;
  }) {
    const pendingThread = Effect.map(
      orchestrator.getThreadRecords(input.threadId, ["providerThreads", "runs"]),
      (records) =>
        isNativeHistoryPending({
          historyOrigin: records.thread.historyOrigin,
          hasRun: records.runs.length > 0,
        })
          ? records
          : null,
    );
    // Thread commands write whole thread rows, so hold their lock from the
    // re-read through the write to keep both this marker and their changes.
    const commit = (messages: ReadonlyArray<ImportedHistory.ImportedHistoryMessage>) =>
      threadCommands.withLock(
        input.threadId,
        Effect.gen(function* () {
          const current = yield* pendingThread;
          if (current === null) return 0;
          yield* eventSink.write({
            events: [
              ...messages.flatMap((message, index) =>
                messageEvents({ threadId: input.threadId, index, message }),
              ),
              {
                id: EventId.make(`${IMPORT_EVENT_PREFIX}:thread:${input.threadId}:native-history`),
                type: "thread.metadata-updated",
                threadId: input.threadId,
                providerInstanceId: current.thread.providerInstanceId,
                occurredAt: yield* DateTime.now,
                payload: { ...current.thread, historyOrigin: "v1_import" },
              },
            ],
          });
          return messages.length;
        }),
      );
    const records = yield* pendingThread;
    if (records === null) return 0;
    const { thread, providerThreads } = records;
    const providerThread = providerThreads.find(
      (candidate) => candidate.appThreadId === input.threadId && candidate.nativeThreadRef !== null,
    );
    const nativeThreadId = providerThread?.nativeThreadRef?.nativeId;
    if (providerThread === undefined || nativeThreadId == null) return 0;
    const providerSessionId = yield* idAllocator.allocate.providerSession({
      providerInstanceId: providerThread.providerInstanceId,
      threadId: input.threadId,
    });
    // The registry admits this open against sign-in changes, like any other open.
    const adapter = yield* registry.get(thread.modelSelection.instanceId);
    const snapshot = yield* adapter
      .openSession({
        threadId: input.threadId,
        providerSessionId,
        modelSelection: thread.modelSelection,
        runtimePolicy: {
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          cwd: thread.worktreePath ?? input.workspaceRoot,
        },
        initialNativeThreadId: nativeThreadId,
        ...(providerThread.nativeMetadata?.itemIdentityVersion === undefined
          ? {}
          : {
              initialProviderItemIdentityVersion: providerThread.nativeMetadata.itemIdentityVersion,
            }),
      })
      .pipe(
        Effect.flatMap((session) => session.readThreadSnapshot({ providerThread })),
        Effect.timeout(NATIVE_HISTORY_READ_TIMEOUT),
        Effect.scoped,
      );
    const reasoningIds = new Set(snapshot.reasoningMessageIds);
    const messages = snapshot.messages.flatMap((message) =>
      (message.role === "user" || message.role === "assistant") && message.text.trim() !== ""
        ? [
            {
              role: reasoningIds.has(message.id) ? ("reasoning" as const) : message.role,
              text: message.text,
              createdAt: DateTime.formatIso(message.createdAt),
            },
          ]
        : [],
    );
    // Loading the session can take a while, and the thread is usable meanwhile.
    return yield* commit(messages);
  });

  return { listAgentSessions, importRecentAgentThreads, importNativeHistory };
});

type AgentSessionImporterShape = Effect.Success<typeof make>;

export class AgentSessionImporter extends Context.Service<
  AgentSessionImporter,
  AgentSessionImporterShape
>()("t3/project/AgentSessionImporter") {}

export const layer = Layer.effect(AgentSessionImporter, make);
