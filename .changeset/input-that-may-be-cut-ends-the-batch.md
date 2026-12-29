---
'@namzu/computer-use': patch
---

On Windows, input that may have arrived only in part or elsewhere is now reported as interrupted: the person used the mouse or keyboard while it was sent, the driver ended with an error it does not classify, or it says it sent only part. The action fails with the same words and nothing planned after it is sent, so a following Enter no longer submits it. A box or a list filled by keyboard that the person reached into fails too, also where the driver does not say which control has the focus, and another route is offered only where the list is known not to have changed. Text an edit control is read to hold stays reported, and does not let the batch go on after the person's input. A scroll sent in parts stops at the first part that does not go out or goes out in part, and no longer answers that nothing was sent when an earlier part was.
