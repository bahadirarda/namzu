/** The rules of the history tools are said once something has left the context, and not before. */

import { type Message, createRuntimeContextMessage, createUserMessage } from '@namzu/sdk'
import { expect, it } from 'vitest'

import { historyRulesReminders } from '../history.js'

const rules = 'Use the history tools only for something no longer visible.'
const whole: Message[] = [createUserMessage('go')]
/** A message a compaction marked as having lost content. */
const shed: Message[] = [{ ...createUserMessage('go'), contentShed: true } as Message]

it('says nothing while everything is still in view', () => {
	expect(historyRulesReminders({ messages: whole, rules })).toEqual([])
})

it('says the rules once content has left the context, and only once while the note is there', () => {
	const [note] = historyRulesReminders({ messages: shed, rules })
	expect(note).toContain(rules)
	const told = [...shed, createRuntimeContextMessage(note as string, 'reminder')]
	expect(historyRulesReminders({ messages: told, rules })).toEqual([])
})
