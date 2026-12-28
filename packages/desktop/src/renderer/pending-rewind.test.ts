import { expect, it } from 'vitest'
import { restoreHistoryWork } from '../shared/history-work.js'
import { type ThreadState, applyEvent, beforeMessage, emptyThread } from '../shared/projection.js'
import type { ChatMessage, DesktopEvent } from '../shared/protocol.js'
import { cutPages } from './earlier-messages.js'
import {
	type PendingRewind,
	pendingRewind,
	rewindMade,
	rewindOutcome,
	rewindToSend,
	rewindView,
	setPendingRewind,
	shortenings,
} from './pending-rewind.js'

const ROWS: ChatMessage[] = [
	{ role: 'user', text: 'First question', messageId: 'first' },
	{ role: 'assistant', text: 'First answer' },
	{ role: 'user', text: 'Second question', messageId: 'second' },
	{ role: 'assistant', text: 'Second answer' },
]
const conversation = () =>
	restoreHistoryWork(emptyThread(), ROWS, {
		v: 1,
		messages: [],
		turns: [],
		tools: [],
		partial: false,
	})
const words = (thread: ThreadState) =>
	thread.timeline.map((entry) =>
		entry.kind === 'message'
			? thread.messages[entry.index]?.text
			: entry.kind === 'rewind'
				? `(${entry.state})`
				: entry.kind,
	)
const pending: PendingRewind = {
	before: { userOrdinal: 1, messageId: 'second' },
	standing: 4,
	draftBefore: '',
	draftWritten: 'Second question',
	added: [],
}
const apply = (thread: ThreadState, event: DesktopEvent) => applyEvent(thread, event)
const prompt = (thread: ThreadState) =>
	apply(thread, {
		kind: 'prompt',
		sessionId: 's',
		projectId: 'p',
		prompt: 'Asked another way',
		messageId: 'live:sent',
	} as DesktopEvent)

it('draws the conversation as it will stand, with the line, and changes nothing of it', () => {
	const thread = conversation()
	expect(words(rewindView(thread, pending))).toEqual([
		'First question',
		'First answer',
		'(pending)',
	])
	expect(words(thread)).toHaveLength(4)
})

it('leaves out what a connected service asked during a reply that is left out', () => {
	const thread: ThreadState = {
		...conversation(),
		serviceAsks: [{ id: 'q', server: 'tickets', message: 'Which team?', answered: true }],
	}
	expect(rewindView(thread, pending).serviceAsks).toBeUndefined()
	expect(thread.serviceAsks).toHaveLength(1)
})

it('takes everything held for a message on an earlier page', () => {
	const view = rewindView(conversation(), {
		...pending,
		before: { userOrdinal: 0, messageId: 'gone', earlier: 4 },
	})
	expect(words(view)).toEqual(['(pending)'])
})

it('keeps the sent message after the line while its reply is written', () => {
	const sending = { ...pending, sentId: 'sent' }
	const thread = prompt(conversation())
	expect(rewindOutcome(sending, thread)).toBe('holds')
	expect(words(rewindView(thread, sending))).toEqual([
		'First question',
		'First answer',
		'(back)',
		'Asked another way',
	])
})

it('is made once the engine took the message, and the line gets its name', () => {
	const sending = { ...pending, sentId: 'sent' }
	const replaced = apply(prompt(conversation()), {
		kind: 'exchange-replaced',
		sessionId: 's',
		messageId: 'second',
		byMessageId: 'live:sent',
		rewound: true,
	})
	expect(rewindOutcome(sending, replaced)).toBe('made')
	expect(words(replaced)).toEqual(['First question', 'First answer', '(back)', 'Asked another way'])
	const named = apply(replaced, {
		kind: 'rewind-marked',
		sessionId: 's',
		rewindId: 'rewind-1',
		restoresSeq: 7,
		markedAt: 5,
	})
	expect(named.timeline.find((entry) => entry.kind === 'rewind')).toMatchObject({
		rewindId: 'rewind-1',
		restoresSeq: 7,
		at: 5,
	})
})

it('waits again when the send did not go, and ends when the conversation changes', () => {
	const sending = { ...pending, sentId: 'sent' }
	const refused = apply(prompt(conversation()), {
		kind: 'prompt-unsent',
		sessionId: 's',
		messageId: 'live:sent',
	} as DesktopEvent)
	expect(rewindOutcome(sending, refused)).toBe('refused')
	expect(rewindOutcome(pending, conversation())).toBe('holds')
	// Another message, a reply that runs, or the message gone: it no longer means what it did.
	expect(rewindOutcome(pending, prompt(conversation()))).toBe('changed')
	expect(rewindOutcome(pending, { ...conversation(), running: true })).toBe('changed')
	expect(rewindOutcome(pending, beforeMessage(conversation(), 'second'))).toBe('changed')
})

it('places the lines the history names, and tells one undone from one standing', () => {
	const thread = restoreHistoryWork(emptyThread(), ROWS, {
		v: 1,
		messages: [],
		turns: [],
		tools: [],
		partial: false,
		rewinds: [
			{ index: 2, rewindId: 'a', restoresSeq: 3, undone: false, at: 1 },
			{ index: 4, rewindId: 'b', restoresSeq: 9, undone: true, at: 2 },
		],
	})
	expect(words(thread)).toEqual([
		'First question',
		'First answer',
		'(back)',
		'Second question',
		'Second answer',
		'(forward)',
	])
})

it('puts a conversation read again in place of the one held, keeping what waits', () => {
	const held = { ...conversation(), queued: ['later'], revision: 4 }
	const read = beforeMessage(conversation(), 'second')
	const next = apply(held, { kind: 'history-replaced', sessionId: 's', thread: read })
	expect(words(next)).toEqual(['First question', 'First answer'])
	expect(next.queued).toEqual(['later'])
})

it('rewinds with one message only, not with what is queued behind it', () => {
	setPendingRewind('s', pending)
	expect(rewindToSend('s')).toBe(pending)
	setPendingRewind('s', { ...pending, sentId: 'sent' })
	expect(rewindToSend('s')).toBeUndefined()
	setPendingRewind('s', undefined)
})

it('keeps the line of a rewind when the message that made it is taken back or rewound again', () => {
	const rewound = apply(prompt(conversation()), {
		kind: 'exchange-replaced',
		sessionId: 's',
		messageId: 'first',
		byMessageId: 'live:sent',
		rewound: true,
	})
	expect(words(rewound)).toEqual(['(back)', 'Asked another way'])
	expect(words(beforeMessage(rewound, 'live:sent'))).toEqual(['(back)'])
})

it('keeps the pages above a rewind sent from one of them as far as it goes back', () => {
	const older = restoreHistoryWork(emptyThread(), [
		{ role: 'user', text: 'Older question', messageId: 'older' },
		{ role: 'assistant', text: 'Older answer' },
	])
	const pages = [older, conversation(), older]
	expect(cutPages(pages, 'second')?.map(words)).toEqual([
		['Older question', 'Older answer'],
		['First question', 'First answer'],
	])
	expect(cutPages(pages, 'elsewhere')).toBeUndefined()
})

it('gives the rewind up when its message waits its turn instead', () => {
	const sending = { ...pending, sentId: 'sent', sentWords: 'Asked another way' }
	const parked = { ...conversation(), queued: ['Asked another way'] }
	expect(rewindOutcome(sending, parked)).toBe('changed')
	// Also once the send has been told it did not go.
	expect(rewindOutcome({ ...sending, sentId: undefined }, parked)).toBe('changed')
})

it('stops waiting for a rewind the engine made while the conversation was not on screen', () => {
	setPendingRewind('s', { ...pending, sentId: 'sent' })
	rewindMade('s', 'live:other')
	expect(pendingRewind('s')).toBeDefined()
	rewindMade('s', 'live:sent')
	expect(pendingRewind('s')).toBeUndefined()
})

it('gives the rewind up once the conversation is shortened after it', () => {
	const shorten = (thread: ThreadState) =>
		apply(thread, {
			kind: 'usage',
			sessionId: 's',
			compaction: 'finished',
			tokensBefore: 200,
			tokensAfter: 20,
		} as DesktopEvent)
	const before = shorten(conversation())
	const waiting = { ...pending, shortenings: shortenings(before) }
	expect(rewindOutcome(waiting, before)).toBe('holds')
	expect(rewindOutcome(waiting, shorten(before))).toBe('changed')
})
