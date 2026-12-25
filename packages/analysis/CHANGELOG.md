# @namzu/analysis

## 0.2.5

### Patch Changes

- ca41a3d: The code index now works when packages are installed through a store that links them, such as pnpm with `enable-global-virtual-store`. Its parsing child was not allowed to read the parser's native binding there, so `code_analysis` answered that the parser could not be loaded and `namzu doctor` reported the code index unavailable. An npm install was not affected. Where the parser's package manifest cannot be read, the child stays under Node's permission model. Nothing to change on your side.

## 0.2.4

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- f3325f4: The shipped licence file now names the holder in its copyright notice. No code changes.
