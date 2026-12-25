---
'@namzu/cli': patch
'@namzu/sdk': patch
---

The terminal app loads less before its first screen. The libraries for Microsoft 365 Copilot's
socket, image generation, a saved MCP OAuth sign-in and computer use are loaded when they are first
used, and Node's `http` module no longer loads its HTTP client just by being imported. The saved
provider's driver is loaded in the background once the first screen is drawn. The terminal app now
asks the network for the Zen model list only after that first screen; the saved copy is still read
at launch.
