import { expect, it, vi } from 'vitest'
import { closeGoneTab } from './gone-tab.js'

it('drops the row only once the tab has closed, and does not wait for the drop', async () => {
	const order: string[] = []
	let closed: () => void = () => {}
	const done = closeGoneTab({
		close: () =>
			new Promise<void>((resolve) => {
				closed = () => {
					order.push('closed')
					resolve()
				}
			}),
		drop: () => {
			order.push('drop')
			return new Promise(() => {})
		},
		closeFailed: () => order.push('failed'),
	})
	expect(order).toEqual([])
	closed()
	await done
	expect(order).toEqual(['closed', 'drop'])
})

it('says nothing about a refused drop', async () => {
	const closeFailed = vi.fn()
	await closeGoneTab({
		close: async () => undefined,
		drop: () =>
			Promise.reject(new Error('Stop this conversation’s active work before removing it.')),
		closeFailed,
	})
	expect(closeFailed).not.toHaveBeenCalled()
})

it('reports a close that failed and still drops the row', async () => {
	const failure = new Error('The window is closing.')
	const closeFailed = vi.fn()
	const drop = vi.fn(async () => undefined)
	await closeGoneTab({ close: () => Promise.reject(failure), drop, closeFailed })
	expect(closeFailed).toHaveBeenCalledWith(failure)
	expect(drop).toHaveBeenCalledOnce()
})
