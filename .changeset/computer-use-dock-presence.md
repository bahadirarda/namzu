---
'@namzu/computer-use': minor
'@namzu/desktop': patch
---

On macOS, "Namzu Computer Use" now comes into the Dock and the app switcher when you open the control bar or a live voice session, and stays until you quit it or Namzu closes. Clicking it shows the control bar; it never hides it or stops anything. Its menu has Show and Stop. Quitting it lets go of every held key and button, ends the voice session and every reply that was using the computer, and then the app goes; Namzu itself stays open. A terminal run that was using the computer at that moment gets the error that the helper ended, and its next computer step can start the helper again, without a Dock icon. Conversations and terminal runs that use the computer without the control bar show no icon. The helper refuses to press its own Dock tile. A change in the size of the Dock or menu bar no longer releases what a live session holds; a change of the displays still does.

`@namzu/computer-use` exports `holdMacDock`, which holds the helper's place in the Dock for an app that shows its own controls. The helper source changed, so it is built again on first use; with a self-signed local identity the two macOS permissions stay, and an ad hoc signed build asks for them again, as after any rebuild.
