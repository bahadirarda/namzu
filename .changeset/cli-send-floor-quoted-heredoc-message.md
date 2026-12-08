---
'@namzu/cli': patch
---

A commit or pull request message passed through a quoted here-document (`git commit -F - <<'EOF'`, `git tag -F -`, `gh pr create --body-file -`, `gh pr edit --body-file -`, `gh issue create --body-file -`) is now read as plain text, so a message that happens to mention a person-only command is no longer refused when the rest of the line is one Namzu cannot read. The git or gh command is judged as it was, and an unquoted here-document that expands something keeps its old reading. Nothing to change on your side.
