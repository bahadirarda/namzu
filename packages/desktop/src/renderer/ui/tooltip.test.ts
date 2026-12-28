// The tip of a disabled control, which gets no mouse events of its own: it waits as every tip does
// and lingers a moment after the pointer leaves. The wrapper runs with React's calls stood in for and
// the clock is Vitest's.
import type { ReactElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Tooltip } from './tooltip.js'

const hooks = vi.hoisted(() => ({ index: 0, kept: [] as unknown[] }))
vi.mock('react', async (original) => ({
	...(await original<typeof import('react')>()),
	useRef(initial: unknown) {
		const at = hooks.index++
		hooks.kept[at] ??= { current: initial }
		return hooks.kept[at]
	},
	useState(initial: unknown) {
		const at = hooks.index++
		if (!(at in hooks.kept)) hooks.kept[at] = initial
		return [
			hooks.kept[at],
			(value: unknown) => {
				hooks.kept[at] = value
			},
		]
	},
	useMemo: (create: () => unknown) => {
		const at = hooks.index++
		hooks.kept[at] ??= create()
		return hooks.kept[at]
	},
	useCallback: (value: unknown) => value,
	useEffect: () => {},
}))

beforeEach(() => {
	hooks.kept = []
	vi.useFakeTimers()
	vi.stubGlobal('window', { setTimeout, clearTimeout })
})
afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

interface Hover {
	open: () => void
	close: () => void
}
function disabledControl() {
	const draw = () => {
		hooks.index = 0
		return Tooltip({}) as ReactElement<{
			value: { disabledHover: Hover }
			children: ReactElement<{ open: boolean }>
		}>
	}
	const pointer = draw().props.value.disabledHover
	return { pointer, shown: () => draw().props.children.props.open }
}

it('comes after the shared wait and stays a moment after the pointer leaves', () => {
	const { pointer, shown } = disabledControl()
	pointer.open()
	vi.advanceTimersByTime(299)
	expect(shown()).toBe(false)
	vi.advanceTimersByTime(1)
	expect(shown()).toBe(true)

	pointer.close()
	vi.advanceTimersByTime(199)
	expect(shown()).toBe(true)
	// Back before it went: it stays.
	pointer.open()
	vi.advanceTimersByTime(1_000)
	expect(shown()).toBe(true)
	pointer.close()
	vi.advanceTimersByTime(200)
	expect(shown()).toBe(false)
})
