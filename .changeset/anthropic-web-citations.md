---
'@namzu/anthropic': minor
---

Citations from Claude's web search are no longer dropped: a `web_search_result_location` citation reaches the caller as a `Citation` with `sourceKind: 'web'`, its `url` and `title`, and `location: { kind: 'web' }`. A result without an http(s) address is left out. Document citations are unchanged. Needs an SDK that knows the `'web'` location kind.
