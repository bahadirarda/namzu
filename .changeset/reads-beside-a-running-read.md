---
"@namzu/sdk": major
---

A look-only call that has to be reviewed no longer waits for a look-only call that began while the reply was still arriving. With `perCallReview` the two now run side by side, as they already did when neither had begun early.

A `bash` or `powershell` tool marked `executionBarrier` is a boundary only for the lines that change something. A line that only looks and stays in its folder, which the tool's `isConcurrencySafe` accepts, may overlap other such calls, so an `ls` asked for together with a long search answers at once. A line with `cd`, and every call that changes something, still waits for everything before it and still holds everything after it. `executionBarrier` on any other tool is unchanged. To keep every line of such a tool a boundary, as before, give it an `isConcurrencySafe` that returns `false`: `{ ...BashTool, executionBarrier: true, isConcurrencySafe: () => false }`.

A look-only `bash` line that names `.`, or a word such as `export`, as an argument now also starts while the reply is still arriving. A refusal that ends the turn now also stops a call that began early.
