import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type MemoryNode, installMemoryPage } from './memory-page.test-support.js'
import { useHeldStart } from './use-held-start.js'

/** A Start pressed while this PC is still being checked, and what takes it back. */

let body: MemoryNode
beforeEach(() => {
	body = installMemoryPage()
})
const mounted: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
})

async function window() {
	const start = vi.fn()
	const pals = [{ id: 'a' }, { id: 'b' }]
	let latest: ReturnType<typeof useHeldStart> | undefined
	function Host(props: { pending: boolean; shown: string }) {
		latest = useHeldStart({ ...props, pals, start })
		return null
	}
	const root = createRoot(body as unknown as HTMLElement)
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	const show = (pending: boolean, shown: string) =>
		act(async () => flushSync(() => root.render(createElement(Host, { pending, shown }))))
	await show(true, 'one')
	return {
		start,
		show,
		hold: (id: string) => latest?.hold(id),
		drop: (id: string) => latest?.drop(id),
	}
}

describe('a Start held until this PC has answered', () => {
	it('is carried out once, when the answer arrives', async () => {
		const view = await window()
		view.hold('a')
		expect(view.start).not.toHaveBeenCalled()
		await view.show(false, 'one')
		await view.show(false, 'one')
		expect(view.start.mock.calls).toEqual([[{ id: 'a' }]])
	})

	it('is taken back by "Not now" for that Pal, and not for another', async () => {
		const view = await window()
		view.hold('a')
		view.drop('b')
		view.drop('a')
		await view.show(false, 'one')
		expect(view.start).not.toHaveBeenCalled()
		await view.show(true, 'one')
		view.hold('a')
		view.drop('b')
		await view.show(false, 'one')
		expect(view.start).toHaveBeenCalledTimes(1)
	})

	it('does not follow the person elsewhere, even when they are back before the answer', async () => {
		const view = await window()
		view.hold('a')
		await view.show(true, 'two')
		await view.show(true, 'one')
		await view.show(false, 'one')
		expect(view.start).not.toHaveBeenCalled()
	})

	it('is dropped when the answer and the move arrive together', async () => {
		const view = await window()
		view.hold('a')
		await view.show(false, 'two')
		expect(view.start).not.toHaveBeenCalled()
	})
})
