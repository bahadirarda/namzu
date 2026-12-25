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
	it('tells every host that steps are not read, and to keep tool names, ids and folders out of messages', () => {
		for (const hostName of [undefined, 'Namzu Desktop']) {
			const prompt = compose({ hostName })
			expect(prompt).toContain('The person reads your messages, not your tool calls or thinking')
			expect(prompt).toContain('Leave out tool names, ids, flags, error codes, internal folders')
			expect(prompt).toContain('Say a change by what it does and a cause in words')
		}
	})

	it('asks for a closing message with no headings, no list of what was run and no signature', () => {
		for (const hostName of [undefined, 'Namzu Desktop']) {
			const prompt = compose({ hostName })
			expect(prompt).toContain('without headings or labels')
			expect(prompt).toContain('Do not list what you searched or ran.')
			expect(prompt).toContain('recaps or signature')
			expect(prompt).toContain('put no text beside tool calls until you have a finding')
		}
	})

	it('leaves the closing sentence out whole when the closing is switched off', () => {
		expect(compose()).toContain('Close finished work in one or two sentences')
		expect(compose({ closingSummary: false })).not.toContain('Close finished work')
	})

	it('keeps asking for a command the person has to run in a code block', () => {
		expect(compose()).toContain('Give a command the person has to run in a code block.')
	})

	it('adds that the person may not be a developer only in the Desktop host', () => {
		expect(compose({ hostName: 'Namzu Desktop' })).toContain('may not be a developer')
		expect(compose()).not.toContain('may not be a developer')
	})

	it('is not said when the person supplies the whole system prompt', () => {
		expect(compose({ systemOverride: 'Mine.' })).not.toContain('## Writing to the person')
	})
})
