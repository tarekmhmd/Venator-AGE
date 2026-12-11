import type * as Electron from "electron";

/**
 * Process-wide record of the live main VENATOR BrowserWindows, keyed by their renderer's
 * `webContents.id`. IPC sender guards consult it so every registered window (not only the
 * most recently focused one) may call desktop IPC, while unknown senders stay rejected.
 */
const registeredWindows = new Map<number, Electron.BrowserWindow>();

export function registerWindowSender(window: Electron.BrowserWindow): () => void {
  const webContentsId = window.webContents.id;
  registeredWindows.set(webContentsId, window);
  return () => {
    if (registeredWindows.get(webContentsId) === window) registeredWindows.delete(webContentsId);
  };
}

export function findRegisteredWindow(webContentsId: number): Electron.BrowserWindow | undefined {
  const window = registeredWindows.get(webContentsId);
  if (window === undefined || window.isDestroyed()) return undefined;
  return window;
}

/**
 * A sender is trusted only when it is the top frame of a registered VENATOR window's renderer.
 * Subframes, webviews, pop-outs and unknown webContents are rejected.
 */
export function isRegisteredWindowSender(event: {
  readonly sender: { readonly id: number };
  readonly senderFrame?: unknown;
}): boolean {
  const window = findRegisteredWindow(event.sender.id);
  if (window === undefined) return false;
  return event.senderFrame === undefined || window.webContents.mainFrame === event.senderFrame;
}
