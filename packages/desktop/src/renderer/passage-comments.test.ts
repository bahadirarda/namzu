import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readReferenceDraft } from './line-reference.js'
import { type PassageComments, usePassageComments } from './passage-comments.js'
import { unsavedWorkCount } from './unsaved-work.js'

// The hook draws nothing here: only what it keeps and what it writes into the draft is read.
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

async function box(draft = 'My words.') {
	const state = { draft, owner: 'one', takes: true }
	const refuse = vi.fn()
	let comments = undefined as unknown as PassageComments
	const root = createRoot(new MemoryNode(document) as unknown as HTMLElement)
	function Probe({ owner, text }: { owner: string; text: string }) {
		comments = usePassageComments({
			owner,
			draft: text,
			write: (next) => {
				const written = state.takes ? next(state.draft) : undefined
				if (written === undefined) return false
				state.draft = written
				return true
			},
			refuse,
		})
		return null
	}
	const draw = () => root.render(createElement(Probe, { owner: state.owner, text: state.draft }))
	await act(() => flushSync(draw))
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	return {
		state,
		refuse,
		now: () => comments,
		run: async (action: (comments: PassageComments) => unknown) => {
			await act(async () => void action(comments))
			await act(() => flushSync(draw))
		},
		saved: () =>
			readReferenceDraft(state.draft).references.map((item) => [item.excerpt, item.note]),
	}
}

describe('a comment being written on a passage of a reply', () => {
	it('goes into the draft after the person’s own words', async () => {
		const view = await box()
		await view.run((it) => it.start('the passage'))
		await view.run((it) => it.type('not so'))
		expect(unsavedWorkCount()).toBe(1)
		await view.run((it) => it.save())
		expect(readReferenceDraft(view.state.draft).text).toBe('My words.')
		expect(view.saved()).toEqual([['the passage', 'not so']])
		expect(view.now().writing).toBeUndefined()
		expect(unsavedWorkCount()).toBe(0)
	})

	it('is kept when another passage is picked while it is half written', async () => {
		const view = await box()
		await view.run((it) => it.start('first'))
		await view.run((it) => it.type('half written'))
		await view.run((it) => it.start('second'))
		expect(view.saved()).toEqual([['first', 'half written']])
		expect(view.now().writing?.excerpt).toBe('second')
		expect(view.now().text()).toBe('')
	})

	it('waits in its own conversation, and counts as unsaved work there', async () => {
		const view = await box()
		await view.run((it) => it.start('first'))
		await view.run((it) => it.type('half written'))
		view.state.owner = 'two'
		view.state.draft = ''
		await view.run(() => undefined)
		expect(view.now().writing).toBeUndefined()
		expect(unsavedWorkCount()).toBe(1)
		view.state.owner = 'one'
		await view.run(() => undefined)
		expect(view.now().text()).toBe('half written')
	})

	it('goes on in the box its words went to, which keeps one of its own', async () => {
		const view = await box()
		await view.run((it) => it.start('first'))
		await view.run((it) => it.type('half written'))
		await view.run((it) => it.move('one', 'two'))
		expect(view.now().writing).toBeUndefined()
		view.state.owner = 'two'
		await view.run(() => undefined)
		expect(view.now().writing?.excerpt).toBe('first')
		expect(view.now().text()).toBe('half written')
		view.state.owner = 'three'
		await view.run((it) => it.start('other'))
		await view.run((it) => it.start('third'))
		await view.run((it) => it.move('two', 'three'))
		expect(view.now().writing?.excerpt).toBe('third')
	})

	it('stays in its field where the box cannot take it', async () => {
		const view = await box()
		await view.run((it) => it.start('the passage'))
		await view.run((it) => it.type('keep me'))
		view.state.takes = false
		await view.run((it) => it.save())
		expect(view.now().text()).toBe('keep me')
		await view.run((it) => it.start('another'))
		expect(view.now().writing?.excerpt).toBe('the passage')
		expect(view.state.draft).toBe('My words.')
	})

	it('is refused whole, not cut, where the draft would pass its limit', async () => {
		const view = await box('a'.repeat(49_990))
		await view.run((it) => it.start('the passage'))
		await view.run((it) => it.type('one comment too many'))
		await view.run((it) => it.save())
		expect(view.refuse).toHaveBeenCalledOnce()
		expect(view.state.draft).toHaveLength(49_990)
		expect(view.now().text()).toBe('one comment too many')
	})

	it('takes only its own block out when it is removed', async () => {
		const view = await box()
		for (const passage of ['first', 'second']) {
			await view.run((it) => it.start(passage))
			await view.run((it) => it.type(`about ${passage}`))
			await view.run((it) => it.save())
		}
		await view.run((it) => it.remove(it.list[0] as NonNullable<(typeof it.list)[number]>))
		expect(readReferenceDraft(view.state.draft).text).toBe('My words.')
		expect(view.saved()).toEqual([['second', 'about second']])
	})
})
