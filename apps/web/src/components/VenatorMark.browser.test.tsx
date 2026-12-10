import { describe, expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../test/render";
import { VENATOR_DELTA_SILHOUETTE_PATH, VenatorMark } from "./VenatorMark";

describe("VenatorMark", () => {
  it("renders primary and compact Nile Delta marks with unique mask IDs wired to their silhouettes", async () => {
    await using screen = await render(
      <div>
        <VenatorMark variant="primary" className="size-12" />
        <VenatorMark variant="compact" className="size-4" />
      </div>,
    );

    const marks = Array.from(screen.container.querySelectorAll('[data-slot="venator-mark"]'));
    expect(marks).toHaveLength(2);
    expect(marks[0]?.getAttribute("data-variant")).toBe("primary");
    expect(marks[1]?.getAttribute("data-variant")).toBe("compact");

    const masks = Array.from(screen.container.querySelectorAll("mask"));
    expect(masks).toHaveLength(2);
    expect(masks[0]?.id).toBeTruthy();
    expect(masks[0]?.id).not.toBe(masks[1]?.id);

    marks.forEach((mark, index) => {
      const mask = masks[index];
      const silhouette = mark.querySelector('path[fill="currentColor"]');
      expect(silhouette?.getAttribute("d")).toBe(VENATOR_DELTA_SILHOUETTE_PATH);
      expect(silhouette?.getAttribute("mask")).toBe(`url(#${mask?.id})`);
    });
  });
});
