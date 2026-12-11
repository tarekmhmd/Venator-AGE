import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as NodeEvents from "node:events";

import { runVerifyLaunch } from "./verify-windows-installer-launch.mjs";

function makeFakeChild(options?: { readonly killThrows?: Error }) {
  const emitter = new NodeEvents.EventEmitter();
  let killed = false;
  const stderr = new NodeEvents.EventEmitter();

  const child = Object.assign(emitter, {
    stderr,
    kill() {
      killed = true;
      if (options?.killThrows) {
        throw options.killThrows;
      }
      return true;
    },
    wasKilled() {
      return killed;
    },
    crash(code: number) {
      stderr.emit("data", Buffer.from("simulated crash"));
      emitter.emit("exit", code);
    },
  });
  return child;
}

describe("verify-windows-installer-launch", () => {
  it("returns exitCode 0 and cleans up on a valid launch", async () => {
    const fakeChild = makeFakeChild();
    let writtenShot: Buffer | null = null;

    const result = await runVerifyLaunch({
      exePath: "C:\\fake\\VENATOR.exe",
      port: 9233,
      shotPath: "C:\\fake\\shot.png",
      userDataDir: "C:\\fake\\userdata",
      expectedTitlePrefix: "VENATOR",
      pollIntervalMs: 1,
      settleMs: 0,
      cleanupWaitMs: 0,
      spawnImpl: () => fakeChild,
      getJsonImpl: async () => [
        { type: "page", url: "t3code://app/#/welcome", webSocketDebuggerUrl: "ws://127.0.0.1/1" },
      ],
      sendCdpImpl: async (_wsUrl: string, method: string) => {
        if (method === "Runtime.evaluate") {
          return {
            result: {
              value: JSON.stringify({
                title: "VENATOR",
                href: "t3code://app/#/welcome",
                hasSvg: true,
                bodySample: "VENATOR",
              }),
            },
          };
        }
        return { data: Buffer.from("png-bytes").toString("base64") };
      },
      readSecretsImpl: () => [{ file: "server-signing-key.bin", size: 284, magic: "T3DPAPI1" }],
      writeFileImpl: (_filePath: string, data: Buffer) => {
        writtenShot = data;
      },
    });

    assert.equal(result.ok, true);
    assert.equal(result.exitCode, 0);
    assert.equal(fakeChild.wasKilled(), true);
    assert.isNotNull(writtenShot);
  });

  it("returns non-zero and runs cleanup when subprocess exits prematurely", async () => {
    const fakeChild = makeFakeChild();

    const result = await runVerifyLaunch({
      exePath: "C:\\fake\\VENATOR.exe",
      port: 9233,
      shotPath: "C:\\fake\\shot.png",
      userDataDir: "C:\\fake\\userdata",
      maxWaitAttempts: 10,
      pollIntervalMs: 1,
      settleMs: 0,
      cleanupWaitMs: 0,
      spawnImpl: () => fakeChild,
      getJsonImpl: async () => {
        // The process dies while CDP is still not answering; the next poll must notice it.
        fakeChild.crash(42);
        throw new Error("ECONNREFUSED");
      },
    });

    assert.equal(result.ok, false);
    assert.equal(result.exitCode, 1);
    assert.include(result.error, "exited prematurely with code 42");
    assert.equal(fakeChild.wasKilled(), true);
  });

  it("preserves the original failure when cleanup also throws", async () => {
    const fakeChild = makeFakeChild({
      killThrows: new Error("EPERM during kill"),
    });

    const result = await runVerifyLaunch({
      exePath: "C:\\fake\\VENATOR.exe",
      port: 9233,
      shotPath: "C:\\fake\\shot.png",
      userDataDir: "C:\\fake\\userdata",
      maxWaitAttempts: 2,
      pollIntervalMs: 1,
      settleMs: 0,
      cleanupWaitMs: 0,
      spawnImpl: () => fakeChild,
      getJsonImpl: async () => [
        { type: "page", url: "t3code://app/", webSocketDebuggerUrl: "ws://127.0.0.1/1" },
      ],
      sendCdpImpl: async () => ({
        result: {
          value: JSON.stringify({ title: "T3 Code", href: "t3code://app/", hasSvg: true }),
        },
      }),
    });

    assert.equal(result.ok, false);
    assert.equal(result.exitCode, 1);
    assert.include(result.error, 'Expected title starting with "VENATOR"');
    assert.equal(result.cleanupError, "EPERM during kill");
    assert.equal(fakeChild.wasKilled(), true);
  });

  it.live("propagates a non-zero exit code from the CLI entrypoint on failure", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const scriptPath = path.resolve(import.meta.dirname, "verify-windows-installer-launch.mjs");
      const child = yield* spawner.spawn(
        ChildProcess.make(process.execPath, [
          scriptPath,
          "C:\\nonexistent\\missing-venator.exe",
          "19999",
          "shot.png",
          "userdata",
        ]),
      );
      const code = yield* child.exitCode;

      assert.notEqual(Number(code), 0);
      assert.equal(Number(code), 1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
