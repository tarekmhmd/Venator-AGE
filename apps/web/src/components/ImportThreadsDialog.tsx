import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { AgentSessionProjectCandidate, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT, part, plural } from "gt-react";
import { useId, useState } from "react";
import { create } from "zustand";

import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useProjectScans } from "../onboarding/useProjectScans";
import { agentSessionImport } from "../state/agentSessions";
import { useEnvironments } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";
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

export type ImportThreadSource = "claudeAgent" | "codex" | "antigravity" | "pi" | "t3code";

export interface ImportableThreadMessage {
  readonly role: string;
  readonly text: string;
}

export interface ImportableThread {
  readonly id: string;
  readonly source: ImportThreadSource;
  readonly title: string;
  readonly preview: string;
  readonly updatedAt: string;
  readonly model: string | null;
  readonly messageCount: number;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly workspaceRoot: string;
  /** Present when the discovery source already read the transcript. */
  readonly messages?: ReadonlyArray<ImportableThreadMessage>;
}

export interface ImportThreadsDialogRequest {
  /**
   * Threads discovered elsewhere. When omitted, the dialog scans the connected
   * environments for importable agent sessions.
   */
  readonly threads?: ReadonlyArray<ImportableThread>;
  readonly onImported?: (input: {
    readonly workflow: "continue" | "new-conversation";
    readonly threads: ReadonlyArray<ImportableThread>;
  }) => void;
}

interface DialogState {
  readonly request: ImportThreadsDialogRequest | null;
  readonly session: number;
}

const useRequest = create<DialogState>(() => ({ request: null, session: 0 }));

/** Opens the mandatory Import Threads dialog from anywhere in the sidebar. */
export function openImportThreadsDialog(request: ImportThreadsDialogRequest = {}): void {
  useRequest.setState((state) => ({ request, session: state.session + 1 }));
}

function close(): void {
  useRequest.setState({ request: null });
}

export function ImportThreadsDialogHost() {
  const request = useRequest((state) => state.request);
  const session = useRequest((state) => state.session);
  return request === null ? null : <ImportThreadsDialog key={session} request={request} />;
}

function sourceLabel(source: ImportThreadSource): string {
  switch (source) {
    case "claudeAgent":
      return "Claude Code";
    case "codex":
      return "Codex";
    case "antigravity":
      return "Antigravity";
    case "pi":
      return "Pi";
    case "t3code":
      return "T3 Code";
  }
}

function sourceFromCandidate(
  source: AgentSessionProjectCandidate["sources"][number],
): ImportThreadSource {
  switch (source) {
    case "claudeAgent":
    case "codex":
    case "pi":
      return source;
  }
}

function threadsFromScans(
  scans: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly data: {
      readonly scannedAt: string;
      readonly candidates: ReadonlyArray<AgentSessionProjectCandidate>;
    } | null;
  }>,
  gt: ReturnType<typeof useGT>,
): ReadonlyArray<ImportableThread> {
  return scans.flatMap((scan) => {
    if (scan.data === null) return [];
    const scannedAt = scan.data.scannedAt;
    return scan.data.candidates.flatMap((candidate) =>
      candidate.sources.map((source) => ({
        id: `${scan.environmentId}:${candidate.path}:${source}`,
        source: sourceFromCandidate(source),
        title: candidate.title,
        preview: gt`${plural(
          { count: candidate.threadCount },
          {
            one: part`1 conversation found in ${{ path: candidate.path }}`,
            other: part`${{ count: candidate.threadCount }} conversations found in ${{ path: candidate.path }}`,
          },
        )}`,
        updatedAt: candidate.lastActiveAt ?? scannedAt,
        model: null,
        messageCount: candidate.threadCount,
        environmentId: scan.environmentId,
        projectId: candidate.projectId ?? null,
        workspaceRoot: candidate.path,
      })),
    );
  });
}

function threadMatches(thread: ImportableThread, query: string): boolean {
  if (query.length === 0) return true;
  const needle = query.toLowerCase();
  return (
    thread.title.toLowerCase().includes(needle) ||
    thread.preview.toLowerCase().includes(needle) ||
    sourceLabel(thread.source).toLowerCase().includes(needle) ||
    (thread.model?.toLowerCase().includes(needle) ?? false) ||
    thread.workspaceRoot.toLowerCase().includes(needle)
  );
}

/** The seed text used when context is copied into a brand-new conversation. */
export function buildImportedThreadContextPrompt(threads: ReadonlyArray<ImportableThread>): string {
  const sections = threads.map((thread) => {
    const transcript =
      thread.messages !== undefined && thread.messages.length > 0
        ? thread.messages
            .map((message) => `${message.role.toUpperCase()}: ${message.text}`)
            .join("\n\n")
        : `Preview: ${thread.preview}`;
    return [
      `Imported from ${sourceLabel(thread.source)} thread "${thread.title}".`,
      `Last updated: ${thread.updatedAt || "unknown"}.`,
      thread.model === null ? "" : `Model: ${thread.model}.`,
      "",
      transcript,
    ]
      .filter((line) => line.length > 0)
      .join("\n");
  });
  return [
    "Context imported from another agent conversation.",
    "This is a new conversation. The original thread has not been modified or deleted.",
    "",
    sections.join("\n\n---\n\n"),
  ].join("\n");
}

function ImportThreadsDialog({ request }: { request: ImportThreadsDialogRequest }) {
  const gt = useGT();
  const filterId = useId();
  const { environments } = useEnvironments();
  const scans = useProjectScans(environments.map((environment) => environment.environmentId));
  const importThreads = useAtomCommand(agentSessionImport, { reportFailure: false });
  const handleNewThread = useNewThreadHandler();

  const discovered = request.threads ?? threadsFromScans(scans, gt);
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<"continue" | "new-conversation" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visible = discovered.filter((thread) => threadMatches(thread, query.trim()));
  const selected = discovered.filter((thread) => selectedIds.has(thread.id));
  const canRunContinue =
    selected.length > 0 && selected.every((thread) => thread.projectId !== null);
  const canRunNewConversation =
    selected.length > 0 && selected.every((thread) => thread.projectId !== null);
  const scanning = request.threads === undefined && scans.some((scan) => scan.isPending);

  const toggle = (thread: ImportableThread, checked: boolean) => {
    const next = new Set(selectedIds);
    if (checked) next.add(thread.id);
    else next.delete(thread.id);
    setSelectedIds(next);
    setError(null);
  };

  const toggleVisible = () => {
    const allVisibleSelected =
      visible.length > 0 && visible.every((thread) => selectedIds.has(thread.id));
    const next = new Set(selectedIds);
    for (const thread of visible) {
      if (allVisibleSelected) next.delete(thread.id);
      else next.add(thread.id);
    }
    setSelectedIds(next);
    setError(null);
  };

  const continueOriginal = async () => {
    if (busy !== null || !canRunContinue) return;
    setBusy("continue");
    setError(null);
    try {
      for (const thread of selected) {
        if (thread.projectId === null) continue;
        const result = await importThreads({
          environmentId: thread.environmentId,
          input: {
            projectId: thread.projectId,
            ...(thread.workspaceRoot.length > 0
              ? { expectedWorkspaceRoot: thread.workspaceRoot }
              : {}),
          },
        });
        if (result._tag !== "Success") {
          setError(
            gt`Could not continue the selected thread. Its original history was left untouched.`,
          );
          setBusy(null);
          return;
        }
      }
      request.onImported?.({ workflow: "continue", threads: selected });
      close();
    } catch {
      setError(
        gt`Could not continue the selected thread. Its original history was left untouched.`,
      );
      setBusy(null);
    }
  };

  const importIntoNewConversation = async () => {
    if (busy !== null || !canRunNewConversation) return;
    const target = selected[0];
    if (target?.projectId === null || target === undefined) return;
    setBusy("new-conversation");
    setError(null);
    try {
      const opened = await handleNewThread(
        scopeProjectRef(target.environmentId, target.projectId),
        { prompt: buildImportedThreadContextPrompt(selected) },
      );
      if (opened === null) {
        setError(gt`Open a project before importing context into a new conversation.`);
        setBusy(null);
        return;
      }
      request.onImported?.({ workflow: "new-conversation", threads: selected });
      close();
    } catch {
      setError(gt`Could not open a new conversation. The original thread was left untouched.`);
      setBusy(null);
    }
  };

  const allVisibleSelected =
    visible.length > 0 && visible.every((thread) => selectedIds.has(thread.id));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{gt`Import threads`}</DialogTitle>
          <DialogDescription>
            {gt`Bring conversations from Claude Code, Codex, Antigravity, or T3 Code into VENATOR. Choose whether to continue the original thread or copy its context into a new conversation.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Input
                id={filterId}
                type="search"
                placeholder={gt`Filter threads`}
                aria-label={gt`Filter threads`}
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
            </div>

            {discovered.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {scanning
                  ? gt`Looking for conversations from other agents…`
                  : gt`No conversations from other agents were found.`}
              </p>
            ) : visible.length === 0 ? (
              <p className="text-muted-foreground text-sm">{gt`No threads match this filter.`}</p>
            ) : (
              <div className="max-h-80 overflow-y-auto rounded-md border">
                {visible.map((thread) => (
                  <label
                    key={thread.id}
                    className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm not-last:border-b has-disabled:cursor-not-allowed has-disabled:opacity-64"
                  >
                    <Checkbox
                      className="mt-0.5"
                      checked={selectedIds.has(thread.id)}
                      disabled={busy !== null}
                      onCheckedChange={(checked) => toggle(thread, checked)}
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium">{thread.title}</span>
                        <span className="shrink-0 rounded border px-1.5 py-px text-3xs text-muted-foreground uppercase tracking-wide">
                          {sourceLabel(thread.source)}
                        </span>
                        {thread.projectId === null ? (
                          <span className="shrink-0 text-muted-foreground text-2xs">
                            {gt`No VENATOR project`}
                          </span>
                        ) : null}
                      </span>
                      <span className="truncate text-muted-foreground text-xs">
                        {thread.preview}
                      </span>
                      <span className="flex items-center gap-2 text-muted-foreground text-2xs tabular-nums">
                        <span>{thread.updatedAt}</span>
                        <span aria-hidden>·</span>
                        <span>
                          {thread.messageCount === 1
                            ? gt`1 message`
                            : gt`${thread.messageCount} messages`}
                        </span>
                        {thread.model === null ? null : (
                          <>
                            <span aria-hidden>·</span>
                            <span className="truncate">{thread.model}</span>
                          </>
                        )}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            )}

            <p className="text-muted-foreground text-xs">
              {gt`Continuing a thread imports its history into its VENATOR project. Importing context only seeds a new draft; the original conversation is never changed, moved, or deleted.`}
            </p>
            {error === null ? null : <p className="text-destructive-foreground text-sm">{error}</p>}
          </div>
        </DialogPanel>
        <DialogFooter>
          <span className="me-auto self-center text-muted-foreground text-xs">
            {selected.length === 1 ? gt`1 selected` : gt`${selected.length} selected`}
          </span>
          <Button type="button" variant="outline" disabled={busy !== null} onClick={() => close()}>
            {gt`Cancel`}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!canRunNewConversation || busy !== null}
            onClick={() => void importIntoNewConversation()}
          >
            {busy === "new-conversation" ? gt`Opening…` : gt`Import context into new conversation`}
          </Button>
          <Button
            type="button"
            disabled={!canRunContinue || busy !== null}
            onClick={() => void continueOriginal()}
          >
            {busy === "continue" ? gt`Continuing…` : gt`Continue original thread`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
