import { describe, expect, it } from 'vitest'
import {
	type Pace,
	deliverPace,
	firstTextAtOnce,
	flushPace,
	paceRun,
	paceStep,
	runFadeMs,
	shownLimit,
	startPace,
	stepEnd,
	tickPace,
} from './reply-pace.js'

const shown = (pace: Pace) => pace.text.slice(0, pace.cursor)

/** Runs the pace on a clock of its own until it has nothing left to show. */
function play(pace: Pace, from: number, unseen = false) {
	const steps: { at: number; text: string }[] = []
	let now = from
	let state = pace
	for (let guard = 0; guard < 10_000; guard++) {
		const next = tickPace(state, now, unseen)
		if (next.pace !== state) steps.push({ at: now, text: shown(next.pace) })
		state = next.pace
		if (next.wait === undefined) return { state, steps }
		now += next.wait
	}
	throw new Error('the pace never finished')
}

describe('what may be on screen while more can arrive', () => {
	it.each([
		['Hello **wor', 'Hello '],
		['See [the notes](https://ex', 'See '],
		['text *', 'text '],
		['Use `npm te', 'Use '],
		['a\n- ', 'a\n'],
		['ok\n\n1. ', 'ok\n\n'],
		['## ', ''],
		['Title\n--', 'Title\n'],
		['a\n\n```ba', 'a\n\n'],
		['| a | b |\n', ''],
		['| a | b |\n| -', ''],
		['http://x', ''],
	])('holds back the unfinished part of %j', (text, visible) => {
		expect(text.slice(0, shownLimit(text))).toBe(visible)
	})

	it('shows a table once the line under its heading row is whole', () => {
		const table = '| a | b |\n| - | - |\n'
		expect(shownLimit(table)).toBe(table.length)
	})

	it('shows code inside a fence as it comes, marks and all', () => {
		const code = '```ts\nconst a = **b\n'
		expect(shownLimit(code)).toBe(code.length)
	})

	it('never holds back more than a screen of an unfinished construct', () => {
		const text = `a **${'word '.repeat(300)}`
		expect(text.length - shownLimit(text)).toBeLessThanOrEqual(600)
	})

	it('shows everything once the message is done', () => {
		const pace = startPace('Hello **wor', true, 0, true)
		expect(play(pace, 0).state.cursor).toBe('Hello **wor'.length)
	})
})

describe('the steps', () => {
	const text = 'The release notes compare the pending changesets with the deleted ones. '.repeat(4)

	it('each end at a word', () => {
		for (let cursor = 0; cursor < text.length; ) {
			const end = stepEnd(text, cursor, text.length)
			expect(end).toBeGreaterThan(cursor)
			expect(end === text.length || /\s/.test(text.charAt(end - 1) + text.charAt(end))).toBe(true)
			cursor = end
		}
	})

	it('start quickly and then wait at most 150 ms', () => {
		expect(paceStep({ backlog: 1, cursor: 0, unseen: false, elapsed: 0, interval: 400 }).wait).toBe(
			25,
		)
		expect(
			paceStep({ backlog: 1, cursor: 500, unseen: false, elapsed: 0, interval: 400 }).wait,
		).toBe(150)
	})

	it('take one longer step instead of several very short ones', () => {
		const fast = paceStep({ backlog: 400, cursor: 500, unseen: false, elapsed: 0, interval: 400 })
		expect(fast.wait).toBeGreaterThanOrEqual(50)
		expect(fast.length).toBeGreaterThan(paceRun)
	})

	it('catch up when the backlog grows long, and go slower off screen', () => {
		const near = paceStep({ backlog: 400, cursor: 500, unseen: false, elapsed: 100, interval: 100 })
		const far = paceStep({ backlog: 4000, cursor: 500, unseen: false, elapsed: 100, interval: 100 })
		expect(far.length).toBeGreaterThan(near.length + 1000)
		expect(
			paceStep({ backlog: 400, cursor: 500, unseen: true, elapsed: 0, interval: 400 }).wait,
		).toBe(250)
	})

	it('show the whole of what arrived, in several runs', () => {
		const { state, steps } = play(startPace(text, true, 0, true), 0)
		expect(steps.length).toBeGreaterThan(3)
		expect(state.cursor).toBe(text.length)
		// Every run still listed is one that is still fading.
		const last = steps.at(-1)?.at ?? 0
		expect(state.runs.every((run) => last - run.at < runFadeMs)).toBe(true)
	})
})

describe('a reply that arrives', () => {
	it('shows a long first text at once, its unfinished end too', () => {
		const long = `${'word '.repeat(80)}and an unfinish`
		expect(long.length).toBeGreaterThan(firstTextAtOnce)
		expect(startPace(long, false, 0, true).cursor).toBe(long.length)
	})

	it('takes nothing away from a running reply opened again', () => {
		for (const text of ['42', 'The answer is **not'])
			expect(shown(startPace(text, false, 0, false))).toBe(text)
	})

	it('never cuts a character in half', () => {
		const halved = (text: string, at: number) => (text.charCodeAt(at) & 0xfc00) === 0xdc00
		const code = `\`\`\`\n${'x'.repeat(30)}😀${'y'.repeat(30)}`
		for (let length = 1; length < 40; length++)
			for (let cursor = 0; cursor < code.length; ) {
				cursor = stepEnd(code, cursor, code.length, length)
				expect(halved(code, cursor)).toBe(false)
			}
		const held = `**${'a'.repeat(9)}😀${'b'.repeat(599)}`
		expect(halved(held, shownLimit(held))).toBe(false)
	})

	it('is not played again when it was on screen before', () => {
		const pace = startPace('One two three four five six. ', false, 0, false)
		expect(shown(pace)).toBe('One two three four five six. ')
		expect(pace.runs).toEqual([])
	})

	it('keeps what is read when more comes', () => {
		const first = startPace('One two three four five six seven eight', false, 0, true)
		const next = deliverPace(first, 'One two three four five six seven eight nine ten', false, 100)
		expect(next.cursor).toBe(first.cursor)
		expect(next.ceiling).toBeGreaterThan(first.ceiling)
		expect(deliverPace(next, next.text, false, 200)).toBe(next)
	})

	it('comes whole when the writing stops, softly or at once', () => {
		const text = 'One two three four five six seven eight nine ten eleven twelve'
		const pace = startPace(text, false, 0, true)
		const soft = flushPace(pace, text, 50, true)
		expect(soft.cursor).toBe(text.length)
		expect(soft.runs.length).toBe(2)
		const plain = flushPace(pace, text, 50, false)
		expect(plain.cursor).toBe(text.length)
		expect(plain.runs).toEqual([])
		expect(flushPace(plain, text, 60, false)).toBe(plain)
	})
})
