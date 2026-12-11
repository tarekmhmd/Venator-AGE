import { redirect, useLocation } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../test/render";
import { useCommitOnBlur } from "../hooks/useCommitOnBlur";
import { AppRouteModal } from "./AppRouteModal";

vi.mock("./chat/GlobalVoiceInputIndicator", () => ({ GlobalVoiceInputIndicator: () => null }));

function CommitOnBlurField({ onCommit }: { onCommit: (next: string) => void }) {
  return <input aria-label="Instructions" {...useCommitOnBlur("", onCommit)} />;
}

describe("AppRouteModal", () => {
  it("commits a focused field when Esc closes it", async () => {
    const onCommit = vi.fn();
    await using _screen = await render(
      <AppRouteModal label="Settings">
        <CommitOnBlurField onCommit={onCommit} />
      </AppRouteModal>,
      { router: "/settings/general" },
    );

    await page.getByRole("textbox", { name: "Instructions" }).fill("Keep titles short");
    await userEvent.keyboard("{Escape}");

    expect(onCommit).toHaveBeenCalledWith("Keep titles short");
  });

  // regression: #42075. Navigation: Back (mod+[) leaves the Settings route without closing the dialog.
  it("commits a focused field when the route goes back", async () => {
    const onCommit = vi.fn();
    function SettingsRoute() {
      const pathname = useLocation({ select: (location) => location.pathname });
      return pathname.startsWith("/settings") ? (
        <AppRouteModal label="Settings">
          <CommitOnBlurField onCommit={onCommit} />
        </AppRouteModal>
      ) : null;
    }
    await using screen = await render(<SettingsRoute />, { router: "/" });
    // The app redirects /settings, and the router skips onBeforeNavigate after a redirect.
    screen.router!.routeTree.update({
      beforeLoad: ({ location }: { location: { pathname: string } }) => {
        if (location.pathname === "/settings") throw redirect({ to: "/settings/general" });
      },
    });
    await screen.router!.navigate({ to: "/settings" });

    await page.getByRole("textbox", { name: "Instructions" }).fill("Keep titles short");
    screen.router!.history.back();

    await expect.element(page.getByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
    expect(onCommit).toHaveBeenCalledWith("Keep titles short");
  });

  it("keeps a rail clickable and keyboard reachable inside the dialog", async () => {
    await page.viewport(1280, 800);
    const onRailClick = vi.fn();
    await using _screen = await render(
      <AppRouteModal
        label="Settings"
        rail={
          <nav aria-label="Rail" className="flex w-11 shrink-0 flex-col">
            <button type="button" aria-label="First" className="size-8" onClick={onRailClick} />
            <button type="button" aria-label="Second" className="size-8" />
          </nav>
        }
      >
        <p>Content</p>
      </AppRouteModal>,
      { router: "/settings/general" },
    );

    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect.element(dialog).toBeInTheDocument();
    const rail = document.querySelector<HTMLElement>('[role="dialog"] nav[aria-label="Rail"]')!;
    expect(rail).not.toBeNull();
    // The dialog docks to the left edge so the rail sits where the page's own rail is.
    expect(rail.getBoundingClientRect().left).toBe(0);

    for (const button of rail.querySelectorAll<HTMLElement>("button")) {
      const box = button.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      expect(button === top || button.contains(top)).toBe(true);
    }

    await page.getByRole("button", { name: "First" }).click();
    expect(onRailClick).toHaveBeenCalledTimes(1);

    // The click focused "First", so one Tab reaches the next rail button.
    await userEvent.tab();
    await expect.element(page.getByRole("button", { name: "Second" })).toHaveFocus();
  });
});
