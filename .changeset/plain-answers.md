---
'@namzu/cli': patch
'@namzu/sdk': patch
'@namzu/desktop': patch
---

Namzu now answers "What can you do?" and other simple questions in plain words. The assistant introduces itself by what it does for the person in the app they are using, and the SDK's coding-agent doctrine gains a short "Talking to people" block (a simple question gets one to three sentences, a longer answer opens with the one thing to know), placed before the working rules and absent from sub-agents. In Desktop, the "What can you do?" starter now puts exactly that question in the box instead of adding a stray full stop. Nothing to change in your code; text that was written to override these prompt lines can drop them.
