import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { transcriptTurns } from './transcript-layout.js'
import {
	drawEveryTurn,
	firstPiece,
	holdsTurnsBack,
	nextPiece,
	turnsAreHeldBack,
	turnsHeldBack,
} from './transcript-tail.js'

const update = (update: Extract<DesktopEvent, { kind: 'update' }>['update']): DesktopEvent => ({
	kind: 'update',
	projectId: 'p',
	sessionId: 's',
	update,
})

/** A made-up conversation of `count` finished turns, each reply about `words` characters long. */
function conversation(count: number, words = 400) {
	let thread: ThreadState = emptyThread()
	for (let turn = 1; turn <= count; turn++) {
		thread = applyEvent(thread, { kind: 'prompt', sessionId: 's', prompt: `question ${turn}` })
		thread = applyEvent(thread, { kind: 'state', sessionId: 's', running: true, queued: [] })
		const reply = 'a'.repeat(words)
		thread = applyEvent(thread, update({ kind: 'agent_message_chunk', text: reply }))
		// The end of a turn carries the reply as it was saved.
		thread = applyEvent(
			thread,
			update({ kind: 'turn_ended', result: reply, stopReason: 'end_turn' }),
		)
		thread = applyEvent(thread, { kind: 'state', sessionId: 's', running: false, queued: [] })
	}
	// Saved messages carry ids, which is how a kept reading place names one.
	const messages = thread.messages.map((message, index) => ({ ...message, messageId: `m${index}` }))
	thread = { ...thread, messages }
	return { thread, turns: transcriptTurns(thread) }
}

describe('turnsHeldBack', () => {
	it('draws the turns that fill about two views from the end and holds back the rest', () => {
		const { thread, turns } = conversation(400)
		expect(turns).toHaveLength(400)
		const held = turnsHeldBack(thread, turns, 800)
		// Each turn counts 80px and five lines of 18px: ten fill 1600px.
		expect(400 - held).toBe(10)
		// Longer replies fill the views with fewer turns, a taller window needs more.
		const long = conversation(400, 6000)
		expect(400 - turnsHeldBack(long.thread, long.turns, 800)).toBe(2)
		expect(400 - turnsHeldBack(thread, turns, 1600)).toBe(19)
	})

	it('draws from the turn before the message the reader was on', () => {
		const { thread, turns } = conversation(100)
		// Message 40 is the reply or the question of the twenty-first turn.
		expect(turnsHeldBack(thread, turns, 800, 'm40')).toBe(19)
		// A place nearer the end than two views changes nothing.
		expect(turnsHeldBack(thread, turns, 800, 'm199')).toBe(turnsHeldBack(thread, turns, 800))
	})

	it('draws the whole conversation when the place is not among its turns, or little is saved', () => {
		const { thread, turns } = conversation(100)
		expect(turnsHeldBack(thread, turns, 800, 'on-an-earlier-page')).toBe(0)
		const short = conversation(13)
		expect(turnsHeldBack(short.thread, short.turns, 800)).toBe(0)
		expect(turnsHeldBack(emptyThread(), [], 800)).toBe(0)
	})
})

describe('nextPiece', () => {
	it('grows while turns cost little, and never more than twofold', () => {
		expect(nextPiece(firstPiece, 0)).toBe(firstPiece * 2)
		expect(nextPiece(4, 5)).toBe(8)
	})

	it('shrinks to what holds the window no longer than a piece may, and still goes on', () => {
		expect(nextPiece(8, 80)).toBe(4)
		expect(nextPiece(3, 41)).toBe(2)
		expect(nextPiece(1, 4000)).toBe(1)
	})
})

describe('what looks for a turn that is still to be drawn', () => {
	/** Only what the list of waiting conversations asks of an element. */
	const element = (...inside: object[]) =>
		({ contains: (other: object) => inside.includes(other) }) as unknown as Element

	it('has every turn of its own conversation drawn, and of no other', () => {
		const [here, elsewhere] = [element(), element()]
		const view = element(here)
		const drawn: string[] = []
		const over = holdsTurnsBack(here, () => drawn.push('here'))
		const overElsewhere = holdsTurnsBack(elsewhere, () => drawn.push('elsewhere'))
		expect(turnsAreHeldBack(view)).toBe(true)
		drawEveryTurn(view)
		drawEveryTurn(null)
		expect(drawn).toEqual(['here'])
		over()
		expect(turnsAreHeldBack(view)).toBe(false)
		drawEveryTurn(view)
		expect(drawn).toEqual(['here'])
		overElsewhere()
	})
})
