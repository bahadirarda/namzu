---
'@namzu/cli': patch
---

A command that moves, copies or links files and then lists the result (`mv a.txt dir/ && find . -type f | sort`) is no longer refused by the `namzu send` floor. `find` without `-exec`, `-execdir`, `-ok`, `-okdir`, `-delete` or `-fprint*`, `du` and `file` count as plain readers; a line that runs a file it wrote through `find -exec` is still refused. The refusal now says `what matched` and no longer claims to hold in every mode (it does not in `bypass`).
