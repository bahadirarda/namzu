import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDiscardGuard } from './settings-dialog.js'

// The hook draws nothing here: only whether the surface is left, and what is asked, is read.
class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	childNodes: MemoryNode[] = []
	nodeType = 1
	nodeName = 'DIV'
	tagName = 'DIV'
	constructor(readonly ownerDocument: unknown) {}
	get firstChild() {
		return this.childNodes[0] ?? null
	}
	addEventListener() {}
	removeEventListener() {}
}

beforeEach(() => {
	const view = { HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('window', view)
	vi.stubGlobal('HTMLElement', class {})
	vi.stubGlobal('document', {
		nodeType: 9,
		activeElement: null,
		defaultView: view,
		addEventListener() {},
		removeEventListener() {},
	})
})

const mounted: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
})

type Question = { props: { onConfirm: () => Promise<void>; onCancel: () => void } }

async function surface(pending?: () => Promise<boolean> | undefined) {
	let held = undefined as unknown as ReturnType<typeof useDiscardGuard>
	const typed = { unsaved: false }
	function Probe() {
		held = useDiscardGuard(pending)
		held.popup.current = {
			querySelector: () => (typed.unsaved ? {} : null),
		} as unknown as HTMLDivElement
		return null
	}
	const root = createRoot(new MemoryNode(document) as unknown as HTMLElement)
	await act(() => flushSync(() => root.render(createElement(Probe))))
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	const leave = vi.fn()
	return {
		typed,
		leave,
		close: () => act(async () => void held.guard(leave)),
		question: () => held.question as unknown as Question | null,
		run: (action: () => unknown) => act(async () => void (await action())),
	}
}

describe('closing a surface that holds typed words', () => {
	it('leaves at once when nothing would be lost', async () => {
		const view = await surface()
		await view.close()
		expect(view.leave).toHaveBeenCalledOnce()
		expect(view.question()).toBeNull()
	})

	it('asks first, stays when told to keep editing, and leaves once on discard', async () => {
		const view = await surface()
		view.typed.unsaved = true
		await view.close()
		expect(view.leave).not.toHaveBeenCalled()
		await view.run(() => view.question()?.props.onCancel())
		expect(view.question()).toBeNull()
		expect(view.leave).not.toHaveBeenCalled()
		await view.close()
		await view.run(() => view.question()?.props.onConfirm())
		expect(view.leave).toHaveBeenCalledOnce()
	})

	it('stays open where the save under way is refused', async () => {
		const view = await surface(() => Promise.resolve(false))
		await view.close()
		expect(view.leave).not.toHaveBeenCalled()
	})

	it('leaves only after the save under way is taken', async () => {
		let taken!: (value: boolean) => void
		let writing: Promise<boolean> | undefined = new Promise<boolean>((resolve) => {
			taken = resolve
		})
		const view = await surface(() => writing)
		await view.close()
		expect(view.leave).not.toHaveBeenCalled()
		writing = undefined
		await view.run(() => taken(true))
		expect(view.leave).toHaveBeenCalledOnce()
	})
})
