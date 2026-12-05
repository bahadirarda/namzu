---
'@namzu/desktop': patch
'@namzu/cli': patch
---

Desktop: a chat without a project now works in a temporary folder of its own instead of one folder shared by every chat, so files one chat makes no longer mix with another's. The folder is made when the chat is opened, the model is told it is a temporary folder (the engine reads the folder's marker), and an empty one nobody came back to is removed after a week; a folder with any file in it is never deleted. Chats you already have keep their old shared folder. Nothing to change on your side.
