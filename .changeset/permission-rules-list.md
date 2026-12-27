---
"@namzu/cli": minor
---

`/permissions rules` (and "View rules" in `/permissions`) now opens a searchable list of every rule with its effect and file. Enter on a rule asks before deleting it, from your user settings or this project's files as well as the local one, and the first row adds a rule and asks which of the three files keeps it. Administrator rules are listed and say why they cannot be changed. A change holds for later calls in the running conversation. Adding a rule never replaces a stricter one of the same name, and a `permissions` table written with YAML anchors is edited by hand. The list replaces the printed text; `/permissions rules allow|ask|deny` still prints one group.
