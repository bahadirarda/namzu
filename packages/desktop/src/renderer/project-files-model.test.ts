import { describe, expect, it, vi } from 'vitest'
import type { ProjectFileEntry } from '../shared/project-files-protocol.js'
import {
	NOTICE_MS,
	addOutcomeWords,
	deleteCopy,
	instructionsPreview,
	keepsFiles,
	largeAskCopy,
	startNoticeTimer,
	storageFill,
	storageLine,
	visibleRows,
} from './project-files-model.js'

const file = (path: string, size = 1): ProjectFileEntry => ({
	path,
	name: path.split('/').pop() as string,
	kind: 'file',
	size,
	modified: 0,
})
const folder = (path: string): ProjectFileEntry => ({ ...file(path), kind: 'folder', size: 0 })
const entries = [
	file('b.txt'),
	folder('notes'),
	file('notes/Plan.md'),
	folder('notes/old'),
	file('notes/old/draft.md'),
	file('A.txt'),
]

describe('the file rows', () => {
	it('lists folders first, a folder shut until opened', () => {
		expect(visibleRows(entries, new Set(), '').map((r) => r.entry.path)).toEqual([
			'notes',
			'A.txt',
			'b.txt',
		])
	})
	it('lists an open folder’s children under it, indented, folders first', () => {
		const rows = visibleRows(entries, new Set(['notes']), '')
		expect(rows.map((r) => [r.entry.path, r.depth, r.open])).toEqual([
			['notes', 0, true],
			['notes/old', 1, false],
			['notes/Plan.md', 1, false],
			['A.txt', 0, false],
			['b.txt', 0, false],
		])
	})
	it('a search matches names anywhere, flat, with the folder shown', () => {
		const rows = visibleRows(entries, new Set(), ' DRAFT ')
		expect(rows.map((r) => [r.entry.path, r.depth, r.where])).toEqual([
			['notes/old/draft.md', 0, 'notes/old'],
		])
		expect(visibleRows(entries, new Set(), 'zzz')).toEqual([])
		expect(visibleRows(entries, new Set(), 'a.txt').map((r) => r.where)).toEqual([undefined])
	})
})

describe('the storage line', () => {
	it('reads like “2.1 MB used · 412 GB free”', () => {
		const view = { usedBytes: 2.1 * 1024 * 1024, capped: false, freeBytes: 412 * 1024 ** 3 }
		expect(storageLine(view)).toBe('2.1 MB used · 412 GB free')
	})
	it('says “at least” for a walk cut short and leaves free out when unknown', () => {
		expect(storageLine({ usedBytes: 2048, capped: true })).toBe('At least 2 KB used')
		expect(storageLine(undefined)).toBe('Reading…')
	})
	it('fills the bar with used over used plus free, never empty once something is used', () => {
		expect(storageFill({ usedBytes: 100, capped: false, freeBytes: 300 })).toBe(0.25)
		expect(storageFill({ usedBytes: 1, capped: false, freeBytes: 10 ** 12 })).toBe(0.01)
		expect(storageFill({ usedBytes: 0, capped: false, freeBytes: 10 })).toBe(0)
		expect(storageFill({ usedBytes: 5, capped: false })).toBe(0)
	})
})

describe('words after a copy', () => {
	it('names one file, counts several, and gives each refusal as it is', () => {
		expect(addOutcomeWords({ added: ['a.txt'], copied: 1, refused: [] })).toEqual({
			done: 'Added a.txt.',
			problems: [],
		})
		expect(
			addOutcomeWords({
				added: ['a', 'b'],
				copied: 2,
				refused: [{ name: 'c', reason: 'c already exists here.' }],
			}),
		).toEqual({ done: 'Added 2 items.', problems: ['c already exists here.'] })
		expect(addOutcomeWords({ added: [], copied: 0, refused: [] }).done).toBeUndefined()
	})
	it('the questions use plain words', () => {
		expect(largeAskCopy([{ name: 'big.mov', bytes: 600 * 1024 * 1024 }]).description).toBe(
			'big.mov is 600 MB. Copying it uses that much space in this project.',
		)
		expect(deleteCopy('plan.md', false).title).toBe('Move “plan.md” to the trash?')
	})
})

describe('instructions and kind', () => {
	it('shows the first lines without blanks', () => {
		expect(instructionsPreview('\n  one \n\ntwo\nthree\nfour')).toBe('one\ntwo\nthree')
	})
	it('only a project keeps files', () => {
		expect(keepsFiles({ kind: 'project' })).toBe(true)
		expect(keepsFiles({ kind: 'folder' })).toBe(false)
		expect(keepsFiles({})).toBe(false)
	})
})

describe('startNoticeTimer', () => {
	it('clears the note after NOTICE_MS and not before', () => {
		vi.useFakeTimers()
		try {
			const clear = vi.fn()
			startNoticeTimer(clear)
			vi.advanceTimersByTime(NOTICE_MS - 1)
			expect(clear).not.toHaveBeenCalled()
			vi.advanceTimersByTime(1)
			expect(clear).toHaveBeenCalledTimes(1)
		} finally {
			vi.useRealTimers()
		}
	})
	it('does nothing once cancelled (a newer note replaced it)', () => {
		vi.useFakeTimers()
		try {
			const clear = vi.fn()
			startNoticeTimer(clear)()
			vi.advanceTimersByTime(NOTICE_MS * 2)
			expect(clear).not.toHaveBeenCalled()
		} finally {
			vi.useRealTimers()
		}
	})
})
