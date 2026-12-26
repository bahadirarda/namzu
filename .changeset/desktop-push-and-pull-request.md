---
"@namzu/desktop": patch
---

You can now push and open a pull request from the app. The commit dialog, which used to say it
would not push, has "Push" and "Commit and push" beside "Commit" and says which remote and branch a
push goes to; "Create PR" beside "Commit changes" opens a dialog that creates the pull request, as
a draft unless you choose otherwise. Nothing leaves your computer until you press a button that
says so: there is no automatic push, a push is never forced and never skips your hooks, and a
refusal from git or `gh` is shown as it was said, with your commit kept. A title or description you
leave blank is written by the small model from the branch's commits and changes. Settings has two
new rows under Projects, Git: your own instructions for written commit messages, and whether the
draft button leads. Creating a pull request needs the GitHub command line tool (`gh`), signed in.
