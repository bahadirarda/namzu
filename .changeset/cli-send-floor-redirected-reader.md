---
'@namzu/cli': patch
---

A shell or interpreter that reads a here-document with its output redirected (`sh > /dev/null <<'EOF'`, `node > out <<'EOF'`) is no longer treated as a file being written, so a person-only command in its body is refused as it is without the redirection instead of only being asked about. Only `cat` and `tee` copying a body to a file keep the old reading. Nothing to change on your side.
