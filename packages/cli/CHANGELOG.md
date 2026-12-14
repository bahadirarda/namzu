# @namzu/cli

## 70.0.0

### Major Changes

- f3325f4: The extension and brand-pack publisher is now "namzu": its key is `namzu-2026` and its ids start with `ai.namzu.` (`ai.namzu.brand.` for brand packs). The previous publisher key, name and id prefixes are no longer trusted, so an extension or brand pack signed with them is refused as coming from an untrusted publisher. To keep using one, ask its publisher to re-sign it with `namzu-2026` under an `ai.namzu.` id, then add it again. A signed brand pack now reads "verified by Namzu", and the terminal header and the agents screen read "Namzu vX" with no byline. No command, flag or setting changes.

### Minor Changes

- c30aa13: Adds the `namzu/usage/report` method to the desktop host: spend over the last 7, 30, 90 or 365 days by day and by model, conversation or project, read from the same record as `namzu cost`. A price that is not known is `null` and is never reported as zero. Nothing changes for existing callers; an older app does not call it.

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- 6d35043: `namzu exec --help` said `--max-iterations` defaults to 50. The default is unlimited, as it has always been; the help now says so.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- 3c72d68: Namzu now answers "What can you do?" and other simple questions in plain words. The assistant introduces itself by what it does for the person in the app they are using, and the SDK's coding-agent doctrine gains a short "Talking to people" block (a simple question gets one to three sentences, a longer answer opens with the one thing to know), placed before the working rules and absent from sub-agents. In Desktop, the "What can you do?" starter now puts exactly that question in the box instead of adding a stray full stop. Nothing to change in your code; text that was written to override these prompt lines can drop them.
- Updated dependencies [dad08bf]
- Updated dependencies [6d35043]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [3c72d68]
- Updated dependencies [c30aa13]
  - @namzu/browser@3.5.1
  - @namzu/computer-use@4.13.2
  - @namzu/files@1.1.6
  - @namzu/anthropic@7.4.1
  - @namzu/deepseek@2.5.7
  - @namzu/google@2.0.2
  - @namzu/http@6.3.2
  - @namzu/ollama@2.4.2
  - @namzu/openai@5.0.4
  - @namzu/openrouter@4.0.4
  - @namzu/zen@6.0.1
  - @namzu/sandbox@64.0.0
  - @namzu/sdk@89.0.0
