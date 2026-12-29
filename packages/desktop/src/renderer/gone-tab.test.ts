import { expect, it, vi } from 'vitest'
import { type GoneTabSteps, closeGoneTab } from './gone-tab.js'

const steps = (over: Partial<GoneTabSteps> = {}): GoneTabSteps => ({
	tabId: 'gone',
	taken: { current: null },
	forget: () => {},
	carry: async () => undefined,
	close: async () => undefined,
	drop: () => undefined,
	holds: async () => false,
	closeFailed: () => {},
	leave: () => {},
	...over,
})
/** A close that answers when the test says so; `called` settles once it has been asked. */
function held() {
	let answer: () => void = () => {}
	let asked: () => void = () => {}
	const called = new Promise<void>((resolve) => {
		asked = resolve
	})
	const close = () =>
		new Promise<void>((resolve) => {
			answer = resolve
			asked()
		})
	return { close, called, answer: () => answer() }
}

it('drops the row only once the tab has closed, and does not wait for the drop', async () => {
	const order: string[] = []
	const { close, called, answer } = held()
	const done = closeGoneTab(
		steps({
			close,
			drop: () => {
				order.push('drop')
				return new Promise(() => {})
			},
			leave: () => order.push('leave'),
		}),
	)
	await called
	expect(order).toEqual([])
	answer()
	await done
	expect(order).toEqual(['drop', 'leave'])
})

it('keeps the tab taken up from before its row goes until the tab has closed', async () => {
	const taken = { current: null as string | null }
	const whenForgotten: (string | null)[] = []
	const { close, called, answer } = held()
	const done = closeGoneTab(
		steps({ taken, close, forget: () => whenForgotten.push(taken.current) }),
	)
	expect(whenForgotten).toEqual(['gone'])
	expect(taken.current).toBe('gone')
	await called
	expect(taken.current).toBe('gone')
	answer()
	await done
})

it('leaves the screen to a tab that was taken up while this one was closing', async () => {
	const taken = { current: null as string | null }
	const leave = vi.fn()
	const { close, called, answer } = held()
	const done = closeGoneTab(steps({ taken, close, leave }))
	await called
	taken.current = 'the next tab'
	answer()
	await done
	expect(leave).not.toHaveBeenCalled()
})

it('goes to the home where no tab is left to take up', async () => {
	const taken = { current: null as string | null }
	const leave = vi.fn()
	const { close, called, answer } = held()
	const done = closeGoneTab(steps({ taken, close, leave }))
	await called
	taken.current = null
	answer()
	await done
	expect(leave).toHaveBeenCalledOnce()
})

it('asks what is kept while the tab is open, so the close that ends that does not keep the row', async () => {
	let open = true
	const order: string[] = []
	await closeGoneTab(
		steps({
			holds: async () => {
				order.push('holds')
				if (!open) throw new Error('This conversation moved to another window.')
				return false
			},
			close: async () => {
				order.push('close')
				open = false
			},
			drop: async () => {
				order.push('drop')
			},
		}),
	)
	expect(order).toEqual(['holds', 'close', 'drop'])
})

it('asks what is kept only once the words in its box have moved on, so the emptied row goes', async () => {
	let words = 'typed before it was known to be gone'
	const drop = vi.fn(async () => undefined)
	await closeGoneTab(
		steps({
			carry: async () => {
				words = ''
			},
			holds: async () => Boolean(words),
			drop,
		}),
	)
	expect(drop).toHaveBeenCalledOnce()
})

it('says nothing about a refused drop', async () => {
	const closeFailed = vi.fn()
	await closeGoneTab(
		steps({
			drop: () =>
				Promise.reject(new Error('Stop this conversation’s active work before removing it.')),
			closeFailed,
		}),
	)
	expect(closeFailed).not.toHaveBeenCalled()
})

it('reports a close that failed and still drops the row', async () => {
	const failure = new Error('The window is closing.')
	const closeFailed = vi.fn()
	const drop = vi.fn(async () => undefined)
	await closeGoneTab(steps({ close: () => Promise.reject(failure), drop, closeFailed }))
	expect(closeFailed).toHaveBeenCalledWith(failure)
	expect(drop).toHaveBeenCalledOnce()
})

it.each([
	['unsent words or files are kept with it', async () => true],
	['whether anything is kept with it cannot be read', () => Promise.reject(new Error('closing'))],
])('closes the tab, keeps the row and still leaves when %s', async (_why, holds) => {
	const close = vi.fn(async () => undefined)
	const drop = vi.fn(async () => undefined)
	const closeFailed = vi.fn()
	const leave = vi.fn()
	await closeGoneTab(steps({ close, drop, holds, closeFailed, leave }))
	expect(close).toHaveBeenCalledOnce()
	expect(drop).not.toHaveBeenCalled()
	expect(closeFailed).not.toHaveBeenCalled()
	expect(leave).toHaveBeenCalledOnce()
})
