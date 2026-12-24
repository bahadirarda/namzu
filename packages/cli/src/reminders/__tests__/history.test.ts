import {
	type Message,
	createAssistantMessage,
	createRuntimeContextMessage,
	createUserMessage,
} from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { reminderKindOf } from '../frame.js'
import { historyRulesReminders } from '../history.js'

const rules = '## Conversation evidence'
const compaction = (): Message =>
	({
		role: 'system',
		content: 'summary',
		source: { type: 'compaction-summary' },
	}) as unknown as Message

describe('the rules of the history tools', () => {
	const whole = [createUserMessage('go'), createAssistantMessage('done')]

	it('are not said while everything is still in view', () => {
		expect(historyRulesReminders({ messages: whole, rules })).toEqual([])
	})

	it('are said once something has left the context, and not again while the note is there', () => {
		const messages = [compaction(), ...whole]
		const said = historyRulesReminders({ messages, rules })
		expect(said).toHaveLength(1)
		expect(said[0]).toContain(rules)

		const note = createRuntimeContextMessage(said[0] ?? '', 'reminder')
		expect(reminderKindOf(note)).toBe('history-rules')
		expect(historyRulesReminders({ messages: [...messages, note], rules })).toEqual([])
	})
})
