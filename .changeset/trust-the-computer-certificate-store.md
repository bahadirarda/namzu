---
'@namzu/cli': major
'@namzu/sdk': patch
'@namzu/desktop': patch
---

Namzu now trusts the certificate authorities your computer trusts, beside the ones Node ships with, in the terminal and in the app's engine. On a company network that inspects encrypted traffic, where the browser connected and Namzu reported an untrusted certificate, it now connects with nothing set.

This needs Node 22.19 or later (24.5 or later on the 24 line). On an older Node nothing changes, and `NODE_EXTRA_CA_CERTS` works as before. `namzu doctor` says which certificate sources are in use.

No connection that worked before is refused. What changes is that a server whose certificate only your computer's store vouches for is now accepted. To keep the old behaviour, set `NODE_USE_SYSTEM_CA=0`, or start Node with `--use-bundled-ca`. `NODE_EXTRA_CA_CERTS` stays in force either way.
