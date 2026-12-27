import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidebarRowRename } from './sidebar-row-rename.js'

// The field is drawn into a page made of plain objects; its handlers are called as React was given
// them, and the frame it waits for is run by the case.
class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	parentNode: MemoryNode | null = null
	childNodes: MemoryNode[] = []
	nodeValue = ''
	value = ''
	isConnected = true
	focused = 0
	style = { setProperty() {} }
	nodeName: string
	tagName: string
	constructor(
		tag: string,
		readonly ownerDocument: unknown,
		readonly nodeType = 1,
	) {
		this.tagName = this.nodeName = tag.toUpperCase()
	}
	get firstChild() {
		return this.childNodes[0] ?? null
	}
	appendChild(child: MemoryNode) {
		this.childNodes.push(child)
		child.parentNode = this
		return child
	}
	insertBefore(child: MemoryNode, before: MemoryNode) {
		this.childNodes.splice(this.childNodes.indexOf(before), 0, child)
		child.parentNode = this
		return child
	}
	removeChild(child: MemoryNode) {
		this.childNodes.splice(this.childNodes.indexOf(child), 1)
		child.parentNode = null
		return child
	}
	setAttribute() {}
	removeAttribute() {}
	select() {}
	focus() {
		this.focused += 1
	}
	addEventListener() {}
	removeEventListener() {}
}

const windowListeners = new Map<string, (event: unknown) => void>()
let frames: (() => void)[] = []
const mounted: (() => Promise<void>)[] = []

beforeEach(() => {
	const view = {
		HTMLIFrameElement: class {},
		addEventListener: (type: string, listener: (event: unknown) => void) =>
			windowListeners.set(type, listener),
		removeEventListener: (type: string) => windowListeners.delete(type),
	}
	const document: Record<string, unknown> = {
		nodeType: 9,
		activeElement: null,
		defaultView: view,
		addEventListener() {},
		removeEventListener() {},
	}
	document.createElement = (tag: string) => new MemoryNode(tag, document)
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('window', view)
	vi.stubGlobal('HTMLElement', MemoryNode)
	vi.stubGlobal('document', document)
	vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
})
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	windowListeners.clear()
	frames = []
	vi.unstubAllGlobals()
})

type Props = Record<string, (event?: unknown) => void> & { value: string }

async function field(title: string, typed?: string) {
	const onDone = vi.fn()
	const body = new MemoryNode('div', document)
	const root = createRoot(body as unknown as HTMLElement)
	await act(() =>
		flushSync(() => root.render(createElement(SidebarRowRename, { title, typed, onDone }))),
	)
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	// The field stands in a box that has room for a suggestion’s key beside it.
	const input = body.childNodes[0]?.childNodes[0] as MemoryNode
	const props = () =>
		Object.entries(input).find(([key]) => key.startsWith('__reactProps'))?.[1] as Props
	return {
		input,
		onDone,
		value: () => props().value,
		type: (text: string) => act(async () => props().onChange?.({ target: { value: text } })),
		key: (key: string, more: { composing?: boolean } = {}) =>
			act(async () =>
				props().onKeyDown?.({
					key,
					keyCode: more.composing ? 229 : 0,
					nativeEvent: { isComposing: more.composing === true },
					preventDefault() {},
					stopPropagation() {},
				}),
			),
		blur: () => act(async () => props().onBlur?.({ currentTarget: input })),
		press: (target: unknown) => act(async () => windowListeners.get('pointerdown')?.({ target })),
		chord: (key: string, more: { metaKey?: boolean } = {}) =>
			act(async () => windowListeners.get('keydown')?.({ key, ...more })),
	}
}

describe('a name typed in its row', () => {
	it('is saved once by Enter, the blur that follows saving nothing more', async () => {
		const row = await field('Old name')
		await row.type('  New name  ')
		await row.key('Enter')
		await row.blur()
		expect(row.onDone).toHaveBeenCalledExactlyOnceWith('New name', true)
	})

	it('is left as it was by Escape and by Enter on the same words', async () => {
		const escaped = await field('Old name')
		await escaped.type('Something else')
		await escaped.key('Escape')
		await escaped.blur()
		expect(escaped.onDone).toHaveBeenCalledExactlyOnceWith(undefined, true)
		const same = await field('Old name')
		await same.type('Old name ')
		await same.key('Enter')
		expect(same.onDone).toHaveBeenCalledExactlyOnceWith(undefined, true)
	})

	it('asks for the automatic name when emptied', async () => {
		const row = await field('Old name')
		await row.type('   ')
		await row.key('Enter')
		expect(row.onDone).toHaveBeenCalledExactlyOnceWith('', true)
	})

	it('does not end on the Enter that picks a word while composing', async () => {
		const row = await field('Old name')
		await row.type('にほん')
		await row.key('Enter', { composing: true })
		expect(row.onDone).not.toHaveBeenCalled()
		expect(row.value()).toBe('にほん')
	})

	it('stays open, with its words, when the app itself moves the keyboard away', async () => {
		const row = await field('Old name')
		await row.press(row.input)
		await row.type('Half a na')
		const before = row.input.focused
		await row.blur()
		for (const run of frames.splice(0)) run()
		expect(row.onDone).not.toHaveBeenCalled()
		expect(row.input.focused).toBe(before + 1)
		expect(row.value()).toBe('Half a na')
	})

	it.each([
		['a press outside it', 'press'],
		['Tab', 'tab'],
		['a shortcut', 'shortcut'],
	])('is saved when the person leaves by %s', async (_name, way) => {
		const row = await field('Old name')
		await row.type('New name')
		if (way === 'press') await row.press({})
		else if (way === 'tab') await row.chord('Tab')
		else await row.chord('k', { metaKey: true })
		await row.blur()
		expect(row.onDone).toHaveBeenCalledExactlyOnceWith('New name', false)
	})

	it('comes back with what was typed after a save that failed, ready to be saved again', async () => {
		const row = await field('Old name', 'The name that did not save')
		expect(row.value()).toBe('The name that did not save')
		await row.key('Enter')
		expect(row.onDone).toHaveBeenCalledExactlyOnceWith('The name that did not save', true)
	})
})
