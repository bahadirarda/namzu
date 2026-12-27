---
'@namzu/cli': major
'@namzu/sdk': minor
'@namzu/desktop': patch
---

**Changed default:** Full access and auto mode now ask before a computer step that sends, deletes or pays. Until now such a step ran without a card there. This holds in the terminal, in the desktop app and in the control bar with Full access, for a single step, a step inside a batch and a computer task. The card is the one every other mode draws, answered once each time: no allow rule, hook or earlier yes waives it, and there is no setting that brings the old behaviour back. A spoken task that was marked to be asked about, and that you allowed on its card in the control bar, is still asked about at its step, where the card names the act. A rule that denies the step still denies it. A run with nobody to ask (`namzu exec`, a scheduled or drained run) does what it did before.

In these two modes a step is taken for one by what the model says of it (`commits`), or, where it says nothing, by a sending or deleting key (Ctrl or Cmd with Enter, Delete, Shift+Delete, Ctrl+Shift+Delete) or by words for sending, deleting and paying in the control's name or in the step's stated purpose. A step that says `commits: false` is not asked about. A key, or a click at a place on the screen, that a live voice session makes itself is judged otherwise: it is asked about where the voice model marks it as sending, deleting or paying, and the control's name is not read for it. Closing, quitting, signing out, accepting, confirming and formatting are not asked about there, and neither is writing a value into a field.

Space and Enter are judged by the control that has the keyboard, as a click on it would be: after focusing a Send or Delete button, pressing either one is asked about first, and so is typed text that would press it, with a line break or with nothing but spaces. In a text field they go as before. Where only a look right before the key shows what has the keyboard, as after a Tab in the same call, the key is not sent and the model is told to run it on its own, which is asked about.

A delete key also removes text while it is edited, and there it is not asked about. The focus is looked at right before the key goes: where no text field is seen to have the keyboard, the key is not sent, and the model is told to run it on its own, which is asked about. Where an application's controls cannot be read at all, that costs one refused attempt before the question.

The modes that ask anyway keep the wider reading: a step that closes, quits, accepts or confirms, and every delete key, is asked about as well, and a rule or an earlier yes does not waive that either.

A step whose control read otherwise, or had not been read, when it was checked is not sent. A shortcut counts however it is spelled, and so does choosing such an entry from a drop-down list. A step that asked for a control by a description, and turned out to mean one that has to be asked about, is not pressed: the result tells the model to name the control. `commits` can now also be said of a drag and of a file chosen in an Open or Save window.

SDK: `createComputerUseTool` takes `confirmCommits`, off by default, which makes the tool require approval for such a step in every mode (`ToolDefinition.requiresApproval`); a call from inside `run_code` is then refused, as other calls that require approval are. The new `askOnlyCommits` tells it, at each judgement, that the person chose a mode that asks only about sending, deleting and paying. While `askOnlyCommits` answers true, a step that says nothing and only focuses a control or scrolls to it is not reported by `consequence`. The description of a tool given `askOnlyCommits` names only sending, deleting and paying as things to ask about first in a browser window.
