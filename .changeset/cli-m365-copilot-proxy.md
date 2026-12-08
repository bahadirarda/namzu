---
'@namzu/cli': minor
---

Adds a provider row, "Microsoft 365 Copilot (local proxy)", for a proxy you run on your own computer. Namzu finds it from `NAMZU_M365_PROXY_URL`, the new `providers.m365copilot.baseUrl` setting, or a check of `127.0.0.1` ports 4141 and 4143, and only ever talks to an address on this computer. It offers at most eight tools (`providers.m365copilot.leanTools`, default on), caps a reply, and shows the proxy's four error codes as plain sentences without retrying. Nothing changes for existing setups; a custom endpoint that already points at the proxy keeps working. A project settings file cannot set the new key.
