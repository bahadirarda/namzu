import { expect, it } from 'vitest'
import {
	markOverviewPanelShown,
	overviewPanelWasShown,
	readSessionPanelOpen,
	writeSessionPanelOpen,
} from './session-panel-state.js'

it('keeps the panel closed until the person opens it, and survives a blocked store', () => {
	const data = new Map<string, string>()
	const store = {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => void data.set(key, value),
	}
	expect(readSessionPanelOpen(store)).toBe(false)
	writeSessionPanelOpen(store, true)
	expect(readSessionPanelOpen(store)).toBe(true)
	writeSessionPanelOpen(store, false)
	expect(readSessionPanelOpen(store)).toBe(false)
	const blocked = {
		getItem: () => {
			throw new Error('blocked')
		},
		setItem: () => {
			throw new Error('blocked')
		},
	}
	expect(readSessionPanelOpen(blocked)).toBe(false)
	expect(() => writeSessionPanelOpen(blocked, true)).not.toThrow()
	expect(readSessionPanelOpen(undefined)).toBe(false)
})

it('remembers which project chats have had their panel opened, so a closed one stays closed', () => {
	const data = new Map<string, string>()
	const store = {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => void data.set(key, value),
	}
	expect(overviewPanelWasShown(store, 'first')).toBe(false)
	markOverviewPanelShown(store, 'first')
	// A later start reads the same store.
	expect(overviewPanelWasShown({ getItem: store.getItem }, 'first')).toBe(true)
	expect(overviewPanelWasShown(store, 'second')).toBe(false)
	for (let i = 0; i < 100; i++) markOverviewPanelShown(store, `chat-${i}`)
	expect(overviewPanelWasShown(store, 'first')).toBe(false)
	expect(overviewPanelWasShown(store, 'chat-99')).toBe(true)
	data.set('namzu.overview-panel-shown', 'not a list')
	expect(overviewPanelWasShown(store, 'chat-99')).toBe(false)
	expect(() => markOverviewPanelShown(undefined, 'first')).not.toThrow()
})
