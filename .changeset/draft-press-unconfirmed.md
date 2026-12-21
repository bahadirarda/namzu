---
"@namzu/computer-use": minor
---

macOS drafts and live input now say more exactly what happened, so a caller never presses the same point twice or tells a model that nothing ran when something may have.

**Draft focus (`focusMacDraftAtPoint`).** A failure after the helper's press may have reached the window now has its own code, `draft_press_unconfirmed`. Before, a focus that did not arrive in time came back as `draft_boundary_unverified`, the same code as a refusal before any press, so a caller that fell back to a click of its own could click the same point a second time. A lost or late answer to the commit, or a receipt that does not match, also becomes `draft_press_unconfirmed` when a press was due. If you branch on `draft_boundary_unverified` to try another way, handle `draft_press_unconfirmed` first: send nothing more for that draft and do not report it as not run.

**Wrong app at the point.** When the window at the point belongs to another app than the one named, every draft call (`focusMacDraftAtPoint`, `readMacDraftBoundary`, `prepareMacTerminalDraft` with `app`) now refuses with `draft_owner_mismatch` instead of `draft_boundary_unverified`. Nothing was pressed. Names are compared without regard to case or Unicode composition, and no other name, alias or list stands for an app. Do not fall back to typing into whatever window has the keyboard.

**Which check refused.** `A11yError` gains an optional `check`: a fixed word such as `owner_name`, `secure_input`, `not_focused` or `focus_timeout`, never text from a window. It is kept only when it matches `^[a-z_]{1,32}$`. `DRAFT_CHECKS` lists the words the helper uses, and `DRAFT_PRESS_UNCONFIRMED` and `DRAFT_OWNER_MISMATCH` name the two new codes.

**What the helper checks.** The draft and clear checks no longer match words in any language or app names (password and verification-code labels, terminal app names, yes or no answers). They go by what a control is: a secure text field, protected content, a sheet, a dialog or a modal control, and macOS Secure Input before the press and again before the text. Because of this:

- A field labelled like a password but not marked secure is no longer refused for its label. A real secure field still is, and so is any field while Secure Input is on.
- An app is no longer sent to the review path because of its name. A text area that the app draws itself, hit directly with no value it lets anyone set, gets the command-line checks whatever the app is called. Whether an app may take typed text at all stays with your own app policy.
- In a terminal row, a menu of short answers is no longer refused for its words. Numbered, boxed and marked choices, bracketed two-way hints such as `[y/n]`, shell prompts, pagers, echoed masks and a line that ends in a colon with no message marker are still refused by their shape. A reviewed insertion still needs a person's approval.

**Live input (`SubprocessComputerUseHost.liveInput`).**

- A failure before the input itself is sent to the helper is now `refused`, never `uncertain`. The cause is `read` when a read-only question it needed failed (the display, the window list, the window in front), `aborted` when your signal ended first, and `unavailable` when the helper could not take the request. Only a failure after the request went out is `uncertain`.
- A click's `sent` outcome may carry `hwnd` and `pid`, the window it went to and that window's process, when the helper names both.
- A `kind: 'text'` input may carry `window: { hwnd, pid, app }`, the type `LiveTextWindow`. The text then goes only to that window, while it has the keyboard and belongs to the app named `app`; otherwise it is refused with `visual_owner` before anything is typed. `liveTextWindowShape` checks that shape.

Code that switches on `LiveInputOutcome` keeps working: the new fields are optional.
