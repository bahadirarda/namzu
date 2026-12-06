---
"@namzu/sdk": major
"@namzu/cli": minor
"@namzu/desktop": patch
---

A machine on your Namzu network now goes by a made-up two-word name such as `quiet-harbor` instead of its host name, which often carries a person's name and was sent to every machine on the network. The name is made once and kept; a name you set with `network.machineName` or `namzu peers rename` is kept, and clearing the setting goes back to the made-up one. A machine that had saved its host name as its name gets a made-up one at its next start. Machines are still told apart by their key-derived id, so peers keep matching after both update. SDK: new `generateMachineName` and `generateAnotherMachineName` (also at `@namzu/sdk/machine-name`); `createNamzuNetwork` no longer falls back to the host name when no `machineName` is given, so a host that relied on that must pass the name it wants. To keep the old behaviour, pass `machineName: os.hostname()` (the old default was the host name up to its first dot). A saved name that equals the host name is also replaced by a made-up one at the next start, unless `machineName` is given. Desktop shows the name in Settings with a **Generate another** button.
