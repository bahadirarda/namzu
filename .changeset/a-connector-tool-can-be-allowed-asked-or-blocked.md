---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

A connector's page now lists its tools and lets you set each one, or a whole group, to Always allow, Needs approval or Blocked. A blocked tool is not offered to the model from your next message. A tool you always allow is asked about again, with the reason, when the server changes it. An always allow does not widen a scheduled job's permissions, and a connector set to ask before every use offers none. What you choose is about the connector's own tools, not those of a server a plugin starts under the same name. The choices are kept in `mcp-tool-choices.json` in the Namzu folder; while that file cannot be read every connector tool is asked about and hooks call none.

SDK: a tool may give `approvalReason`, and a predicate permission rule may give `askReason`; what each says is shown with the question. `mcpToolFingerprint` is exported.
