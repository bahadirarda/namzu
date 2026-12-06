---
'@namzu/sdk': minor
'@namzu/cli': patch
'@namzu/desktop': patch
'@namzu/ag-ui': patch
---

`ask_user_question` can ask an open or numeric question: a question takes `kind` (`choice` by default, `text` or `number`), `placeholder` for text, `min`, `max`, `step`, `defaultValue` and `unit` for number, a `description` helper line, and the call takes an optional `title`. Options are required only for a choice; a field on the wrong kind is refused with the shape it expects. Nothing changes for existing calls. A host that draws questions should show `UserQuestionItem.kind` (absent means choice) and send the typed text back in `freeText`; the terminal, Desktop and AG-UI already do.
