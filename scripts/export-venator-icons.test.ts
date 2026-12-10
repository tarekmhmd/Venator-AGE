import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { BRAND_ASSET_PATHS } from "./lib/brand-assets.ts";
import { readPngDimensions, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";

const readRepoFile = (relPath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const repoRoot = path.resolve(import.meta.dirname, "..");
    return Buffer.from(yield* fs.readFile(path.join(repoRoot, relPath)));
  });

it.layer(NodeServices.layer)("VENATOR brand icon assets", (it) => {
  it.effect("keeps production brand assets present with expected PNG dimensions", () =>
    Effect.gen(function* () {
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
        const dims = readPngDimensions(yield* readRepoFile(relPath));
        expect(dims, relPath).toEqual({ width: expectedSize, height: expectedSize });
      }
    }),
  );

  it.effect("packages all required Windows ICO sizes in production and favicon ICOs", () =>
    Effect.gen(function* () {
      const winIco = yield* readRepoFile(BRAND_ASSET_PATHS.productionWindowsIconIco);
      const webIco = yield* readRepoFile(BRAND_ASSET_PATHS.productionWebFaviconIco);
      expect(winIco.equals(webIco)).toBe(true);
      expect(winIco.readUInt16LE(0)).toBe(0);
      expect(winIco.readUInt16LE(2)).toBe(1);
      const entryCount = winIco.readUInt16LE(4);
      expect(entryCount).toBe(WINDOWS_ICON_SIZES.length);

      const embeddedSizes: Array<number> = [];
      for (let i = 0; i < entryCount; i++) {
        const entryOffset = 6 + i * 16;
        const widthByte = winIco.readUInt8(entryOffset);
        const heightByte = winIco.readUInt8(entryOffset + 1);
        const width = widthByte === 0 ? 256 : widthByte;
        const height = heightByte === 0 ? 256 : heightByte;
        expect(width).toBe(height);
        const imageSize = winIco.readUInt32LE(entryOffset + 8);
        const imageOffset = winIco.readUInt32LE(entryOffset + 12);
        const pngDims = readPngDimensions(winIco.subarray(imageOffset, imageOffset + imageSize));
        expect(pngDims).toEqual({ width, height });
        embeddedSizes.push(width);
      }
      expect(embeddedSizes).toEqual([...WINDOWS_ICON_SIZES]);
    }),
  );

  it.effect("keeps apps/web/public icons in sync with assets/venator", () =>
    Effect.gen(function* () {
      const pairs: ReadonlyArray<readonly [string, string]> = [
        ["apps/web/public/favicon.ico", BRAND_ASSET_PATHS.productionWebFaviconIco],
        ["apps/web/public/favicon-16x16.png", BRAND_ASSET_PATHS.productionWebFavicon16Png],
        ["apps/web/public/favicon-32x32.png", BRAND_ASSET_PATHS.productionWebFavicon32Png],
        ["apps/web/public/apple-touch-icon.png", BRAND_ASSET_PATHS.productionWebAppleTouchIconPng],
        ["apps/web/public/icon-192x192.png", BRAND_ASSET_PATHS.productionWebIcon192Png],
        ["apps/web/public/icon-512x512.png", BRAND_ASSET_PATHS.productionWebIcon512Png],
      ];

      for (const [publicPath, assetPath] of pairs) {
        const publicBytes = yield* readRepoFile(publicPath);
        const assetBytes = yield* readRepoFile(assetPath);
        expect(publicBytes.equals(assetBytes), publicPath).toBe(true);
      }
    }),
  );
});
