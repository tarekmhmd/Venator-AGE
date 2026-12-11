import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";

import * as DesktopWindow from "../window/DesktopWindow.ts";
import { focusWindow, listWindows, openNewWindow } from "./methods/window.ts";
import { isRegisteredWindowSender, registerWindowSender } from "./WindowRegistry.ts";

function makeWindow(id: number) {
  const mainFrame = { frame: id };
  let destroyed = false;
  const window = {
    isDestroyed: () => destroyed,
    webContents: { id, mainFrame },
  };
  return {
    window: window as unknown as Electron.BrowserWindow,
    mainFrame,
    destroy: () => {
      destroyed = true;
    },
  };
}

describe("WindowRegistry", () => {
  it("trusts only the top frame of registered, live windows", () => {
    const first = makeWindow(701);
    const second = makeWindow(702);
    const unregisterFirst = registerWindowSender(first.window);
    registerWindowSender(second.window);

    assert.isTrue(isRegisteredWindowSender({ sender: { id: 701 }, senderFrame: first.mainFrame }));
    assert.isTrue(isRegisteredWindowSender({ sender: { id: 702 }, senderFrame: second.mainFrame }));
    // A subframe or a frame of another window is not the window's own top frame.
    assert.isFalse(isRegisteredWindowSender({ sender: { id: 701 }, senderFrame: { frame: 0 } }));
    assert.isFalse(
      isRegisteredWindowSender({ sender: { id: 701 }, senderFrame: second.mainFrame }),
    );
    // Unknown webContents (webviews, pop-outs, other apps' windows) are never trusted.
    assert.isFalse(isRegisteredWindowSender({ sender: { id: 12345 } }));

    unregisterFirst();
    assert.isFalse(isRegisteredWindowSender({ sender: { id: 701 }, senderFrame: first.mainFrame }));
    second.destroy();
    assert.isFalse(
      isRegisteredWindowSender({ sender: { id: 702 }, senderFrame: second.mainFrame }),
    );
  });

  it.effect(
    "rejects window management IPC from unregistered senders without touching windows",
    () =>
      Effect.gen(function* () {
        const open = vi.fn();
        const list = vi.fn();
        const focus = vi.fn();
        const layer = Layer.mock(DesktopWindow.DesktopWindow)({
          openNewWindow: Effect.sync(() => {
            open();
            return { windowId: 1 };
          }),
          listWindows: Effect.sync(() => {
            list();
            return [];
          }),
          focusWindow: () =>
            Effect.sync(() => {
              focus();
              return true;
            }),
        });
        const untrusted = { sender: { id: 424242 } };

        yield* Effect.gen(function* () {
          for (const exit of [
            yield* Effect.exit(openNewWindow.handler(undefined, untrusted)),
            yield* Effect.exit(listWindows.handler(undefined, untrusted)),
            yield* Effect.exit(focusWindow.handler(1, untrusted)),
            // No sender at all is also untrusted.
            yield* Effect.exit(openNewWindow.handler(undefined, undefined as never)),
          ]) {
            assert.isTrue(Exit.isFailure(exit));
          }
        }).pipe(Effect.provide(layer));

        assert.equal(open.mock.calls.length, 0);
        assert.equal(list.mock.calls.length, 0);
        assert.equal(focus.mock.calls.length, 0);
      }),
  );

  it.effect("serves window management IPC from a registered window", () =>
    Effect.gen(function* () {
      const trusted = makeWindow(801);
      const unregister = registerWindowSender(trusted.window);
      const layer = Layer.mock(DesktopWindow.DesktopWindow)({
        openNewWindow: Effect.succeed({ windowId: 7 }),
        listWindows: Effect.succeed([{ id: 7, title: "VENATOR", focused: true }]),
        focusWindow: (windowId) => Effect.succeed(windowId === 7),
      });
      const event = { sender: { id: 801 }, senderFrame: trusted.mainFrame };

      yield* Effect.gen(function* () {
        assert.deepEqual(yield* openNewWindow.handler(undefined, event), { windowId: 7 });
        assert.deepEqual(yield* listWindows.handler(undefined, event), [
          { id: 7, title: "VENATOR", focused: true },
        ]);
        assert.isTrue(yield* focusWindow.handler(7, event));
        assert.isFalse(yield* focusWindow.handler(8, event));
      }).pipe(Effect.provide(layer));
      unregister();
    }),
  );
});
