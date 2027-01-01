import { expect, it } from 'vitest'
import type { WorkspaceWindowLayout } from '../shared/workspace-layout.js'
import { FirstReads, tabsInFront } from './first-read.js'

it('takes the tabs in front of the panes, the focused ones first', () => {
	const pane = (id: string, activeTabId: string | null) => ({
		kind: 'group' as const,
		id,
		tabs: activeTabId ? [activeTabId, `behind-${id}`] : [],
		activeTabId,
	})
	const windows = [
		{
			id: 'w1',
			root: {
				kind: 'split',
				id: 's',
				axis: 'horizontal',
				ratio: 0.5,
				first: pane('left', 'one'),
				second: pane('right', 'two'),
			},
			focusedGroupId: 'right',
		},
		{ id: 'w2', root: pane('only', 'three'), focusedGroupId: 'only' },
		{ id: 'w3', root: pane('empty', null), focusedGroupId: 'empty' },
	] as unknown as WorkspaceWindowLayout[]
	expect(tabsInFront(windows)).toEqual(['two', 'three', 'one'])
})

it('names one conversation for a folder, to its first start only', () => {
	const reads = new FirstReads<string>()
	reads.name('/a', 'one')
	reads.name('/a', 'two')
	expect(reads.starts('/b')).toBeUndefined()
	expect(reads.starts('/a')).toBe('one')
	expect(reads.starts('/a')).toBeUndefined()
})

it('answers who waits with the first of what is told, and the end of the start', async () => {
	const reads = new FirstReads<string>()
	reads.name('/a', 'one')
	reads.name('/b', 'two')
	reads.name('/c', 'three')
	const [one, two, three, none] = ['one', 'two', 'three', 'four'].map((tab) => reads.read(tab))
	reads.tell('/a', Promise.resolve('told'))
	reads.tell('/a')
	reads.tell('/b')
	reads.tell('/b', Promise.resolve('too late'))
	reads.tell('/c', Promise.reject(new Error('unreadable')))
	expect(await Promise.all([one, two, three, none])).toEqual([
		'told',
		undefined,
		undefined,
		undefined,
	])
	// Asked for after it was told: it is still there until the folder has its connection.
	expect(await reads.read('one')).toBe('told')
	reads.over('/a')
	expect(await reads.read('one')).toBeUndefined()
})

it('answers who waits when a folder never came as far as a start', async () => {
	const reads = new FirstReads<string>()
	reads.name('/a', 'one')
	const waiting = reads.read('one')
	reads.over('/a')
	expect(await waiting).toBeUndefined()
})
