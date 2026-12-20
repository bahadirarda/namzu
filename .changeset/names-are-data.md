---
"@namzu/sdk": patch
"@namzu/cli": patch
"@namzu/desktop": patch
---

Computer Use no longer judges a request by the words in a button or app name, in any language. Controls such as “Not now”, “Save”, “Kaydet”, “Weiter” or “送信” work like any other in single clicks, sequences and navigation. On macOS, `Launch <name>.` and `Open the <name> app.` are matched against your installed apps, so “Words With Friends” and names in Thai or Hindi can be opened. If no single app matches, Namzu asks which one you mean.

Instead of a word list, the voice assistant marks requests that would send, post, share, delete, pay, sign, install, grant access, sign out or change credentials. With Full access, a marked request, including a whole sequence or navigation, waits for your approval on a card. One spoken while another task runs is not queued: repeat it when the task is done. Sessions that review every action still take navigation one step at a time.

Descriptions without quotes, such as `Click the second result`, go to the model that sees the screen, which can take longer than a direct click. Questions about computer access and Terminal typing are answered by the assistant instead of a fixed English or Turkish reply. Drawing from typed text and searching earlier answers still recognize only English and Turkish phrases.

In the SDK, `panelTools` keeps its signature and reads only the words outside quotes. It returns the computer tools for a complete `Click "…".`, `Launch ….` or `Open the … app.` command whatever the name says.
