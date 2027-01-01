import { describe, expect, it, vi } from 'vitest'
import type { ConversationView, DesktopEvent, ProjectView } from '../shared/protocol.js'
import { AskAhead, asksAhead } from './ask-ahead.js'

const saved: ConversationView = {
	id: 'talk',
	projectId: 'project',
	title: 'A talk',
	updatedAt: '2026-10-04T00:00:00.000Z',
}
const folder = (more: Partial<ProjectView> = {}): ProjectView => ({
	id: 'project',
	name: 'project',
	path: '/project',
	trusted: true,
	status: 'connecting',
	...more,
})
const connection = (more: Partial<ProjectView>): DesktopEvent => ({
	kind: 'connection',
	project: folder(more),
})
const state = (sessionId: string): DesktopEvent => ({
	kind: 'state',
	sessionId,
	running: false,
	queued: [],
})

function pane(engine?: number) {
	let answerReady = () => {}
	const api = {
		openConversation: vi.fn(async () => 'history'),
		providers: vi.fn(async () => ({ available: [], selected: null })),
		readyConversation: vi.fn(
			() =>
				new Promise<void>((resolve) => {
					answerReady = resolve
				}),
		),
	}
	const readBox = vi.fn(() => ({ words: 'kept' }))
	const tell = vi.fn()
	const ahead = new AskAhead<string, { words: string }>(tell)
	ahead.ask(api, saved, readBox, engine)
	return { ahead, api, readBox, tell, ready: () => answerReady() }
}

describe('what is asked before a conversation can be opened', () => {
	it('is asked while its project connects, and not where the pane shows something else', () => {
		expect(asksAhead(saved, folder({ trusted: false }))).toBe(true)
		expect(asksAhead(saved, folder({ status: 'ready' }))).toBe(true)
		expect(asksAhead(saved, folder({ status: 'ready', trusted: false }))).toBe(false)
		expect(asksAhead(saved, folder({ status: 'error' }))).toBe(false)
		expect(asksAhead(saved, folder({ missing: true }))).toBe(false)
		expect(asksAhead(saved, undefined)).toBe(false)
		expect(asksAhead(undefined, folder())).toBe(false)
		expect(asksAhead({ ...saved, unsent: true }, folder())).toBe(false)
		expect(asksAhead({ ...saved, palId: 'pal' }, folder())).toBe(false)
	})

	it('is asked once and handed to one opening of that conversation', async () => {
		const { ahead, api, readBox } = pane()
		ahead.ask(api, saved, readBox)
		expect(api.openConversation).toHaveBeenCalledExactlyOnceWith('project', 'talk')
		expect(api.readyConversation).toHaveBeenCalledOnce()
		await expect(ahead.take(saved)?.history).resolves.toBe('history')
		expect(ahead.take(saved)).toBeUndefined()
		// Nor is anything asked ahead once the pane opened a conversation.
		ahead.ask(api, saved, readBox)
		expect(api.openConversation).toHaveBeenCalledOnce()
	})

	it('is not handed to the opening of another conversation, nor to one after it', () => {
		const { ahead } = pane()
		expect(ahead.take({ ...saved, id: 'other' })).toBeUndefined()
		expect(ahead.take(saved)).toBeUndefined()
	})

	it('is not kept once the pane is taken elsewhere, and nothing is asked ahead after that', () => {
		const { ahead } = pane()
		ahead.drop()
		expect(ahead.take(saved)).toBeUndefined()

		const never = pane()
		const pressed = new AskAhead<string, { words: string }>()
		pressed.drop()
		never.api.openConversation.mockClear()
		pressed.ask(never.api, saved, never.readBox)
		expect(never.api.openConversation).not.toHaveBeenCalled()
		expect(pressed.take(saved)).toBeUndefined()
	})

	it('reads the box once the conversation is ready, or when it is opened sooner', async () => {
		const first = pane()
		expect(first.readBox).not.toHaveBeenCalled()
		const taken = first.ahead.take(saved)
		taken?.box()
		expect(first.readBox).toHaveBeenCalledOnce()
		first.ready()
		await taken?.ready
		expect(first.readBox).toHaveBeenCalledOnce()

		const second = pane()
		second.ready()
		const later = second.ahead.take(saved)
		await later?.ready
		await Promise.resolve()
		expect(second.readBox).toHaveBeenCalledOnce()
		expect(later?.box()).toEqual({ words: 'kept' })
		expect(second.readBox).toHaveBeenCalledOnce()
	})

	it('keeps what is told of that conversation meanwhile, in order', () => {
		const { ahead } = pane()
		const told = [state('talk'), connection({ status: 'ready' }), state('other'), state('talk')]
		for (const event of told) ahead.heard(event)
		expect(ahead.take(saved)?.events).toEqual([told[0], told[3]])
	})

	it('is of no use once its engine is gone or what a provider answers changed', () => {
		for (const event of [
			connection({ status: 'error', lost: true }),
			connection({ status: 'error' }),
			{ kind: 'providers-changed' } satisfies DesktopEvent,
			// Main let go of what it read: the conversation may go on without this window hearing it.
			{ kind: 'conversation-released', sessionId: 'talk' } satisfies DesktopEvent,
		]) {
			const { ahead } = pane()
			ahead.heard(event)
			expect(ahead.take(saved)).toBeUndefined()
		}
		const again = pane()
		again.ahead.heard(connection({ status: 'ready', connection: 1 }))
		again.ahead.heard(connection({ status: 'ready', connection: 2 }))
		expect(again.ahead.take(saved)).toBeUndefined()
		const connected = pane(1)
		connected.ahead.heard(connection({ status: 'ready', connection: 2 }))
		expect(connected.ahead.take(saved)).toBeUndefined()
		const { ahead } = pane()
		ahead.heard({ kind: 'conversation-released', sessionId: 'other' })
		ahead.heard(connection({ status: 'ready', connection: 1 }))
		ahead.heard(connection({ status: 'ready', connection: 1, name: 'Another name' }))
		ahead.heard(connection({ id: 'another', status: 'error', lost: true }))
		expect(ahead.take(saved)).toBeDefined()
	})

	it('tells the messages once they are read, also when an opening has the answers by then', async () => {
		const read = { projectId: 'project', sessionId: 'talk', history: 'history' }
		const first = pane()
		expect(first.tell).not.toHaveBeenCalled()
		await first.api.openConversation.mock.results[0]?.value
		expect(first.tell).toHaveBeenCalledExactlyOnceWith(read)

		const taken = pane()
		taken.ahead.take(saved)
		await taken.api.openConversation.mock.results[0]?.value
		expect(taken.tell).toHaveBeenCalledExactlyOnceWith(read)
		// What a provider answers says nothing about the messages.
		taken.ahead.heard({ kind: 'providers-changed' })
		expect(taken.tell).toHaveBeenCalledOnce()
	})

	it('takes the told messages back once the pane shows or main holds something else', async () => {
		const ends: ((ahead: AskAhead<string, { words: string }>) => void)[] = [
			// The person pressed something, or the pane has no tab any more.
			(ahead) => ahead.drop(),
			(ahead) => ahead.take({ ...saved, id: 'other' }),
			(ahead) => ahead.heard({ kind: 'conversation-released', sessionId: 'talk' }),
			(ahead) => ahead.heard(connection({ status: 'error', lost: true })),
			(ahead) => ahead.heard(connection({ status: 'ready', connection: 2 })),
		]
		for (const end of ends)
			for (const opened of [false, true]) {
				const told = pane(1)
				await told.api.openConversation.mock.results[0]?.value
				if (opened) told.ahead.take(saved)
				end(told.ahead)
				expect(told.tell).toHaveBeenLastCalledWith(undefined)
				expect(told.tell).toHaveBeenCalledTimes(2)

				const early = pane(1)
				if (opened) early.ahead.take(saved)
				end(early.ahead)
				await early.api.openConversation.mock.results[0]?.value
				expect(early.tell).not.toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'talk' }))
			}
	})

	it('leaves a refusal to the opening, which finds the answer refused', async () => {
		const ahead = new AskAhead<string, object>()
		const refused = async () => {
			throw new Error('Trust this folder first.')
		}
		ahead.ask(
			{ openConversation: refused, providers: refused, readyConversation: refused },
			saved,
			() => ({}),
		)
		await expect(ahead.take(saved)?.history).rejects.toThrow('Trust this folder first.')
	})

	it('tells what a starting engine told, and then its answer', async () => {
		let engine: (history: string | null) => void = () => {}
		let answer: (history: string) => void = () => {}
		let refuse: (error: Error) => void = () => {}
		const start = (connected?: number) => {
			const { api } = pane()
			const tell = vi.fn()
			const firstRead = vi.fn(
				() =>
					new Promise<string | null>((resolve) => {
						engine = resolve
					}),
			)
			const openConversation = vi.fn(
				() =>
					new Promise<string>((resolve, reject) => {
						answer = resolve
						refuse = reject
					}),
			)
			const ahead = new AskAhead<string, object>(tell)
			ahead.ask({ ...api, firstRead, openConversation }, saved, () => ({}), connected)
			const heard = () => tell.mock.calls.map(([read]) => read?.history)
			return { ahead, firstRead, openConversation, heard }
		}
		const settled = () => new Promise((resolve) => setImmediate(resolve))

		const first = start()
		expect(first.openConversation).toHaveBeenCalledOnce()
		engine('early')
		await settled()
		answer('whole')
		await settled()
		expect(first.heard()).toEqual(['early', 'whole'])

		// Told too late, or not at all: only the answer counts.
		const late = start()
		answer('whole')
		await settled()
		engine('early')
		await settled()
		expect(late.heard()).toEqual(['whole'])
		const silent = start()
		engine(null)
		await settled()
		expect(silent.heard()).toEqual([])

		// What cannot be read after all does not stay on screen.
		const refused = start()
		engine('early')
		await settled()
		refused.ahead.heard(connection({ status: 'ready', connection: 1 }))
		refuse(new Error('gone'))
		await settled()
		expect(refused.heard()).toEqual(['early', undefined])

		// Main stopped waiting for a project that still connects: nothing was said of the conversation.
		const slow = start()
		engine('early')
		await settled()
		refuse(new Error('not there yet'))
		await settled()
		expect(slow.heard()).toEqual(['early'])
		slow.ahead.heard(connection({ status: 'ready', connection: 1, trusted: false }))
		expect(slow.heard()).toEqual(['early', undefined])
		const slower = start()
		refuse(new Error('not there yet'))
		await settled()
		engine('early')
		await settled()
		expect(slower.heard()).toEqual(['early'])

		// The pane went elsewhere meanwhile.
		const left = start()
		left.ahead.drop()
		engine('early')
		await settled()
		expect(left.heard()).toEqual([undefined])

		// An engine that is there answers at once.
		expect(start(1).firstRead).not.toHaveBeenCalled()
	})
})
