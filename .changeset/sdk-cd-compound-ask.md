---
'@namzu/sdk': major
---

A shell line that moves to another folder and then writes, builds or redirects (`cd packages/b && npm test`, `cd out; rm -r tmp`, `cd docs && echo x > f`) is no longer allowed by a rule for one command in it: an allow rule such as `npm test*` used to cover `cd packages/b && npm test` and now the line is asked about, with the reason shown on the prompt, and in the auto mode it goes to the judge, which is shown the same reason (`AutoReviewRequest.askReason`). To keep the old behaviour, write a rule whose pattern matches the whole line (`^cd packages/b && npm test$`), use the `workdir` option or an absolute path, or run in bypass mode. A read after the `cd` (`cd src && ls`) and a `cd` to the folder the call already runs in are unchanged, as is every line without a `cd`.
