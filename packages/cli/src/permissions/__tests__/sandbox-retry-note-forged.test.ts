import { describe, expect, it } from 'vitest'

import { sandboxRetryNote } from '../sandbox-retry-note.js'

/**
 * Whether a failure was the sandbox's is read from the error text the command
 * printed, and a command can print any text. The question must not state the
 * reason as a fact: it says what the text looks like and that the command
 * itself wrote it.
 */
describe('the question after a failed sandboxed command does not vouch for the reason', () => {
	for (const kind of ['network-cut', 'denial'] as const) {
		it(`hedges the ${kind} reason and says the text comes from the command`, () => {
			const note = sandboxRetryNote(kind)
			expect(note).not.toMatch(/failed inside it because/)
			expect(note).toMatch(/looks like/)
			expect(note).toMatch(/command itself/)
		})
	}
})
