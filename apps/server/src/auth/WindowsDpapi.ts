// @effect-diagnostics nodeBuiltinImport:off -- Windows DPAPI FFI uses Node's createRequire to lazy-load koffi on win32.
import * as NodeModule from "node:module";
import type * as Koffi from "koffi";

/** 8-byte ASCII magic header distinguishing DPAPI-protected secret blobs from legacy plaintext `.bin` files. */
const DPAPI_MAGIC = Buffer.from("T3DPAPI1", "ascii");
const CRYPTPROTECT_UI_FORBIDDEN = 0x1;

interface DpapiBlob {
  cbData: number;
  pbData: unknown;
}

interface DpapiBindings {
  readonly koffi: typeof Koffi;
  readonly cryptProtectData: (
    dataIn: DpapiBlob,
    description: string | null,
    optionalEntropy: null,
    reserved: null,
    promptStruct: null,
    flags: number,
    dataOut: DpapiBlob,
  ) => number;
  readonly cryptUnprotectData: (
    dataIn: DpapiBlob,
    descriptionOut: null,
    optionalEntropy: null,
    reserved: null,
    promptStruct: null,
    flags: number,
    dataOut: DpapiBlob,
  ) => number;
  readonly localFree: (ptr: unknown) => unknown;
}

let cachedBindings: DpapiBindings | undefined;

function loadDpapiBindings(): DpapiBindings {
  if (cachedBindings !== undefined) return cachedBindings;
  const require = NodeModule.createRequire(import.meta.url);
  const koffi = require("koffi") as typeof Koffi;
  const DataBlob = koffi.struct("VENATOR_DATA_BLOB", {
    cbData: "uint32",
    pbData: "void *",
  });
  const crypt32 = koffi.load("crypt32.dll");
  const kernel32 = koffi.load("kernel32.dll");

  const cryptProtectData = crypt32.func("CryptProtectData", "int", [
    koffi.pointer(DataBlob),
    "str16",
    "void *",
    "void *",
    "void *",
    "uint32",
    koffi.out(koffi.pointer(DataBlob)),
  ]) as DpapiBindings["cryptProtectData"];

  const cryptUnprotectData = crypt32.func("CryptUnprotectData", "int", [
    koffi.pointer(DataBlob),
    "void *",
    "void *",
    "void *",
    "void *",
    "uint32",
    koffi.out(koffi.pointer(DataBlob)),
  ]) as DpapiBindings["cryptUnprotectData"];

  const localFree = kernel32.func("LocalFree", "void *", ["void *"]) as DpapiBindings["localFree"];

  cachedBindings = { koffi, cryptProtectData, cryptUnprotectData, localFree };
  return cachedBindings;
}

export function isWindowsDpapiProtected(bytes: Uint8Array): boolean {
  if (bytes.byteLength < DPAPI_MAGIC.byteLength) return false;
  for (let i = 0; i < DPAPI_MAGIC.byteLength; i++) {
    if (bytes[i] !== DPAPI_MAGIC[i]) return false;
  }
  return true;
}

/**
 * Protects secret bytes with Windows DPAPI (current-user scope, no UI) on `win32`,
 * prefixed with `T3DPAPI1` so legacy plaintext files remain distinguishable.
 * On non-Windows platforms, returns the input bytes unchanged.
 */
export function protectWindowsSecret(
  plaintext: Uint8Array,
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Pure synchronous FFI helper; callers may pass platform explicitly in tests.
  platform: NodeJS.Platform = process.platform,
): Uint8Array {
  if (platform !== "win32") return plaintext;

  const { koffi, cryptProtectData, localFree } = loadDpapiBindings();
  // CryptProtectData accepts a non-null pointer even when cbData is 0.
  const inputBuf = plaintext.byteLength > 0 ? Buffer.from(plaintext) : Buffer.alloc(1);
  const inBlob: DpapiBlob = { cbData: plaintext.byteLength, pbData: inputBuf };
  const outBlob: DpapiBlob = { cbData: 0, pbData: null };

  try {
    const ok = cryptProtectData(
      inBlob,
      "VENATOR",
      null,
      null,
      null,
      CRYPTPROTECT_UI_FORBIDDEN,
      outBlob,
    );
    if (!ok || !outBlob.pbData) {
      throw new Error("Windows DPAPI CryptProtectData failed.");
    }

    try {
      const encrypted = koffi.decode(outBlob.pbData, "uint8_t", outBlob.cbData) as Uint8Array;
      const framed = new Uint8Array(DPAPI_MAGIC.byteLength + encrypted.byteLength);
      framed.set(DPAPI_MAGIC, 0);
      framed.set(encrypted, DPAPI_MAGIC.byteLength);
      return framed;
    } finally {
      localFree(outBlob.pbData);
    }
  } finally {
    inputBuf.fill(0);
  }
}

/**
 * Unprotects a `T3DPAPI1`-framed secret blob with Windows DPAPI on `win32`.
 * Unframed legacy plaintext bytes are returned unchanged for backward compatibility.
 */
export function unprotectWindowsSecret(
  stored: Uint8Array,
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Pure synchronous FFI helper; callers may pass platform explicitly in tests.
  platform: NodeJS.Platform = process.platform,
): Uint8Array {
  if (!isWindowsDpapiProtected(stored)) return stored;
  if (platform !== "win32") {
    throw new Error("Cannot decrypt a Windows DPAPI-protected secret on a non-Windows platform.");
  }

  const payload = stored.subarray(DPAPI_MAGIC.byteLength);
  if (payload.byteLength === 0) {
    throw new Error("Windows DPAPI payload is empty.");
  }

  const { koffi, cryptUnprotectData, localFree } = loadDpapiBindings();
  const inputBuf = Buffer.from(payload);
  const inBlob: DpapiBlob = { cbData: inputBuf.byteLength, pbData: inputBuf };
  const outBlob: DpapiBlob = { cbData: 0, pbData: null };

  const ok = cryptUnprotectData(inBlob, null, null, null, null, CRYPTPROTECT_UI_FORBIDDEN, outBlob);
  if (!ok) {
    throw new Error("Windows DPAPI CryptUnprotectData failed.");
  }

  try {
    if (outBlob.cbData === 0) {
      return new Uint8Array(0);
    }
    if (!outBlob.pbData) {
      throw new Error("Windows DPAPI CryptUnprotectData returned null buffer for non-empty data.");
    }
    const decrypted = koffi.decode(outBlob.pbData, "uint8_t", outBlob.cbData) as Uint8Array;
    return Uint8Array.from(decrypted);
  } finally {
    if (outBlob.pbData) {
      localFree(outBlob.pbData);
    }
  }
}
