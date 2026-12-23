---
'@namzu/cli': patch
---

Repairs around turning a tool server off. A server turned off while a terminal conversation is open is no longer started again a moment later by the reconnect of a dropped connection. A scheduled watch switched off while it is connecting or reading subscribes nothing and starts no run. A plugin's server comes back after its switch and its plugin were turned off and on again between two messages. `/mcp` lists the turned-off servers of plugins too. Saving a server from the app also refuses an address with a `?accesstoken=` or `?clientsecret=` style key.
