import { describe, expect, it } from 'vitest'

import { type SessionPromptInput, composeSessionSystemPrompt } from '../system-prompt.js'

/**
 * Who a reply is written for: the person sees the model's messages and, apart
 * from them, a list of its steps. Every host says so; the Desktop host adds
 * that the person may not be a developer; the terminal does not.
 */

const base: SessionPromptInput = { delegationAvailable: false, toolsDeferred: false }
const compose = (over: Partial<SessionPromptInput> = {}) =>
	composeSessionSystemPrompt({ ...base, ...over }) ?? ''

describe('the audience of a reply', () => {
	it('tells every host that steps are listed apart, and to keep tool names, ids and folders out of messages', () => {
		for (const hostName of [undefined, 'Namzu Desktop']) {
			const prompt = compose({ hostName })
			expect(prompt).toContain('see the steps you take in a separate list')
			expect(prompt).toContain(
				'Do not name tools, ids, flags, error codes, background jobs or internal folders',
			)
			expect(prompt).toContain('Report results, not mechanics.')
		}
	})

	it('asks for a closing message with no headings, no list of what was run and no signature', () => {
		for (const hostName of [undefined, 'Namzu Desktop']) {
			const prompt = compose({ hostName })
			expect(prompt).toContain('with no headings or labels')
			expect(prompt).toContain('no sign-off or signature with your name')
			expect(prompt).toContain('contains only the calls')
		}
	})

	it('keeps asking for a command in a code block when the person asks for one', () => {
		expect(compose()).toContain('give it in a code block')
	})

	it('adds that the person may not be a developer only in the Desktop host', () => {
		expect(compose({ hostName: 'Namzu Desktop' })).toContain('may not be a developer')
		expect(compose()).not.toContain('may not be a developer')
	})

	it('is not said when the person supplies the whole system prompt', () => {
		expect(compose({ systemOverride: 'Mine.' })).not.toContain('separate list')
	})
})
