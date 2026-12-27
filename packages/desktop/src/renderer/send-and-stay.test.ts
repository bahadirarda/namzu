import { describe, expect, it } from 'vitest'
import { paneAtHome } from './history-place.js'
import { chatTaken, settingsForNextTask, tabHomeHolds } from './send-and-stay.js'

describe('the pane of a person who sends and stays', () => {
	const atHome = (front: string, activeTabId: string) =>
		paneAtHome({ launch: false, held: tabHomeHolds(front, 'made'), activeTabId, sessionId: '' })

	it('keeps its home when the conversation made is the first tab it has', () => {
		// The window's layout puts it in front of an empty pane, before or after this is asked.
		expect(atHome('', 'made')).toBe(true)
		expect(atHome('made', 'made')).toBe(true)
	})

	it('keeps its home over the tab that was in front', () => {
		expect(atHome('earlier', 'earlier')).toBe(true)
	})
})

describe('the settings left for the next task', () => {
	const chosen = { provider: 'p', model: 'm' }

	it('drops Full access, by either of its names, and keeps the rest', () => {
		for (const permissionMode of ['bypass', 'auto'] as const)
			expect(
				settingsForNextTask({ choice: chosen, options: { permissionMode, effort: 'high' } }),
			).toEqual({ choice: chosen, options: { effort: 'high' } })
	})

	it('has nothing to change for any other mode', () => {
		expect(settingsForNextTask({})).toBeUndefined()
		expect(settingsForNextTask({ options: { permissionMode: 'prompt' } })).toBeUndefined()
		expect(settingsForNextTask({ options: { permissionMode: 'plan' } })).toBeUndefined()
	})
})

describe('a chat folder another message took', () => {
	const rows = [{ id: 'one', projectId: 'chat', title: 'New conversation' }]
	const empty = { words: () => false, sending: new Set<string>(), outgoing: [] }

	it('is one with a message on its way, which nothing shows yet', () => {
		expect(chatTaken('chat', rows, empty)).toBe(false)
		expect(chatTaken('chat', rows, { ...empty, outgoing: [{ owner: 'one' }] })).toBe(true)
		expect(chatTaken('chat', rows, { ...empty, sending: new Set(['one']) })).toBe(true)
	})

	it('is one with a name or words in it, and only its own', () => {
		expect(chatTaken('chat', rows, { ...empty, words: () => true })).toBe(true)
		expect(chatTaken('chat', [{ ...rows[0]!, title: 'A task' }], empty)).toBe(true)
		expect(chatTaken('other', rows, { ...empty, words: () => true })).toBe(false)
	})
})
