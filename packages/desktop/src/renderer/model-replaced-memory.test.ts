import { describe, expect, it } from 'vitest'
import {
	markAnnounced,
	noticeVisible,
	pruneDismissed,
	readDismissed,
	writeDismissed,
} from './model-replaced-memory.js'

describe('the signing-in-again notice memory', () => {
	it('stays hidden once dismissed, and returns after the service was back and expired again', () => {
		const key = 'anthropic|sign-in'
		const base = { key, own: false, sessionId: 's1', announcedKeys: new Set<string>() }
		expect(noticeVisible({ ...base, dismissed: [key] })).toBe(false)
		// The service is on a live list again: the dismissal is dropped.
		expect(pruneDismissed([key], ['anthropic'])).toEqual([])
		expect(noticeVisible({ ...base, dismissed: [] })).toBe(true)
		// A different service shows it even with the first dismissed.
		expect(noticeVisible({ ...base, key: 'codex|sign-in', dismissed: [key] })).toBe(true)
		// A conversation that says nothing about it, with the service still gone, keeps it.
		expect(pruneDismissed([key], ['codex'])).toEqual([key])
	})

	it('shows once per run, but stays in the conversation that showed it and in one on the missing service', () => {
		const key = 'anthropic|sign-in'
		const announcedKeys = new Set([key])
		const base = { key, own: false, dismissed: [], announcedKeys }
		expect(noticeVisible({ ...base, sessionId: 's2' })).toBe(false)
		expect(noticeVisible({ ...base, sessionId: 's2', here: { key, sessionId: 's2' } })).toBe(true)
		expect(noticeVisible({ ...base, sessionId: 's3', own: true })).toBe(true)
		markAnnounced(key)
		expect(noticeVisible({ ...base, announcedKeys: undefined, sessionId: 's9' })).toBe(false)
	})

	it('reads and writes the saved list and survives a broken store', () => {
		const data: Record<string, string> = {}
		const store = {
			getItem: (k: string) => data[k] ?? null,
			setItem: (k: string, v: string) => {
				data[k] = v
			},
		}
		writeDismissed(store, ['a|sign-in'])
		expect(readDismissed(store)).toEqual(['a|sign-in'])
		expect(readDismissed({ getItem: () => '{bad' })).toEqual([])
		expect(readDismissed(undefined)).toEqual([])
	})
})
