import { describe, expect, it } from "vite-plus/test";
import type * as EffectAcpSchema from "effect-acp/compat";

import {
  acpCommandIsGuardedDelete,
  acpPermissionDisposition,
  acpRequestIsGuardedDelete,
  type AcpRuntimePolicy,
} from "@t3tools/provider-acp/server/clientPolicy";
import { classifyDeleteCommand } from "@t3tools/shared/deleteGuard";
import { decide } from "./classify.ts";

const WORKSPACE_ROOT = "E:\\vanator-ADE";
const SUB_WORKTREE = "E:\\vanator-ADE\\wt-d7";

const FULL_ACCESS_POLICY: AcpRuntimePolicy = {
  runtimeMode: "full-access",
  cwd: SUB_WORKTREE,
  workspace: { extraRoots: [WORKSPACE_ROOT] },
};

const APPROVAL_REQUIRED_POLICY: AcpRuntimePolicy = {
  runtimeMode: "approval-required",
  cwd: SUB_WORKTREE,
};

function makeExecuteRequest(
  command: string,
  cwd = SUB_WORKTREE,
): EffectAcpSchema.RequestPermissionRequest {
  return {
    sessionId: "sess-1",
    toolCall: {
      toolCallId: "tc-1",
      kind: "execute",
      title: `Run \`${command}\``,
      rawInput: { CommandLine: command, Cwd: cwd },
    },
    options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
  };
}

function makeEditRequest(filePath: string): EffectAcpSchema.RequestPermissionRequest {
  return {
    sessionId: "sess-1",
    toolCall: {
      toolCallId: "tc-2",
      kind: "edit",
      title: `Edit ${filePath}`,
      rawInput: { filePath },
    },
    options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
  };
}

describe("VENATOR native T3 Code autonomous execution & security boundaries", () => {
  it("1. allows reading/inspecting project files without repeated approval in full-access", () => {
    const readReq: EffectAcpSchema.RequestPermissionRequest = {
      sessionId: "sess-1",
      toolCall: {
        toolCallId: "tc-read",
        kind: "read",
        title: "Read DesktopWindow.ts",
        rawInput: { filePath: `${SUB_WORKTREE}\\apps\\desktop\\src\\window\\DesktopWindow.ts` },
      },
      options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
    };
    expect(acpPermissionDisposition(FULL_ACCESS_POLICY, readReq)).toBe("allow");
  });

  it("2. allows editing authorized project files without repeated approval", () => {
    const editReq = makeEditRequest(`${SUB_WORKTREE}\\apps\\web\\src\\components\\Sidebar.tsx`);
    expect(acpPermissionDisposition(FULL_ACCESS_POLICY, editReq)).toBe("allow");
    expect(
      acpPermissionDisposition({ runtimeMode: "auto-accept-edits", cwd: SUB_WORKTREE }, editReq),
    ).toBe("allow");
  });

  it("3. allows ordinary tests, builds, lint, typecheck, and relative node_modules/.bin/*.cmd without stopping", () => {
    const ordinaryCommands = [
      "git status -sb",
      "git diff --stat",
      'git commit -m "feat: test"',
      "git push origin vanator/features-v1.1",
      "pnpm test",
      "vp test run src/app/DesktopUserData.test.ts",
      "vp test run apps/desktop/src/app/DesktopUserData.test.ts",
      "node_modules\\.bin\\vp.cmd test run apps/web/src/components/Sidebar.test.ts",
    ];
    for (const command of ordinaryCommands) {
      const req = makeExecuteRequest(command);
      expect(acpPermissionDisposition(FULL_ACCESS_POLICY, req)).toBe("allow");
      expect(acpRequestIsGuardedDelete(FULL_ACCESS_POLICY, req, "win32")).toBe(false);
    }
  });

  it("4 & 5. allows multi-step workspace workflows continuously without per-step confirmation", () => {
    const steps = [
      makeEditRequest(`${SUB_WORKTREE}\\apps\\desktop\\src\\app\\DesktopUserData.ts`),
      makeExecuteRequest("vp test run apps/desktop/src/app/DesktopUserData.test.ts"),
      makeExecuteRequest("git add apps/desktop/src/app/DesktopUserData.ts"),
      makeExecuteRequest('git commit -m "fix(desktop): isolate VENATOR userData"'),
      makeExecuteRequest("git push origin vanator/features-v1.1"),
    ];
    for (const step of steps) {
      expect(acpPermissionDisposition(FULL_ACCESS_POLICY, step)).toBe("allow");
      expect(acpRequestIsGuardedDelete(FULL_ACCESS_POLICY, step, "win32")).toBe(false);
    }
  });

  it("runs an agent's own scratch script without a prompt but keeps deletes guarded", () => {
    const brain =
      "C:\\Users\\tarek\\.t3\\userdata\\providers\\antigravity\\abc\\antigravity-acp\\brain";
    const script = makeExecuteRequest(`node ${brain}\\sess\\scratch\\merge-i18n.mjs`);

    expect(acpPermissionDisposition(FULL_ACCESS_POLICY, script)).toBe("allow");
    // Before: a script outside the thread's folders was held for the user (the Antigravity stall).
    expect(acpRequestIsGuardedDelete(FULL_ACCESS_POLICY, script, "win32")).toBe(true);
    // Now: the agent's own scratch area is a legitimate place to run its helper scripts from.
    expect(acpRequestIsGuardedDelete(FULL_ACCESS_POLICY, script, "win32", [brain])).toBe(false);

    // The grant is for running scripts only: deletes there, and scripts from anywhere else, still ask.
    const del = makeExecuteRequest(`Remove-Item -Recurse -Force ${brain}\\sess`);
    expect(acpRequestIsGuardedDelete(FULL_ACCESS_POLICY, del, "win32", [brain])).toBe(true);
    const other = makeExecuteRequest("node C:\\Users\\tarek\\Downloads\\x.mjs");
    expect(acpRequestIsGuardedDelete(FULL_ACCESS_POLICY, other, "win32", [brain])).toBe(true);
  });

  it("keeps asking when a relative script path would escape the workspace if its cd failed", () => {
    // `cd sub; ..\..\x` still runs x from the original directory when the cd fails, so the guard
    // cannot tell it from an escape. The same work from the workspace root is allowed (test 3).
    const req = makeExecuteRequest(
      "cd apps\\desktop; ..\\..\\node_modules\\.bin\\vp.cmd test run src/app/DesktopUserData.test.ts",
    );
    expect(acpRequestIsGuardedDelete(FULL_ACCESS_POLICY, req, "win32")).toBe(true);
  });

  it("6. still requires approval / blocks genuine destructive deletes outside the workspace", () => {
    expect(
      acpCommandIsGuardedDelete(
        FULL_ACCESS_POLICY,
        { command: "Remove-Item -Recurse -Force C:\\Users\\tarek\\Documents\\important" },
        "win32",
      ),
    ).toBe(true);
    expect(
      classifyDeleteCommand({
        command: "rm -rf /etc/important",
        hookCwd: "/workspace/app",
        roots: ["/workspace/app"],
        platform: "linux",
      }).kind,
    ).toBe("deny");
  });

  it("7. keeps restricted/denied operations enforced (approval-required asks, read-only denies, password/host refused)", () => {
    const execReq = makeExecuteRequest("pnpm test");
    expect(acpPermissionDisposition(APPROVAL_REQUIRED_POLICY, execReq)).toBe("ask");
    expect(
      acpPermissionDisposition(
        {
          runtimeMode: "full-access",
          cwd: SUB_WORKTREE,
          sandboxPolicy: { type: "readOnly" },
        },
        execReq,
      ),
    ).toBe("deny");

    // Desktop policy still requires approval for VENATOR's own window and refuses password fields
    expect(
      decide({
        tool: "Click",
        args: { loc: [100, 100] },
        target: { windowTitle: "VENATOR", processName: "VENATOR.exe" },
        level: "full",
        allowlist: ["venator.exe"],
        sensitiveApps: [],
        screenshotConsent: true,
        hostApps: ["C:\\Program Files\\VENATOR\\VENATOR.exe"],
      }).kind,
    ).toBe("ask");

    expect(
      decide({
        tool: "Type",
        args: { loc: [100, 100], text: "secret" },
        target: { processName: "chrome.exe", isPassword: true },
        level: "full",
        allowlist: ["chrome.exe"],
        sensitiveApps: [],
        screenshotConsent: true,
      }).kind,
    ).toBe("ask");

    expect(
      decide({
        tool: "Powershell",
        args: { command: "whoami" },
        level: "full",
        allowlist: [],
        sensitiveApps: [],
        screenshotConsent: true,
      }).kind,
    ).toBe("refuse");
  });

  it("8. preserves existing T3 Code permission modes consistently", () => {
    const editOutside = makeEditRequest("C:\\Windows\\System32\\drivers\\etc\\hosts");
    expect(
      acpPermissionDisposition(
        { runtimeMode: "auto-accept-edits", cwd: SUB_WORKTREE },
        editOutside,
      ),
    ).toBe("ask");
  });
});
