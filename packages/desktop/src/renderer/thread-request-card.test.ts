import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { emptyThread } from '../shared/projection.js'
import type { ConversationView, PermissionView, ProjectView } from '../shared/protocol.js'
import { createHoverIntent } from './sidebar-hover-card.js'
import {
	ThreadRequestCard,
	answerOnce,
	answersFromCard,
	rowWaiting,
} from './thread-request-card.js'

// What was written on the conversation's own card, by name: a note left open there.
const drafted = vi.hoisted(() => new Map<string, unknown>())
vi.mock('./card-drafts.js', () => ({
	useCardDraft: (_request: string, name: string, initial: unknown) => [
		drafted.get(name) ?? (typeof initial === 'function' ? initial() : initial),
		() => {},
	],
}))

const conversation: ConversationView = {
	id: 'c1',
	projectId: 'p1',
	title: 'Tidy the notes',
	updatedAt: '2026-11-07T10:00:00.000Z',
}
const project = { id: 'p1', name: 'Notes', path: '/notes', trusted: true } as unknown as ProjectView
const asks = (more: Partial<PermissionView> = {}): PermissionView => ({
	id: 'r1',
	sessionId: 'c1',
	projectId: 'p1',
	calls: [{ id: 'k', name: 'bash', input: { command: 'ls' }, isDestructive: false }],
	...more,
})
const question = asks({
	calls: [{ id: 'k', name: 'ask_user_question', input: {}, isDestructive: false }],
	question: {
		questions: [
			{
				id: 'q',
				question: 'Which colour?',
				options: [
					{ id: 'g', label: 'Green' },
					{ id: 'b', label: 'Blue' },
				],
			},
		],
	},
} as unknown as Partial<PermissionView>)

const answers = { respond: async () => true, question: async () => true }
const draw = (request: PermissionView | undefined) =>
	renderToStaticMarkup(
		createElement(ThreadRequestCard, {
			conversation,
			project,
			waiting: { request, count: request ? 1 : 0 },
			answers,
			onOpen: () => {},
		}),
	)

afterEach(() => {
	vi.useRealTimers()
	drafted.clear()
})

describe('what a row waits for', () => {
	it('is the first request, or a message that did not go', () => {
		expect(rowWaiting(undefined)).toBeUndefined()
		expect(rowWaiting(emptyThread())).toBeUndefined()
		const request = asks()
		expect(rowWaiting({ ...emptyThread(), permissions: [request, question] })).toEqual({
			request,
			count: 2,
		})
		const unsent = { role: 'user' as const, text: 'Hello', unsent: true as const }
		expect(rowWaiting({ ...emptyThread(), messages: [unsent] })).toEqual({ count: 0 })
		expect(
			rowWaiting({ ...emptyThread(), messages: [unsent, { role: 'user', text: 'Again' }] }),
		).toBeUndefined()
	})

	it('is answered from the card only where one yes, once, or an answer in words will do', () => {
		expect(answersFromCard(asks())).toBe(true)
		expect(answersFromCard(question)).toBe(true)
		expect(answersFromCard(asks({ calls: [] }))).toBe(false)
		expect(answersFromCard(asks({ sharesScreen: true }))).toBe(false)
		expect(answersFromCard(asks({ planApproval: {} as never }))).toBe(false)
		expect(answersFromCard(asks({ scheduleReview: {} as never }))).toBe(false)
		expect(answersFromCard(asks({ skillSave: {} as never }))).toBe(false)
	})
})

describe('the card of a waiting row', () => {
	it('has the title and, under it, the yes for once and the no, the yes at the far end', () => {
		const html = draw(asks({ alwaysSites: ['https://example.test'] }))
		expect(html).toContain('>Tidy the notes</p>')
		expect(html.indexOf('data-tone="reject"')).toBeLessThan(html.indexOf('data-tone="accept"'))
		expect(html).toMatch(/data-tone="accept"[^>]*>Allow once</)
		// Nothing that lasts longer, no menu, and no keys it does not have.
		expect(html).not.toContain('data-tone="lasting"')
		expect(html).not.toContain('More about this request')
		expect(html).not.toContain('approval-key')
		expect(html).not.toContain('aria-keyshortcuts')
	})

	it('keeps the two answers while a note is open on the conversation’s card', () => {
		drafted.set('editing', true)
		drafted.set('note', 'Use the other folder')
		const html = draw(asks())
		expect(html).toMatch(/data-tone="accept"[^>]*>Allow once</)
		expect(html).toContain('data-tone="reject"')
		expect(html).not.toContain('approval-note-field')
	})

	it('answers a question with its own options', () => {
		const html = draw(question)
		expect(html).toContain('Which colour?')
		expect(html).toContain('Green')
		expect(html).not.toContain('Esc')
		expect(html).not.toContain('Open conversation')
	})

	it('names what it cannot answer and offers the conversation', () => {
		const html = draw(asks({ planApproval: {} as never }))
		expect(html).toContain('A plan waits for your answer')
		expect(html).toContain('Open the conversation to respond.')
		expect(html).toContain('Open conversation')
		expect(html).not.toContain('data-tone="accept"')
	})

	it('says a message did not go', () => {
		const html = draw(undefined)
		expect(html).toContain('Unsent message')
		expect(html).toContain('Open the conversation to send it.')
	})
})

it('sends one answer for a request while the first is on its way', async () => {
	let finish: (delivered: boolean) => void = () => {}
	const send = vi.fn(
		() =>
			new Promise<boolean>((done) => {
				finish = done
			}),
	)
	const first = answerOnce('r9', send)
	await expect(answerOnce('r9', send)).resolves.toBe(false)
	expect(send).toHaveBeenCalledTimes(1)
	// One that did not get through can be sent again.
	finish(false)
	await expect(first).resolves.toBe(false)
	const second = answerOnce('r9', send)
	finish(true)
	await expect(second).resolves.toBe(true)
	expect(send).toHaveBeenCalledTimes(2)
})

it('gives the pointer a moment to get from the row into an open card', () => {
	vi.useFakeTimers()
	const onClose = vi.fn()
	const intent = createHoverIntent({ onOpen: () => {}, onClose })
	intent.enter()
	// Not open yet: leaving only stops it from opening.
	intent.leave()
	vi.runAllTimers()
	expect(onClose).not.toHaveBeenCalled()
	intent.enter()
	vi.runAllTimers()
	intent.leave()
	vi.advanceTimersByTime(150)
	intent.enter()
	vi.advanceTimersByTime(1_000)
	expect(onClose).not.toHaveBeenCalled()
	intent.leave()
	vi.advanceTimersByTime(199)
	expect(onClose).not.toHaveBeenCalled()
	vi.advanceTimersByTime(1)
	expect(onClose).toHaveBeenCalledTimes(1)
})
