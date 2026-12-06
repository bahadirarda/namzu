---
name: document
description: Write a document or report as a Markdown file, or make a real Word, Excel or PowerPoint file. Use when asked for a document file, or a Word, sheet or slide file ("prepare this as Word", "make an Excel sheet", "make slides"); a research or analysis request is answered in the reply, except by deep-research. Not for a PDF: use the `pdf` skill.
invocation: both
---

# Writing a document

Markdown is the default document here: Desktop shows it beside the conversation
as a page. For Word, Excel or PowerPoint make the real file with the helpers
below, then say in one reply what you made.

**For Word, Excel or PowerPoint, make exactly three calls.**

1. `bash`, with only `echo "$NAMZU_SCRATCH"` in it: the real scratch path. The
   `write` tool and the helper need it spelled out, never the variable.
2. `write`, the description file in that folder (never a heredoc inside `bash`:
   a command that writes a file and runs a program in one line is refused).
3. `bash`, one command that only runs the helper by plain absolute paths:
   `node /abs/path/word.mjs make /scratch/desc.json /project/name.docx`.

Never run `ls`, `cat`, `find` or `which`, and never look at the helpers' folder
or code: it is outside the project, so a call that names it as a folder is
refused, while running a helper with `node` is allowed. After any refusal, make
the three calls again at once. Never build the file by hand (no zip, XML or
Python) and never ask the person to start the session differently.

## Which file

- **Markdown:** the default when no format is named.
- **A PDF:** use the `pdf` skill. Write and read back the Markdown first when
  the content is yours to write.
- **Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`):** make the real file
  with the helpers in "Office files" below; they need nothing installed. Never
  install anything, never give a Markdown or CSV file a `.docx`, `.xlsx` or
  `.pptx` name, and never tell the person to download, convert or install.
- Ask only when the person did not say which they want, in one short question
  ("Word or a PDF?"); write the Markdown meanwhile.

## Office files

The helpers are three files in `dist/office` of this program's folder. The
folder of this skill is two levels below it: `<skill folder>/../../dist/office/`
(the load result names the skill folder). Run them with `node`; only if that run
says `node` is not found, try `node.exe`, and if that fails too say in one plain
sentence that this machine cannot make the file right now and offer the
Markdown. Each prints one line starting `ok:` when the file opens, or one plain
sentence saying what is wrong (fix the description and run again; never hand
over a file without an `ok:`).

| Format | Helper | Commands |
|---|---|---|
| Word | `word.mjs` | `make desc.json out.docx`, `read f.docx`, `replace f.docx "old" "new"`, `check f.docx` |
| Excel | `sheet.mjs` | `make desc.json out.xlsx`, `read f.xlsx`, `set f.xlsx "Sheet!B4" value`, `check f.xlsx` |
| PowerPoint | `slides.mjs` | `make desc.json out.pptx`, `read f.pptx`, `replace f.pptx "old" "new"`, `check f.pptx` |

Write the description (`desc.json`) in the session's scratch folder, never in the
project; the finished Office file itself goes in the project folder, never in
scratch. The description's shape:

- **Word:** `{"title", "titleSize" (points, to make the title larger or smaller), "subtitle", "blocks": [...]}` where a block is
  `{"type":"heading","level":1,"text"}`, `{"type":"paragraph","text"}`,
  `{"type":"bullets","items":[...]}`, `{"type":"numbered","items":[...]}`,
  `{"type":"table","header":[...],"rows":[[...]]}` or `{"type":"pagebreak"}`.
  `**bold**` and `*italic*` work inside text.
- **Excel:** `{"sheets":[{"name","columns":[{"header","width","format"}],"rows":[[...]]}]}`.
  A cell that starts with `=` is a formula: write the total as `=SUM(B2:B9)`,
  never as a number you worked out yourself. Use only functions old Excel has
  (no `XLOOKUP`, `FILTER`, `LET`); the helper refuses the others. `read` opens any
  workbook (also `.xls`, `.ods`); `set` refuses one whose charts it would drop.
- **PowerPoint:** `{"title","slides":[...]}` where a slide is
  `{"layout":"title","title","subtitle"}`, `{"title","bullets":[...]}`,
  `{"layout":"text","title","text"}` or `{"layout":"table","title","header","rows"}`;
  any slide may carry `"notes"`. Keep a slide to a title and about five short
  lines.

Steps for an Office file:

1. Follow steps 1 to 3 below (who it is for, the name, the folder), with the
   right extension. Save the file in the project folder itself unless it
   already has a documents folder; with no project, in the conversation's folder.
2. Write `desc.json`, run `make`, read the `ok:` line. On an error sentence fix
   the description and run `make` again, up to three times, then say plainly
   what blocked it.
3. Run `read` on the new file once and check the content (numbers, names,
   order). In a spreadsheet, every total must be a formula.
4. **Changing a file later is a change to the same file**, same place and name,
   never a copy. For a small wording change use `replace` (or `set` for a cell).
   For a bigger one, `read` the file, write the new description and `make` over
   the same path; ask first if the file is newer than your last change, since
   hand edits made outside this conversation would be lost.

## Steps

Steps 4 and 5 are for Markdown; an Office file is made and checked with the helpers above.

0. **Write a file only when the person asked for one.** A question, a
   research request or an analysis is answered in the reply (the
   `deep-research` skill, when it is loaded, saves its own report file and
   that is the one exception). If a write-up
   would still help, save it under the session's scratch folder and say so,
   or offer to write it as a file; do not put it in the project.
1. **Settle the few things that change the document.** Who reads it, what they
   should do after reading it, and how long it should be. If the request
   already says, do not ask. If one answer would change the whole document,
   ask one short question; otherwise pick a sensible default, write the
   document, and list the guesses at the end of the reply.
2. **Choose the title and the file name.** The title is plain and specific
   ("Project kickoff: Billing rewrite", not "Document"). Follow the project's
   own file naming when it has one. With none, the file name is the title in
   English words, lowercase, joined by hyphens, with no spaces:
   `project-kickoff-billing-rewrite.md`. Never turn a title in another
   language into an ASCII-folded name with spaces; give the file an English
   name and keep the real title on its first line. No slashes or colons. If a file
   of that name exists and the person did not ask to change it, add a number
   (`... 2.md`) rather than replacing it.
3. **Choose the folder.** If the project already has a folder for documents
   (`docs`, `documents`), use it. With none, use a `docs` folder in the
   project. With no project, use the folder this conversation works in. Never
   write outside those folders.
4. **Write the whole file with one `write` call.** Use this shape:
   - First line: `# Title`.
   - Second line, in italics: the date and, when known, who it is for or from
     (`*18 November 2026 · For the product team*`). Use today's date from the
     conversation; never invent one.
   - A short opening paragraph: what this is and what the reader needs to
     decide or do.
   - Sections with `##` headings, in the order the reader needs them. Two to
     four short paragraphs or one list under each. Use `###` only when a
     section truly has parts.
   - Lists for steps, options and owners. Numbered lists when order matters.
   - A table when you compare things or list owners, dates or amounts: a
     header row, the same number of cells in every row, short cells.
   - Task lists (`- [ ] item`) for actions someone must do.
   - Images only if the person gave you the file: a relative link to it.
5. **After the write, read it back once.** Use `read` on the file. Check that heading levels do
   not skip, no heading is empty, every table row has the same number of
   cells, and nothing says "TBD" without a reason. Fix what you find with
   `edit` and say nothing about the fixes.

## Writing well

- Lead with the point. The first paragraph says what the reader most needs.
- Short sentences, plain words, the reader's words rather than the project's
  internal names. Explain a short form the first time it appears.
- Specific beats general: a date, a number, a name, a next step.
- Do not pad. A section with nothing to say is left out, not filled.
- Do not estimate a figure in prose: compute it with a tool, or say it is not known.
- Do not invent facts, figures, names or dates. When you do not know, write
  what is needed in the document as an open question, in brackets, for example
  `[Owner to confirm: launch date]`, and list it in the reply.
- Keep one voice from top to bottom.

## The reply

Keep it short, and in this order:

1. One sentence that names the document by its title as a link to the file, for
   example: `I wrote [Project kickoff - Billing rewrite](docs/project-kickoff-billing-rewrite.md).`
   Write the link once, in the first sentence. Do not paste the document into
   the reply. When the file is in the scratch folder, or is the edited copy of an
   upload, also hand it over with `present_file` (load it with `search_tools`)
   instead of only naming the path; for a file in the person's own folder, the
   link is enough. An Office file is in the person's own folder: name it as a
   link, say it opens in Word, Excel or PowerPoint, and when `present_file` is
   available use it too so the file shows as a card.
2. **Assumptions** — a short list of what you took as given.
3. **Open questions** — a short list of what the person should settle, if any.

Leave out a list that would be empty. Offer one next step at most ("I can shorten
it to one page"). Do not describe how you worked.

## When asked to change a document

When the document is an upload from the person, work on a copy (in the project's `docs` folder, or in the scratch folder) and leave the original as it is. Read the file first, change only what was asked with `edit`, and keep its
title, headings and wording elsewhere. Say what changed in one sentence.
Update the date line only if the person asks.

## Never

- Write a document into a folder the project does not own.
- Replace an existing file the person did not ask to change.
- Claim a PDF, Word, slide or spreadsheet file exists when you wrote Markdown or CSV,
  or when its `check` did not print `ok:`.
- Say "download", "install" or "convert" to the person: the file is already in
  their folder; say its name and that it opens in Word, Excel or PowerPoint.
