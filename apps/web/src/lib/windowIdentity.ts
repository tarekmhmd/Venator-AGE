/** Desktop secondary windows load with `?windowId=<id>`; the first window has none. */
export function desktopWindowId(
  search: string = typeof window === "undefined" ? "" : window.location.search,
): string | null {
  return new URLSearchParams(search).get("windowId");
}

/**
 * Drafts are mapped per project in storage that every window shares. A secondary window keys
 * its own mapping so it never adopts, resets, or deletes the draft another window is showing.
 */
export function windowScopedDraftKey(logicalProjectKey: string): string {
  const windowId = desktopWindowId();
  return windowId === null ? logicalProjectKey : `${logicalProjectKey}@window:${windowId}`;
}
