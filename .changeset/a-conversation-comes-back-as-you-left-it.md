---
'@namzu/cli': major
---

**Changed default:** a conversation you come back to in the terminal (`--resume`, `--continue`, `/resume`) now returns in the permission mode you left it in, and with the folders you added to it with `/add dir`. Before, only plan mode came back, and added folders had to be added again.

- A mode you never chose (the default, or one your settings name) is not kept: such a conversation takes whatever the default is when you return.
- A mode your settings no longer allow is not put back: bypass only where this launch can reach it, auto only where it can run. A folder that no longer exists is skipped. A line says what came back. What came back with a conversation leaves with it: `/new` and another conversation do not inherit it, and work still running for the conversation you left keeps its mode.
- To keep the old behaviour, name the mode when you start (`--permission-mode`); it wins over the saved one. A launch with `--add-dir` does not add the saved folders again.
