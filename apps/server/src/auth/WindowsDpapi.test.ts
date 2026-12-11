import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import {
  isWindowsDpapiProtected,
  protectWindowsSecret,
  unprotectWindowsSecret,
} from "./WindowsDpapi.ts";

describe("WindowsDpapi", () => {
  it("passes through unchanged on non-Windows platforms and reads legacy plaintext", () => {
    const raw = new TextEncoder().encode("legacy-plaintext-token");
    assert.isFalse(isWindowsDpapiProtected(raw));
    assert.deepEqual(protectWindowsSecret(raw, "linux"), raw);
    assert.deepEqual(unprotectWindowsSecret(raw, "linux"), raw);
  });

  it("refuses decrypting a DPAPI-framed blob on non-Windows platforms", () => {
    const fakeFramed = new TextEncoder().encode("T3DPAPI1ciphertext");
    assert.isTrue(isWindowsDpapiProtected(fakeFramed));
    assert.throws(() => unprotectWindowsSecret(fakeFramed, "darwin"), /non-Windows/);
  });

  describe.runIf(HostProcess.Platform.defaultValue() === "win32")("on Windows", () => {
    it("round-trips secrets through CryptProtectData / CryptUnprotectData", () => {
      const secret = new TextEncoder().encode("sk-ant-api03-venator-dpapi-test-secret");
      const protectedBytes = protectWindowsSecret(secret, "win32");

      assert.isTrue(isWindowsDpapiProtected(protectedBytes));
      assert.isFalse(Buffer.from(protectedBytes).includes(Buffer.from(secret)));
      assert.deepEqual(unprotectWindowsSecret(protectedBytes, "win32"), secret);
    });

    it("round-trips empty payloads and rejects tampered ciphertext", () => {
      const emptyProtected = protectWindowsSecret(new Uint8Array(0), "win32");
      assert.isTrue(isWindowsDpapiProtected(emptyProtected));
      assert.strictEqual(unprotectWindowsSecret(emptyProtected, "win32").byteLength, 0);

      const tampered = Uint8Array.from(emptyProtected);
      tampered[tampered.byteLength - 1] = (tampered[tampered.byteLength - 1] ?? 0) ^ 0xff;
      assert.throws(() => unprotectWindowsSecret(tampered, "win32"), /CryptUnprotectData/);
    });

    it.effect(
      "persists DPAPI-protected secrets in ServerSecretStore while reading legacy plaintext",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "venator-dpapi-store-" });
          const configLayer = ServerConfig.ServerConfig.layerTest(baseDir, {
            prefix: "venator-dpapi-",
          });
          const storeLayer = ServerSecretStore.layer.pipe(
            Layer.provideMerge(configLayer),
            Layer.provideMerge(NodeServices.layer),
            Layer.provideMerge(NodeCrypto.layer),
          );

          yield* Effect.gen(function* () {
            const store = yield* ServerSecretStore.ServerSecretStore;
            const config = yield* ServerConfig.ServerConfig;
            const plaintext = new TextEncoder().encode("top-secret-provider-credential");
            yield* store.set("provider-token", plaintext);

            // Raw bytes on disk must be DPAPI-framed and never contain plaintext.
            const rawOnDisk = yield* fs.readFile(
              path.join(config.secretsDir, "provider-token.bin"),
            );
            assert.isTrue(isWindowsDpapiProtected(rawOnDisk));
            assert.isFalse(Buffer.from(rawOnDisk).includes(Buffer.from(plaintext)));

            // Round-trip read decrypts transparently.
            const readBack = yield* store.get("provider-token");
            assert.deepEqual(Option.getOrThrow(readBack), plaintext);

            // Legacy unframed plaintext file written by older builds remains readable
            // and is transparently upgraded to DPAPI-framed ciphertext on disk.
            const legacyPlaintext = new TextEncoder().encode("legacy-pre-dpapi-token");
            const legacyPath = path.join(config.secretsDir, "legacy-token.bin");
            yield* fs.writeFile(legacyPath, legacyPlaintext);
            const legacyRead = yield* store.get("legacy-token");
            assert.deepEqual(Option.getOrThrow(legacyRead), legacyPlaintext);

            const migratedOnDisk = yield* fs.readFile(legacyPath);
            assert.isTrue(isWindowsDpapiProtected(migratedOnDisk));
            assert.isFalse(Buffer.from(migratedOnDisk).includes(Buffer.from(legacyPlaintext)));
          }).pipe(Effect.provide(storeLayer));
        }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    );
  });
});
