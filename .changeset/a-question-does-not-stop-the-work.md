---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

On GPT-6 models, the agent can now ask you a question and keep working instead of waiting for you. The question stays above the message box until you answer or skip it (in the terminal it is one line you open with shift+left, and it stays only while Namzu is open), and your answer arrives as your next message, including while the reply is still running. Other models are not offered this, and runs with nobody to answer are told so.

The SDK adds `buildAskUserQuestionAsyncTool`, `ASK_USER_QUESTION_ASYNC_TOOL_NAME` and an `async_questions` kind to `ToolFacts`.
