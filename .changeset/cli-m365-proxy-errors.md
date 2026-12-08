---
'@namzu/cli': patch
---

The Microsoft 365 Copilot (local proxy) row now reads every error the proxy sends (too long, model gone, invalid request, wrong or missing key, sign-in ran out, held turn) as a plain sentence and never retries them. Its model list is asked with the proxy key, a conversation starts fresh upstream before the service's 600-message limit, and a reply cut at the length cap is continued once. Nothing to change on your side.
