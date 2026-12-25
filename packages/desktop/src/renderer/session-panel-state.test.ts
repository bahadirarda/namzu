import { expect, it } from 'vitest'
import {
	markOverviewPanelShown,
	overviewPanelStep,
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

it('leaves a panel the person opened and closed in a narrow window closed in a wide one', () => {
	const data = new Map<string, string>()
	const store = {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => void data.set(key, value),
	}
	const see = (open: boolean, fits: boolean) =>
		overviewPanelStep(store, { sessionId: 'chat', open, fits })
	// Narrow: it does not open by itself; the person opens it over the chat, then closes it.
	expect(see(false, false)).toBe(false)
	expect(see(true, false)).toBe(false)
	expect(see(false, false)).toBe(false)
	// The window is wide at a later visit.
	expect(see(false, true)).toBe(false)
})

it('still opens the panel by itself at the first wide visit of a chat only seen narrow', () => {
	const data = new Map<string, string>()
	const store = {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => void data.set(key, value),
	}
	const see = (fits: boolean) => overviewPanelStep(store, { sessionId: 'chat', open: false, fits })
	expect(see(false)).toBe(false)
	expect(see(true)).toBe(true)
	expect(see(true)).toBe(false)
})
