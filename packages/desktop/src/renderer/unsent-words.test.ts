import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CompactComposer, forgetDraft } from './compact-composer.js'
import type { PendingRow } from './pending-messages.js'
import { type PendingActions, type PendingDraft, PendingTail } from './pending-tail.js'
import { unsavedWorkCount } from './unsaved-work.js'

// Waiting rows and the side panels' box are drawn into a page made of plain objects, and what a press or a key does is called on
// what React put there: nothing here needs a browser.
class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	parentNode: MemoryNode | null = null
	childNodes: MemoryNode[] = []
	attributes = new Map<string, string>()
	style = { setProperty() {} }
	nodeValue = ''
	value = ''
	scrollTop = 0
	nodeName: string
	tagName: string
	constructor(
		tag: string,
		readonly ownerDocument: unknown,
		readonly nodeType = 1,
	) {
		this.tagName = this.nodeName = tag.toUpperCase()
	}
	get children() {
		return this.childNodes.filter((child) => child.nodeType === 1)
	}
	get firstChild() {
		return this.childNodes[0] ?? null
	}
	get nextSibling() {
		const siblings = this.parentNode?.childNodes ?? []
		return siblings[siblings.indexOf(this) + 1] ?? null
	}
	get textContent(): string {
		return this.childNodes.length
			? this.childNodes.map((child) => child.textContent).join('')
			: this.nodeValue
	}
	set textContent(value: string) {
		for (const child of this.childNodes) child.parentNode = null
		this.childNodes = []
		this.nodeValue = value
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
	getBoundingClientRect() {
		return { top: 0, bottom: 0, height: 0 }
	}
	setSelectionRange() {}
	focus() {}
	addEventListener() {}
	removeEventListener() {}
}

let body: MemoryNode

beforeEach(() => {
	const view = {
		HTMLIFrameElement: class {},
		HTMLElement: class {},
		setTimeout,
		clearTimeout,
		addEventListener() {},
		removeEventListener() {},
	}
	const document = {
		nodeType: 9,
		activeElement: null,
		defaultView: view,
		addEventListener() {},
		removeEventListener() {},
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
	vi.stubGlobal('Element', MemoryNode)
	vi.stubGlobal('HTMLElement', MemoryNode)
	body = new MemoryNode('div', document)
})

const mounted: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
})

type Props = Record<string, (...args: unknown[]) => void> & { disabled?: boolean; value?: string }
const reactProps = (node: MemoryNode) =>
	Object.entries(node).find(([key]) => key.startsWith('__reactProps'))?.[1] as Props
const all = (node: MemoryNode): MemoryNode[] => [node, ...node.childNodes.flatMap(all)]

const queued: PendingRow = {
	id: 'm1',
	kind: 'queued',
	text: 'old words',
	note: 'After this reply',
	editable: true,
}

async function tail(options: {
	save?: PendingActions['onSave']
	draft?: PendingDraft
	hold?: boolean
}) {
	const holds: unknown[][] = []
	const drafts = new Map<string, PendingDraft>(options.draft ? [['m1', options.draft]] : [])
	const actions: PendingActions = {
		onSendNow: vi.fn(),
		onSave: options.save ?? vi.fn(() => Promise.resolve(true)),
		onRemove: vi.fn(),
		onResume: vi.fn(),
		onHold: (...args) => holds.push(args),
		draftOf: (id) => drafts.get(id),
		onDraft: (id, draft) => {
			if (draft) drafts.set(id, draft)
			else drafts.delete(id)
		},
		canSendNow: true,
	}
	const root = createRoot(body as unknown as HTMLElement)
	// As the app does it, an editor that is done closes in the same turn.
	const draw = (editing: string | null) =>
		root.render(
			createElement(PendingTail, {
				pending: {
					rows: [queued],
					...(options.hold ? { hold: 'Paused after Stop', resumable: true as const } : {}),
				},
				actions,
				editing,
				onEditingChange: draw,
			}),
		)
	const render = (editing: string | null) => act(() => flushSync(() => draw(editing)))
	await render(null)
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	const editor = () => all(body).find((node) => node.tagName === 'TEXTAREA') as MemoryNode
	return {
		holds,
		drafts,
		actions,
		render,
		editor,
		button: (label: string) =>
			all(body).find((node) => node.tagName === 'BUTTON' && node.textContent === label),
		type: (text: string) =>
			act(async () => {
				const node = editor()
				node.value = text
				reactProps(node).onChange?.({ target: node, nativeEvent: {} })
			}),
		key: (key: string) =>
			act(async () => {
				reactProps(editor()).onKeyDown?.({
					key,
					shiftKey: false,
					nativeEvent: { isComposing: false },
					preventDefault() {},
					stopPropagation() {},
					currentTarget: editor(),
				})
			}),
		settle: () => act(async () => undefined),
	}
}

describe('the queue while a waiting message is edited', () => {
	it('is held from the moment the editor opens, and Resume waits for it', async () => {
		const view = await tail({ hold: true })
		expect(reactProps(view.button('Resume') as MemoryNode).disabled).toBeFalsy()
		await view.render('m1')
		expect(view.holds).toEqual([['m1', true]])
		expect(reactProps(view.button('Resume') as MemoryNode).disabled).toBe(true)
	})

	it('lets go only once the new words are kept, so the old ones never go', async () => {
		let kept!: (value: boolean) => void
		const save = vi.fn(
			() =>
				new Promise<boolean>((resolve) => {
					kept = resolve
				}),
		)
		const view = await tail({ save })
		await view.render('m1')
		await view.type('new words')
		expect(unsavedWorkCount()).toBeGreaterThan(0)
		await view.key('Enter')
		expect(save).toHaveBeenCalledExactlyOnceWith('m1', 'new words', false)
		expect(view.holds).toEqual([['m1', true]])
		expect(unsavedWorkCount()).toBeGreaterThan(0)
		kept(true)
		await view.settle()
		expect(view.holds).toEqual([
			['m1', true],
			['m1', false, false],
		])
		expect(unsavedWorkCount()).toBe(0)
	})

	it('stays open with the words where saving them failed', async () => {
		for (const save of [() => Promise.resolve(false), () => Promise.reject(new Error('refused'))]) {
			const view = await tail({ save })
			await view.render('m1')
			await view.type('new words')
			await view.key('Enter')
			await view.settle()
			expect(reactProps(view.editor()).value).toBe('new words')
			expect(view.holds).toEqual([['m1', true]])
			// Closed under them, the queue is told the old words must not go.
			await view.render(null)
			await view.settle()
			expect(view.holds.at(-1)).toEqual(['m1', false, true])
			await mounted.pop()?.()
		}
	})

	it('lets the old words go where an edit that failed to save is given up', async () => {
		const view = await tail({ save: () => Promise.resolve(false) })
		await view.render('m1')
		await view.type('new words')
		await view.key('Enter')
		await view.settle()
		await view.key('Escape')
		await view.settle()
		expect(view.holds.at(-1)).toEqual(['m1', false, false])
		expect(view.drafts.size).toBe(0)
	})

	it('keeps typed words where the editor is closed under them, and shows them again', async () => {
		const view = await tail({})
		await view.render('m1')
		await view.type('half written')
		await view.render(null)
		await view.settle()
		expect(view.holds.at(-1)).toEqual(['m1', false, true])
		expect(view.actions.onSave).not.toHaveBeenCalled()
		await view.render('m1')
		expect(reactProps(view.editor()).value).toBe('half written')
	})

	it('forgets them on Escape and lets the queue go', async () => {
		const view = await tail({})
		await view.render('m1')
		await view.type('never mind')
		await view.key('Escape')
		await view.settle()
		expect(view.drafts.size).toBe(0)
		expect(view.holds.at(-1)).toEqual(['m1', false, false])
		expect(view.actions.onSave).not.toHaveBeenCalled()
	})
})

async function sideBox(onSend: (text: string) => Promise<void> | void, keep: string) {
	const root = createRoot(body as unknown as HTMLElement)
	await act(() =>
		flushSync(() =>
			root.render(
				createElement(CompactComposer, { placeholder: 'p', label: 'Message', onSend, keep }),
			),
		),
	)
	let open = true
	const close = async (): Promise<void> => {
		if (!open) return
		open = false
		await act(() => flushSync(() => root.unmount()))
	}
	mounted.push(close)
	const box = () => all(body).find((node) => node.tagName === 'TEXTAREA') as MemoryNode
	const enter = () =>
		reactProps(box()).onKeyDown?.({
			key: 'Enter',
			shiftKey: false,
			nativeEvent: { isComposing: false },
			preventDefault() {},
		})
	return {
		close,
		words: () => reactProps(box()).value,
		type: (text: string) =>
			act(async () => reactProps(box()).onChange?.({ target: { value: text } })),
		enter: (times = 1) =>
			act(async () => {
				for (let at = 0; at < times; at++) enter()
			}),
	}
}

describe('the message box of a side panel', () => {
	it('sends once for two presses of Enter', async () => {
		const send = vi.fn(() => new Promise<void>(() => undefined))
		const view = await sideBox(send, 'twice')
		await view.type('do it')
		await view.enter(2)
		await view.enter()
		expect(send).toHaveBeenCalledExactlyOnceWith('do it')
		forgetDraft('twice')
	})

	it('gives the words back where the message was not taken', async () => {
		const view = await sideBox(() => Promise.reject(new Error('refused')), 'refused')
		await view.type('keep me')
		await view.enter()
		expect(view.words()).toBe('keep me')
		forgetDraft('refused')
	})

	it('keeps them through a close that was not the person’s, and drops them on theirs', async () => {
		const first = await sideBox(vi.fn(), 'child')
		await first.type('half written')
		await first.close()
		const second = await sideBox(vi.fn(), 'child')
		expect(second.words()).toBe('half written')
		forgetDraft('child')
		await second.close()
		const third = await sideBox(vi.fn(), 'child')
		expect(third.words()).toBe('')
	})
})
