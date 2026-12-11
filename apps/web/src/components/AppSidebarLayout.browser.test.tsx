import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { render } from "../../test/render";
import { SidebarFooter, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "./ui/sidebar";
import { __setClientSettingsForTests } from "../hooks/useSettings";

vi.mock(import("../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+b", command: "sidebar.toggle", when: "!terminalFocus" },
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
// The thread list needs live environments; the shortcut lives in the shell around it.
vi.mock(import("./Sidebar"), () => ({ default: (() => null) as never }));

import { AppSidebarLayout } from "./AppSidebarLayout";

describe("sidebar toggle shortcut", () => {
  it("leaves the key to a focused terminal when its rule excludes terminalFocus", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(
      <AppSidebarLayout>
        <div data-terminal-owner="drawer">
          <textarea aria-label="Terminal input" />
        </div>
        <button type="button">Outside</button>
      </AppSidebarLayout>,
    );
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;

    await userEvent.click(screen.getByRole("textbox", { name: "Terminal input" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded");

    await userEvent.click(screen.getByRole("button", { name: "Outside" }));
    await userEvent.keyboard("{Control>}b{/Control}");
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));
  });

  it("aligns the sidebar toggle icon with the sidebar icon column on Linux", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    document.documentElement.classList.add("wco");
    const previousFontSize = document.documentElement.style.fontSize;
    try {
      await using screen = await render(
        <AppSidebarLayout>
          <div className="fixed bottom-0 left-0 w-64">
            <SidebarFooter>
              <SidebarMenu className="flex-row items-center">
                <SidebarMenuItem>
                  <SidebarMenuButton aria-label="Settings" size="icon">
                    <svg className="size-4" data-testid="footer-icon" />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarFooter>
          </div>
        </AppSidebarLayout>,
      );

      const triggerIcon = screen.container.querySelector<SVGElement>(
        '[data-sidebar="trigger"] svg',
      )!;
      const footerIcon = screen.container.querySelector<SVGElement>('[data-testid="footer-icon"]')!;
      const rail = screen.container.querySelector<HTMLElement>("[data-customization-rail]");

      for (const fontSize of [16, 18]) {
        document.documentElement.style.fontSize = `${fontSize}px`;
        await vi.waitFor(() => {
          const triggerRect = triggerIcon.getBoundingClientRect();
          const railRect = rail?.getBoundingClientRect();
          expect(triggerRect.left).toBeGreaterThanOrEqual(railRect?.right ?? 0);
        });
      }

      document.documentElement.style.fontSize = "16px";
      await page.viewport(375, 800);
      await vi.waitFor(() => {
        const mobileTriggerRect = triggerIcon.getBoundingClientRect();
        const mobileFooterRect = footerIcon.getBoundingClientRect();
        expect(mobileTriggerRect.left + mobileTriggerRect.width / 2).toBeCloseTo(
          mobileFooterRect.left + mobileFooterRect.width / 2,
          1,
        );
      });
    } finally {
      document.documentElement.classList.remove("wco");
      document.documentElement.style.fontSize = previousFontSize;
    }
  });

  it("starts the thread sidebar after the rail so every rail button can be clicked", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(
      <AppSidebarLayout>
        <div />
      </AppSidebarLayout>,
    );

    const rail = screen.container.querySelector<HTMLElement>("[data-customization-rail]")!;
    const sidebar = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-container"]')!;
    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    // An earlier test leaves the sidebar collapsed, which would hide it off screen.
    if (wrapper.getAttribute("data-sidebar-state") === "collapsed") {
      await userEvent.click(
        screen.container.querySelector<HTMLElement>('[data-sidebar="trigger"]')!,
      );
    }
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("expanded"));
    await vi.waitFor(() => {
      expect(sidebar.getBoundingClientRect().left).toBeGreaterThanOrEqual(
        rail.getBoundingClientRect().right,
      );
    });

    const buttons = [...rail.querySelectorAll<HTMLElement>("button")];
    expect(buttons.length).toBeGreaterThanOrEqual(8);
    for (const button of buttons) {
      const box = button.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      expect(button === top || button.contains(top), button.getAttribute("aria-label") ?? "").toBe(
        true,
      );
    }
  });

  it("keeps the collapsed sidebar's restore handle off the rail", async () => {
    await page.viewport(1280, 800);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await using screen = await render(
      <AppSidebarLayout>
        <div />
      </AppSidebarLayout>,
    );

    const wrapper = screen.container.querySelector('[data-slot="sidebar-wrapper"]')!;
    if (wrapper.getAttribute("data-sidebar-state") !== "collapsed") {
      await userEvent.click(
        screen.container.querySelector<HTMLElement>('[data-sidebar="trigger"]')!,
      );
    }
    await vi.waitFor(() => expect(wrapper.getAttribute("data-sidebar-state")).toBe("collapsed"));

    const rail = screen.container.querySelector<HTMLElement>("[data-customization-rail]")!;
    const handle = await vi.waitFor(() => {
      const found = screen.container.querySelector<HTMLElement>(
        '[data-slot="sidebar-restore-edge"]',
      );
      expect(found).not.toBeNull();
      return found!;
    });
    // The handle sits over the window's left edge; it must start after the rail, not on it.
    expect(handle.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      rail.getBoundingClientRect().right,
    );
  });
});
