# VENATOR Brand Identity & Upstream T3 Code Touchpoints

VENATOR extends upstream [T3 Code](https://github.com/pingdotgg/t3code) rather than replacing its architecture. This document records every product-wide VENATOR brand surface introduced across BR-1 through BR-4, alongside the upstream T3 Code technical, legal, and user-data boundaries that are **intentionally preserved**.

## 1. Official Brand System

- **Product Name:** `VENATOR`
- **Symbol:** Monochrome Egyptian Nile Delta silhouette (asymmetric Mediterranean coastline with Rosetta headland, Burullus dome, Baltim/Gamasa bay, Damietta headland, and Port Said/Manzala shoulder tapering to a unified Cairo apex) with internal branching negative-space waterways:
  - Primary mark (`48px+`): full branching distributaries (`VenatorMark` default / `assets/venator/venator-mark.svg`)
  - Compact mark (`16px–36px`): simplified 3-branch geometry (`VenatorMark variant="compact"` / `assets/venator/venator-mark-compact.svg`)
- **Official Monochrome Palette:**
  - Pure White `#FFFFFF`
  - Silver `#D8DDE5`
  - VENATOR Steel `#AEB6C2` (matches the VENATOR theme palette in `packages/shared/src/themePalettes.ts`)
  - Graphite `#262B33`
  - Charcoal `#101216`
- Semantic UI status colors (warning, error, success, approval) are preserved for accessibility and security clarity.

## 2. Rebranded Product Surfaces (BR-1 through BR-4)

### BR-1 — Core Vector Logo & Web Identity

- `apps/web/src/components/VenatorMark.tsx`, `VenatorWordmark.tsx`, `VenatorMark.browser.test.tsx`
- `apps/web/src/components/sidebar/SidebarChrome.tsx` (sidebar lockup + `aria-label="VENATOR home"`)
- `apps/web/src/components/ui/standalone-page.tsx` (standalone page header lockup)
- `apps/web/src/branding.ts` (`APP_BASE_NAME` fallback `"VENATOR"`), `apps/web/vite.config.ts` (`bootstrapTitlePlugin` baseName `"VENATOR"`)
- `apps/web/index.html` (zero-flash `<title>VENATOR</title>`, inline Nile Delta `#boot-shell-logo` SVG, `theme-color` `#101216`)
- `apps/web/src/lib/bootError.ts` (boot error copy)
- `apps/web/src/components/settings/SettingsPanels.tsx` (About VENATOR row with `"Built on T3 Code."` attribution)

### BR-2 — Deterministic Cross-Platform Icon & Favicon Pipeline

- `assets/venator/venator-mark.svg`, `assets/venator/venator-mark-compact.svg`
- `scripts/export-venator-icons.ts`, `scripts/export-venator-icons.test.ts`, `package.json` (`icons:export:venator`, `icons:check:venator`)
- 10 generated production PNG/ICO assets under `assets/venator/` + 6 synced web assets under `apps/web/public/`
- `apps/web/public/manifest.webmanifest` (`name`/`short_name`: `"VENATOR"`, `#101216`)
- `scripts/lib/brand-assets.ts` (`production*` paths), `apps/desktop/src/app/DesktopAssets.ts`, `apps/desktop/scripts/electron-launcher.mjs` (`productionMacIconPngPath`), `scripts/export-brand-icons.ts` (scoped to upstream dev/nightly only), `assets/README.md`

### BR-3 — Desktop Application Identity

- `apps/desktop/src/app/DesktopEnvironment.ts` (`APP_BASE_NAME = "VENATOR"`), `DesktopAppIdentity.test.ts`, `DesktopPreReadyPlatform.test.ts`
- `apps/desktop/package.json` (`productName`: `"VENATOR (Beta)"`), `scripts/build-desktop-artifact.ts` (`resolveDesktopProductName`, macOS/Linux plist descriptions & protocol display labels)
- `apps/desktop/resources/installer.nsh` (detects both `VENATOR*` and legacy `T3 Code*` running processes on upgrade)
- `apps/desktop/resources/linux/com.t3tools.t3code.metainfo.xml` (`<name>VENATOR</name>` + `"built on T3 Code"` description)
- `apps/desktop/scripts/electron-launcher.mjs` (display name & macOS usage descriptions)
- `apps/desktop/src/permissions/MacPermissionHelper.ts`, `apps/desktop/src/app/DesktopApp.ts`, `apps/desktop/src/window/DesktopApplicationMenu.ts`, `apps/desktop/src/window/DesktopFrontendPages.ts` + all 11 desktop locale catalogs

### BR-4 — Web Copy, Onboarding & High-Visibility Surfaces

- `apps/web/src/components/onboarding/WelcomePage.tsx` (restrained `VenatorWordmark` header + VENATOR telemetry/project-import copy)
- `apps/web/src/components/HostedEmptyState.tsx`
- `apps/web/src/components/chat/TimelineAssistantRows.tsx`, `turnDetailAnnouncement.ts` (author heading derived from `APP_BASE_NAME`), `QueuedRunsControl.tsx`, `TimelineUserMessageRow.tsx`, `McpSignInCard.tsx`, `TimelineToolActivityIcon.tsx`, `V2LifecycleRow.tsx`
- `apps/web/src/components/CommandPalette.tsx`, `mcp/UseInAnotherAppDialog.tsx`, `auth/ConnectAgentSurface.tsx`, `settings/NotificationSettings.tsx`, `RightPanelTabs.tsx`, `EnvironmentContextChip.tsx`, `usage/UsageAccessDialog.tsx`, `sidebar/UpdateEverythingDialog.tsx`, `connection/clientMetadata.ts` + all 11 web locale catalogs

## 3. Preserved Upstream T3 Code Boundaries (DO NOT CHANGE)

The following identifiers, paths, and attributions remain upstream T3 Code by design to protect user data continuity, IPC/protocol compatibility, and upstream legal attribution:

| Boundary                 | Preserved Value                                                            | Reason                                                                    |
| ------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Package scopes           | `@t3tools/*`                                                               | Monorepo workspace & dependency compatibility                             |
| CLI binary & service     | `t3`, `t3code`                                                             | Existing CLI scripts, PATH shims, Linux `<binary>`                        |
| Desktop App / Bundle IDs | `com.t3tools.t3code`, `com.t3tools.t3code.dev`                             | Windows AUMID, macOS bundle ID, Linux AppStream `<id>` & `StartupWMClass` |
| URL protocol schemes     | `t3code`, `t3code-dev`                                                     | Deep-link & OAuth callback compatibility                                  |
| Linux desktop/icon IDs   | `t3code.desktop`, hicolor `t3code`                                         | Desktop portal & launcher continuity                                      |
| User data & state dirs   | `~/.t3/userdata`, `~/.t3/dev`, `t3code-v2`                                 | Zero-migration preservation of existing user profiles                     |
| Storage keys             | `t3code:*` (`localStorage` / IndexedDB)                                    | Zero-migration preservation of client settings & themes                   |
| NSIS env var             | `T3CODE_INSTALL_DIR`                                                       | Installer compatibility                                                   |
| GitHub OAuth app badge   | `T3AppIcon.tsx` (`assets/prod/t3-black-web-apple-touch-180.png`)           | Matches the actual T3 Code GitHub App shown during OAuth                  |
| Mobile companion copy    | `WelcomePage.tsx` iPhone/Android app references                            | Refers to the upstream T3 Code mobile app                                 |
| Upstream component       | `apps/web/src/components/T3Wordmark.tsx` (ignored in `knip.jsonc`)         | Preserved upstream reference                                              |
| Legal & attribution      | `LICENSE`, `TRADEMARK.md`, `pingdotgg/t3code` links, `"Built on T3 Code."` | Required upstream license & attribution accuracy                          |
