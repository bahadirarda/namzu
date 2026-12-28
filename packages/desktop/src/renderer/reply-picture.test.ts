// A picture in a reply that is drawn again, as a reply's blocks are when its text reads differently as
// a whole, is there at once; drawn later it is read anew. The component runs with React's calls stood
// in for, so what each draw puts on the page is read from what it returns.
import type { ReactElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ReplyImage } from './reply-picture.js'

const hooks = vi.hoisted(() => ({
	index: 0,
	kept: [] as unknown[],
	layout: [] as (() => undefined | (() => void))[],
	effects: [] as (() => undefined | (() => void))[],
	context: undefined as unknown,
}))
vi.mock('react', async (original) => ({
	...(await original<typeof import('react')>()),
	useContext: () => hooks.context,
	useRef(initial: unknown) {
		const at = hooks.index++
		hooks.kept[at] ??= { current: initial }
		return hooks.kept[at]
	},
	useState(initial: unknown) {
		const at = hooks.index++
		if (!(at in hooks.kept)) hooks.kept[at] = initial
		const kept = hooks.kept
		return [
			kept[at],
			(value: unknown) => {
				kept[at] = value
			},
		]
	},
	useLayoutEffect: (setup: () => undefined | (() => void)) => hooks.layout.push(setup),
	useEffect: (setup: () => undefined | (() => void)) => hooks.effects.push(setup),
}))

const read = vi.fn(async (_sessionId: string, path: string) => ({
	image: `data:image/png;base64,${path}`,
}))
beforeEach(() => {
	vi.useFakeTimers()
	read.mockClear()
	hooks.context = { sessionId: 's', api: { readSessionOutput: read } }
})
afterEach(() => vi.useRealTimers())

/** One block's picture: put on the page, drawn again as its read answers, and taken off. */
function block(src: string) {
	const kept: unknown[] = []
	const cleanups: (() => void)[] = []
	const draw = () => {
		hooks.kept = kept
		hooks.index = 0
		hooks.layout = []
		hooks.effects = []
		return ReplyImage({ src, alt: 'Chart' }) as ReactElement
	}
	return {
		mount() {
			draw()
			for (const setup of [...hooks.layout, ...hooks.effects]) {
				const cleanup = setup()
				if (cleanup) cleanups.push(cleanup)
			}
		},
		/** A note stands in the picture's place until there is one to show. */
		shows: () => draw().type !== 'span',
		unmount() {
			for (const cleanup of cleanups.splice(0)) cleanup()
		},
	}
}

it('is there at once in the block that takes over, and read anew by one drawn later', async () => {
	const first = block('out/chart.png')
	first.mount()
	expect(first.shows()).toBe(false)
	await vi.advanceTimersByTimeAsync(0)
	expect(first.shows()).toBe(true)

	first.unmount()
	const second = block('out/chart.png')
	second.mount()
	// Before its own read has answered.
	expect(second.shows()).toBe(true)

	// A file may have been written over since: nothing is shown from memory.
	await vi.advanceTimersByTimeAsync(0)
	second.shows()
	second.unmount()
	const other = block('out/other.png')
	other.mount()
	expect(other.shows()).toBe(false)
	await vi.advanceTimersByTimeAsync(0)
	const later = block('out/chart.png')
	later.mount()
	expect(later.shows()).toBe(false)
})
