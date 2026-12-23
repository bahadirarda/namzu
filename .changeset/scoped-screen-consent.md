---
'@namzu/sdk': major
---

**What breaks:** the exported `ComputerUseTool` interface requires a new method, `looksBeyondWindows(input: unknown): boolean`: whether a call lists windows or would picture the display, not only the window it works in. If you implement the interface yourself (a wrapper or a stand-in), add it; one that wraps a real tool can pass the call on.

Screen consent and the denied-application list are tighter, for hosts that want it.

- A permission answer may carry `screenOnce: true` with `approve`: the yes is for that request only and is not remembered as consent to later screen captures. Leave it out to keep the old behaviour.
- `createComputerUseTool` accepts `deniedApps` as a function, read at every call, so an application denied while a reply runs is refused from the next action.
