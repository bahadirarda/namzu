import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSidebarListMotion } from './sidebar-motion.js'

/** A list whose rows count each time one is measured. */
function list() {
	let reads = 0
	const glides: { row: string; from: string }[] = []
	class Row {
		constructor(
			readonly name: string,
			readonly parent: { children: Row[] },
		) {}
		get offsetTop() {
			reads++
			return this.parent.children.indexOf(this) * 30
		}
		offsetLeft = 0
		offsetWidth = 200
		offsetHeight = 30
		animate(frames: { transform: string }[]) {
			glides.push({ row: this.name, from: frames[0]?.transform ?? '' })
			return {
				playState: 'finished',
				cancel() {},
				addEventListener() {},
			}
		}
	}
	const parent = {
		children: [] as Row[],
		shown: true,
		offsetWidth: 200,
		offsetHeight: 90,
		ownerDocument: { defaultView: null },
		getClientRects: () => (parent.shown ? [1] : []),
	}
	parent.children = ['a', 'b', 'c'].map((name) => new Row(name, parent))
	vi.stubGlobal('HTMLElement', Row)
	return {
		parent,
		glides,
		reads: () => reads,
		motion: () => createSidebarListMotion(parent as unknown as HTMLUListElement),
		/** The last row moves to the top, as a conversation does when something happens in it. */
		moveLastUp: () => {
			parent.children = [parent.children[2] as Row, ...parent.children.slice(0, 2)]
		},
	}
}

describe('the rows of a sidebar list', () => {
	const pending: unknown[] = []
	let resize = () => {}
	beforeEach(() => {
		pending.length = 0
		vi.stubGlobal(
			'MutationObserver',
			class {
				observe() {}
				disconnect() {}
				takeRecords() {
					return pending.splice(0)
				}
			},
		)
		vi.stubGlobal(
			'ResizeObserver',
			class {
				constructor(changed: () => void) {
					resize = changed
				}
				observe() {}
				disconnect() {}
			},
		)
	})
	afterEach(() => vi.unstubAllGlobals())

	it('are not measured by a draw that changed nothing in the list', () => {
		const world = list()
		const motion = world.motion()
		motion.update(false)
		const first = world.reads()
		for (let draw = 0; draw < 20; draw++) motion.commit(true)
		expect(world.reads()).toBe(first)
		expect(world.glides).toEqual([])
	})

	it('are measured and glide when a row moves', () => {
		const world = list()
		const motion = world.motion()
		motion.update(false)
		world.moveLastUp()
		pending.push('childList')
		motion.commit(true)
		expect(world.glides).toEqual([
			{ row: 'c', from: 'translateY(60px)' },
			{ row: 'a', from: 'translateY(-30px)' },
			{ row: 'b', from: 'translateY(-30px)' },
		])
	})

	it('glide from where they stand after the box changed by itself', () => {
		const world = list()
		const motion = world.motion()
		motion.update(false)
		// The rows grow taller from outside: no node of the list changed.
		for (const [index, row] of world.parent.children.entries())
			Object.defineProperty(row, 'offsetTop', { configurable: true, get: () => index * 50 })
		world.parent.offsetHeight = 150
		resize()
		expect(world.glides).toEqual([])
		const [a, b, c] = world.parent.children as [never, never, never]
		world.parent.children = [c, a, b]
		for (const [index, row] of world.parent.children.entries())
			Object.defineProperty(row, 'offsetTop', { configurable: true, get: () => index * 50 })
		pending.push('childList')
		motion.commit(true)
		expect(world.glides[0]).toEqual({ row: 'c', from: 'translateY(100px)' })
	})

	it('are not read again when the box is reported at the size it was measured at', () => {
		const world = list()
		const motion = world.motion()
		motion.update(false)
		const first = world.reads()
		resize()
		expect(world.reads()).toBe(first)
	})

	it('take their places without a glide after the list was off screen', () => {
		const world = list()
		const motion = world.motion()
		motion.update(false)
		world.parent.shown = false
		resize()
		world.moveLastUp()
		world.parent.shown = true
		pending.push('childList')
		motion.commit(true)
		expect(world.glides).toEqual([])
	})
})
