import { describe, expect, it } from 'vitest'
import { notSentText } from './plain-error.js'

describe('notSentText', () => {
	it('keeps a connected tool failure whole so its sign-in path and Details survive', () => {
		const error = new Error(
			'The connected tool “calendar” isn’t available: 401 authorization required at http://127.0.0.1:1/mcp',
		)
		expect(notSentText(error)).toBe(error.message)
	})

	it('words any other technical failure as one plain sentence', () => {
		expect(notSentText(new Error("EPERM: operation not permitted, rename 'x'"))).toBe(
			'Your message wasn’t sent. Send it again.',
		)
	})
})
