---
type: Reference
title: Brand packs
description: A data-only extension kind that renames and recolours the Desktop app and the agent for one organisation: manifest fields, signing, where the file goes, who vouches for it in About, machine-wide folder, removal, and what still shows Namzu.
resource: packages/sdk/src/brand
tags: [cli, desktop, extensions, brand, signing]
status: stable
generated: { by: process:agent, at: 2026-12-06T00:00:00Z }
---

# Brand packs

A brand pack says what the app is called and how it looks for one organisation. It is an
extension kind that **runs nothing**: no process, no permission, no network, no page. The
app and the engine stay one product on one update feed; the pack is a small file in the
person's own Namzu folder, so an app update never touches it.

## The manifest

A `.nzx` whose `namzu-extension.json` has `"kind": "brand"`. Same package format and signature as any extension.

| Field | Rule |
| --- | --- |
| `manifestVersion`, `kind` | `1`, `"brand"` |
| `id` | `com.cogitave.brand.<tenant>` while Cogitave signs packs |
| `version`, `publisher`, `signing` | as for an extension |
| `tenant` | who the brand belongs to, 1-60 characters; About shows "Branded by <tenant>" |
| `brand.productName` | 1-40 characters, plain words |
| `brand.shortName` | optional, up to 16; sidebar and tray |
| `brand.agentName` | optional, up to 40; what the agent calls itself (default the product name) |
| `brand.logo` | optional path to a small square `.svg` (up to 32 KiB, nothing that runs or loads) or `.png` (up to 128 KiB, longest side 1024) inside the pack; used where only a mark fits (tab marks) and in About |
| `brand.wordmark`, `brand.wordmarkIsFull` | optional; an image that already carries the whole name. It is drawn only when `wordmarkIsFull` is `true`; otherwise it is ignored and the product name is drawn as text |
| `brand.accent` | removed: a brand pack changes no colour. An old pack that still carries it is read, and the value is ignored |
| `brand.aboutText`, `brand.legalFooter`, `brand.supportUrl` | optional; `supportUrl` is `https:` or `mailto:` |

Any key that would run or reach something (`entry`, `contributes`, `permissions`, `network`, `licensing`, ...) is refused by name. Text may not contain markup, control characters, or the words About uses itself ("verified by", "branded by", "built on").

## Signing and trust

Cogitave signs tenant packs for now, with the publisher key the extension platform already trusts (`cogitave-2026`); the id must start with `com.cogitave.brand.`. A signed pack shows "Branded by <tenant> · verified by Cogitave" in Settings, About. A local unsigned `brand.json` is accepted for demos and shows "Custom brand (not verified)". About always also says "Built on Namzu"; a pack cannot hide either line.

## Where it goes

```
namzu extension add dt-harness.nzx            # for this person: <Namzu home>/brand/pack/
namzu extension validate dt-harness.nzx       # check without installing
```

In Desktop, open the file with Namzu (double-click) or use Plugins, **Add from file…**: the dialog says it is a brand pack, who signed it and that it takes effect at the next start, and offers **Restart now**. See [Extensions in Desktop](desktop-extensions.md#the-list).

A pack file is named `<id>-<version>.nzx` (`com.cogitave.brand.dt-1.0.0.nzx`), or with one platform name appended (`com.cogitave.brand.dt-1.0.0-win32-x64.nzx`) when a build tags it; the platform names are the ones an extension manifest allows (`win32-x64`, `win32-arm64`, `darwin-x64`, `darwin-arm64`, `linux-x64`, `linux-arm64`). `validate` warns, never refuses, for any other name.

For a machine-wide brand an administrator controls, put the unpacked pack (`pack/`) or a `brand.json` in `NAMZU_BRAND_POLICY_DIR`, else `%ProgramData%\Namzu\brand` (Windows), `/Library/Application Support/Namzu/brand` (macOS) or `/etc/namzu/brand`. The machine-wide folder wins over the person's pack. Desktop verifies the pack at every start; a pack that fails is not used, and Plugins says why. `NAMZU_BRAND=off` ignores brands.

An unsigned file is `<Namzu home>/brand/brand.json`: the manifest without `id`, `version`, `publisher` and `signing`; image paths are relative to its folder.

## Removal

`namzu extension remove <id>` (or the Plugins list). The app is Namzu again at the next start; a new conversation says Namzu, one already under way keeps the name its first prompt was written with.

## What it changes

The product name where Namzu writes it (the sidebar's top-left, the start screen, window titles, tray, native dialogs and notifications, the recovery card, the working pill and its questions, the Quick Entry box, the update notices, a conversation tab's screen-reader label, Settings, About, the Plugins list, tagged Brand pack) and the small logo mark. The name is set in exactly the typography, size, weight and colour of the Namzu wordmark; nothing else of the look changes: no accent colour, no badge, no new layout. Also the computer-use own-window guard (the brand name is treated as the app's own window), and the agent's identity line in the Desktop and the terminal.
Remaining interface words are rewritten by a text layer that never touches the conversation, the composer's text, code, a terminal, a conversation's title, paths, package names or commands.

## What still shows Namzu

The npm package name (`@namzu/cli`) and the update launcher it installs, the self-update folders and temporary names (`.namzu-update`, `.namzu-updates`, `.namzu-stage-<pid>`), the Desktop updater's folder, lock and versioned file names, the update feed (a distribution's own build sets its feed in the packed `app-update.yml`; `packages/desktop/scripts/check-app-update-feed.mjs` fails its pack when it names none), and the installer name, `Namzu.exe`, Start menu and uninstall entries, the Windows toast header, folder names (`~/.namzu`, the user-data folder), engine logs, real command names the agent quotes, the component names in About (command line, engine) and "Built on Namzu".

These are left alone on purpose: a brand pack changes the product name where it is written and the small logo, and nothing that routes an update, names a package or a file. A distribution that needs its own package, folder names or feed builds that into its own packaging.
