import { describe, expect, it } from 'vitest'

import { SUBAGENT_PROMPT } from '../../integrations/subagents/runtime.js'
import {
	NAMZU_CHILD_WORKING_DOCTRINE,
	NAMZU_READ_ONLY_CHILD_WORKING_DOCTRINE,
	NAMZU_TALKING_DOCTRINE,
	NAMZU_WORKING_DOCTRINE,
} from '../doctrine.js'
import { composeIdentity } from '../identity.js'
import { composeSessionSystemPrompt } from '../system-prompt.js'

const HEADING = '## Writing to the person'
const base = { delegationAvailable: true, toolsDeferred: false } as const

const firstSentence = (identity: string): string => {
	const line = identity.split('\n').find((l) => l.startsWith('You are ')) ?? ''
	return line.slice(0, line.indexOf('.') + 1)
}

describe('a simple question gets a plain answer', () => {
	it('puts the reply rules in once, after the identity and the working rules they narrow', () => {
		for (const hostName of [undefined, 'Namzu Desktop', 'Some App']) {
			const prompt = composeSessionSystemPrompt({ ...base, hostName }) ?? ''
			expect(prompt.split(HEADING)).toHaveLength(2)
			expect(prompt.indexOf(HEADING)).toBeGreaterThan(prompt.indexOf('You are Namzu'))
			// They say of themselves that they apply over the rules above.
			expect(prompt.indexOf(HEADING)).toBeGreaterThan(prompt.indexOf(NAMZU_WORKING_DOCTRINE))
			expect(prompt).toContain('one to three sentences')
			expect(prompt).toContain('instruction files can change this tone')
			// The kernel's own reply block is not said beside them.
			expect(prompt).not.toContain(NAMZU_TALKING_DOCTRINE)
		}
	})

	it('keeps the block out of every sub-agent prompt', () => {
		for (const text of [
			NAMZU_CHILD_WORKING_DOCTRINE,
			NAMZU_READ_ONLY_CHILD_WORKING_DOCTRINE,
			SUBAGENT_PROMPT,
		]) {
			expect(text).not.toContain(HEADING)
		}
	})

	it('is not said when the person supplies the whole system prompt', () => {
		expect(composeSessionSystemPrompt({ ...base, systemOverride: 'Mine.' })).not.toContain(HEADING)
	})

	it('keeps the kernel’s own block to about a hundred words, under instruction files', () => {
		const words = NAMZU_TALKING_DOCTRINE.split(/\s+/).length
		expect(words).toBeGreaterThanOrEqual(90)
		expect(words).toBeLessThanOrEqual(125)
		expect(NAMZU_TALKING_DOCTRINE).toContain('one to three sentences')
		expect(NAMZU_TALKING_DOCTRINE).toContain('instruction files can change this tone')
	})

	it('opens the identity without the engine or the SDK, for every host', () => {
		for (const hostName of [undefined, 'Namzu Desktop', 'Some App']) {
			const opening = firstSentence(composeIdentity(() => true, hostName))
			expect(opening).toMatch(/^You are Namzu, the assistant in /)
			expect(opening).not.toMatch(/kernel|SDK|engine/i)
		}
		expect(firstSentence(composeIdentity(() => true, undefined, 'DT Harness'))).not.toMatch(
			/kernel|SDK|engine/i,
		)
	})

	it('says what Namzu does for the person in each host, and the engine only if asked', () => {
		const terminal = composeIdentity(() => true)
		expect(terminal).toContain('read and change files, run commands, search the work')
		expect(terminal).toContain('repository')
		expect(terminal).toContain('only when asked how you are built')
		const desktop = composeIdentity(() => true, 'Namzu Desktop')
		expect(desktop).toContain('projects, threads, Pals and scheduled tasks')
		expect(desktop).not.toContain('repository')
	})

	it('claims only what the host offered', () => {
		const nothing = composeIdentity(() => false, 'Some App')
		expect(nothing).not.toContain('change files')
		expect(nothing).not.toContain('run commands')
		expect(nothing).not.toContain('browse the web')
		expect(nothing).toContain('plan the work and check it')
		const shellOnly = composeIdentity((name) => name === 'bash', 'Some App')
		expect(shellOnly).toContain('run commands')
		expect(shellOnly).not.toContain('change files')
		const readOnly = composeIdentity((name) => name === 'read', 'Some App')
		expect(readOnly).toContain('read files')
		expect(readOnly).not.toContain('change files')
	})
})
