---
"@namzu/cli": minor
---

Adds a Microsoft 365 Copilot sign-in beside the Claude and ChatGPT ones: `namzu auth login m365` (words `m365`, `microsoft`, `copilot`; `--code` finishes a sign-in that could not take a paste) and `namzu auth logout m365`, for a work or school account. The sign-in is stored in its own private file, `m365-credential.json`, renewed before it expires, and removed by logout. Every refusal (personal account, no Copilot licence, cancelled, blocked by your organisation) is one plain sentence. Messages are not sent over this sign-in yet. The provider row is renamed from "Microsoft 365 Copilot (local proxy)" to "Microsoft 365 Copilot"; nothing a proxy user set (`NAMZU_M365_PROXY_URL`, `NAMZU_M365_PROXY_KEY`, `providers.m365copilot.*`, a custom endpoint) changes, so there is nothing to do.
