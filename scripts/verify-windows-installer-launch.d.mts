export interface VerifyLaunchCdpTarget {
  readonly type: string;
  readonly url?: string;
  readonly webSocketDebuggerUrl: string;
}

export interface VerifyLaunchChild {
  readonly stderr?: {
    on(event: "data", listener: (chunk: { toString(): string }) => void): unknown;
  } | null;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  kill(signal?: string): unknown;
}

export interface VerifyLaunchOptions {
  readonly exePath: string;
  readonly port: number;
  readonly shotPath: string;
  readonly userDataDir: string;
  readonly expectedTitlePrefix?: string;
  readonly maxWaitAttempts?: number;
  readonly pollIntervalMs?: number;
  readonly settleMs?: number;
  readonly cleanupWaitMs?: number;
  readonly spawnImpl?: (
    exePath: string,
    args: ReadonlyArray<string>,
    options: object,
  ) => VerifyLaunchChild;
  readonly getJsonImpl?: (url: string) => Promise<ReadonlyArray<VerifyLaunchCdpTarget>>;
  readonly sendCdpImpl?: (
    webSocketUrl: string,
    method: string,
    params?: object,
  ) => Promise<{ readonly result?: { readonly value?: string }; readonly data?: string }>;
  readonly readSecretsImpl?: (
    userDataDir: string,
  ) => ReadonlyArray<{ readonly file: string; readonly size: number; readonly magic: string }>;
  readonly writeFileImpl?: (filePath: string, data: Buffer) => void;
}

export interface VerifyLaunchResult {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly error?: string;
  readonly cleanupError?: string;
}

export function runVerifyLaunch(options: VerifyLaunchOptions): Promise<VerifyLaunchResult>;
