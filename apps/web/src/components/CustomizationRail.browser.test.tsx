import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { CustomizationRail } from "./CustomizationRail";

async function mount(initialPath: string) {
  await page.viewport(1280, 800);
  const rootRoute = createRootRoute({
    component: () => <CustomizationRail />,
  });

  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => <div>home</div>,
  });
  const appearanceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/appearance",
    component: () => <div>appearance</div>,
  });
  const keybindingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/keybindings",
    component: () => <div>keybindings</div>,
  });
  const generalRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/general",
    component: () => <div>general</div>,
  });
  const providersRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/providers",
    component: () => <div>providers</div>,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      indexRoute,
      appearanceRoute,
      keybindingsRoute,
      generalRoute,
      providersRoute,
    ]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  });

  const screen = await render(<RouterProvider router={router} />, { router: false });
  return { router, screen };
}

describe("CustomizationRail", () => {
  it("renders 7 destinations with accessible labels and navigates to routes/hashes", async () => {
    const { router, screen } = await mount("/");
    try {
      const background = screen.getByRole("button", { name: "Background" });
      const themes = screen.getByRole("button", { name: "Themes" });
      const appearance = screen.getByRole("button", { name: "Appearance" });
      const layout = screen.getByRole("button", { name: "Layout" });
      const shortcuts = screen.getByRole("button", { name: "Keyboard shortcuts" });
      const general = screen.getByRole("button", { name: "General settings" });
      const profiles = screen.getByRole("button", { name: "Profiles & agents" });

      await expect.element(background).toBeVisible();
      await expect.element(themes).toBeVisible();
      await expect.element(appearance).toBeVisible();
      await expect.element(layout).toBeVisible();
      await expect.element(shortcuts).toBeVisible();
      await expect.element(general).toBeVisible();
      await expect.element(profiles).toBeVisible();

      await userEvent.click(background);
      await vi.waitFor(() => {
        expect(router.state.location.pathname).toBe("/settings/appearance");
        expect(router.state.location.hash).toBe("chat-background");
      });

      await userEvent.click(themes);
      await vi.waitFor(() => {
        expect(router.state.location.pathname).toBe("/settings/appearance");
        expect(router.state.location.hash).toBe("theme");
      });

      await userEvent.click(layout);
      await vi.waitFor(() => {
        expect(router.state.location.pathname).toBe("/settings/appearance");
        expect(router.state.location.hash).toBe("layout");
      });

      await userEvent.click(shortcuts);
      await vi.waitFor(() => {
        expect(router.state.location.pathname).toBe("/settings/keybindings");
      });

      await userEvent.click(general);
      await vi.waitFor(() => {
        expect(router.state.location.pathname).toBe("/settings/general");
      });

      await userEvent.click(profiles);
      await vi.waitFor(() => {
        expect(router.state.location.pathname).toBe("/settings/providers");
      });
    } finally {
      await screen.unmount();
      screen.container.remove();
    }
  });

  it("highlights active destination and toggles back to previous workspace route", async () => {
    const { router, screen } = await mount("/");
    try {
      const appearance = screen.getByRole("button", { name: "Appearance" });
      await userEvent.click(appearance);
      await vi.waitFor(() => {
        expect(router.state.location.pathname).toBe("/settings/appearance");
        expect(router.state.location.hash).toBe("appearance-surface");
      });

      const activeAppearance = screen.getByRole("button", { name: "Appearance" });
      await expect.element(activeAppearance).toHaveAttribute("aria-current", "page");
      await expect.element(activeAppearance).toHaveAttribute("data-active", "true");

      // Clicking active destination toggles back to previous non-settings route.
      await userEvent.click(activeAppearance);
      await vi.waitFor(() => {
        expect(router.state.location.pathname).toBe("/");
      });
    } finally {
      await screen.unmount();
      screen.container.remove();
    }
  });

  it("invokes desktopBridge.openNewWindow when available", async () => {
    const openNewWindow = vi.fn();
    const original = (window as unknown as { desktopBridge?: unknown }).desktopBridge;
    (window as unknown as { desktopBridge?: unknown }).desktopBridge = { openNewWindow };
    const { screen } = await mount("/");
    try {
      const newWindow = screen.getByRole("button", { name: "New window" });
      await expect.element(newWindow).toBeVisible();
      await userEvent.click(newWindow);
      expect(openNewWindow).toHaveBeenCalledTimes(1);
    } finally {
      await screen.unmount();
      screen.container.remove();
      (window as unknown as { desktopBridge?: unknown }).desktopBridge = original;
    }
  });

  it("lists open windows and focuses the chosen one", async () => {
    const focusWindow = vi.fn(async () => true);
    const listWindows = vi.fn(async () => [
      { id: 1, title: "Project A", focused: true },
      { id: 2, title: "Project B", focused: false },
    ]);
    const original = (window as unknown as { desktopBridge?: unknown }).desktopBridge;
    (window as unknown as { desktopBridge?: unknown }).desktopBridge = {
      listWindows,
      focusWindow,
    };
    const { screen } = await mount("/");
    try {
      await userEvent.click(screen.getByRole("button", { name: "Windows" }));
      await expect.element(screen.getByText("Project A")).toBeVisible();
      await userEvent.click(screen.getByText("Project B"));
      await vi.waitFor(() => expect(focusWindow).toHaveBeenCalledWith(2));
    } finally {
      await screen.unmount();
      screen.container.remove();
      (window as unknown as { desktopBridge?: unknown }).desktopBridge = original;
    }
  });
});
