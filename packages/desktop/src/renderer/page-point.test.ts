import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserPaneState, BrowserTabView } from '../shared/browser-pane.js'
import type { AttachmentInput, DesktopApi } from '../shared/protocol.js'
import { PagePointButtons } from './page-point.js'
import { type BrowserPane, useBrowserPane } from './pane-bodies.js'

/** Which conversation a page's picture goes to, and which pane its keys are for. */

const MAC = /Mac/i.test(navigator.platform)

// Only React's DOM mutations: what is asked about is what the hooks do, not what is drawn.
class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	parentNode: MemoryNode | null = null
	childNodes: MemoryNode[] = []
	style = { setProperty() {} }
	nodeValue = ''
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
	get nextSibling() {
		const siblings = this.parentNode?.childNodes ?? []
		return siblings[siblings.indexOf(this) + 1] ?? null
	}
	set textContent(value: string) {
		this.childNodes = []
		this.nodeValue = value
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
	focus() {}
	addEventListener() {}
	removeEventListener() {}
}

class FakeElement {
	constructor(
		readonly localName: string,
		private readonly inside: string[] = [],
	) {}
	closest(selector: string) {
		return this.inside.includes(selector) ? this : null
	}
}

let onKey: ((event: KeyboardEvent) => void) | undefined
let dialogOpen = false
let document: Record<string, unknown>
const mounted: (() => Promise<void>)[] = []

beforeEach(() => {
	onKey = undefined
	dialogOpen = false
	const view = {
		HTMLIFrameElement: class {},
		addEventListener: (type: string, listener: (event: KeyboardEvent) => void) => {
			if (type === 'keydown') onKey = listener
		},
		removeEventListener: () => {},
	}
	document = {
		nodeType: 9,
		activeElement: null,
		defaultView: view,
		addEventListener: () => {},
		removeEventListener: () => {},
		querySelector: (selector: string) => (selector === '[role="dialog"]' && dialogOpen ? {} : null),
		createElement: (tag: string) => new MemoryNode(tag, document),
		createElementNS: (_namespace: string, tag: string) => new MemoryNode(tag, document),
		createTextNode: (text: string) => {
			const node = new MemoryNode('#text', document, 3)
			node.nodeValue = text
			return node
		},
	}
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('window', view)
	vi.stubGlobal('document', document)
	vi.stubGlobal('Element', FakeElement)
})
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
})

async function mount(element: () => Parameters<ReturnType<typeof createRoot>['render']>[0]) {
	const root = createRoot(new MemoryNode('div', document) as unknown as HTMLElement)
	const draw = () => act(async () => flushSync(() => root.render(element())))
	await draw()
	mounted.push(() => act(async () => flushSync(() => root.unmount())))
	return draw
}

describe('the pictures a page sends to the window', () => {
	async function pane(shown = 'a') {
		let hear = (_state: BrowserPaneState) => {}
		const took = vi.fn(async (_sessionId: string, _image: AttachmentInput) => {})
		const api = {
			browserPane: async (sessionId: string) => ({ sessionId, tabs: [] }),
			onBrowserEvent: (listener: typeof hear) => {
				hear = listener
				return () => {}
			},
		} as unknown as DesktopApi
		const view = { sessionId: shown, browser: undefined as BrowserPane | undefined }
		function Probe({ sessionId }: { sessionId: string }) {
			view.browser = useBrowserPane(api, sessionId, undefined, took)
			return null
		}
		const draw = await mount(() => createElement(Probe, { sessionId: view.sessionId }))
		const host = (state: BrowserPaneState) => act(async () => hear(state))
		const show = async (sessionId: string) => {
			view.sessionId = sessionId
			await draw()
		}
		return { view, took, host, show }
	}
	const bytes = new Uint8Array([1])

	it('gives a picked picture to the conversation it was taken from, not the one on screen', async () => {
		const it = await pane('b')
		const image = { name: 'page-element.png', bytes }
		await it.host({ sessionId: 'a', tabs: [], image })
		expect(it.took.mock.calls).toEqual([['a', image]])
		// And the pane on screen keeps its own state.
		expect(it.view.browser?.state?.sessionId).toBe('b')
	})

	it('does not keep the picture as part of the pane, so a later draw cannot add it again', async () => {
		const it = await pane()
		await it.host({ sessionId: 'a', tabs: [], image: { name: 'page-element.png', bytes } })
		await it.show('a')
		expect(it.view.browser?.state).toEqual({ sessionId: 'a', tabs: [] })
		expect(it.took).toHaveBeenCalledOnce()
	})

	it('keeps the picture being drawn on when another is asked for', async () => {
		const it = await pane()
		await it.host({ sessionId: 'a', tabs: [], drawOn: { name: 'first.png', bytes } })
		await it.host({ sessionId: 'a', tabs: [], drawOn: { name: 'second.png', bytes } })
		expect(it.view.browser?.drawing?.name).toBe('first.png')
		await act(async () => it.view.browser?.endDrawing?.())
		expect(it.view.browser?.drawing).toBeUndefined()
	})

	it('opens no drawing over another conversation', async () => {
		const it = await pane('b')
		await it.host({ sessionId: 'a', tabs: [], drawOn: { name: 'first.png', bytes } })
		expect(it.view.browser?.drawing).toBeUndefined()
	})
})

describe('the pane’s keys for pointing at its page', () => {
	const tab = { id: 't', address: 'https://a.test/' } as BrowserTabView

	async function buttons({
		picking = false,
		shown = tab as BrowserTabView | null,
		focused = undefined as string | undefined,
	} = {}) {
		const acted = vi.fn()
		const within = {
			current: {
				closest: () => (focused === undefined ? null : { getAttribute: () => focused }),
			} as unknown as Element,
		}
		await mount(() =>
			createElement(PagePointButtons, { tab: shown ?? undefined, picking, act: acted, within }),
		)
		const press = (over: Record<string, unknown>) => {
			const event = {
				key: '',
				code: '',
				ctrlKey: !MAC,
				metaKey: MAC,
				shiftKey: true,
				altKey: false,
				repeat: false,
				defaultPrevented: false,
				target: new FakeElement('div'),
				preventDefault: vi.fn(),
				stopPropagation: vi.fn(),
				...over,
			}
			onKey?.(event as unknown as KeyboardEvent)
			return event
		}
		const pressEscape = (over: Record<string, unknown> = {}) =>
			press({
				key: 'Escape',
				code: 'Escape',
				ctrlKey: false,
				metaKey: false,
				shiftKey: false,
				...over,
			})
		return { acted, press, pressEscape }
	}

	it('asks to pick, to stop picking, and to draw', async () => {
		const idle = await buttons()
		expect(idle.press({ code: 'KeyS' }).preventDefault).toHaveBeenCalled()
		idle.press({ code: 'KeyX' })
		expect(idle.acted.mock.calls).toEqual([
			[{ kind: 'pick', on: true }],
			[{ kind: 'page-picture' }],
		])
		const picking = await buttons({ picking: true })
		picking.press({ code: 'KeyS' })
		expect(picking.acted.mock.calls).toEqual([[{ kind: 'pick', on: false }]])
	})

	it('leaves the keys to the pane in front among conversations side by side', async () => {
		const behind = await buttons({ focused: 'false' })
		behind.press({ code: 'KeyS' })
		behind.press({ code: 'KeyX' })
		expect(behind.acted).not.toHaveBeenCalled()
		const front = await buttons({ focused: 'true' })
		front.press({ code: 'KeyS' })
		expect(front.acted).toHaveBeenCalledOnce()
	})

	it('does nothing for a held key, under a dialog, in a terminal or with no page', async () => {
		const idle = await buttons()
		idle.press({ code: 'KeyS', repeat: true })
		idle.press({ code: 'KeyS', target: new FakeElement('textarea', ['.xterm']) })
		dialogOpen = true
		idle.press({ code: 'KeyX' })
		expect(idle.acted).not.toHaveBeenCalled()
		dialogOpen = false
		for (const shown of [null, { ...tab, address: '' }, { ...tab, dormant: true }]) {
			const none = await buttons({ shown })
			none.press({ code: 'KeyS' })
			expect(none.acted).not.toHaveBeenCalled()
		}
	})

	it('stops picking with Escape, and keeps that Escape from the rest of the window', async () => {
		const picking = await buttons({ picking: true })
		const event = picking.pressEscape()
		expect(picking.acted.mock.calls).toEqual([[{ kind: 'pick', on: false }]])
		expect(event.preventDefault).toHaveBeenCalled()
		expect(event.stopPropagation).toHaveBeenCalled()
	})

	it('leaves Escape to an address field, a terminal, and a pane that is not picking', async () => {
		const picking = await buttons({ picking: true })
		for (const target of [new FakeElement('input'), new FakeElement('textarea', ['.xterm'])])
			expect(picking.pressEscape({ target }).preventDefault).not.toHaveBeenCalled()
		expect(picking.acted).not.toHaveBeenCalled()
		const idle = await buttons()
		expect(idle.pressEscape().preventDefault).not.toHaveBeenCalled()
		expect(idle.acted).not.toHaveBeenCalled()
	})
})
