import { describe, expect, it } from 'vitest'
import { COMPUTER_RUN_LABEL, computerRunLabel } from './computer-run-row.js'
import { workingWord } from './working-line.js'

describe('the working row while Namzu uses the computer', () => {
	it('shows for a running run and while it waits for the model, and not when it is over', () => {
		expect(computerRunLabel('active')).toBe(COMPUTER_RUN_LABEL)
		expect(computerRunLabel('waiting')).toBe(COMPUTER_RUN_LABEL)
		expect(computerRunLabel('idle')).toBeUndefined()
	})

	it('says it in plain words with the stop key', () => {
		expect(COMPUTER_RUN_LABEL).toBe('Using your computer · Esc to stop')
	})

	it('is the word on the working line, over the call being run', () => {
		const word = workingWord({
			activityLabel: COMPUTER_RUN_LABEL,
			retrying: false,
			tools: [{ toolName: 'computer_use', shell: false, waitsOnAgent: false }],
			running: 1,
			thinking: false,
			tokens: false,
			sinceProgressMs: 0,
		})
		expect(word).toBe(COMPUTER_RUN_LABEL)
	})
})
