---
'@namzu/cli': patch
---

`namzu update` and `namzu update --migrate` work on a Linux or WSL machine where the Node that runs Namzu is not on PATH (for example WSL with only Windows Node there). They failed with "env: 'node': No such file or directory" and npm status 127. npm is now started as the Node running Namzu with npm's own entry point, with that Node's folder first on the package manager's PATH. A global install also allows node-pty's install script, which builds the terminal module, ahead of npm making such scripts opt-in. Nothing for you to change.
