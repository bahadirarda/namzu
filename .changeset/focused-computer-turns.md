---
"@namzu/sdk": minor
"@namzu/computer-use": minor
"@namzu/cli": minor
"@namzu/desktop": patch
---

The standalone macOS panel can open a uniquely matched application without starting screen capture. It checks the foreground application before reporting that it is in front. Review settings and application exclusions still apply.

Turkish dictation can join the object suffix to an app name. The panel now recognizes forms such as `Teamsi aç` when the full name has no match and the shortened name identifies a single app.

Unclear macOS app requests now ask for the full name instead of searching open windows. The panel checks focus after switching windows and flags unsupported completion claims in voice replies and task results. The SDK carries the origin of the local app or window report on the settled turn.

Hosts may opt into foreground pointer checks, intervention monitoring and latest-frame sampling of a selected focus window. A rebuilt helper can start while the previous version is still running. macOS may request renewed permissions after a helper update.

With a per-turn computer command prefix, an explicit `more` before a navigation key or backspace lets a model propose consecutive edits in one answer. Each step still goes through review and must produce a new verified frame of the same focused window. Focus changes and clicks end the sequence. Interrupted corrections stay in the control bar for review.

On macOS 15 or later, choosing Subscription in Computer Use shares the entire display containing the control bar and your microphone live with ChatGPT. macOS may ask for screen recording permission. Muting ends both streams. Review a proposed task before Namzu hands it to the computer tools. This experimental option requires a supported subscription. On other systems, subscription voice uses audio only.

If macOS blocks screen sharing, the control bar shows which app needs Screen Recording access. Open System Settings from the card, drag the app into the list if needed, then check again. The desktop app and Namzu Helper have separate permissions.
