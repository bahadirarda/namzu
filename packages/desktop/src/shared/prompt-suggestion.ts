/**
 * The host's answer to "what would be a good next message": the desktop half of
 * `namzu/prompt-suggestion/ask` in `packages/cli/src/commands/desktop-host.ts`. The app sends only
 * the last exchange (the person's last message and the reply), each cut to this many characters.
 */
export const PROMPT_SUGGESTION_METHOD = 'namzu/prompt-suggestion/ask'
export const PROMPT_SUGGESTION_EXCERPT_CHARS = 2_000
