---
'@namzu/computer-use': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

Live voice on macOS tells your keys from its own more reliably. One of your keys that only the system counted is no longer put off by the keys Namzu goes on sending. Stopping voice while it reconnects leaves nothing listening to your keyboard, and a session that ends does not make the next reading of another look like you typed. One Escape no longer reaches the model as keyboard use. With Full access, an interrupted command or a lost connection no longer makes the voice ask you what is left: it says what it sees.

`liveEscapes` takes an optional `escapesOnly`, which reads Escape alone and starts no listening for your keys.
