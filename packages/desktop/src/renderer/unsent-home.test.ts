import { expect, it } from 'vitest'
import { defineOf } from '../shared/state-registry.js'
import type { OutgoingMessage } from './outgoing-message.js'
import { onlyInThisWindow, readUnsentHome, writeUnsentHome } from './unsent-home.js'
import { ViewStateStorage } from './view-state.js'

const message = (overrides: Partial<OutgoingMessage> = {}): OutgoingMessage => ({
	id: 'one',
	owner: 'project:p:workspace:w:g',
	text: 'the first task',
	at: 0,
	attachments: [
		{ id: 'f', name: 'a.png', kind: 'image', size: 1, mediaType: 'image/png', preview: 'data:' },
	],
	state: 'not-sent',
	...overrides,
})

it('brings an unsent message of a new conversation back after a reload', () => {
	const saved = new ViewStateStorage()
	writeUnsentHome(saved, 'w:g', [
		message(),
		message({ id: 'two', state: 'sending' }),
		// A conversation keeps its own in the waiting list.
		message({ id: 'three', owner: 'conversation-1' }),
	])
	expect(readUnsentHome(saved, 'w:g')).toMatchObject([{ id: 'one', text: 'the first task' }])
	expect(readUnsentHome(saved, 'w:g')[0]?.attachments[0]).not.toHaveProperty('preview')
	expect(readUnsentHome(saved, 'w:other')).toEqual([])
	writeUnsentHome(saved, 'w:g', [])
	expect(readUnsentHome(saved, 'w:g')).toEqual([])
})

it('is a key the app keeps through a quit', () => {
	expect(defineOf('namzu.unsent-home.w:g')).toMatchObject({ restore: 'always', scope: 'window' })
})

it('holds no restart for a message kept for the next one', () => {
	expect(onlyInThisWindow([message()])).toBe(false)
	expect(onlyInThisWindow([message({ state: 'sending' })])).toBe(true)
	expect(onlyInThisWindow([message(), message({ owner: 'conversation-1' })])).toBe(true)
})
