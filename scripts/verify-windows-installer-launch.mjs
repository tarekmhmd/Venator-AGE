#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

function defaultGetJson(url) {
  return new Promise((resolve, reject) => {
    NodeHttp.get(url, (res) => {
      let data = "";
      res.on("data", (chunk) => {
        data += chunk;
      });
      res.on("end", () => {
        try {
          resolve(JSON.parse(data));
        } catch (error) {
          reject(error);
        }
      });
    }).on("error", reject);
  });
}

function defaultSendCdp(wsUrl, method, params = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id === 1) {
        ws.close();
        if (msg.error) {
          reject(new Error(`CDP ${method} error: ${JSON.stringify(msg.error)}`));
          return;
        }
        resolve(msg.result);
      }
    };
    ws.onerror = (event) =>
      reject(new Error(`CDP websocket error for ${method}: ${String(event)}`));
  });
}

function defaultReadDpapiSecrets(userDataDir) {
  const secretsDir = NodePath.join(userDataDir, "secrets");
  const bins = NodeFS.existsSync(secretsDir)
    ? NodeFS.readdirSync(secretsDir).filter((file) => file.endsWith(".bin"))
    : [];
  return bins.map((file) => {
    const buf = NodeFS.readFileSync(NodePath.join(secretsDir, file));
    return {
      file,
      size: buf.length,
      magic: buf.subarray(0, 8).toString("ascii"),
    };
  });
}

export async function runVerifyLaunch(options) {
  const {
    exePath,
    port,
    shotPath,
    userDataDir,
    expectedTitlePrefix = "VENATOR",
    maxWaitAttempts = 60,
    pollIntervalMs = 500,
    settleMs = 7000,
    cleanupWaitMs = 1500,
    spawnImpl = NodeChildProcess.spawn,
    getJsonImpl = defaultGetJson,
    sendCdpImpl = defaultSendCdp,
    readSecretsImpl = defaultReadDpapiSecrets,
    writeFileImpl = (filePath, data) => NodeFS.writeFileSync(filePath, data),
  } = options;

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  let child = null;
  let stderr = "";
  let childExitCode = null;
  let spawnError = null;
  let primaryError = null;
  let cleanupError = null;
  let resultPayload = null;

  try {
    child = spawnImpl(exePath, [`--remote-debugging-port=${port}`], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on?.("error", (error) => {
      spawnError = error;
    });
    child.on?.("exit", (code) => {
      childExitCode = code;
    });

    let target = null;
    for (let i = 0; i < maxWaitAttempts; i += 1) {
      if (spawnError) {
        throw new Error(`Failed to spawn ${exePath}: ${spawnError.message}`);
      }
      if (childExitCode !== null) {
        throw new Error(
          `Process exited prematurely with code ${childExitCode} before CDP became ready. stderr=${stderr.slice(-800)}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
      try {
        const list = await getJsonImpl(`http://127.0.0.1:${port}/json/list`);
        const page = list.find(
          (entry) => entry.type === "page" && entry.url && !entry.url.startsWith("devtools://"),
        );
        if (page) {
          target = page;
          break;
        }
      } catch {
        // Keep polling until CDP responds or attempts are exhausted.
      }
    }

    if (!target) {
      throw new Error(
        `Timed out waiting for CDP target on port ${port}. stderr=${stderr.slice(-800)}`,
      );
    }

    if (settleMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, settleMs));
    }

    const evalRes = await sendCdpImpl(target.webSocketDebuggerUrl, "Runtime.evaluate", {
      expression:
        "JSON.stringify({ title: document.title, href: location.href, hasSvg: !!document.querySelector('svg'), bodySample: (document.body.innerText || '').slice(0, 240) })",
      returnByValue: true,
    });
    const rawValue = evalRes?.result?.value;
    if (typeof rawValue !== "string") {
      throw new Error(`Unexpected Runtime.evaluate result: ${JSON.stringify(evalRes)}`);
    }
    const pageState = JSON.parse(rawValue);
    if (!pageState.title || !pageState.title.startsWith(expectedTitlePrefix)) {
      throw new Error(
        `Expected title starting with ${JSON.stringify(expectedTitlePrefix)}, got ${JSON.stringify(pageState.title)}`,
      );
    }

    const shot = await sendCdpImpl(target.webSocketDebuggerUrl, "Page.captureScreenshot", {
      format: "png",
    });
    if (!shot?.data) {
      throw new Error("Page.captureScreenshot returned no image data");
    }
    writeFileImpl(shotPath, Buffer.from(shot.data, "base64"));

    const dpapi = readSecretsImpl(userDataDir);
    if (dpapi.length === 0 || !dpapi.every((entry) => entry.magic === "T3DPAPI1")) {
      throw new Error(`Expected DPAPI T3DPAPI1 secrets, got: ${JSON.stringify(dpapi)}`);
    }

    resultPayload = {
      ok: true,
      exitCode: 0,
      pageState,
      dpapi,
    };
  } catch (error) {
    primaryError = error instanceof Error ? error : new Error(String(error));
  } finally {
    if (child) {
      try {
        child.kill();
      } catch (error) {
        cleanupError = error instanceof Error ? error : new Error(String(error));
      }
    }
    if (cleanupWaitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, cleanupWaitMs));
    }
  }

  if (primaryError) {
    return {
      ok: false,
      exitCode: 1,
      error: primaryError.message,
      ...(cleanupError ? { cleanupError: cleanupError.message } : {}),
    };
  }

  if (cleanupError) {
    return {
      ...resultPayload,
      cleanupError: cleanupError.message,
    };
  }

  return resultPayload;
}

const isMain =
  process.argv[1] &&
  NodePath.resolve(process.argv[1]) === NodePath.resolve(NodeURL.fileURLToPath(import.meta.url));

if (isMain) {
  const [exePath, portArg, shotPath, userDataDir, expectedTitlePrefix] = process.argv.slice(2);
  if (!exePath || !portArg || !shotPath || !userDataDir) {
    console.error(
      "Usage: node scripts/verify-windows-installer-launch.mjs <exePath> <port> <shotPath> <userDataDir> [expectedTitlePrefix]",
    );
    process.exitCode = 1;
  } else {
    const result = await runVerifyLaunch({
      exePath,
      port: Number(portArg),
      shotPath,
      userDataDir,
      expectedTitlePrefix: expectedTitlePrefix || "VENATOR",
    });
    if (result.cleanupError) {
      console.error(`[verify-windows-installer-launch] cleanup warning: ${result.cleanupError}`);
    }
    if (!result.ok) {
      console.error(`[verify-windows-installer-launch] failed: ${result.error}`);
    }
    console.log(JSON.stringify(result));
    process.exitCode = result.exitCode;
  }
}
