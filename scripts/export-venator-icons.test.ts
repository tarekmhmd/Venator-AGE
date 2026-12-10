import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";

import { BRAND_ASSET_PATHS } from "./lib/brand-assets.ts";
import { readPngDimensions, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");

const readRepoFile = (relPath: string) => NodeFS.readFileSync(NodePath.join(REPO_ROOT, relPath));

describe("VENATOR brand icon assets", () => {
  it("keeps production brand assets present with expected PNG dimensions", () => {
    const expectedPngs: ReadonlyArray<readonly [string, number]> = [
      [BRAND_ASSET_PATHS.productionIosIconPng, 1024],
      [BRAND_ASSET_PATHS.productionMacIconPng, 1024],
      [BRAND_ASSET_PATHS.productionLinuxIconPng, 1024],
      [BRAND_ASSET_PATHS.productionWebFavicon16Png, 16],
      [BRAND_ASSET_PATHS.productionWebFavicon32Png, 32],
      [BRAND_ASSET_PATHS.productionWebAppleTouchIconPng, 180],
      [BRAND_ASSET_PATHS.productionWebIcon192Png, 192],
      [BRAND_ASSET_PATHS.productionWebIcon512Png, 512],
    ];

    for (const [relPath, expectedSize] of expectedPngs) {
      const dims = readPngDimensions(readRepoFile(relPath));
      expect(dims, relPath).toEqual({ width: expectedSize, height: expectedSize });
    }
  });

  it("packages all required Windows ICO sizes in production and favicon ICOs", () => {
    const winIco = readRepoFile(BRAND_ASSET_PATHS.productionWindowsIconIco);
    const webIco = readRepoFile(BRAND_ASSET_PATHS.productionWebFaviconIco);
    expect(winIco.equals(webIco)).toBe(true);
    expect(winIco.readUInt16LE(0)).toBe(0);
    expect(winIco.readUInt16LE(2)).toBe(1);
    expect(winIco.readUInt16LE(4)).toBe(WINDOWS_ICON_SIZES.length);
  });

  it("keeps apps/web/public icons in sync with assets/venator", () => {
    const pairs: ReadonlyArray<readonly [string, string]> = [
      ["apps/web/public/favicon.ico", BRAND_ASSET_PATHS.productionWebFaviconIco],
      ["apps/web/public/favicon-16x16.png", BRAND_ASSET_PATHS.productionWebFavicon16Png],
      ["apps/web/public/favicon-32x32.png", BRAND_ASSET_PATHS.productionWebFavicon32Png],
      ["apps/web/public/apple-touch-icon.png", BRAND_ASSET_PATHS.productionWebAppleTouchIconPng],
      ["apps/web/public/icon-192x192.png", BRAND_ASSET_PATHS.productionWebIcon192Png],
      ["apps/web/public/icon-512x512.png", BRAND_ASSET_PATHS.productionWebIcon512Png],
    ];

    for (const [publicPath, assetPath] of pairs) {
      expect(readRepoFile(publicPath).equals(readRepoFile(assetPath)), publicPath).toBe(true);
    }
  });
});
