#!/usr/bin/env node

// Deterministic cross-platform VENATOR icon & favicon generator.
// Rasterizes assets/venator/{venator-mark,venator-mark-compact}.svg with sharp
// and packages Windows/favicon .ico via the pure-Node encodePngIco encoder.

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import sharp from "sharp";

import { encodePngIco, readPngDimensions, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";

const PRIMARY_SVG = "assets/venator/venator-mark.svg";
const COMPACT_SVG = "assets/venator/venator-mark-compact.svg";
const SVG_DENSITY = 72;
const MACOS_CANVAS = 1024;
const MACOS_BODY = 824;
const MACOS_INSET = 100;

class VenatorIconRenderError extends Schema.TaggedError<VenatorIconRenderError>()(
  "VenatorIconRenderError",
  { target: Schema.String, cause: Schema.Defect() },
) {}

class VenatorIconDriftError extends Schema.TaggedError<VenatorIconDriftError>()(
  "VenatorIconDriftError",
  { staleFiles: Schema.Array(Schema.String) },
) {}

const rasterizePng = (target: string, svg: Buffer, size: number) =>
  Effect.tryPromise({
    try: () =>
      sharp(svg, { density: SVG_DENSITY })
        .resize(size, size, { fit: "contain" })
        .png({ compressionLevel: 9 })
        .toBuffer(),
    catch: (cause) => new VenatorIconRenderError({ target, cause }),
  });

const rasterizeMacOsPng = (primarySvg: Buffer) =>
  Effect.tryPromise({
    try: async () => {
      const body = await sharp(primarySvg, { density: SVG_DENSITY })
        .resize(MACOS_BODY, MACOS_BODY, { fit: "contain" })
        .png({ compressionLevel: 9 })
        .toBuffer();
      return sharp({
        create: {
          width: MACOS_CANVAS,
          height: MACOS_CANVAS,
          channels: 4,
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        },
      })
        .composite([{ input: body, left: MACOS_INSET, top: MACOS_INSET }])
        .png({ compressionLevel: 9 })
        .toBuffer();
    },
    catch: (cause) => new VenatorIconRenderError({ target: "venator-macos-1024.png", cause }),
  });

const main = Effect.gen(function* () {
  const checkOnly = process.argv.includes("--check");
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repoRoot = path.resolve(import.meta.dirname, "..");

  const primarySvg = Buffer.from(yield* fs.readFile(path.join(repoRoot, PRIMARY_SVG)));
  const compactSvg = Buffer.from(yield* fs.readFile(path.join(repoRoot, COMPACT_SVG)));

  const ios1024 = yield* rasterizePng("venator-ios-1024.png", primarySvg, 1024);
  const macos1024 = yield* rasterizeMacOsPng(primarySvg);
  const favicon16 = yield* rasterizePng("venator-web-favicon-16x16.png", compactSvg, 16);
  const favicon32 = yield* rasterizePng("venator-web-favicon-32x32.png", compactSvg, 32);
  const appleTouch180 = yield* rasterizePng("venator-web-apple-touch-180.png", primarySvg, 180);
  const webIcon192 = yield* rasterizePng("venator-web-icon-192x192.png", primarySvg, 192);
  const webIcon512 = yield* rasterizePng("venator-web-icon-512x512.png", primarySvg, 512);

  const icoEntries: Array<{ readonly size: number; readonly contents: Buffer }> = [];
  for (const size of WINDOWS_ICON_SIZES) {
    const svg = size <= 32 ? compactSvg : primarySvg;
    const png = yield* rasterizePng(`ico-${size}x${size}`, svg, size);
    const dims = readPngDimensions(png);
    if (dims.width !== size || dims.height !== size) {
      return yield* new VenatorIconRenderError({
        target: `ico-${size}x${size}`,
        cause: new Error(`Expected ${size}x${size}, got ${dims.width}x${dims.height}`),
      });
    }
    icoEntries.push({ size, contents: png });
  }
  const icoBuffer = encodePngIco(icoEntries);

  const outputs: ReadonlyArray<{ readonly relPath: string; readonly bytes: Buffer }> = [
    { relPath: "assets/venator/venator-ios-1024.png", bytes: ios1024 },
    { relPath: "assets/venator/venator-universal-1024.png", bytes: ios1024 },
    { relPath: "assets/venator/venator-macos-1024.png", bytes: macos1024 },
    { relPath: "assets/venator/venator-web-favicon-16x16.png", bytes: favicon16 },
    { relPath: "assets/venator/venator-web-favicon-32x32.png", bytes: favicon32 },
    { relPath: "assets/venator/venator-web-apple-touch-180.png", bytes: appleTouch180 },
    { relPath: "assets/venator/venator-web-icon-192x192.png", bytes: webIcon192 },
    { relPath: "assets/venator/venator-web-icon-512x512.png", bytes: webIcon512 },
    { relPath: "assets/venator/venator-windows.ico", bytes: icoBuffer },
    { relPath: "assets/venator/venator-web-favicon.ico", bytes: icoBuffer },
    { relPath: "apps/web/public/favicon.ico", bytes: icoBuffer },
    { relPath: "apps/web/public/favicon-16x16.png", bytes: favicon16 },
    { relPath: "apps/web/public/favicon-32x32.png", bytes: favicon32 },
    { relPath: "apps/web/public/apple-touch-icon.png", bytes: appleTouch180 },
    { relPath: "apps/web/public/icon-192x192.png", bytes: webIcon192 },
    { relPath: "apps/web/public/icon-512x512.png", bytes: webIcon512 },
  ];

  if (checkOnly) {
    const staleFiles: Array<string> = [];
    for (const output of outputs) {
      const fullPath = path.join(repoRoot, output.relPath);
      const exists = yield* fs.exists(fullPath);
      if (!exists) {
        staleFiles.push(output.relPath);
        continue;
      }
      const existing = Buffer.from(yield* fs.readFile(fullPath));
      if (!existing.equals(output.bytes)) {
        staleFiles.push(output.relPath);
      }
    }
    if (staleFiles.length > 0) {
      yield* Console.error(
        `VENATOR icon check failed. Out-of-date files:\n${staleFiles.map((f) => `  - ${f}`).join("\n")}`,
      );
      return yield* new VenatorIconDriftError({ staleFiles });
    }
    yield* Console.log(`VENATOR icons match source SVG (${outputs.length} assets verified).`);
    return;
  }

  for (const output of outputs) {
    const fullPath = path.join(repoRoot, output.relPath);
    yield* fs.makeDirectory(path.dirname(fullPath), { recursive: true });
    yield* fs.writeFile(fullPath, output.bytes);
  }
  yield* Console.log(`Exported ${outputs.length} VENATOR icon assets.`);
});

main.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
