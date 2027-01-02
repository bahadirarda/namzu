import { describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { transcriptTurns } from './transcript-layout.js'
import {
	drawEveryTurn,
	firstPiece,
	holdsTurnsBack,
	nextPiece,
	pauseTurns,
	turnsAreHeldBack,
	turnsHeldBack,
} from './transcript-tail.js'

const update = (update: Extract<DesktopEvent, { kind: 'update' }>['update']): DesktopEvent => ({
	kind: 'update',
	projectId: 'p',
	sessionId: 's',
	update,
})

/** A made-up conversation of `count` finished turns, each reply `words`, or that many characters. */
function conversation(count: number, words: number | string = 400) {
	let thread: ThreadState = emptyThread()
	for (let turn = 1; turn <= count; turn++) {
		thread = applyEvent(thread, {
			kind: 'prompt',
			sessionId: 's',
			prompt: `question ${turn}`,
		})
		thread = applyEvent(thread, {
			kind: 'state',
			sessionId: 's',
			running: true,
			queued: [],
		})
		const reply = typeof words === 'string' ? words : 'a'.repeat(words)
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

	it('counts the lines a reply is drawn in, and not those it is only written in', () => {
		const drawn = (reply: string) => {
			const { thread, turns } = conversation(400, reply)
			return 400 - turnsHeldBack(thread, turns, 800)
		}
		// 80px and the question's line leave ten items of 18px: 278px a turn.
		expect(drawn('- item\n'.repeat(10))).toBe(6)
		// One paragraph, however it was broken up: 116px a turn.
		expect(drawn('word\n'.repeat(10))).toBe(14)
		// The line under a table's head is not drawn; code counts up to ten lines.
		expect(drawn(`| a | b |\n| --- | --- |\n${'| 1 | 2 |\n'.repeat(9)}`)).toBe(6)
		expect(drawn(`\`\`\`\n${'x\n'.repeat(200)}\`\`\``)).toBe(6)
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

describe('pauseTurns', () => {
	it('lets the earlier turns inside a pane wait, until its opening is over', () => {
		const here = {} as Element
		const elsewhere = {} as Element
		const pane = { contains: (node: unknown) => node === here } as Element
		const told: string[] = []
		const holder = (name: string) => () => {
			told.push(`${name} waits`)
			return () => void told.push(`${name} goes on`)
		}
		const releases = [
			holdsTurnsBack(here, () => {}, holder('here')),
			holdsTurnsBack(elsewhere, () => {}, holder('elsewhere')),
		]
		const resume = pauseTurns(pane)
		expect(told).toEqual(['here waits'])
		resume()
		expect(told).toEqual(['here waits', 'here goes on'])
		for (const release of releases) release()
		pauseTurns(pane)()
		expect(told).toHaveLength(2)
	})
})
