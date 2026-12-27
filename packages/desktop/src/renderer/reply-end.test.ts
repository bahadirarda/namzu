// The end of a reply: which message keeps its buttons in view, where "Edit message" stands beside a
// stop, and where the row of a summary goes.
import type { AcpSessionUpdate } from '@namzu/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
	type ThreadState,
	applyEvent,
	emptyThread,
	replaceExchange,
	replyUnbegun,
} from '../shared/projection.js'
import type { AttachmentView, ChatMessage, DesktopEvent } from '../shared/protocol.js'
import type { DelegationActions } from './activity-actions.js'
import { OutputCardsContext, type OutputCardsContextValue } from './output-card.js'
import { nothingAnswered, promptRowRests, stoppedPrompt } from './reply-end.js'
import { Transcript } from './transcript.js'

/** Every event carries the time it happened, as the app's own do. */
const event = (thread: ThreadState, value: Record<string, unknown>): ThreadState =>
	applyEvent(thread, { sessionId: 'session', at: 1000, ...value } as DesktopEvent)

const ask = (
	thread: ThreadState,
	prompt: string,
	more: { attachments?: AttachmentView[] } = {},
): ThreadState =>
	event(event(thread, { kind: 'prompt', prompt, ...more }), {
		kind: 'state',
		running: true,
		queued: [],
	})

const update = (thread: ThreadState, value: AcpSessionUpdate): ThreadState =>
	event(thread, { kind: 'update', projectId: 'project', update: value })

const settle = (thread: ThreadState, end: Record<string, unknown>): ThreadState =>
	event(update(thread, { kind: 'turn_ended', ...end } as AcpSessionUpdate), {
		kind: 'state',
		running: false,
		queued: [],
	})

const words = (thread: ThreadState, text: string, id = text): ThreadState =>
	update(thread, {
		kind: 'agent_message',
		messageId: id,
		status: 'completed',
		content: text,
		stopReason: 'end_turn',
	})

const step = (thread: ThreadState, title: string): ThreadState =>
	update(thread, {
		kind: 'tool_call',
		toolCallId: title,
		title,
		status: 'completed',
		view: { kind: 'terminal', command: 'pwd', output: 'here' },
	})

const failed = (thread: ThreadState) =>
	settle(thread, { stopReason: 'error', error: 'openai (HTTP 500) — the provider failed' })
const stopped = (thread: ThreadState) =>
	settle(thread, { stopReason: 'cancelled', reason: 'cancelled' })
const answered = (thread: ThreadState) => settle(thread, { stopReason: 'end_turn' })

/** A correction the running reply has taken in. */
const correct = (thread: ThreadState, prompt: string): ThreadState =>
	['pending', 'delivered'].reduce(
		(next, status) => event(next, { kind: 'live-input', inputId: prompt, prompt, status }),
		thread,
	)

const file: AttachmentView = {
	id: 'file',
	name: 'notes.txt',
	kind: 'text',
	mediaType: 'text/plain',
	size: 3,
}

/** The message the person wrote with these words, as the timeline holds it. */
function prompted(thread: ThreadState, text: string) {
	const entry = thread.timeline.find(
		(item) => item.kind === 'message' && thread.messages[item.index]?.text === text,
	)
	if (entry?.kind !== 'message') throw new Error(`No message ${text}`)
	return [entry, thread.messages[entry.index] as ChatMessage] as const
}
const rests = (thread: ThreadState, text: string) =>
	promptRowRests(thread, ...prompted(thread, text))

describe('whether anything answered a message', () => {
	const asked = ask(emptyThread(), 'Ask')

	it('counts neither a thought nor the loading of tools as an answer', () => {
		const thought = update(asked, {
			kind: 'agent_thought_chunk',
			blockId: 'thought',
			text: 'Considering.',
		})
		expect(nothingAnswered(thought, 1)).toBe(true)
		expect(nothingAnswered(step(asked, 'search_tools'), 1)).toBe(true)
		expect(nothingAnswered(step(asked, 'bash'), 1)).toBe(false)
		expect(nothingAnswered(words(asked, 'Answer'), 1)).toBe(false)
	})

	it('looks only past the message in question, so work before a correction does not answer it', () => {
		const thread = failed(correct(words(asked, 'Half an answer'), 'No, the other one'))
		expect(rests(thread, 'No, the other one')).toBe(true)
		expect(rests(thread, 'Ask')).toBe(false)
		// The reply had started, so nothing sent into it can be edited.
		expect(stoppedPrompt(stopped(correct(words(asked, 'Half'), 'And this')))).toBeUndefined()
	})
})

describe('which message keeps its buttons in view', () => {
	const asked = ask(emptyThread(), 'Ask')

	it('keeps them for a reply that failed, or paused over a failure, before anything came', () => {
		expect(rests(failed(asked), 'Ask')).toBe(true)
		const overFailure = settle(asked, {
			stopReason: 'cancelled',
			reason: 'paused',
			error: 'could not reach the provider',
		})
		expect(rests(overFailure, 'Ask')).toBe(true)
		// A pause the person was asked for is no failure.
		expect(rests(settle(asked, { stopReason: 'cancelled', reason: 'paused' }), 'Ask')).toBe(false)
		expect(rests(failed(words(asked, 'Answer')), 'Ask')).toBe(false)
		expect(rests(answered(asked), 'Ask')).toBe(false)
		expect(rests(asked, 'Ask')).toBe(false)
	})

	it('rests a stopped message only when it is files alone', () => {
		expect(rests(stopped(asked), 'Ask')).toBe(false)
		expect(rests(stopped(ask(emptyThread(), '', { attachments: [file] })), '')).toBe(true)
	})

	it('leaves a message that never left to its own row', () => {
		const thread = failed(asked)
		const [entry, message] = prompted(thread, 'Ask')
		expect(promptRowRests(thread, entry, { ...message, unsent: true } as ChatMessage)).toBe(false)
		expect(promptRowRests(thread, entry, { ...message, sending: true } as ChatMessage)).toBe(false)
	})
})

describe('the message an edit beside "Stopped." puts back', () => {
	const asked = ask(emptyThread(), 'Ask')

	it('is the one stopped before its reply began', () => {
		expect(stoppedPrompt(stopped(asked))?.text).toBe('Ask')
	})

	it('is none once a reply began, while it runs, after a failure or for a closed window', () => {
		expect(stoppedPrompt(stopped(words(asked, 'Half')))).toBeUndefined()
		expect(stoppedPrompt(stopped(step(asked, 'bash')))).toBeUndefined()
		expect(stoppedPrompt(asked)).toBeUndefined()
		expect(stoppedPrompt(failed(asked))).toBeUndefined()
		expect(stoppedPrompt(stopped(asked), true)).toBeUndefined()
		expect(stoppedPrompt(stopped(ask(emptyThread(), '', { attachments: [file] })))).toBeUndefined()
	})
})

type Props = Parameters<typeof Transcript>[0]
const actions: Partial<Props> = {
	renderPromptAction: (message) =>
		createElement('button', { type: 'button' }, `Prompt ${message.text}`),
	renderMessageAction: (message) =>
		createElement('button', { type: 'button' }, `Reply ${message.text}`),
	renderStoppedEdit: (message) =>
		createElement('button', { type: 'button' }, `Change ${message.text}`),
}
const draw = (thread: ThreadState, props: Partial<Props> = {}) =>
	renderToStaticMarkup(createElement(Transcript, { thread, ...actions, ...props }))

/** Each row of buttons, by what it holds, and whether it stays in view without the pointer. */
const footers = (html: string) =>
	[
		...html.matchAll(
			/<div class="message-footer"([^>]*)>(?:(?!class="message-footer").)*?<button type="button">([^<]*)</g,
		),
	].map(([, attributes = '', label]) => [label, attributes.includes('data-at-rest')] as const)

describe('the rows of buttons in a conversation', () => {
	const earlier = answered(words(ask(emptyThread(), 'First'), 'One'))
	const two = answered(words(ask(earlier, 'Second'), 'Two'))

	it('keeps only the newest whole reply in view', () => {
		expect(footers(draw(two))).toEqual([
			['Prompt First', false],
			['Reply One', false],
			['Prompt Second', false],
			['Reply Two', true],
		])
	})

	it('keeps none while a reply is written, a message is on its way, or an earlier page is shown', () => {
		const running = words(ask(earlier, 'Second'), 'Two')
		expect(footers(draw(running)).filter(([, rest]) => rest)).toEqual([])
		// A message this window drew and the app has not answered for yet.
		const third = event(two, { kind: 'prompt', prompt: 'Third' })
		const onItsWay = {
			...third,
			messages: third.messages.map((message) =>
				message.text === 'Third' ? { ...message, sending: true as const } : message,
			),
		}
		expect(footers(draw(onItsWay)).filter(([, rest]) => rest)).toEqual([])
		expect(footers(draw(two, { past: true })).filter(([, rest]) => rest)).toEqual([])
	})

	it('waits while an agent the reply started is still at work, and not on a saved step alone', () => {
		const delegated = answered(
			words(
				update(ask(emptyThread(), 'First'), {
					kind: 'tool_call',
					toolCallId: 'helper',
					title: 'Agent',
					status: 'pending',
					view: { kind: 'generic', label: 'Helper' },
				}),
				'One',
			),
		)
		const delegation = (running: boolean): DelegationActions => ({
			live: new Map([['tool:helper', { running } as never]]),
			open: () => {},
			stop: async () => {},
		})
		const reply = (html: string) => footers(html).find(([label]) => label === 'Reply One')
		expect(reply(draw(delegated, { delegation: delegation(true) }))).toEqual(['Reply One', false])
		expect(reply(draw(delegated, { delegation: delegation(false) }))).toEqual(['Reply One', true])
		expect(reply(draw(delegated))).toEqual(['Reply One', true])
	})

	it('keeps the buttons under a message whose reply failed before anything came', () => {
		expect(footers(draw(failed(ask(earlier, 'Second'))))).toContainEqual(['Prompt Second', true])
	})

	it('offers the edit beside a stop only where the reply never began', () => {
		const bare = stopped(ask(earlier, 'Second'))
		const html = draw(bare)
		expect(html).toMatch(/class="stopped-edit">.*<button type="button">Change Second<\/button>/)
		expect(draw(bare, { past: true })).not.toContain('Change Second')
		expect(draw(stopped(words(ask(earlier, 'Second'), 'Half')))).not.toContain(
			'class="stopped-edit"',
		)
	})
})

describe('the row of a summary', () => {
	const compaction = (thread: ThreadState, state: string, figures = {}) =>
		event(thread, { kind: 'usage', compaction: state, ...figures })
	const failedOnce = (thread: ThreadState) => compaction(compaction(thread, 'started'), 'failed')
	const whole = answered(words(ask(emptyThread(), 'First'), 'One'))
	const rows = (thread: ThreadState) =>
		thread.timeline.filter((entry) => entry.kind === 'shortened')

	it('keeps one failed row a turn, also when the engine tries again', () => {
		const running = ask(emptyThread(), 'First')
		const once = failedOnce(running)
		expect(rows(once)).toMatchObject([{ failed: true, turn: 1 }])
		expect(once.compaction).toBeUndefined()
		expect(rows(failedOnce(once))).toHaveLength(1)
		// The next turn has its own.
		expect(rows(failedOnce(ask(answered(once), 'Second')))).toHaveLength(2)
		// Without a pass that started, a failure says nothing.
		expect(rows(compaction(running, 'failed'))).toHaveLength(0)
	})

	it('says how it ended, and runs at the end while one asked for by hand is made', () => {
		const made = compaction(whole, 'finished', { tokensBefore: 9000, tokensAfter: 1000 })
		expect(draw(made)).toContain('data-compaction="done"')
		const lost = draw(failedOnce(whole))
		expect(lost).toContain('data-compaction="failed"')
		expect(lost).toContain('Couldn’t shorten the conversation')
		expect(draw(whole, { summarising: true })).toContain('data-compaction="running"')
		expect(draw(whole, { summarising: true, past: true })).not.toContain('data-compaction')
		expect(draw(whole)).not.toContain('data-compaction')
	})

	it('follows the reply’s buttons, which stay with its words', () => {
		const html = draw(failedOnce(whole))
		expect(html.indexOf('Reply One')).toBeGreaterThan(-1)
		expect(html.indexOf('data-compaction')).toBeGreaterThan(html.indexOf('Reply One'))
		expect(footers(html)).toContainEqual(['Reply One', true])
	})

	it('follows the reply’s files and buttons where files stand under it', () => {
		const shared = answered(
			words(
				update(ask(emptyThread(), 'First'), {
					kind: 'tool_call',
					toolCallId: 'share',
					title: 'share_file',
					status: 'completed',
					view: { kind: 'generic', label: 'Shared' },
					facts: { kind: 'shared', files: [{ path: 'report.pdf' }] },
				} as AcpSessionUpdate),
				'One',
			),
		)
		const cards: OutputCardsContextValue = {
			api: {
				readSessionOutput: async () => ({ kind: 'text', text: '', size: 0 }) as never,
				openSessionOutput: async () => {},
				describeSessionOutputs: async () => [],
				saveSessionOutput: async () => ({ saved: false }),
			},
			sessionId: 'session',
			outputs: [],
			keyOf: (path) => path,
			turnAt: () => undefined,
			onOpen: () => {},
			onNotice: () => {},
		}
		const html = renderToStaticMarkup(
			createElement(
				OutputCardsContext.Provider,
				{ value: cards },
				createElement(Transcript, { thread: failedOnce(shared), ...actions }),
			),
		)
		const file = html.indexOf('report.pdf')
		const buttons = html.indexOf('Reply One')
		expect(file).toBeGreaterThan(-1)
		expect(buttons).toBeGreaterThan(file)
		expect(html.indexOf('data-compaction')).toBeGreaterThan(buttons)
		expect(footers(html)).toContainEqual(['Reply One', true])
	})

	it('goes with a removed turn when it failed, and stays when it happened', () => {
		const say = (thread: ThreadState, prompt: string) =>
			ask(thread, prompt, { messageId: prompt } as never)
		const second = say(whole, 'Second')
		const lost = answered(failedOnce(second))
		const made = answered(
			compaction(compaction(second, 'started'), 'finished', {
				tokensBefore: 9000,
				tokensAfter: 1000,
			}),
		)
		// An edited message takes the place of the one before it, and that turn leaves.
		const replaced = (thread: ThreadState) =>
			replaceExchange(say(thread, 'Second, edited'), 'Second', 'Second, edited')
		expect(replaced(lost).messages.map((message) => message.text)).not.toContain('Second')
		expect(rows(replaced(lost))).toHaveLength(0)
		expect(rows(replaced(made))).toHaveLength(1)
	})

	it('is not read as the reply having begun', () => {
		const running = ask(emptyThread(), 'First')
		expect(replyUnbegun(failedOnce(running))).toBe(true)
		expect(replyUnbegun(words(running, 'One'))).toBe(false)
	})
})
