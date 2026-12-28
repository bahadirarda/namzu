import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ThreadState, emptyThread, restoreMessages } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import {
	lastReplyId,
	nextUnreadLine,
	unreadSince,
	useUnreadLine,
	withPages,
} from './unread-line.js'

const said = (messageId: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
	role: 'user',
	text: 'do it',
	messageId,
	...more,
})
const answer = (messageId: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
	role: 'assistant',
	text: 'done',
	messageId,
	...more,
})

/** Messages in order; a message of the person's starts the next turn. */
function thread(...messages: ChatMessage[]): Pick<ThreadState, 'messages' | 'timeline'> {
	let turn = 0
	return {
		messages,
		timeline: messages.map((message, index) => {
			if (message.role === 'user') turn += 1
			return { kind: 'message' as const, index, turn }
		}),
	}
}

describe('the replies not yet seen', () => {
	it('starts at the first reply after the last message seen, one for each message answered', () => {
		const talk = thread(
			said('u1'),
			answer('a1'),
			said('u2'),
			answer('a2', { textPartId: 'p1' }),
			answer('a3'),
			said('u3'),
			answer('a4'),
		)
		expect(unreadSince(talk, 'a1')).toEqual({ first: { id: 'a2', part: 'p1' }, replies: 2 })
		expect(unreadSince(talk, 'u3')).toEqual({ first: { id: 'a4' }, replies: 1 })
		expect(unreadSince(talk, 'a4')).toEqual({ replies: 0 })
	})

	it('finds the part watched when a later one of the same message has arrived', () => {
		const watched = thread(said('u1'), answer('a1', { textPartId: 'note', phase: 'commentary' }))
		const { seen } = nextUnreadLine(undefined, watched, undefined, {
			opening: true,
			seeing: true,
		})
		const grown = thread(...watched.messages, answer('a1', { textPartId: 'final' }))
		expect(unreadSince(grown, seen).first).toEqual({ id: 'a1', part: 'final' })
		// Read back, the one part left has no name of its own.
		expect(unreadSince(thread(answer('a1'), answer('a2')), seen).first).toEqual({ id: 'a2' })
	})

	it('counts nothing where the last message seen is not there, or nothing was ever seen', () => {
		const talk = thread(said('u1'), answer('a1'))
		expect(unreadSince(talk, 'gone')).toEqual({ replies: 0 })
		expect(unreadSince(talk, undefined)).toEqual({ replies: 0 })
	})

	it('takes no note written on the way, empty text or live id for a reply', () => {
		const talk = thread(
			said('u1'),
			answer('n1', { phase: 'commentary' }),
			answer('e1', { text: '  ' }),
			answer('live:1'),
		)
		expect(unreadSince(talk, 'u1')).toEqual({ replies: 0 })
		expect(lastReplyId(talk.messages)).toBeUndefined()
	})
})

describe('the line before them', () => {
	const before = thread(said('u1'), answer('a1'))
	const after = thread(said('u1'), answer('a1'), said('u2'), answer('a2'))

	it('stands where the unseen begin when a conversation is opened', () => {
		expect(nextUnreadLine(undefined, after, 'a1', { opening: true, seeing: false })).toEqual({
			line: { id: 'a2', after: 'a1', spent: false },
			seen: 'a1',
			kept: 'a2',
		})
	})

	it('stays, spent, once the reader is at the end', () => {
		expect(nextUnreadLine(undefined, after, 'a1', { opening: true, seeing: true })).toEqual({
			line: { id: 'a2', after: 'a1', spent: true },
			seen: 'a2',
			kept: 'a2',
		})
	})

	it('is not there when everything was seen', () => {
		expect(nextUnreadLine(undefined, after, 'a2', { opening: true, seeing: true }).line).toBe(
			undefined,
		)
		expect(nextUnreadLine(undefined, before, undefined, { opening: true, seeing: true })).toEqual({
			line: undefined,
			seen: 'a1',
			kept: 'a1',
		})
	})

	it('is not drawn for a reply that arrives under the reader’s eyes', () => {
		expect(nextUnreadLine(undefined, after, 'a1', { opening: false, seeing: true })).toEqual({
			line: undefined,
			seen: 'a2',
			kept: 'a2',
		})
	})

	it('is drawn for one that arrives while they read higher up, and does not move on', () => {
		const first = nextUnreadLine(undefined, after, 'a1', { opening: false, seeing: false })
		expect(first.line).toEqual({ id: 'a2', after: 'a1', spent: false })
		const more = thread(...after.messages, said('u3'), answer('a3'))
		expect(nextUnreadLine(first.line, more, first.seen, { opening: false, seeing: false })).toEqual(
			{ ...first, kept: 'a3' },
		)
	})

	it('counts a first reply that came after the person left', () => {
		// The prompt just sent has only a passing name.
		const sent = thread(said('live:1'))
		const left = nextUnreadLine(undefined, sent, undefined, { opening: true, seeing: true })
		expect(left.kept).toBeDefined()
		const answered = thread(said('live:1'), answer('a1'))
		expect(
			nextUnreadLine(undefined, answered, left.kept, { opening: true, seeing: false }).line?.id,
		).toBe('a1')
	})

	it('does not count a reply as read while it is still being written', () => {
		const writing = { ...after, running: true, turn: 2 }
		const watched = nextUnreadLine(undefined, writing, 'a1', { opening: false, seeing: true })
		// As far as the prompt: the reply to it is not yet part of what was seen.
		expect(watched).toEqual({ line: undefined, seen: 'a2', kept: 'u2' })
		// Scrolling up while watching it draws no line in the middle of what was being read.
		expect(
			nextUnreadLine(undefined, writing, watched.seen, { opening: false, seeing: false }).line,
		).toBeUndefined()
		// Coming back after leaving, the line stands before it.
		expect(
			nextUnreadLine(undefined, after, watched.kept, { opening: true, seeing: false }).line?.id,
		).toBe('a2')
	})

	it('moves to what arrives after it was spent and the reader went back up', () => {
		const spent = { id: 'a1', after: 'u1', spent: true }
		expect(nextUnreadLine(spent, after, 'a1', { opening: false, seeing: false }).line).toEqual({
			id: 'a2',
			after: 'a1',
			spent: false,
		})
	})
})

describe('a last message seen that lies on an earlier page', () => {
	const cut = { ...thread(said('u3'), answer('a3'), said('u4'), answer('a4')), historyStart: 40 }
	const page = { ...thread(said('u1'), answer('a1'), said('u2'), answer('a2')), historyStart: 20 }

	it('waits for that page, and then stands and counts where it would have stood', () => {
		const opened = nextUnreadLine(undefined, cut, 'a1', { opening: true, seeing: false })
		expect(opened.line).toEqual({ id: '', after: 'a1', spent: false })
		const read = withPages([page], cut)
		const next = nextUnreadLine(opened.line, read, opened.seen, { opening: false, seeing: false })
		expect(next.line).toEqual({ id: 'a2', after: 'a1', spent: false })
		expect(unreadSince(read, 'a1').replies).toBe(3)
	})

	it('goes on waiting while the page read is not the one', () => {
		const opened = nextUnreadLine(undefined, cut, 'a0', { opening: true, seeing: false })
		const read = withPages([page], cut)
		expect(
			nextUnreadLine(opened.line, read, opened.seen, { opening: false, seeing: false }).line,
		).toEqual({ id: '', after: 'a0', spent: false })
	})

	it('waits for the first page of all where nothing had a name when it was seen', () => {
		const { kept } = nextUnreadLine(undefined, thread(said('live:1')), undefined, {
			opening: true,
			seeing: true,
		})
		const opened = nextUnreadLine(undefined, cut, kept, { opening: true, seeing: false })
		expect(opened.line?.id).toBe('')
		const read = withPages([{ ...page, historyStart: 0 }], cut)
		expect(
			nextUnreadLine(opened.line, read, opened.seen, { opening: false, seeing: false }).line?.id,
		).toBe('a1')
	})

	it('counts a turn split between two pages once', () => {
		const read = withPages(
			[thread(said('u1'), answer('a1'), said('u2'), answer('a2'))],
			thread(answer('a3'), said('u3'), answer('a4')),
		)
		expect(unreadSince(read, 'a1')).toEqual({ first: { id: 'a2' }, replies: 2 })
	})
})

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

describe('what a conversation on screen keeps as seen', () => {
	beforeEach(() => {
		const view = { HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
		vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
		vi.stubGlobal('window', view)
		vi.stubGlobal('document', {
			nodeType: 9,
			visibilityState: 'visible',
			activeElement: null,
			defaultView: view,
			addEventListener() {},
			removeEventListener() {},
		})
	})
	afterEach(() => vi.unstubAllGlobals())

	const asked = restoreMessages(emptyThread(), [{ role: 'user', text: 'do it', messageId: 'u1' }])
	const replying = (text: string, running: boolean): ThreadState => ({
		...restoreMessages(emptyThread(), [
			{ role: 'user', text: 'do it', messageId: 'u1' },
			{ role: 'assistant', text, messageId: 'a1' },
		]),
		running,
		turn: 1,
	})

	const none: ThreadState[] = []
	async function watch(owner: string, follow: boolean, endInView = false) {
		let drawn: ReturnType<typeof useUnreadLine> | undefined
		// One for the view's life, as a ref is.
		const following = { current: follow }
		function Probe(props: { thread: ThreadState; shown: boolean; pages: ThreadState[] }) {
			drawn = useUnreadLine({
				owner,
				thread: props.thread,
				pages: props.pages,
				ready: true,
				follow: following,
				following: follow,
				shown: props.shown,
				endInView: () => endInView,
			})
			return null
		}
		const root = createRoot(new MemoryNode(document) as unknown as HTMLElement)
		const show = (thread: ThreadState, shown = true, pages = none) =>
			act(() => flushSync(() => root.render(createElement(Probe, { thread, shown, pages }))))
		return {
			show,
			line: () => drawn?.line,
			replies: () => drawn?.replies,
			close: () => act(() => root.unmount()),
		}
	}

	it('marks a reply that finished under a cover, though its start was watched', async () => {
		const view = await watch('covered', true)
		await view.show(asked)
		await view.show(replying('Start', true))
		await view.show(replying('Start', true), false)
		await view.show(replying('Start, and much more.', false), false)
		await view.show(replying('Start, and much more.', false))
		expect(view.line()?.id).toBe('a1')
		await view.close()
	})

	it('settles on a conversation that is new and empty on every render', async () => {
		const following = { current: true }
		const still = emptyThread()
		let renders = 0
		function Probe() {
			renders++
			useUnreadLine({
				owner: 'nothing-yet',
				// Held still after a while, so that a loop fails the test instead of never ending.
				thread: renders > 20 ? still : emptyThread(),
				pages: none,
				ready: true,
				follow: following,
				following: true,
				shown: true,
				endInView: () => true,
			})
			return null
		}
		const root = createRoot(new MemoryNode(document) as unknown as HTMLElement)
		await act(() => flushSync(() => root.render(createElement(Probe))))
		expect(renders).toBeLessThan(5)
		await act(() => root.unmount())
	})

	it('draws no line for a reply that arrives whole in front of a reader', async () => {
		const view = await watch('in-front', false, true)
		await view.show(asked)
		await view.show(replying('Done.', false))
		expect(view.line()).toBeUndefined()
		await view.close()
	})

	it('draws and counts from an earlier page once it is read, and nothing before', async () => {
		const seen = await watch('paged', true)
		await seen.show(replying('Done.', false))
		await seen.close()
		const late = {
			...restoreMessages(emptyThread(), [said('u9'), answer('a9')]),
			historyStart: 2,
		}
		const first = restoreMessages(emptyThread(), [
			said('u1'),
			answer('a1'),
			said('u2'),
			answer('a2'),
		])
		const view = await watch('paged', false)
		await view.show(late)
		expect(view.line()).toBeUndefined()
		expect(view.replies()).toBe(0)
		await view.show(late, true, [first])
		expect(view.line()?.id).toBe('a2')
		expect(view.replies()).toBe(2)
		await view.close()
	})

	it('draws one where the newest words are out of view', async () => {
		const view = await watch('out-of-view', false, false)
		await view.show(asked)
		await view.show(replying('Done.', false))
		expect(view.line()?.id).toBe('a1')
		await view.close()
	})
})
