---
'@namzu/desktop': patch
---

The installer and the engine updates carry ripgrep for the platform they are built for (about 5 MB), so the agent's search tools are fast and `rg` works in its shell. The build now stops if the packed engine has no ripgrep binary for its target.
