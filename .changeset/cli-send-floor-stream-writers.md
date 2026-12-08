---
'@namzu/cli': patch
---

A here-document written with `cat` or `tee` is read as a file's text only when its output goes into a file. `cat > /dev/stdout <<'EOF' | sh`, `tee f <<'EOF' | sh` and `tee >(sh) <<'EOF'` hand the body to a program, so a person-only command in it is refused as it is without the `cat` or `tee`, instead of only being asked about. Writing a file with `cat > file <<'EOF'` or `tee file <<'EOF'` is unchanged. Nothing to change on your side.
