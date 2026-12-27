import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ThreadState } from '../shared/projection.js'
import { asideAnswerMessage, openAsides, useAsideQuestionCard } from './aside-questions.js'
import { type MemoryNode, all, installMemoryPage, reactProps } from './memory-page.test-support.js'
import { unsavedWorkPage } from './unsaved-work.js'

/** The questions a reply left above the message box: which are still open, and what is sent. */

type Ask = { title: string; options?: string[] }
type Said = string | { unsent: string }

/** A conversation as the window holds it: the person's messages and the calls that asked. */
function conversation(...entries: ({ say: Said } | { ask: Ask[]; turn: number; call: string })[]) {
	const messages: unknown[] = []
	const tools: Record<string, unknown> = {}
	const timeline: unknown[] = []
	for (const entry of entries) {
		if ('say' in entry) {
			timeline.push({ kind: 'message', index: messages.length })
			messages.push(
				typeof entry.say === 'string'
					? { role: 'user', text: entry.say }
					: { role: 'user', text: entry.say.unsent, unsent: true },
			)
		} else {
			timeline.push({ kind: 'tool', id: `row-${entry.call}`, turn: entry.turn })
			tools[`row-${entry.call}`] = {
				toolCallId: entry.call,
				facts: { kind: 'async_questions', questions: entry.ask },
			}
		}
	}
	return {
		messages,
		tools,
		timeline,
		queuedItems: [],
		liveInputs: [],
	} as unknown as ThreadState
}

const AUDIENCE = { title: 'Which audience?', options: ['Board', 'Engineers'] }
const BY_WHEN = { title: 'By when?' }
const titles = (thread: ThreadState, waiting: string[] = [], skipped = new Set<string>()) =>
	openAsides(thread, waiting, skipped).map((page) => page.title)

describe('which questions are still open', () => {
	const asked = { ask: [AUDIENCE, BY_WHEN], turn: 1, call: 'call-1' }

	it('closes a question only with a quote of it followed by words of the person’s own', () => {
		expect(titles(conversation(asked))).toEqual(['Which audience?', 'By when?'])
		expect(titles(conversation(asked, { say: 'Board' }))).toHaveLength(2)
		expect(titles(conversation(asked, { say: '> Which audience?\n' }))).toHaveLength(2)
		expect(titles(conversation(asked, { say: '> Which audience?\n> By when?' }))).toHaveLength(2)
		expect(titles(conversation(asked, { say: '> Which audience?\nBoard' }))).toEqual(['By when?'])
		expect(
			titles(
				conversation(asked, {
					say: asideAnswerMessage([
						{ title: AUDIENCE.title, answer: 'Board' },
						{ title: BY_WHEN.title, answer: 'Friday' },
					]),
				}),
			),
		).toEqual([])
	})

	it('writes the answer as the terminal writes it', () => {
		expect(
			asideAnswerMessage([
				{ title: 'Which audience?', answer: 'Board' },
				{ title: 'By when?', answer: 'Friday' },
			]),
		).toBe('> Which audience?\nBoard\n\n> By when?\nFriday')
		expect(asideAnswerMessage([{ title: 'Keep it?\n- yes', answer: 'no' }])).toBe(
			'> Keep it?\n> - yes\nno',
		)
	})

	it('is not closed by a message that never left, and is by one still on its way', () => {
		const answer = '> Which audience?\nBoard'
		expect(titles(conversation(asked, { say: { unsent: answer } }))).toHaveLength(2)
		expect(titles(conversation(asked), [answer])).toEqual(['By when?'])
		// What was said before the question was asked answered nothing.
		expect(titles(conversation({ say: answer }, asked))).toHaveLength(2)
	})

	it('answers two questions asked in the same words one by one', () => {
		const twice = [
			{ ask: [BY_WHEN], turn: 1, call: 'call-1' },
			{ ask: [BY_WHEN], turn: 2, call: 'call-2' },
		]
		const open = openAsides(conversation(...twice, { say: '> By when?\nFriday' }), [], new Set())
		expect(open.map((page) => page.key)).toEqual(['call-2:0'])
		expect(
			titles(conversation(...twice, { say: '> By when?\nFriday\n\n> By when?\nMonday' })),
		).toEqual([])
	})

	it('does not close a question whose words are only the last line of the one answered', () => {
		const long = { title: 'The draft is ready.\nBy when?' }
		const thread = conversation(
			{ ask: [BY_WHEN], turn: 1, call: 'call-1' },
			{ ask: [long], turn: 2, call: 'call-2' },
			{ say: asideAnswerMessage([{ title: long.title, answer: 'Friday' }]) },
		)
		expect(titles(thread)).toEqual(['By when?'])
		// Nor by the same words said inside a line of the person's own.
		expect(titles(conversation(asked, { say: 'you asked > By when?\nFriday' }))).toHaveLength(2)
	})

	it('leaves out what the person skipped, by the call that asked it', () => {
		expect(titles(conversation(asked), [], new Set(['call-1:0']))).toEqual(['By when?'])
	})
})

let body: MemoryNode
beforeEach(() => {
	body = installMemoryPage()
})
const mounted: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
})

async function card(sessionId: string, first: ThreadState) {
	const sent: string[] = []
	const root = createRoot(body as unknown as HTMLElement)
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	function Host({ thread }: { thread: ThreadState }) {
		return useAsideQuestionCard({
			sessionId,
			thread,
			waiting: [],
			onSend: (message) => void sent.push(message),
		})
	}
	const show = (thread: ThreadState) =>
		act(async () => flushSync(() => root.render(createElement(Host, { thread }))))
	await show(first)
	const find = (match: (node: MemoryNode) => boolean | undefined) => all(body).find(match)
	const button = (label: string) =>
		find((node) => node.tagName === 'BUTTON' && node.textContent === label)
	const field = () => find((node) => node.tagName === 'INPUT' || node.tagName === 'TEXTAREA')
	return {
		sent,
		show,
		leave: () => mounted.pop()?.(),
		text: () => body.textContent,
		field,
		press: (label: string) =>
			act(async () => {
				const node = button(label)
				if (!node || reactProps(node).disabled) throw new Error(`Cannot press ${label}`)
				reactProps(node).onClick?.({})
			}),
		pick: (option: string) =>
			act(async () => {
				const row = find(
					(node) => node.tagName === 'BUTTON' && node.textContent.endsWith(option),
				) as MemoryNode
				reactProps(row).onClick?.({})
			}),
		type: (text: string) =>
			act(async () => {
				const node = field() as MemoryNode
				reactProps(node).onChange?.({ target: { value: text } })
			}),
		disabled: (label: string) => Boolean(reactProps(button(label) as MemoryNode).disabled),
	}
}

describe('the question card', () => {
	const asked = { ask: [AUDIENCE, BY_WHEN], turn: 1, call: 'call-1' }

	it('sends both answers together, and nothing before the last page', async () => {
		const view = await card('send-both', conversation(asked))
		expect(view.disabled('Next')).toBe(true)
		await view.pick('Engineers')
		await view.press('Next')
		expect(view.sent).toEqual([])
		await view.type('Friday')
		await view.press('Send')
		expect(view.sent).toEqual(['> Which audience?\nEngineers\n\n> By when?\nFriday'])
	})

	it('keeps an option’s label typed in the person’s own field', async () => {
		const view = await card('own-words', conversation({ ask: [AUDIENCE], turn: 1, call: 'c' }))
		await view.type('Board')
		expect(reactProps(view.field() as MemoryNode).value).toBe('Board')
		await view.press('Send')
		expect(view.sent).toEqual(['> Which audience?\nBoard'])
	})

	it('sends what was answered when the last question is skipped', async () => {
		const view = await card('skip-last', conversation(asked))
		await view.pick('Board')
		await view.press('Next')
		await view.press('Skip')
		expect(view.sent).toEqual(['> Which audience?\nBoard'])
		// The skipped one stays gone; the other waits until the message is part of the conversation.
		expect(view.text()).not.toContain('By when?')
	})

	it('shows one reply’s questions at a time, and a later card from its first page', async () => {
		const later = {
			ask: [{ title: 'Which colour?' }, { title: 'Which size?' }],
			turn: 2,
			call: 'd',
		}
		const view = await card('two-replies', conversation(asked, later))
		expect(view.text()).toContain('1 of 2')
		expect(view.text()).not.toContain('Which colour?')
		await view.pick('Board')
		await view.press('Next')
		await view.type('Friday')
		await view.press('Send')
		await view.show(conversation(asked, later, { say: view.sent[0] as string }))
		expect(view.text()).toContain('Which colour?')
		expect(view.text()).toContain('1 of 2')
	})
})

/** What a restart and a quit are told is held by answers. */
const held = () => unsavedWorkPage.list().filter((item) => item.what === 'An answer to a question')

describe('an answer being typed', () => {
	const asked = conversation({ ask: [BY_WHEN], turn: 1, call: 'held-1' })
	const answered = conversation(
		{ ask: [BY_WHEN], turn: 1, call: 'held-1' },
		{ say: '> By when?\nFriday' },
	)

	it('holds a restart while its card is off screen, and lets go once the question is closed', async () => {
		const before = held().length
		const view = await card('held-off-screen', asked)
		expect(held()).toHaveLength(before)
		await view.type('Friday')
		expect(held()).toHaveLength(before + 1)
		// Another conversation is shown: the words are still only in this window.
		await view.leave()
		expect(held()).toHaveLength(before + 1)
		const again = await card('held-off-screen', asked)
		expect(held()).toHaveLength(before + 1)
		await again.show(answered)
		expect(held()).toHaveLength(before)
	})

	it('holds nothing for words taken out again, or for an answer already sent', async () => {
		const before = held().length
		const view = await card('held-cleared', asked)
		await view.type('Friday')
		await view.type('')
		expect(held()).toHaveLength(before)
		await view.type('Friday')
		// A later reply asks again; what was typed for the first question is not for this one.
		await view.show(
			conversation(
				{ ask: [BY_WHEN], turn: 1, call: 'held-1' },
				{ say: '> By when?\nFriday' },
				{ ask: [AUDIENCE], turn: 2, call: 'held-2' },
			),
		)
		expect(held()).toHaveLength(before)
	})
})
