---
'@namzu/cli': major
'@namzu/desktop': patch
---

**Changed default:** in the desktop control bar, a typed request is now offered the computer whatever words or language it uses. Before, only a request with certain English or Turkish words was; any other was answered without the computer, so "open the calculator" in another language could not be done.

The model now decides whether a request needs the screen. Such a request does not wait for the computer helper: it starts when the model first uses the computer. A screen model chosen in settings does the screen steps of these requests too; with no choice made, the conversation's model does them. Its request to the provider is larger, since it now describes the computer. What asks before sending, deleting or paying, and what keeps input out of password fields, is unchanged.

To keep the computer out of the control bar, turn computer use off in Settings.
