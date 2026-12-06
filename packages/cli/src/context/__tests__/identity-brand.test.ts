import { describe, expect, it } from 'vitest'
import { NAMZU_IDENTITY, composeIdentity } from '../identity.js'
import { composeSessionSystemPrompt } from '../system-prompt.js'

describe('the identity with a brand', () => {
	it('is unchanged when no agent name is given', () => {
		expect(composeIdentity(() => true)).toBe(NAMZU_IDENTITY)
		expect(NAMZU_IDENTITY).toContain('You are Namzu, the assistant in the Namzu CLI.')
		expect(NAMZU_IDENTITY).toContain('Your name is namzu.')
	})

	it('names the agent as the brand says, in the terminal and in the Desktop host', () => {
		const terminal = composeIdentity(() => true, undefined, 'DT Harness')
		expect(terminal).toContain('You are DT Harness, the assistant in the DT Harness CLI.')
		expect(terminal).toContain(
			'Your name is DT Harness. When asked who or what you are, identify yourself as DT Harness.',
		)
		expect(terminal).toContain('present yourself as DT Harness, not as the model')
		const desktop = composeIdentity(() => true, 'DT Harness Desktop', 'DT Harness')
		expect(desktop).toContain('You are DT Harness, the assistant in DT Harness Desktop.')
	})

	it('keeps every other line of the prompt the same', () => {
		const lines = (s: string) => s.split('\n').slice(3)
		expect(lines(composeIdentity(() => true, undefined, 'DT Harness'))).toEqual(
			lines(NAMZU_IDENTITY),
		)
	})

	it('reaches the session prompt through the input', () => {
		const prompt = composeSessionSystemPrompt({
			agentName: 'DT Harness',
			delegationAvailable: true,
		} as never)
		expect(prompt).toContain('You are DT Harness')
		expect(composeSessionSystemPrompt({ delegationAvailable: true } as never)).toContain(
			'You are Namzu',
		)
	})
})
