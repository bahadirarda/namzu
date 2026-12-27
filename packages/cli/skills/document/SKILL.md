---
name: document
description: Write a document or report as a Markdown file, or make, read, check or change a Word, Excel or PowerPoint file. Use when asked for a document file, or anything with a Word, sheet or slide file ("make an Excel sheet", "check this total", "make slides"); load it before any Office file; a research or analysis request is answered in the reply, except by deep-research. Not for a PDF: use the `pdf` skill.
invocation: both
---

# Writing a document

Markdown is the default document here: Desktop shows it beside the conversation
as a page. For Word, Excel or PowerPoint make the real file with Python and its
standard libraries, then say in one reply what you made.

## Which file

- **Markdown:** the default when no format is named.
- **A PDF:** use the `pdf` skill. Write and read back the Markdown first when
  the content is yours to write.
- **Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`):** make the real file
  with `python` (see "Office files"). Never give a Markdown or CSV file a
  `.docx`, `.xlsx` or `.pptx` name.
- Ask only when the person did not say which they want, in one short question
  ("Word or a PDF?"); write the Markdown meanwhile.

## Office files

Use `python` in the `bash` tool. When Namzu's Python is ready on this computer,
that is it: Python 3.12, with `xlsxwriter`, `openpyxl`, `python-docx`,
`python-pptx`, `pandas`, `Pillow` and the rest already in it. Do not look for
Python packages, other Pythons or `pip`, and do not `pip install` anything for a
document: import the library and write the file. Write the script to a file in the session's scratch folder
(`$NAMZU_SCRATCH/make.py`, which `write` and `bash` both accept) and run it with
`python -X utf8 "$NAMZU_SCRATCH/make.py"`.
Keep scripts out of the project; the Office file itself goes in the project
folder. Paths with spaces or accented letters work as they are: keep them in
quotes on the command line and in the script (a raw string or `pathlib.Path`),
and do not rewrite the folder the person named. Write text in the script file
with the `write` tool, never typed on the shell command line.

If `python` is not found or `import xlsxwriter` fails, Namzu's Python is not
ready here: say so in one plain sentence, with the reason the session's notes
give if they give one, and offer a Markdown or CSV file. Do not hunt for Python.

Reading comes first. To see what a file holds, `read` it (or open it with
`openpyxl.load_workbook(path)`, `docx.Document(path)`, `pptx.Presentation(path)`)
and look at the real content before changing anything.

### Every letter stays inside the file

**Only the file name is folded to plain ASCII (step 2 below). Everything inside
the file keeps the language's own letters:** sheet names, titles, headings, cell
text, table headers, chart and axis titles, header and footer text, document
properties. This holds for every script (Turkish `ı ş ğ`, German `ß ü`, French
`é`, Polish `ł`, Czech `ř`, Greek, Cyrillic, Arabic, Hebrew, CJK). Never
transliterate content to be safe; a sheet called `Kapanış` is not `Kapanis`.

An Excel sheet name may hold any Unicode letter. It may not contain
`: \ / ? * [ ]`, start or end with `'`, be empty, be `History`, repeat another
name in any letter case, or run past 31 characters. Fix a name by dropping only
what is forbidden:

```python
import re
def sheet_name(wanted, used):
    s = re.sub(r"[:\\/?*\[\]]", " ", wanted).strip().strip("'").strip()[:31].rstrip("' ") or "Sheet"
    s = "History_" if s.lower() == "history" else s
    n = 2
    while s.lower() in {u.lower() for u in used}:
        tail = f" {n}"
        s = f"{s[:31 - len(tail)].rstrip()}{tail}"; n += 1
    used.add(s)
    return s
```

In a formula, quote a sheet name unless it is only ASCII letters, digits and
`_`, and double any `'` inside it (`='Kapanış Özeti'!B2`). Dates and numbers
are real values with a number format; the reader's Excel shows the separators
of their own region, so never type `1.234,56` as text. Put the currency in the
format (`#,##0.00 "TL"`, `[$€-407] #,##0.00`), not in the cell text. For a
right-to-left language (Arabic, Hebrew, Persian, Urdu) set the sheet or
paragraph direction right-to-left and read the result back.

### Word

`python-docx`. Set styles once, then use them; do not format paragraph by
paragraph.

- Page: A4 (21 x 29.7 cm) outside the US and Canada, Letter inside; margins
  2.5 cm. One font family (Calibri, Arial or Cambria) for `Normal` (11 pt, line
  spacing 1.15, 6 pt after) and the headings. Set the east-asian and complex
  script font on the style too (`rPr.rFonts` `w:eastAsia`, `w:cs`), and the
  content language (`w:lang`, for example `tr-TR`), so spelling and non-Latin
  text follow the document.
- Title: a `Title` paragraph, a grey line with the date and author, no rule
  under it. `Heading 1` to `Heading 3` in order, never skipping a level, at
  18, 14 and 12 pt in one accent colour, 12 to 18 pt before, kept with the next
  paragraph. Lists use `List Bullet` and `List Number`, never a typed bullet or
  number. Break to a new page with `paragraph_format.page_break_before = True`,
  never an empty paragraph.
- Tables: a built-in style with banding (`Light List Accent 1`,
  `Light Grid Accent 1`), not bare `Table Grid`; header row repeated on each
  page (`w:tblHeader` in `trPr`), numbers right aligned, widths set per cell.
  A caption above a table and below a figure, in the `Caption` style.
- Footer: "page X of Y" with `PAGE` and `NUMPAGES` fields (`w:fldSimple`); a
  table of contents (`TOC \o "1-3" \h \z \u` field) only above about five
  pages, and say it fills when Word opens the file.
- A chart in Word is a picture: draw it with `Pillow` (`PIL.ImageDraw`;
  `matplotlib` is not one of the libraries) at 200 dpi, 15 to 16 cm wide, with
  `ImageFont.truetype` and a font the machine has that holds the language's
  letters (look at the picture with `read`; if no font shows them, say the chart
  cannot), give it alt text and a caption.
- Set `core_properties` title, author, subject in the content language.

### PowerPoint

`python-pptx`. `Presentation()`, layouts 0 (title), 1 (title and content), 5
(title only); a slide holds a title and about five short lines; speaker notes
go in `slide.notes_slide.notes_text_frame.text`. One font family, and charts
as native `slide.shapes.add_chart` rather than pictures.

### Excel

**Use `xlsxwriter` for every new workbook** (tables, charts, number formats,
conditional formats and print setup are first class, and it stores the value of
a formula). Use `openpyxl` only to edit a file you were given; `pandas` shapes
the data first. `read` opens any workbook (also `.xls`, `.ods`) and works out,
marked `*`, each formula the file stores no value for; a stored value is shown
as it is (`xlsxwriter` stores the one you passed). To check a formula, print it
with `openpyxl` and work its result out in Python from the cells it names, not in
a spreadsheet application unless the person asks for the app.

Spreadsheet rules:

1. **Formulas, not results.** A total, average, ratio or running balance is a
   formula (`=SUM(B2:B9)`), never a number you worked out. Put each assumption
   in its own labelled cell and refer to it; no constants buried inside
   formulas. Guard a denominator that can be zero.
2. **Show the results.** openpyxl writes no calculated values, so a previewer
   shows empty cells. With `xlsxwriter` pass the computed value as the last
   argument (`ws.write_formula("B10", "=SUM(B2:B9)", fmt, 123.4)`; a table's
   `total_function` needs none). Compute it in Python from the same data. A file
   you edited with openpyxl has formulas without values until Excel opens it:
   say so.
3. **No formula errors.** Scan every cell for `#DIV/0!`, `#REF!`, `#NAME?`,
   `#VALUE!`, `#N/A`, and read the formulas back too (without `data_only`): a
   stored value cannot show a wrong reference. Use functions old Excel has
   (`SUMIFS`, `INDEX`, `MATCH`, `IFERROR`); `TEXTJOIN`, `CONCAT`, `IFS`,
   `SWITCH` need the `_xlfn.` prefix; leave out `XLOOKUP`, `FILTER`, `SORT`,
   `UNIQUE`, `LET`.
4. **Typed cells and formats.** Numbers are numbers, dates are dates, percents
   are fractions (`0.15`) with a `0.0%` format; money `#,##0.00`, integers
   `#,##0`, dates `dd.mm.yyyy` or `yyyy-mm-dd`. Every formula cell has a format.
5. **A good-looking sheet.** One font family, 10 to 11 pt. A title in A1 (bold,
   14 to 16 pt) and one line under it with the period, unit or source; the data
   starts about row 4. Put data in an Excel table
   (`ws.add_table(r0, c0, r1, c1, {"name": ..., "style": "Table Style Medium 2",
   "columns": [{"header": ...}], "total_row": True})`): it gives banded rows and
   filter buttons, so do not paint stripes by hand. Column headers are unique
   text. Set widths from the content (longest value + 2, between 8 and 50;
   wrap long text). Freeze panes under the header
   (`ws.freeze_panes(first_data_row, 0)`). `ws.hide_gridlines(2)` on a report
   sheet. A restrained palette: one dark colour for headers, one accent, greys;
   blue text for cells to fill in, black for formulas.
6. **Conditional formats react to edits:** `ws.conditional_format(range,
   {"type": "data_bar"})`, `3_color_scale`, `cell` with `criteria`; light red
   fill and dark red text for a problem. Use them for status, ranking or
   thresholds, bounded to the table range, instead of painting colours in Python.
7. **Charts are native** (`wb.add_chart({"type": "column"})`; `bar`, `line`,
   `pie`, `scatter`, `area`). Pick by purpose: a comparison or ranking, column or
   bar starting at zero; a trend over time, line in date order; the share of a
   few parts, pie; two numeric variables, scatter. No 3-D. Bind each series to
   cells with a list, `[sheet, first_row, col, last_row, col]` (xlsxwriter
   quotes any sheet name), headers outside the value range. Title the chart in
   the person's language with the unit (`Aylık satış (bin TL)`), a legend only
   for more than one series, light grey gridlines. Place it beside or below the
   data (`ws.insert_chart("E4", chart)`; a default chart covers about 8 columns
   by 15 rows) without covering cells that hold data.
8. **A summary sheet when it helps** (several sheets, or a report for a
   manager): first tab, a title, three to six KPI cells (label above a large
   number) built from formulas on the data sheet, one or two charts, one line of
   assumptions. Tab colour on that sheet only. No empty default `Sheet1`.
9. **Print and properties:** `ws.set_landscape()` for a wide table,
   `ws.fit_to_pages(1, 0)`, `ws.repeat_rows(header_row)`, `ws.set_paper(9)` for
   A4, a footer `ws.set_footer("&CPage &P of &N")` in the person's language;
   `wb.set_properties({"title": ..., "author": ...})`. A sheet for someone to
   fill in gets data validation on its input cells and a short legend of which
   cells to edit. Add no example rows to a file you were asked to edit.
10. **Editing a file you were given: match it.** Find how it is laid out first
    (header rows, input cells, sign convention, the formulas already there) and
    follow it; for instance in a ledger, money leaving the account is an
    expense and is negative. Write only where asked, leave existing formulas
    alone, add no tabs unasked, and keep what you do not understand: loading and
    saving with openpyxl drops charts, images and slicers, and `data_only=True`
    then saving replaces formulas with their values. When the file has such
    parts, say so, or change only the cells and tell the person. Never save over
    the original; work on a copy (see the naming rule).

11. **A report that lists a subset holds only that subset.** For "the products
    to reorder" or "overdue invoices", write a new sheet with only the rows that
    qualify, not a filtered copy of every row with the rest hidden: hidden rows
    leave gaps in the row numbers, and clearing the filter turns the report into
    the whole table. A title in A1 that says what the list is, one line under it
    that states the rule in words (`Order quantity = minimum stock minus current
    stock, for rows where current stock is below the minimum`), a derived column
    whose header names that rule (`Shortfall to minimum`), and a total row.
    Group by product or supplier only when asked, with no subtotal after each
    group.
12. **Pivots and charts are laid out to be read together.** Related pivots go on
    one sheet per subject, each with a caption line above it and a blank row
    between, so the workbook has about six to eight tabs and not one per pivot.
    Charts on one sheet go in a grid, two or three across, each sized with
    `chart.set_size({"width": 480, "height": 288})` and placed so none overlaps
    another, under a title in A1, so several show in a normal window. A chart
    with one series has no legend.
13. **A pivot request gets a summary that follows the data.** `xlsxwriter` and
    `openpyxl` cannot create a PivotTable and hand-written pivot parts are
    fragile, so build each pivot-style summary from `SUMIFS`, `COUNTIFS` or
    `AVERAGEIFS` over the table's columns, criteria pointing at header cells,
    stored value passed as in rule 2. Never leave pasted constants. Say, in the
    reply and in a line on the sheet, that these are not PivotTables: they
    follow edits to the data, with no field list or slicers.
14. **A number fits its column.** Set the width from the longest value as
    formatted (`1.234.567,00 TL` is wider than the number), plus 2, so no cell
    shows `#######`.

A chart is stored in the file whether or not a preview draws it (a preview may
leave out a kind it cannot draw): say the file opens in Excel.

Steps for an Office file:

1. Follow steps 1 to 3 below (who it is for, the name, the folder), with the
   right extension. Save the file in the project folder itself unless it
   already has a documents folder; with no project, in the conversation's folder.
2. Write the script, run it, and read the output. On an error fix the script
   and run again, up to three times, then say plainly what blocked it.
3. **Read the finished file back** with a script, and say what you checked:
   - Excel: `openpyxl.load_workbook(path).sheetnames` equals the names you
     meant, letter for letter; `zipfile.ZipFile(path).namelist()` lists
     `xl/charts/chart1.xml` (one per chart) and `xl/tables/table1.xml`; the
     chart XML holds the chart title text; with `data_only=True` the formula
     cells hold numbers and no cell holds an error value. Then read it as the
     reader sees it: no row is hidden and no filter is set on a report sheet
     (`ws.row_dimensions[r].hidden`, `ws.auto_filter.ref`), A1 holds the title
     and the next row the rule, the total equals your own sum of the listed
     rows, the tab count is the one you planned, no two charts on a sheet
     overlap (compare anchors and sizes), and no formatted number is wider than
     its column.
   - A summary sheet: its range holds formulas and no numeric constants, and
     two or three cells recomputed in pandas match the stored values.
   - Word: the headings come out as `Heading n` styles in order, every table row
     has the same number of cells, and the text read back contains the accented
     or non-Latin strings you wrote.
   - PowerPoint: the slide count and titles.
4. **Changing a file later is a change to the same file**, same place and name,
   never a copy, unless it is the person's own file (then a `_v2` copy). Ask
   first when the file is newer than your last change: hand edits made
   outside this conversation would be lost. Re-read the file before you state a
   total or any other figure it holds: another conversation or the person may
   have changed it since you wrote it, so quote what it holds now.

## Steps

Steps 4 and 5 are for Markdown; an Office file is made and checked with Python as above.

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
   ("Project kickoff: Billing rewrite", not "Document"); keep it, in the
   person's language and own letters, on the first line (or in the file's
   title cell). Follow the project's own file naming when it has one. With
   none, name every file you make after what is in it, in the language the
   person is writing in, using plain ASCII: accented and other letters become
   their plain forms (`Satış Raporu` becomes `Satis_Raporu`). **This folds the
   file name only**, never the text inside the file (see "Every letter stays
   inside the file"). Join words with underscores and capitalise each one
   (`Project_Kickoff_Billing_Rewrite.md`). When one request makes an ordered set,
   start each name with `01_`, `02_` and so on. Never use a generic name such as
   `output`, `document` or `excel-practice`. Keep it under 60 characters, add no
   slashes or colons, and never overwrite an existing file the person did not
   ask to change: add `_2`. When you finish, name the file as a link.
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
   example: `I wrote [Project kickoff - Billing rewrite](docs/Project_Kickoff_Billing_Rewrite.md).`
   Write the link once, in the first sentence. Do not paste the document into
   the reply. When the file is in the scratch folder or a folder made for this
   chat, or is the edited copy of an upload, also hand it over with
   `present_file` (load it with `search_tools` if it is not in your list) instead
   of only naming the path; where you have no such tool, and for a file in the
   person's own folder, the link is enough. An Office file is in the person's own
   folder: name it as a link, say it opens in Word, Excel or PowerPoint, and when
   `present_file` is available use it too so the file shows as a card.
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
- Fold or transliterate the text inside a file (sheet names, titles, cells,
  chart titles) to ASCII: only the file name is folded.
- Claim a PDF, Word, slide or spreadsheet file exists when you wrote Markdown or CSV,
  or when you did not open the finished file again to check it.
- Tell the person to download, convert or install anything: the file is already
  in their folder; name it as a link and say it opens in Word, Excel or
  PowerPoint.
