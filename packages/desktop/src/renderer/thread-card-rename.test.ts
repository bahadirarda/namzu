import { type ReactElement, type ReactNode, act, cloneElement, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ThreadState } from '../shared/projection.js'
import type { PullRequestMarks } from '../shared/pull-request-marks.js'
import { startRowRename } from './row-rename.js'
import { ThreadCard } from './thread-card.js'

// The row's menus and cards are left out: its own button, field and marks are what is read here.
type Rendered = { render: ReactElement; children?: ReactNode }
const around = ({ render, children }: Rendered) => cloneElement(render, {}, children)
vi.mock('./conversation-actions-menu.js', () => ({
	ConversationContextMenu: (props: Rendered) => around(props),
	ConversationActionsMenu: () => null,
}))
vi.mock('./ui/preview-card.js', () => ({
	PreviewCard: ({ children }: { children: ReactNode }) => children,
	PreviewCardTrigger: (props: Rendered) => around(props),
	PreviewCardPopup: () => null,
}))
vi.mock('./ui/tooltip.js', () => ({
	Tooltip: () => null,
	TooltipTrigger: () => null,
	TooltipPopup: () => null,
}))

class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	parentNode: MemoryNode | null = null
	childNodes: MemoryNode[] = []
	attributes = new Map<string, string>()
	nodeValue = ''
	value = ''
	isConnected = true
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
	get textContent(): string {
		return this.childNodes.length
			? this.childNodes.map((child) => child.textContent).join('')
			: this.nodeValue
	}
	set textContent(value: string) {
		this.childNodes = []
		this.nodeValue = value
	}
	get dataset() {
		return {
			renameKey: this.attributes.get('data-rename-key'),
			sessionId: this.attributes.get('data-session-id'),
		}
	}
	closest(selector: string): MemoryNode | null {
		const name = selector.slice(1, -1)
		for (let node: MemoryNode | null = this; node; node = node.parentNode)
			if (node.attributes.has(name)) return node
		return null
	}
	appendChild(child: MemoryNode) {
		child.parentNode?.removeChild(child)
		this.childNodes.push(child)
		child.parentNode = this
		return child
	}
	insertBefore(child: MemoryNode, before: MemoryNode) {
		child.parentNode?.removeChild(child)
		this.childNodes.splice(this.childNodes.indexOf(before), 0, child)
		child.parentNode = this
		return child
	}
	removeChild(child: MemoryNode) {
		this.childNodes.splice(this.childNodes.indexOf(child), 1)
		child.parentNode = null
		return child
	}
	setAttribute(name: string, value: string) {
		this.attributes.set(name, value)
	}
	removeAttribute(name: string) {
		this.attributes.delete(name)
	}
	select() {}
	focus() {}
	addEventListener() {}
	removeEventListener() {}
}
const all = (node: MemoryNode): MemoryNode[] => [node, ...node.childNodes.flatMap(all)]
type Props = Record<string, (event?: unknown) => void> & { value: string }
const reactProps = (node: MemoryNode) =>
	Object.entries(node).find(([key]) => key.startsWith('__reactProps'))?.[1] as Props

let body: MemoryNode
let marks: PullRequestMarks = {}
const mounted: (() => Promise<void>)[] = []

beforeEach(() => {
	marks = {}
	const view = {
		HTMLIFrameElement: class {},
		addEventListener() {},
		removeEventListener() {},
		namzu: {
			pullRequestMarks: async () => marks,
			onEvent: () => () => {},
		},
	}
	const document: Record<string, unknown> = {
		nodeType: 9,
		activeElement: null,
		defaultView: view,
		addEventListener() {},
		removeEventListener() {},
		querySelectorAll: () => all(body).filter((node) => node.attributes.has('data-rename-key')),
	}
	document.createElement = (tag: string) => new MemoryNode(tag, document)
	document.createElementNS = (_namespace: string, tag: string) => new MemoryNode(tag, document)
	document.createTextNode = (text: string) => {
		const node = new MemoryNode('#text', document, 3)
		node.nodeValue = text
		return node
	}
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('window', view)
	vi.stubGlobal('HTMLElement', MemoryNode)
	vi.stubGlobal('document', document)
	vi.stubGlobal('requestAnimationFrame', () => 0)
	body = new MemoryNode('div', document)
})
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
})

async function row(
	options: {
		rename?: (title: string) => Promise<boolean>
		palId?: string
		thread?: ThreadState
	} = {},
) {
	const rename = vi.fn((_view: unknown, title: string) => options.rename?.(title))
	const root = createRoot(body as unknown as HTMLElement)
	await act(() =>
		flushSync(() =>
			root.render(
				createElement(ThreadCard, {
					conversation: {
						id: 'a',
						projectId: 'p',
						title: 'Old name',
						updatedAt: '2026-10-04T00:00:00.000Z',
						...(options.palId ? { palId: options.palId } : {}),
					},
					project: { id: 'p', path: '/p', name: 'P', trusted: true, status: 'ready' },
					active: false,
					onClick: vi.fn(),
					thread: options.thread,
					rowActions: {
						mac: true,
						input: () => ({ isPal: !!options.palId, can: { rename: true } }) as never,
						// As the app does for Rename: the name is typed into this row.
						run: (id, view, trigger) => {
							if (id === 'rename') startRowRename(view.id, trigger)
						},
						rename,
					},
				}),
			),
		),
	)
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	const find = (tag: string) => all(body).find((node) => node.tagName === tag)
	return {
		rename,
		field: () => find('INPUT'),
		button: () => find('BUTTON'),
		doubleClick: () => act(async () => reactProps(find('BUTTON') as MemoryNode).onDoubleClick?.()),
		f2: () =>
			act(async () =>
				reactProps(find('BUTTON') as MemoryNode).onKeyDown?.({ key: 'F2', preventDefault() {} }),
			),
		type: (text: string) =>
			act(async () =>
				reactProps(find('INPUT') as MemoryNode).onChange?.({ target: { value: text } }),
			),
		enter: () =>
			act(async () =>
				reactProps(find('INPUT') as MemoryNode).onKeyDown?.({
					key: 'Enter',
					nativeEvent: { isComposing: false },
					preventDefault() {},
					stopPropagation() {},
				}),
			),
		value: () => reactProps(find('INPUT') as MemoryNode).value,
	}
}

describe('renaming in the row', () => {
	it.each(['doubleClick', 'f2'] as const)('opens the field by %s', async (way) => {
		const view = await row()
		await view[way]()
		expect(view.value()).toBe('Old name')
		expect(view.button()).toBeUndefined()
	})

	it('brings the field back with the typed words when the name could not be saved', async () => {
		let saves = false
		const view = await row({ rename: async () => saves })
		await view.f2()
		await view.type('A long name, typed with care')
		await view.enter()
		expect(view.value()).toBe('A long name, typed with care')
		saves = true
		await view.enter()
		expect(view.field()).toBeUndefined()
		expect(view.rename.mock.calls.map((call) => call[1])).toEqual([
			'A long name, typed with care',
			'A long name, typed with care',
		])
		// A later rename starts from the conversation's name, not from the old attempt.
		await view.f2()
		expect(view.value()).toBe('Old name')
	})

	it('is not offered for a Pal conversation', async () => {
		const view = await row({ palId: 'pal' })
		await view.f2()
		expect(view.field()).toBeUndefined()
	})
})

describe('the pull request on a row', () => {
	const linked: PullRequestMarks = { a: { number: 12, state: 'approved', checksFailed: true } }
	const mark = () => all(body).find((node) => node.attributes.has('data-pull-request'))

	it('is shown, with its number and standing in words, on a row with nothing else to say', async () => {
		marks = linked
		await row()
		expect(mark()?.attributes.get('data-pull-request')).toBe('checks-failed')
		expect(mark()?.attributes.get('title')).toBe('Pull request #12 · Approved · Checks failed')
	})

	it('gives way to the mark of a reply that is running', async () => {
		marks = linked
		await row({ thread: { running: true, messages: [], permissions: [] } as never })
		expect(mark()).toBeUndefined()
	})
})
