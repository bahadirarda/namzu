---
'@namzu/cli': patch
---

On a company Windows machine, saving a setting (the Teammates switch in Desktop Settings, `namzu config set`) no longer fails with "gives other accounts access that Namzu cannot remove". Narrowing the settings folder to your account is now best effort; the setting is saved either way, and a one-line note is printed when the file holds a literal key. Credential files also accept the domain and enterprise administrator groups and TrustedInstaller as plain entries.
