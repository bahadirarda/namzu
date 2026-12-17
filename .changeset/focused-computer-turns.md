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

On macOS 15 or later, choosing Subscription in Computer Use shares the entire display containing the control bar and your microphone live with ChatGPT. macOS may ask for screen recording permission. Muting ends both streams. This experimental option requires a supported subscription. On other systems, subscription voice uses audio only.

If macOS blocks screen sharing, the control bar shows which app needs Screen Recording access. Open System Settings from the card, drag the app into the list if needed, then check again. The desktop app and Namzu Computer Use have separate permissions.

With Full access on, a validated spoken task can start without the extra Run card during a live screen session. Namzu checks for recent microphone activity and uses the current project and computer permissions. Background voices can trigger tasks. Turn off Full access to review each proposed task. If the input is stale or unclear, repeat the request without reopening the microphone.

On macOS, the panel matches short and localized names, initials followed by a product name, and words split during dictation. It also checks your Applications folder. If several apps match, use a word that distinguishes them. Requests to open a visible result or tab go to the screen tools. Diagnostic logs now distinguish interrupted connections and rejected command sequences without recording speech or screen contents.

The control bar keeps the active task on one line. The virtual pointer previews a target and shows feedback after delivery. Its overlay lets you click through it. The panel checks the result before reporting a selection and stops if the shared display changes while a single-label voice task is awaiting review.

The visual operator uses compact window images by default. `inspect` takes a fresh detailed image with its own pixel coordinates, while `controls` requests an accessibility snapshot. New line commands support pointer gestures and scrolling. A complete click or drag goes through review as one action. Signed movement needs a known desktop scale and a verified origin. The host reports available capture times and held modifiers separately from local step times.

The macOS helper is now named Namzu Computer Use. macOS may require granting Accessibility and Screen Recording again. The panel uses a verified accessibility press for a single left click without moving your system pointer. Unsupported controls stop the action. A separately signed helper without a managed signing key stays installed until you update it with the same identity.

On Mac, the panel checks a named control in the focused window first. When needed it can search up to three other exposed windows for a unique label. Hosts that opt into visible control presses must verify the exact hit before activating the control without raising the window. Covered controls, typing and batches do not qualify. Update Namzu Computer Use to use this feature.

Subscription screen sharing requests more detail for small labels, preserves the screen’s aspect ratio and prioritizes resolution when the encoder supports it. Spoken tasks can use the existing 4,096-character message budget. Replies stay short. A general desktop question asks for one current view instead of capturing every open window.

The compact operator now lists supported mouse buttons, single-step keys and bounded waits for the selected window backend. Absolute deadlines account for time spent in review. Repeated or older capture timestamps cannot authorize the next buffered edit. The desktop drawing overlay accepts twelve named colors and a standalone `annotations.clear` command.

The Mac permissions card shows Accessibility and Screen Recording above a full-width Namzu Computer Use drag area. Use the info button for instructions or click the drag area to reveal the app in Finder.
