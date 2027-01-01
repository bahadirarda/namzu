# @namzu/sandbox

## 69.0.1

### Patch Changes

- ccace34: `@namzu/sandbox/local-virtual-computer/setup` loads `@namzu/sdk` only when it writes a restart marker or an image record. Checking a PC and stopping an idle machine (`namzu computer status`, `namzu computer stop idle`) now read about a thousand files fewer.

## 69.0.0

### Patch Changes

- Updated dependencies [bd5ece6]
- Updated dependencies [bd5ece6]
  - @namzu/sdk@94.0.0

## 68.0.0

### Patch Changes

- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
  - @namzu/sdk@93.0.0

## 67.0.0

### Patch Changes

- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
  - @namzu/sdk@92.0.0

## 66.0.0

### Patch Changes

- c917475: The container worker now answers when a command exits while a program it left behind still holds the output, where that program is allowed to live on: after a successful command under the `computer-lifetime` exit policy, or when the program started a session of its own. Before, the call waited for its time limit, failed with an unknown outcome and the worker retired. Under the default `strict` policy nothing changes for a program left in the command's process group: it may not outlive the command, and the worker retires.
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
  - @namzu/sdk@91.0.0

## 65.0.0

### Patch Changes

- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
  - @namzu/sdk@90.0.0

## 64.0.0

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- f3325f4: The shipped licence file now names the holder in its copyright notice. No code changes.
- Updated dependencies [dad08bf]
- Updated dependencies [6d35043]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [3c72d68]
- Updated dependencies [c30aa13]
  - @namzu/sdk@89.0.0
