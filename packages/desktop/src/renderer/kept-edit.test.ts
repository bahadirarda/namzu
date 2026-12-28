import { expect, it } from 'vitest'
import { defineOf } from '../shared/state-registry.js'
import type { EditingMessage } from './editing-message.js'
import { dropKeptEdit, keepEdit, keptEdit, keptEditPlace, keptEditWaits } from './kept-edit.js'
import { formatReferenceDraft } from './line-reference.js'

const edit = (value: string, more: Partial<EditingMessage> = {}): EditingMessage => ({
	messageId: 'live:1',
	original: 'Where is the row limit?',
	value,
	references: [],
	pasted: [],
	files: [],
	...more,
})

function store() {
	const held = new Map<string, string>()
	return {
		held,
		getItem: (key: string) => held.get(key) ?? null,
		setItem: (key: string, value: string) => void held.set(key, value),
		removeItem: (key: string) => void held.delete(key),
	}
}

it('keeps changed words over a close, under a key the app saves', () => {
	const storage = store()
	keepEdit('one', edit('Where is the column limit?', { refused: true }), storage)
	expect(keptEdit('one', storage)).toEqual({
		original: 'Where is the row limit?',
		value: 'Where is the column limit?',
		references: [],
		pasted: [],
		refused: true,
	})
	const [key] = [...storage.held.keys()]
	expect(defineOf(key as string)).toMatchObject({ id: 'conv.edit', scope: 'conversation' })
	dropKeptEdit('one', storage)
	expect(keptEdit('one', storage)).toBeUndefined()
})

it('keeps nothing of an edit that changed nothing, or was changed back', () => {
	const storage = store()
	keepEdit('one', edit('New words'), storage)
	keepEdit('one', edit('Where is the row limit?'), storage)
	expect(storage.held.size).toBe(0)
})

it('puts the words back where their message stands, in the box once it does not', () => {
	const kept = { original: 'old', value: 'new', references: [], pasted: [] }
	expect(keptEditPlace(kept, 'old')).toBe('editor')
	expect(keptEditPlace(kept, 'something else')).toBe('box')
	expect(keptEditPlace(kept, undefined)).toBe('box')
	// Sent before the app closed: nothing is left to give back.
	expect(keptEditPlace(kept, 'new')).toBe('sent')
})

it('gives nothing back of an edit that is in the waiting list', () => {
	const references = [{ path: 'src/a.ts', start: 1, end: 2, excerpt: 'x' }]
	const kept = { original: 'old', value: 'new', references, pasted: [] }
	expect(keptEditWaits(kept, [formatReferenceDraft('new', references)])).toBe(true)
	// Changed again since it was sent, or never sent: it is still only the editor's.
	expect(keptEditWaits(kept, ['new'])).toBe(false)
	expect(keptEditWaits(kept, [])).toBe(false)
})
