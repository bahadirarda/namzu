import type { ToolDefinition } from '@namzu/sdk'

/**
 * Host tools whose call is a write and still is not asked about in `prompt` and `accept-edits`,
 * by a rule of their own input: a change to the app's own list that the person can take back.
 * `plan` and `strict` treat them as any other write, and an `ask` or `deny` rule still decides.
 */
export const UNASKED_CHANGES = new WeakMap<ToolDefinition, (input: unknown) => boolean>()
