---
"@namzu/cli": minor
"@namzu/desktop": patch
---

A plugin can now carry extensions. Put signed `.nzx` packages (at most four) in an `extensions/` folder at the plugin's root; `namzu plugin install` checks each the way `namzu extension add` does, lists what it asks for in the install preview, and adds it off, so turning it on still shows its notice. A package that fails the checks is left out and the plugin installs without it. `namzu plugin uninstall` removes an extension only when no file and no other plugin still added it, and keeps what it collected unless `--delete-data` is given. Nothing breaks for plugins without the folder; the `namzu/plugins` results gain optional `extensions` fields and `namzu/plugins/uninstall` takes the optional `deleteExtensionData`, and `namzu/extensions/list` rows gain `origins`.

Desktop manages plugins and extensions in one place: an Extensions chip, a kind tag on each row, real state words for an extension, and the old Extensions link opens Plugins on that chip.
