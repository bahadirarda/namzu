import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ToolDiffHunk } from '@namzu/sdk'

import { type DiffSource, diffTabs, tabAt } from '../diff-body.js'
import { PAGER_TOP, type PagerRow, createPager } from '../diff-pager.js'
import type { ChangeSet } from '../workspace-diff.js'
import { type ChangesReading, type PaneChanges, followChanges, takeChanges } from './changes.js'

const hunk = (start: number, ...lines: string[]): ToolDiffHunk => ({
	oldStart: start,
	oldLines: lines.length,
	newStart: start,
	newLines: lines.length,
	lines,
})
const set = (files: Readonly<Record<string, readonly ToolDiffHunk[]>>): ChangeSet => ({
	kind: 'changes',
	files: Object.entries(files).map(([path, hunks]) => ({
		path,
		tags: [],
		hunks,
	})),
	problems: [],
	notes: [],
	empty: 'Nothing.',
})
const words = (rows: readonly PagerRow[]) =>
	rows.map((row) => (row.kind === 'text' ? row.text : row.row.map((part) => part.text).join('')))

describe('reading the changes again', () => {
	beforeEach(() => void vi.useFakeTimers())
	afterEach(() => void vi.useRealTimers())

	/** Reads that are answered by hand, in the order they were asked for. */
	function repository() {
		const asked: {
			source: DiffSource | 'open'
			signal: AbortSignal
			answer: (to: ChangeSet) => Promise<void>
		}[] = []
		const ask = (source: DiffSource | 'open', signal: AbortSignal) =>
			new Promise<ChangeSet>((resolve) => {
				asked.push({
					source,
					signal,
					answer: async (to) => {
						resolve(to)
						await vi.advanceTimersByTimeAsync(0)
					},
				})
			})
		const changes: PaneChanges = {
			open: async (signal) => ({
				source: 'tree',
				set: await ask('open', signal),
			}),
			load: ask,
		}
		return { asked, changes }
	}
	const EMPTY = set({})

	it('reads once at a time, and a burst of steps is one more read after a pause', async () => {
		const { asked, changes } = repository()
		const reading: ChangesReading = { shown: new Map() }
		const show = vi.fn()
		const follower = followChanges(changes, reading, show)
		expect(asked.map((read) => read.source)).toEqual(['open'])
		follower.changed()
		follower.changed()
		expect(asked).toHaveLength(1)
		// Git took a second, so it is left alone for four.
		await vi.advanceTimersByTimeAsync(1000)
		await asked[0]?.answer(EMPTY)
		expect(show).toHaveBeenCalledTimes(1)
		follower.changed()
		await vi.advanceTimersByTimeAsync(3999)
		expect(asked).toHaveLength(1)
		await vi.advanceTimersByTimeAsync(1)
		expect(asked.map((read) => read.source)).toEqual(['open', 'tree'])
		await asked[1]?.answer(EMPTY)
		// Nothing was told since: no read of its own accord.
		await vi.advanceTimersByTimeAsync(60_000)
		expect(asked).toHaveLength(2)
		follower.changed()
		expect(asked).toHaveLength(3)
		follower.stop()
	})

	it('ends the read that runs when it stops or when other changes are wanted', async () => {
		const { asked, changes } = repository()
		const reading: ChangesReading = { shown: new Map() }
		const show = vi.fn()
		const follower = followChanges(changes, reading, show)
		await asked[0]?.answer(EMPTY)
		await vi.advanceTimersByTimeAsync(1000)
		follower.changed()
		reading.opened = { source: 'turn' }
		follower.now()
		expect(asked[1]?.signal.aborted).toBe(true)
		expect(asked[2]?.source).toBe('turn')
		// The answer nobody waits for is not taken for the other's.
		await asked[1]?.answer(set({ 'late.ts': [] }))
		expect(show).toHaveBeenCalledTimes(1)
		follower.changed()
		follower.stop()
		expect(asked[2]?.signal.aborted).toBe(true)
		await asked[2]?.answer(EMPTY)
		await vi.advanceTimersByTimeAsync(60_000)
		expect(asked).toHaveLength(3)
		expect(show).toHaveBeenCalledTimes(1)
	})

	it('keeps what was shown when a later read gets nothing, and says so once', () => {
		const reading: ChangesReading = { shown: new Map() }
		const failed: ChangeSet = {
			kind: 'unavailable',
			reason: 'git did not finish.',
		}
		takeChanges(reading, 'tree', set({ 'a.ts': [hunk(1, '+one')] }))
		takeChanges(reading, 'tree', failed)
		takeChanges(reading, 'tree', failed)
		const blocks = reading.shown.get('tree')?.blocks ?? []
		const rows = words(createPager(blocks, 80).view(PAGER_TOP, 20))
		expect(rows.join('\n')).toContain('one')
		expect(rows.filter((row) => row.startsWith('git did not finish.'))).toEqual([
			'git did not finish. These are the changes as last read.',
		])
		takeChanges(reading, 'tree', set({ 'a.ts': [] }))
		expect(reading.shown.get('tree')?.set).toMatchObject({ problems: [] })
	})

	it('keeps what was shown when a later read gets only a part', () => {
		const reading: ChangesReading = { shown: new Map() }
		const part = (path: string): ChangeSet =>
			({ ...set({ [path]: [] }), problems: ['git did not finish.'], partial: true }) as ChangeSet
		// With nothing whole before it a part is better than nothing, and the next part better still.
		takeChanges(reading, 'tree', part('new.ts'))
		takeChanges(reading, 'tree', part('newer.ts'))
		expect(reading.shown.get('tree')?.set).toMatchObject({ files: [{ path: 'newer.ts' }] })
		takeChanges(reading, 'tree', set({ 'a.ts': [hunk(1, '+one')], 'new.ts': [] }))
		takeChanges(reading, 'tree', part('new.ts'))
		expect(reading.shown.get('tree')?.set).toMatchObject({
			files: [{ path: 'a.ts' }, { path: 'new.ts' }],
			problems: ['git did not finish. These are the changes as last read.'],
		})
	})
})

describe('the place in the changes after a read', () => {
	const HEIGHT = 2
	/** The first row on screen after `next` took the place of `first`, read at `line` of it. */
	function topAfter(first: ChangeSet, line: string, next: ChangeSet): string | undefined {
		const reading: ChangesReading = { shown: new Map() }
		takeChanges(reading, 'tree', first)
		const shown = reading.shown.get('tree')
		if (!shown) throw new Error('nothing was shown')
		const pager = createPager(shown.blocks, 60)
		let at = PAGER_TOP
		while (!words(pager.view(at, 1))[0]?.includes(line)) at = pager.down(at, 1, 1)
		shown.at = pager.placeOf(at)
		takeChanges(reading, 'tree', next)
		const after = reading.shown.get('tree')
		if (!after) throw new Error('nothing was shown')
		const now = createPager(after.blocks, 60)
		return words(now.view(now.settle(after.at, HEIGHT), HEIGHT))[0]
	}
	const long = (start: number, name: string) =>
		hunk(start, ...Array.from({ length: 6 }, (_, i) => `+${name} ${i}`))
	const first = set({
		'a.ts': [long(1, 'early')],
		'b.ts': [long(10, 'near'), long(200, 'far')],
	})

	it('stays at the same line when files and changes come before it', () => {
		const next = set({
			'0.ts': [long(1, 'other')],
			'a.ts': [long(1, 'early'), long(40, 'more')],
			'b.ts': [long(1, 'top'), long(16, 'near'), long(212, 'far')],
		})
		expect(topAfter(first, 'far 3', next)).toContain('far 3')
		expect(topAfter(first, 'near 2', next)).toContain('near 2')
	})

	it('stays at the line when a reply adds or takes lines above or below it in one change', () => {
		const lines = Array.from({ length: 300 }, (_, i) => `+line ${i + 1}.`)
		// Some of them take several rows of the pane.
		const added = Array.from({ length: 250 }, (_, i) => `+new ${i} ${'word '.repeat(i % 30)}`)
		const whole = (...of: string[]) => set({ 'new.ts': [hunk(1, ...of)] })
		const was = whole(...lines)
		for (const line of ['line 1.', 'line 101.', 'line 201.', 'line 290.']) {
			expect(topAfter(was, line, whole(...added, ...lines))).toContain(line)
			expect(topAfter(was, line, whole(...lines, ...added))).toContain(line)
		}
		expect(topAfter(was, 'line 250.', whole(...lines.slice(30)))).toContain('line 250.')
		expect(topAfter(whole(...added, ...lines), 'line 101.', was)).toContain('line 101.')
	})

	it('goes to the next file when the one that was read has no changes any more', () => {
		const next = set({
			'a.ts': [long(1, 'early')],
			'c.ts': [long(1, 'third')],
		})
		expect(topAfter(first, 'far 3', next)).toBe('c.ts')
	})

	it('stays at the top, and at the row of the list', () => {
		const more = set({
			'0.ts': [],
			'a.ts': [long(1, 'early')],
			'b.ts': [long(10, 'near')],
		})
		expect(topAfter(first, '2 files changed', more)).toBe('3 files changed')
		expect(topAfter(first, 'b.ts', more)).toBe('b.ts')
	})

	it('goes to the top when nothing is changed any more', () => {
		expect(topAfter(first, 'far 3', set({}))).toBe('Nothing.')
	})
})

describe('a click on a tab', () => {
	it('finds the tab drawn there, and none beside them', () => {
		const tabs = diffTabs([{ name: 'app' }, { name: 'web' }])
		const at = (column: number, width = 40) => tabAt(tabs, 'repo:0', width, column)
		expect([at(0), at(4), at(5), at(10), at(21), at(22)]).toEqual([
			'repo:0',
			'repo:0',
			'repo:1',
			'turn',
			'turn',
			undefined,
		])
		// With no room for the others the chosen one is there alone, after the mark for those before.
		expect(tabAt(tabs, 'repo:1', 8, 0)).toBeUndefined()
		expect(tabAt(tabs, 'repo:1', 8, 1)).toBe('repo:1')
	})
})
