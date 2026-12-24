---
'@namzu/analysis': patch
'@namzu/cli': patch
---

The code index now works when packages are installed through a store that links them, such as pnpm with `enable-global-virtual-store`. Its parsing child was not allowed to read the parser's native binding there, so `code_analysis` answered that the parser could not be loaded and `namzu doctor` reported the code index unavailable. An npm install was not affected. Where the parser's package manifest cannot be read, the child stays under Node's permission model. Nothing to change on your side.
