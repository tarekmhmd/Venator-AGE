/** Desktop secondary windows load with `?windowId=<id>`; the first window has none. */
export function isSecondaryDesktopWindow(search: string = window.location.search): boolean {
  return new URLSearchParams(search).has("windowId");
}
