import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type AgentSessionContinueUnavailableReason,
  type AgentSessionImportMode,
  type AgentSessionImportResult,
  type AgentSessionSource,
  type AgentSessionSummary,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { part, plural, useGT, useMessages } from "gt-react";
import { AlertTriangleIcon, FolderPlusIcon } from "lucide-react";
import { useContext, useId, useState } from "react";
import { create } from "zustand";

import { openCommandPalette } from "../commandPaletteBus";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useProjectScans } from "../onboarding/useProjectScans";
import { agentSessionImport, agentSessionList } from "../state/agentSessions";
import { useProjects } from "../state/entities";
import { useEnvironments } from "../state/environments";
import { formatEnvironmentQueryError } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { formatRelativeTimeLabel } from "../timestampFormat";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { RefreshIcon } from "./ui/refresh-icon";
import { Spinner } from "./ui/spinner";

export interface ImportThreadsDialogRequest {
  readonly environmentId?: EnvironmentId;
  readonly projectId?: ProjectId;
  readonly onImported?: (input: {
    readonly mode: AgentSessionImportMode;
    readonly projectId: ProjectId;
    readonly sessionIds: ReadonlyArray<string>;
    readonly result: AgentSessionImportResult;
  }) => void;
}

interface DialogState {
  readonly request: ImportThreadsDialogRequest | null;
  readonly session: number;
}

const useRequest = create<DialogState>(() => ({ request: null, session: 0 }));

/** Opens the Import Threads dialog from the sidebar, rail, or command palette. */
export function openImportThreadsDialog(request: ImportThreadsDialogRequest = {}): void {
  useRequest.setState((state) => ({ request, session: state.session + 1 }));
}

function close(expectedSession?: number): void {
  useRequest.setState((state) =>
    expectedSession === undefined || state.session === expectedSession ? { request: null } : state,
  );
}

export function ImportThreadsDialogHost() {
  const request = useRequest((state) => state.request);
  const session = useRequest((state) => state.session);
  return request === null ? null : (
    <ImportThreadsDialog key={session} request={request} session={session} />
  );
}

const SOURCE_LABELS: Record<AgentSessionSource, string> = {
  claudeAgent: "Claude Code",
  codex: "Codex",
  pi: "Pi",
  t3code: "T3 Code",
};

function sourceLabel(source: AgentSessionSource): string {
  return SOURCE_LABELS[source];
}

function continueUnavailableText(
  reason: AgentSessionContinueUnavailableReason | null,
  gt: ReturnType<typeof useGT>,
): string {
  switch (reason) {
    case "unsupported_source":
      return gt`T3 Code sessions can only be copied into a new conversation.`;
    case "invalid_session_id":
      return gt`This session ID cannot be resumed natively; copy it into a new conversation instead.`;
    default:
      return gt`This session cannot be resumed natively.`;
  }
}

function sessionMatches(session: AgentSessionSummary, query: string): boolean {
  if (query.length === 0) return true;
  const needle = query.toLowerCase();
  return (
    session.title.toLowerCase().includes(needle) ||
    sourceLabel(session.provider).toLowerCase().includes(needle) ||
    session.providerSessionId.toLowerCase().includes(needle) ||
    (session.model?.toLowerCase().includes(needle) ?? false)
  );
}

type ProjectTarget =
  | {
      readonly kind: "project";
      readonly key: string;
      readonly environmentId: EnvironmentId;
      readonly projectId: ProjectId;
      readonly title: string;
      readonly workspaceRoot: string;
    }
  | {
      readonly kind: "unadded";
      readonly key: string;
      readonly environmentId: EnvironmentId;
      readonly title: string;
      readonly workspaceRoot: string;
      readonly sources: ReadonlyArray<AgentSessionSource>;
      readonly threadCount: number;
    };

function ImportThreadsDialog({
  request,
  session,
}: {
  readonly request: ImportThreadsDialogRequest;
  readonly session: number;
}) {
  const gt = useGT();
  const projectPickerId = useId();
  const { environments } = useEnvironments();
  const projects = useProjects();
  const { activeThread, activeDraftThread, defaultProjectRef } = useHandleNewThread();
  const scans = useProjectScans(
    environments.map((environment) => environment.environmentId),
    { includeT3Code: true },
  );

  const projectTargets: Array<ProjectTarget> = projects.map((project) => ({
    kind: "project",
    key: `project:${project.environmentId}:${project.id}`,
    environmentId: project.environmentId,
    projectId: project.id,
    title: project.title,
    workspaceRoot: project.workspaceRoot,
  }));

  const unaddedTargets: Array<ProjectTarget> = scans.flatMap((scan) => {
    if (scan.data === null) return [];
    return scan.data.candidates.flatMap((candidate) =>
      candidate.projectId !== undefined
        ? []
        : [
            {
              kind: "unadded" as const,
              key: `unadded:${scan.environmentId}:${candidate.path}`,
              environmentId: scan.environmentId,
              title: candidate.title,
              workspaceRoot: candidate.path,
              sources: candidate.sources,
              threadCount: candidate.threadCount,
            },
          ],
    );
  });

  const allTargets = [...projectTargets, ...unaddedTargets];
  const preferredProjectKey = (() => {
    if (request.environmentId !== undefined && request.projectId !== undefined) {
      return `project:${request.environmentId}:${request.projectId}`;
    }
    if (request.projectId !== undefined) {
      const match = projectTargets.find(
        (target) => target.kind === "project" && target.projectId === request.projectId,
      );
      if (match !== undefined) return match.key;
    }
    const activeRef = activeThread ?? activeDraftThread;
    if (activeRef?.projectId) {
      return `project:${activeRef.environmentId}:${activeRef.projectId}`;
    }
    if (defaultProjectRef) {
      return `project:${defaultProjectRef.environmentId}:${defaultProjectRef.projectId}`;
    }
    return allTargets[0]?.key ?? "";
  })();

  const [selectedTargetKey, setSelectedTargetKey] = useState<string>(preferredProjectKey);
  const [importing, setImporting] = useState(false);
  const effectiveTarget =
    allTargets.find((target) => target.key === selectedTargetKey) ??
    allTargets.find((target) => target.key === preferredProjectKey) ??
    allTargets[0] ??
    null;

  const scanning = scans.some((scan) => scan.isPending);
  const closeThisDialog = () => close(session);
  const openAddProject = () => {
    if (importing) return;
    closeThisDialog();
    openCommandPalette({ open: "add-project" });
  };

  return (
    <Dialog
      open
      disablePointerDismissal={importing}
      onOpenChange={(open) => {
        if (!open && !importing) closeThisDialog();
      }}
    >
      <DialogPopup className="sm:max-w-2xl" showCloseButton={!importing}>
        <DialogHeader>
          <DialogTitle>{gt`Import threads`}</DialogTitle>
          <DialogDescription>
            {gt`Bring conversations from Claude Code, Codex, Pi, or T3 Code into VENATOR. Choose whether to continue the original session or copy its full history into a new conversation.`}
          </DialogDescription>
        </DialogHeader>

        {allTargets.length > 0 ? (
          <div className="flex flex-col gap-1.5 px-6 pb-3">
            <label htmlFor={projectPickerId} className="font-medium text-xs text-muted-foreground">
              {gt`Project`}
            </label>
            <Select
              value={effectiveTarget?.key ?? ""}
              disabled={importing}
              onValueChange={(value) => {
                if (typeof value === "string") setSelectedTargetKey(value);
              }}
            >
              <SelectTrigger id={projectPickerId} aria-label={gt`Project`} size="sm">
                <SelectValue>
                  {effectiveTarget === null ? (
                    gt`Select a project`
                  ) : (
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium">{effectiveTarget.title}</span>
                      <span className="truncate text-muted-foreground text-xs">
                        {effectiveTarget.workspaceRoot}
                      </span>
                    </span>
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {projectTargets.length > 0 ? (
                  <SelectGroup>
                    <SelectGroupLabel>{gt`VENATOR projects`}</SelectGroupLabel>
                    {projectTargets.map((target) => (
                      <SelectItem key={target.key} value={target.key}>
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate font-medium">{target.title}</span>
                          <span className="truncate text-muted-foreground text-xs">
                            {target.workspaceRoot}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ) : null}
                {projectTargets.length > 0 && unaddedTargets.length > 0 ? (
                  <SelectSeparator />
                ) : null}
                {unaddedTargets.length > 0 ? (
                  <SelectGroup>
                    <SelectGroupLabel>{gt`Other folders with agent sessions`}</SelectGroupLabel>
                    {unaddedTargets.map((target) => (
                      <SelectItem key={target.key} value={target.key}>
                        <span className="flex min-w-0 flex-col">
                          <span className="flex items-center gap-2">
                            <span className="truncate font-medium">{target.title}</span>
                            <Badge variant="outline" size="sm">
                              {gt`No VENATOR project`}
                            </Badge>
                          </span>
                          <span className="truncate text-muted-foreground text-xs">
                            {target.workspaceRoot}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ) : null}
              </SelectPopup>
            </Select>
          </div>
        ) : null}

        {effectiveTarget?.kind === "project" ? (
          <ProjectSessionsSection
            key={effectiveTarget.key}
            environmentId={effectiveTarget.environmentId}
            projectId={effectiveTarget.projectId}
            workspaceRoot={effectiveTarget.workspaceRoot}
            request={request}
            onBusyChange={setImporting}
            onClose={closeThisDialog}
          />
        ) : (
          <>
            <DialogPanel>
              <div className="flex flex-col gap-3">
                {effectiveTarget?.kind === "unadded" ? (
                  <div className="flex flex-col gap-3 rounded-md border p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm">{effectiveTarget.title}</span>
                      <Badge variant="warning" size="sm">
                        {gt`No VENATOR project`}
                      </Badge>
                      {effectiveTarget.sources.map((source) => (
                        <Badge key={source} variant="outline" size="sm">
                          {sourceLabel(source)}
                        </Badge>
                      ))}
                    </div>
                    <p className="text-muted-foreground text-sm">
                      {gt`${plural(
                        { count: effectiveTarget.threadCount },
                        {
                          one: part`Add ${{ path: effectiveTarget.workspaceRoot }} as a VENATOR project before importing its 1 discovered session.`,
                          other: part`Add ${{ path: effectiveTarget.workspaceRoot }} as a VENATOR project before importing its ${{ count: effectiveTarget.threadCount }} discovered sessions.`,
                        },
                      )}`}
                    </p>
                    <div>
                      <Button type="button" size="sm" onClick={openAddProject}>
                        <FolderPlusIcon />
                        {gt`Add project`}
                      </Button>
                    </div>
                  </div>
                ) : scanning ? (
                  <div className="flex items-center gap-2 py-6 text-muted-foreground text-sm">
                    <Spinner size="md" />
                    <span>{gt`Looking for projects and agent sessions…`}</span>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3 rounded-md border p-4">
                    <p className="text-muted-foreground text-sm">
                      {gt`No VENATOR project is open yet. Add a project folder first to list and import its sessions.`}
                    </p>
                    <div>
                      <Button type="button" size="sm" onClick={openAddProject}>
                        <FolderPlusIcon />
                        {gt`Add project`}
                      </Button>
                    </div>
                  </div>
                )}
                <p className="text-muted-foreground text-xs">
                  {gt`Importing reads the source conversation without modifying, moving, or deleting it.`}
                </p>
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeThisDialog}>
                {gt`Cancel`}
              </Button>
              <Button type="button" variant="outline" disabled>
                {gt`Copy into a new conversation`}
              </Button>
              <Button type="button" disabled>
                {gt`Continue original session`}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function ProjectSessionsSection({
  environmentId,
  projectId,
  workspaceRoot,
  request,
  onBusyChange,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly workspaceRoot: string;
  readonly request: ImportThreadsDialogRequest;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const resolveMessages = useMessages();
  const filterId = useId();
  const registry = useContext(RegistryContext);
  const listAtom = agentSessionList({ environmentId, input: { projectId } });
  const listResult = useAtomValue(listAtom);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const importSessions = useAtomCommand(agentSessionImport, { reportFailure: false });

  const [query, setQuery] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<AgentSessionImportMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [duplicateCopyPrompt, setDuplicateCopyPrompt] = useState<{
    readonly sessionKeys: ReadonlyArray<string>;
    readonly alreadyCopiedCount: number;
    readonly importedCount: number;
  } | null>(null);

  const listData = AsyncResult.getOrElse(listResult, () => null);
  const listError =
    listResult._tag === "Failure"
      ? formatEnvironmentQueryError(listResult.cause, resolveMessages)
      : null;
  const isLoading = listResult._tag === "Initial" || (listResult.waiting && listData === null);
  const isRefreshing = listResult.waiting && listData !== null;

  const sessions = listData?.sessions ?? [];
  const sourceErrors = listData?.sourceErrors ?? [];
  const truncated = listData?.truncated === true;
  const totalCount = listData?.totalCount;
  const visible = sessions.filter((session) => sessionMatches(session, query.trim()));
  const selected = sessions.filter((session) => selectedKeys.has(session.sessionKey));
  const selectedUnresumable = selected.filter((session) => !session.canContinue);
  const canCopy = canOperate && selected.length > 0 && busy === null;
  const canContinue =
    canOperate && selected.length > 0 && selectedUnresumable.length === 0 && busy === null;
  const allVisibleSelected =
    visible.length > 0 && visible.every((session) => selectedKeys.has(session.sessionKey));

  const toggle = (sessionKey: string, checked: boolean) => {
    const next = new Set(selectedKeys);
    if (checked) next.add(sessionKey);
    else next.delete(sessionKey);
    setSelectedKeys(next);
    setError(null);
    setDuplicateCopyPrompt(null);
  };

  const toggleVisible = () => {
    const next = new Set(selectedKeys);
    for (const session of visible) {
      if (allVisibleSelected) next.delete(session.sessionKey);
      else next.add(session.sessionKey);
    }
    setSelectedKeys(next);
    setError(null);
    setDuplicateCopyPrompt(null);
  };

  const refresh = () => {
    setError(null);
    setDuplicateCopyPrompt(null);
    registry.refresh(listAtom);
  };

  const runImport = async (
    mode: AgentSessionImportMode,
    sessionIds: ReadonlyArray<string>,
    allowDuplicateCopy = false,
  ) => {
    if (!canOperate || busy !== null || sessionIds.length === 0) return;
    setBusy(mode);
    onBusyChange(true);
    setError(null);
    if (allowDuplicateCopy) setDuplicateCopyPrompt(null);

    let result: Awaited<ReturnType<typeof importSessions>>;
    try {
      result = await importSessions({
        environmentId,
        input: {
          projectId,
          ...(workspaceRoot.length > 0 ? { expectedWorkspaceRoot: workspaceRoot } : {}),
          sessionIds: [...sessionIds],
          mode,
          ...(allowDuplicateCopy ? { allowDuplicateCopy: true } : {}),
        },
      });
    } finally {
      setBusy(null);
      onBusyChange(false);
    }

    if (result._tag !== "Success") {
      setError(
        mode === "copy"
          ? gt`Could not copy the selected sessions. Their original conversations were left untouched.`
          : gt`Could not continue the selected sessions. Their original conversations were left untouched.`,
      );
      return;
    }

    registry.refresh(listAtom);
    request.onImported?.({ mode, projectId, sessionIds, result: result.value });

    const { importedCount, skippedCount } = result.value;
    const alreadyCopiedCount = result.value.alreadyCopiedCount ?? 0;
    const alreadyCopiedKeys =
      mode === "copy" && alreadyCopiedCount > 0 && !allowDuplicateCopy
        ? result.value.alreadyCopiedSessionKeys !== undefined
          ? result.value.alreadyCopiedSessionKeys
          : (() => {
              const reportedThreadIds = new Set(result.value.alreadyCopiedThreadIds ?? []);
              if (reportedThreadIds.size === 0) return [];
              return selected
                .filter((session) =>
                  session.copyThreadIds.some((threadId) => reportedThreadIds.has(threadId)),
                )
                .map((session) => session.sessionKey);
            })()
        : [];

    if (alreadyCopiedKeys.length > 0) {
      setDuplicateCopyPrompt({
        sessionKeys: alreadyCopiedKeys,
        alreadyCopiedCount,
        importedCount,
      });
    }

    if (skippedCount > 0) {
      setError(
        importedCount > 0
          ? gt`${plural(
              { imported: importedCount },
              {
                one: part`${{ imported: importedCount }} session imported`,
                other: part`${{ imported: importedCount }} sessions imported`,
              },
            )}, ${plural(
              { skipped: skippedCount },
              {
                one: part`${{ skipped: skippedCount }} could not be imported. See the server log.`,
                other: part`${{ skipped: skippedCount }} could not be imported. See the server log.`,
              },
            )}`
          : gt`${plural(
              { skipped: skippedCount },
              {
                one: "1 selected session could not be imported. See the server log.",
                other: part`${{ skipped: skippedCount }} selected sessions could not be imported. See the server log.`,
              },
            )}`,
      );
      return;
    }

    if (alreadyCopiedKeys.length > 0) {
      return;
    }

    if (importedCount === 0) {
      setError(
        mode === "copy" && alreadyCopiedCount > 0
          ? gt`${plural(
              { count: alreadyCopiedCount },
              {
                one: "1 selected session was already copied into this project.",
                other: part`${{ count: alreadyCopiedCount }} selected sessions were already copied into this project.`,
              },
            )}`
          : gt`No selected sessions were imported.`,
      );
      return;
    }

    onClose();
  };

  return (
    <>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Input
              id={filterId}
              type="search"
              placeholder={gt`Filter sessions`}
              aria-label={gt`Filter sessions`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={visible.length === 0 || busy !== null}
              onClick={toggleVisible}
            >
              {allVisibleSelected ? gt`Select none` : gt`Select all`}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label={gt`Refresh sessions`}
              disabled={isLoading || isRefreshing || busy !== null}
              onClick={refresh}
            >
              <RefreshIcon refreshing={isRefreshing} />
            </Button>
          </div>

          {sourceErrors.length > 0 ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/8 px-3 py-2 text-xs text-warning-foreground"
            >
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
              <div className="flex min-w-0 flex-col gap-1">
                {sourceErrors.map((sourceError) => (
                  <p key={`${sourceError.source}:${sourceError.path}`}>{sourceError.message}</p>
                ))}
              </div>
            </div>
          ) : null}

          {isLoading ? (
            <div className="flex items-center gap-2 py-8 text-muted-foreground text-sm">
              <Spinner size="md" />
              <span>{gt`Loading sessions…`}</span>
            </div>
          ) : listError !== null ? (
            <div className="flex flex-col gap-2 rounded-md border border-destructive/30 bg-destructive/8 p-3 text-sm">
              <p className="text-destructive-foreground">{listError}</p>
              <div>
                <Button type="button" variant="outline" size="sm" onClick={refresh}>
                  {gt`Retry`}
                </Button>
              </div>
            </div>
          ) : sessions.length === 0 ? (
            <p className="py-6 text-muted-foreground text-sm">
              {gt`No conversations from other agents were found for this project.`}
            </p>
          ) : visible.length === 0 ? (
            <p className="py-6 text-muted-foreground text-sm">
              {gt`No sessions match this filter.`}
            </p>
          ) : (
            <div className="max-h-80 overflow-y-auto rounded-md border">
              {visible.map((session) => {
                const updatedLabel =
                  formatRelativeTimeLabel(session.updatedAt, undefined, resolveMessages) ||
                  session.updatedAt;
                return (
                  <label
                    key={session.sessionKey}
                    className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm not-last:border-b has-disabled:cursor-not-allowed has-disabled:opacity-64"
                  >
                    <Checkbox
                      className="mt-0.5"
                      checked={selectedKeys.has(session.sessionKey)}
                      disabled={busy !== null}
                      onCheckedChange={(checked) => toggle(session.sessionKey, checked)}
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="min-w-0 truncate font-medium">{session.title}</span>
                        <Badge variant="outline" size="sm">
                          {sourceLabel(session.provider)}
                        </Badge>
                        {session.continueThreadId !== null ? (
                          <Badge variant="secondary" size="sm">
                            {gt`Already continued`}
                          </Badge>
                        ) : null}
                        {session.copyThreadIds.length > 0 ? (
                          <Badge variant="info" size="sm">
                            {gt`${plural(
                              { count: session.copyThreadIds.length },
                              {
                                one: "Already copied",
                                other: part`Copied ${{ count: session.copyThreadIds.length }} times`,
                              },
                            )}`}
                          </Badge>
                        ) : null}
                        {!session.canContinue ? (
                          <Badge variant="warning" size="sm">
                            {gt`Copy only`}
                          </Badge>
                        ) : null}
                      </span>

                      <span className="flex flex-wrap items-center gap-2 text-muted-foreground text-2xs tabular-nums">
                        <span>{updatedLabel}</span>
                        <span aria-hidden>·</span>
                        <span>
                          {gt`${plural(
                            { count: session.messageCount },
                            {
                              one: "1 message",
                              other: part`${{ count: session.messageCount }} messages`,
                            },
                          )}`}
                        </span>
                        {session.omittedMessageCount > 0 ? (
                          <span>
                            {gt`(${{ count: session.omittedMessageCount }} earlier omitted)`}
                          </span>
                        ) : null}
                        {session.model === null ? null : (
                          <>
                            <span aria-hidden>·</span>
                            <span className="truncate">{session.model}</span>
                          </>
                        )}
                      </span>

                      {!session.canContinue ? (
                        <span className="text-muted-foreground text-2xs">
                          {continueUnavailableText(session.continueUnavailableReason, gt)}
                        </span>
                      ) : null}
                    </span>
                  </label>
                );
              })}
            </div>
          )}

          {!isLoading && listError === null && truncated && sessions.length > 0 ? (
            <p className="text-muted-foreground text-xs">
              {totalCount !== undefined && totalCount > sessions.length
                ? gt`Showing ${{ shown: sessions.length }} of ${{ total: totalCount }}. Older sessions are not listed.`
                : gt`Showing ${{ shown: sessions.length }}. Older sessions are not listed.`}
            </p>
          ) : null}

          {selectedUnresumable.length > 0 ? (
            <p className="text-muted-foreground text-xs">
              {gt`${plural(
                { count: selectedUnresumable.length },
                {
                  one: "Continue original session is disabled because 1 selected session cannot be resumed natively. Use Copy into a new conversation instead.",
                  other: part`Continue original session is disabled because ${{ count: selectedUnresumable.length }} selected sessions cannot be resumed natively. Use Copy into a new conversation instead.`,
                },
              )}`}
            </p>
          ) : null}

          {duplicateCopyPrompt !== null ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-info/30 bg-info/8 px-3 py-2 text-xs"
            >
              <span>
                {gt`${plural(
                  { count: duplicateCopyPrompt.alreadyCopiedCount },
                  {
                    one: "1 selected session was already copied into this project.",
                    other: part`${{ count: duplicateCopyPrompt.alreadyCopiedCount }} selected sessions were already copied into this project.`,
                  },
                )}`}
              </span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={!canOperate || busy !== null}
                onClick={() => void runImport("copy", duplicateCopyPrompt.sessionKeys, true)}
              >
                {gt`Create another copy`}
              </Button>
            </div>
          ) : null}

          {!canOperate ? (
            <p className="text-muted-foreground text-xs">
              {gt`This connection does not have permission to import threads.`}
            </p>
          ) : null}

          <p className="text-muted-foreground text-xs">
            {gt`Importing reads the source conversation without modifying, moving, or deleting it.`}
          </p>
          {error === null ? null : (
            <p role="alert" className="text-destructive-foreground text-sm">
              {error}
            </p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <span className="me-auto self-center text-muted-foreground text-xs">
          {gt`${plural(
            { count: selected.length },
            {
              one: "1 selected",
              other: part`${{ count: selected.length }} selected`,
            },
          )}`}
        </span>
        <Button
          type="button"
          variant="outline"
          disabled={busy !== null}
          onClick={() => {
            if (busy === null) onClose();
          }}
        >
          {gt`Cancel`}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!canCopy}
          onClick={() =>
            void runImport(
              "copy",
              selected.map((session) => session.sessionKey),
            )
          }
        >
          {busy === "copy" ? gt`Copying…` : gt`Copy into a new conversation`}
        </Button>
        <Button
          type="button"
          disabled={!canContinue}
          onClick={() =>
            void runImport(
              "continue",
              selected.map((session) => session.sessionKey),
            )
          }
        >
          {busy === "continue" ? gt`Continuing…` : gt`Continue original session`}
        </Button>
      </DialogFooter>
    </>
  );
}
