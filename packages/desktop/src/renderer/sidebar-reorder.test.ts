import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ReorderRow, useReorder } from './sidebar-reorder.js'

beforeEach(() => {
	vi.stubGlobal('document', { activeElement: null })
	vi.stubGlobal('requestAnimationFrame', () => 0)
})
afterEach(() => vi.unstubAllGlobals())

/** The rows of one list as a component would get them. */
function list(
	rows: Parameters<typeof useReorder>[1],
	move: ((moved: string, target: string, after: boolean) => void) | undefined,
	name = 'pinned',
) {
	let row: ((id: string) => ReorderRow | undefined) | undefined
	renderToStaticMarkup(
		createElement(() => {
			row = useReorder(name, rows, move)
			return null
		}),
	)
	return (id: string) => row?.(id)
}

/** One drag of a row, over and onto another, in the upper or lower half of it. */
function drag(from: ReorderRow, onto: ReorderRow, half: 'upper' | 'lower') {
	const data = new Map<string, string>()
	const event = {
		dataTransfer: {
			get types() {
				return [...data.keys()]
			},
			setData: (type: string, value: string) => data.set(type, value),
			getData: (type: string) => data.get(type) ?? '',
			effectAllowed: '',
		},
		currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 20 }) },
		clientY: half === 'upper' ? 5 : 15,
		preventDefault: vi.fn(),
		stopPropagation: vi.fn(),
	}
	from.drag.onDragStart(event as never)
	event.stopPropagation.mockClear()
	onto.drop.onDrop(event as never)
	return event
}

const key = (name: string, over: Record<string, boolean> = {}) => ({
	key: name,
	altKey: true,
	shiftKey: true,
	ctrlKey: false,
	metaKey: false,
	...over,
	preventDefault: vi.fn(),
	stopPropagation: vi.fn(),
})

describe('moving a row the person orders', () => {
	it('goes one place by menu or keys, and no further than the ends', () => {
		const move = vi.fn()
		const row = list(['a', 'b', 'c'], move)
		expect(row('a')?.up).toBeUndefined()
		expect(row('c')?.down).toBeUndefined()
		row('b')?.up?.()
		row('b')?.down?.()
		row('b')?.onKeyDown(key('ArrowUp') as never)
		row('b')?.onKeyDown(key('ArrowDown') as never)
		expect(move.mock.calls).toEqual([
			['b', 'a', false],
			['b', 'c', true],
			['b', 'a', false],
			['b', 'c', true],
		])
	})

	it('leaves other keys, and the arrows without both keys held, to what they were', () => {
		const move = vi.fn()
		const row = list(['a', 'b'], move)
		for (const event of [
			key('ArrowUp', { altKey: false }),
			key('ArrowUp', { shiftKey: false }),
			key('ArrowUp', { metaKey: true }),
			key('Enter'),
		]) {
			row('b')?.onKeyDown(event as never)
			expect(event.preventDefault).not.toHaveBeenCalled()
		}
		expect(move).not.toHaveBeenCalled()
	})

	it('lands before or after the row it is dropped on', () => {
		const move = vi.fn()
		const row = list(['a', 'b', 'c'], move)
		drag(row('c') as ReorderRow, row('a') as ReorderRow, 'upper')
		drag(row('a') as ReorderRow, row('b') as ReorderRow, 'lower')
		expect(move.mock.calls).toEqual([
			['c', 'a', false],
			['a', 'b', true],
		])
	})

	it('is not ordered across the parts of a list, and the drop is left for what is around', () => {
		const move = vi.fn()
		const parts: Record<string, string[]> = { a: ['a', 'b'], b: ['a', 'b'], c: ['c', 'd'] }
		const row = list((id) => parts[id] ?? ['c', 'd'], move, 'projects')
		const event = drag(row('a') as ReorderRow, row('c') as ReorderRow, 'upper')
		expect(move).not.toHaveBeenCalled()
		expect(event.stopPropagation).not.toHaveBeenCalled()
		expect(row('b')?.down).toBeUndefined()
		expect(row('c')?.up).toBeUndefined()
	})

	it('does not take a row dragged from another list', () => {
		const pinned = list(['a', 'b'], vi.fn(), 'pinned')
		const move = vi.fn()
		const projects = list(['a', 'b'], move, 'projects')
		const event = drag(pinned('a') as ReorderRow, projects('b') as ReorderRow, 'upper')
		expect(move).not.toHaveBeenCalled()
		expect(event.preventDefault).not.toHaveBeenCalled()
	})

	it('offers nothing where there is no order to make', () => {
		expect(list(['a'], vi.fn())('a')).toBeUndefined()
		expect(list(['a', 'b'], undefined)('a')).toBeUndefined()
		expect(list(['a', 'b'], vi.fn())('elsewhere')).toBeUndefined()
	})
})
