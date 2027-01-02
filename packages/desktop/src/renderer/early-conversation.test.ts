import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyThread } from '../shared/projection.js'
import type { ChatMessage, DesktopEvent } from '../shared/protocol.js'
import {
	type EarlyConversation,
	inPlaceOf,
	threadOf,
	useEarlyConversation,
} from './early-conversation.js'
import { installMemoryPage } from './memory-page.test-support.js'

const said = (...texts: string[]): ChatMessage[] =>
	texts.map((text, index) => ({
		role: index % 2 ? 'assistant' : 'user',
		text,
		messageId: `m${index}`,
	})) as ChatMessage[]
const answer = (...texts: string[]) => ({
	messages: said(...texts),
	partial: false,
	thread: { ...emptyThread(), messages: said(...texts), revision: 4 },
})

describe('what takes the place of the messages drawn early', () => {
	it('is the answer the opening ended with, longer or shorter', () => {
		const drawn = threadOf(answer('a', 'b', 'c', 'd'))
		const longer = threadOf(answer('a', 'b', 'c', 'd', 'e'))
		const shorter = threadOf(answer('a', 'b'))
		expect(inPlaceOf(drawn, longer)).toEqual(longer)
		expect(inPlaceOf(drawn, shorter)).toEqual(shorter)
		expect(inPlaceOf(undefined, shorter)).toBe(shorter)
	})

	it('is what is on screen where the two say the same, so that nothing is drawn again', () => {
		const drawn = threadOf(answer('a', 'b'))
		expect(inPlaceOf(drawn, threadOf(answer('a', 'b')))).toBe(drawn)
	})

	it('keeps each message on screen that the answer says too, beside those it adds or changes', () => {
		const drawn = threadOf(answer('a', 'b'))
		const whole = { ...answer('a', 'changed', 'c'), partial: true }
		const shown = inPlaceOf(drawn, threadOf(whole))
		expect(shown).toEqual(threadOf(whole))
		expect(shown.messages[0]).toBe(drawn.messages[0])
		expect(shown.messages[1]?.text).toBe('changed')
		expect(shown.tools).toBe(drawn.tools)
		expect(inPlaceOf(drawn, threadOf({ ...answer('a', 'b'), partial: true })).messages).toBe(
			drawn.messages,
		)
	})

	it('has what was told of the conversation in between', () => {
		const queued: DesktopEvent = {
			kind: 'state',
			sessionId: 'talk',
			revision: 5,
			running: true,
			queued: ['next'],
		}
		const drawn = threadOf(answer('a', 'b'))
		const after = threadOf(answer('a', 'b'), [queued])
		expect(after.running).toBe(true)
		expect(after.messages.map((message) => message.text)).toEqual(['a', 'b'])
		expect(inPlaceOf(drawn, after)).toEqual(after)
		// Told before the answer was read: it is in it already.
		expect(threadOf(answer('a', 'b'), [{ ...queued, revision: 3 }]).running).toBe(false)
	})
})

describe('when it is drawn', () => {
	let body: ReturnType<typeof installMemoryPage>
	let frames: Map<number, () => void>
	beforeEach(() => {
		body = installMemoryPage()
		frames = new Map()
		let last = 0
		vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
			frames.set(++last, run)
			return last
		})
		vi.stubGlobal('cancelAnimationFrame', (id: number) => void frames.delete(id))
		Object.assign(document, { hidden: false })
	})
	afterEach(() => {
		vi.unstubAllGlobals()
	})
	const frame = () =>
		act(async () => {
			const now = [...frames.values()]
			frames.clear()
			for (const run of now) run()
		})
	const talk: EarlyConversation = { sessionId: 'talk', thread: threadOf(answer('a', 'b')) }

	async function pane() {
		const about = vi.fn()
		let shown: EarlyConversation | undefined
		let tell: (early: EarlyConversation | undefined) => void = () => {}
		function Pane({ box }: { box: string }) {
			;[shown, tell] = useEarlyConversation(box, about)
			return null
		}
		const root = createRoot(body as unknown as Element)
		return {
			about,
			shown: () => shown,
			draw: (box: string) => act(async () => root.render(createElement(Pane, { box }))),
			tell: (early: EarlyConversation | undefined) => act(async () => tell(early)),
			close: () => act(async () => root.unmount()),
		}
	}

	it('waits until the box has been on screen, and then for nothing', async () => {
		const first = await pane()
		await first.draw('')
		await first.tell(talk)
		await first.draw('talk')
		expect(first.shown()).toBeUndefined()
		await frame()
		expect(first.shown()).toBeUndefined()
		expect(first.about).not.toHaveBeenCalled()
		await frame()
		expect(first.shown()).toBe(talk)
		expect(first.about).toHaveBeenCalledExactlyOnceWith(talk)
		await first.close()

		const later = await pane()
		await later.draw('talk')
		await frame()
		await frame()
		await later.tell(talk)
		expect(later.shown()).toBe(talk)
		await later.close()
	})

	it('is only in the place of its own words, and goes when it is taken back', async () => {
		const here = await pane()
		await here.draw('talk')
		await frame()
		await frame()
		await here.tell({ ...talk, sessionId: 'other' })
		expect(here.shown()).toBeUndefined()
		await here.tell(talk)
		expect(here.shown()).toBe(talk)
		// Its tab gave its place to another one.
		await here.draw('another')
		expect(here.shown()).toBeUndefined()
		await here.draw('talk')
		await here.tell(undefined)
		expect(here.shown()).toBeUndefined()
		// The conversation has been opened: the pane draws it itself.
		await here.tell(talk)
		await here.draw('')
		expect(here.shown()).toBeUndefined()
		await here.close()
	})

	it('is told once more without losing the place, and stays where both say the same', async () => {
		const here = await pane()
		await here.draw('talk')
		await frame()
		await frame()
		await here.tell(talk)
		await here.tell({ sessionId: 'talk', thread: threadOf(answer('a', 'b')) })
		expect(here.shown()).toBe(talk)
		const more = { sessionId: 'talk', thread: threadOf(answer('a', 'b', 'c')) }
		await here.tell(more)
		expect(here.shown()).toBe(more)
		// The place it was left at is only looked up before anybody can scroll in it.
		expect(here.about).toHaveBeenCalledExactlyOnceWith(talk)
		await here.close()
	})
})
