---
"@namzu/sdk": patch
---

`bash` now judges a finished command by the program that actually ran when the line starts with `VAR=value` assignments or `env`. `LC_ALL=C grep -n foo file`, `env LC_ALL=C grep foo file` and `FOO=1 git diff --quiet` report their usual answer note (`No matches found`, `Files differ`) with exit 1 instead of a red failure; the `&&` rule is unchanged, so `FOO=1 cd missing && grep x f` still fails.
