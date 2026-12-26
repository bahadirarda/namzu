/**
 * How much of a reply that is still being written is on screen, as a pure function of the text that
 * has arrived and the time. The model delivers in bursts of any size; the reader gets even runs of
 * about `paceRun` characters that end at a word, faster the further behind the screen is, and never
 * a piece of markdown that would be read as its raw marks and then reshape itself.
 *
 * Nothing here touches the DOM or a timer: `throttled-text.ts` owns those and asks what to do.
 */
import { bracketSpan, dollarSpan } from './markdown-math-rules.js'

/** Characters revealed by one step of the slowest pace. */
export const paceRun = 22
/** How long a new run takes to reach full strength; `--transcript-run-fade` is the same number. */
export const runFadeMs = 400
/** A reply whose first text is longer than this is shown at once. */
export const firstTextAtOnce = 400
/** The most the screen ever holds back of a construct that is not finished. */
const holdBackLimit = 600
/** A backlog past this is taken in bigger runs, so a fast stream never falls ever further behind. */
const backlogLimit = 484
/** How far back a cut looks for the start of a word. */
const wordReach = 24

/** A stretch of the text and when it came on screen, for the fade. */
export interface Run {
	from: number
	to: number
	at: number
}

export interface Pace {
	/** The text that has arrived. */
	text: string
	/** No more text can come, so nothing is held back. */
	done: boolean
	/** How much of `text` is on screen. */
	cursor: number
	/** How much of `text` may be on screen now. */
	ceiling: number
	/** The runs still fading in. */
	runs: readonly Run[]
	/** When the last step was taken. */
	stepped: number
	/** When text last arrived, and the smoothed time between arrivals. */
	delivered: number
	interval: number
}

interface Fence {
	from: number
	to: number
}

/** The fenced code of `text`: from the line after the opening to the start of the closing one. */
function fencesOf(text: string): Fence[] {
	const fences: Fence[] = []
	if (!text.includes('```') && !text.includes('~~~')) return fences
	let open: { mark: string; from: number } | undefined
	// A block may open on the line of a list's marker; no closing line has one.
	const lines = /^[ \t>]*((?:[-*+]|\d{1,9}[.)])[ \t]+)?(`{3,}|~{3,})([^\n]*)(\n?)/gm
	for (const match of text.matchAll(lines)) {
		const mark = match[2] ?? ''
		const rest = match[3] ?? ''
		if (!open) {
			if (match[4] && !(mark[0] === '`' && rest.includes('`')))
				open = { mark, from: match.index + match[0].length }
		} else if (
			!match[1] &&
			mark[0] === open.mark[0] &&
			mark.length >= open.mark.length &&
			!rest.trim()
		) {
			fences.push({ from: open.from, to: match.index })
			open = undefined
		}
	}
	if (open) fences.push({ from: open.from, to: Number.POSITIVE_INFINITY })
	return fences
}

const tableLine = /^[ \t>]*\|/
/** Nothing but the marks that open a line: a heading's hashes, a quote's bar, a list's marker. */
const bareMark = /^[ \t>]*(?:#+|(?:[-*+]|\d{1,9}[.)]?)(?:[ \t]+\[[ xX]?\]?)?)?[ \t]*$/
/** A line of rule characters still being typed would turn the line above it into a heading. */
const bareRule = /^[ \t>]*(?:[-=_*][ \t]*)+$/
/** Scripts written without spaces are cut between any two characters. */
const unspaced = /[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/

/** The start of the word `at` falls in, when it is near; `at` itself otherwise. */
function wordStart(text: string, at: number): number {
	const next = text.charAt(at)
	if (at >= text.length) {
		// The end of what arrived is a whole sentence: there is no more of this word to wait for.
		if (/[^\s\d.]{2}[.?!\u2026]+["')\u2019\u201d]*$/.test(text.slice(-8))) return at
	} else if (/\s/.test(next)) return at
	for (let index = at; index > Math.max(0, at - wordReach); index--) {
		const before = text.charAt(index - 1)
		if (/\s/.test(before) || unspaced.test(before)) return index
	}
	return at
}

/** The stretches of one line that are one construct, and where one begins that is not finished. */
function constructs(line: string): { spans: [number, number][]; open: number } {
	const spans: [number, number][] = []
	let open = line.length
	const unfinished = (at: number) => {
		open = Math.min(open, at)
	}
	/** Emphasis waiting for its other half, by its marks. */
	const waiting = new Map<string, number>()
	let index = 0
	while (index < line.length) {
		const char = line.charAt(index)
		// The marks inside a formula are not emphasis waiting for its other half.
		if (char === '$' || (char === '\\' && line.charAt(index + 1) === '(')) {
			const formula = char === '$' ? dollarSpan(line, index) : bracketSpan(line, index, false)
			if (formula) {
				spans.push([index, formula.end])
				index = formula.end
				continue
			}
		}
		if (char === '\\') {
			if (index + 1 >= line.length) unfinished(index)
			index += 2
			continue
		}
		if (char === '`') {
			const marks = /^`+/.exec(line.slice(index))?.[0] ?? '`'
			const close = new RegExp(`(?<!\`)${marks}(?!\`)`).exec(line.slice(index + marks.length))
			if (!close) {
				unfinished(index)
				break
			}
			const end = index + marks.length + close.index + marks.length
			spans.push([index, end])
			index = end
			continue
		}
		if (char === '[' || (char === '!' && line.charAt(index + 1) === '[')) {
			const rest = line.slice(index)
			const link =
				/^!?\[(?:[^[\]]|\[[^\]]*\])*\](?:\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\))/.exec(rest)
			if (link) {
				spans.push([index, index + link[0].length])
				index += link[0].length
				continue
			}
			// Only a bracket that can still become a link is waited for.
			if (/^!?\[[^\]]*(?:\](?:\([^)]*)?)?$/.test(rest)) {
				unfinished(index)
				break
			}
			index += char === '!' ? 2 : 1
			continue
		}
		const address =
			char === '<' || char === 'h'
				? /^(?:<(?=[A-Za-z/!])[^<>]*>?|https?:\/\/\S*)/.exec(line.slice(index))
				: null
		if (address) {
			const end = index + address[0].length
			if (end === line.length && !address[0].endsWith('>')) unfinished(index)
			else spans.push([index, end])
			index = end
			continue
		}
		if (char === '*' || char === '_' || char === '~') {
			let end = index
			while (line.charAt(end) === char) end++
			const marks = line.slice(index, end)
			const before = line.charAt(index - 1)
			const after = line.charAt(end)
			const opens = after !== '' && !/\s/.test(after)
			const closes = before !== '' && !/\s/.test(before)
			// Marks at the very end of what arrived may be half of a pair still to come.
			if (end === line.length && !closes) unfinished(index)
			// An underscore inside a word is a letter of it.
			// One before a brace is a subscript of a formula still arriving.
			const inWord = char === '_' && (after === '{' || (/\w/.test(before) && /\w/.test(after)))
			const from = waiting.get(marks)
			if (!inWord && closes && from !== undefined) {
				spans.push([from, end])
				waiting.delete(marks)
			} else if (!inWord && opens && (char !== '~' || marks.length > 1)) waiting.set(marks, index)
			index = end
			continue
		}
		index++
	}
	for (const at of waiting.values()) unfinished(at)
	return { spans, open }
}

/** A cut between the two halves of one character would show half of it. */
export function wholeCharacter(text: string, cut: number): number {
	return cut > 0 && (text.charCodeAt(cut) & 0xfc00) === 0xdc00 ? cut - 1 : cut
}

/** The furthest place at or before `at` where the text may be cut without showing a raw mark. */
function boundary(text: string, at: number, fences: readonly Fence[]): number {
	const lineStart = text.lastIndexOf('\n', at - 1) + 1
	const newline = text.indexOf('\n', lineStart)
	/** More of this line may still arrive. */
	const growing = newline === -1
	const line = text.slice(lineStart, growing ? text.length : newline)
	// Code comes a whole line at a time: the block grows by lines, and a closing fence half written is
	// never drawn as one of them.
	if (fences.some((fence) => lineStart >= fence.from && lineStart < fence.to)) return lineStart
	// A fence is one thing with its line: nothing of it shows before the line has ended.
	if (/^[ \t>]*(?:`{3}|~{3})/.test(line) || (growing && /^[ \t>]*(?:`{1,2}|~{1,2})$/.test(line)))
		return !growing && at >= newline ? at : lineStart
	const previousStart = lineStart > 0 ? text.lastIndexOf('\n', lineStart - 2) + 1 : 0
	const previous = lineStart > 0 ? text.slice(previousStart, lineStart - 1) : ''
	// A table is raw pipes until the line under its heading row is whole.
	if (tableLine.test(line) && !tableLine.test(previous)) return lineStart
	if (tableLine.test(previous) && /^[ \t>]*[|:\- \t]*$/.test(line)) {
		const beforeStart = previousStart > 0 ? text.lastIndexOf('\n', previousStart - 2) + 1 : 0
		const headed =
			previousStart === 0 || !tableLine.test(text.slice(beforeStart, previousStart - 1))
		if (headed && (growing || at < newline)) return previousStart
	}
	if (growing && bareRule.test(line)) return lineStart
	let cut = wordStart(text, at)
	const { spans, open } = constructs(line)
	const place = cut - lineStart
	for (const [from, to] of spans)
		if (from < place && place < to) cut = lineStart + (to <= at - lineStart ? to : from)
	// A mark whose line has ended without its other half is only a character.
	if (growing && open < line.length) cut = Math.min(cut, lineStart + open)
	if (bareMark.test(text.slice(lineStart, cut))) return lineStart
	return wholeCharacter(text, cut)
}

/** How much of `text` may be on screen while more of it can still arrive. */
export function shownLimit(text: string): number {
	const limit = text.length - holdBackLimit
	return Math.max(boundary(text, text.length, fencesOf(text)), wholeCharacter(text, limit))
}

/** Where a step of about `length` characters from `cursor` ends. */
export function stepEnd(
	text: string,
	cursor: number,
	ceiling: number,
	length: number = paceRun,
): number {
	const fences = fencesOf(text)
	for (let at = cursor; at < ceiling; ) {
		at = Math.min(at + Math.max(1, length) + 1, ceiling)
		const end = at < ceiling ? boundary(text, at, fences) : at
		if (end > cursor) return Math.min(end, ceiling)
	}
	return ceiling
}

/**
 * The time and the size of the next step: `backlog` characters wait, `cursor` are on screen, the
 * last step was `elapsed` ago and text arrives every `interval`. A reply starts quickly: in its
 * first 120 characters the longest wait grows from 25 to 150 ms. Short waits are gathered into
 * one of up to 100 ms that takes as much at once, so the reply is redrawn less often at the same
 * speed. Off screen the steps are 250 ms apart.
 */
export function paceStep(input: {
	backlog: number
	cursor: number
	unseen: boolean
	elapsed: number
	interval: number
}): { wait: number; length: number } {
	const { backlog, cursor, unseen, elapsed, interval } = input
	const longest = cursor < 120 ? 25 + (125 * cursor) / 120 : 150
	const tick = Math.min(longest, Math.max(25, ((550 + (unseen ? 125 : 0)) * paceRun) / backlog))
	const wait = unseen ? 250 : tick > 25 ? Math.max(tick, Math.min(100, tick * 2, longest)) : tick
	const behind = Math.max(0, backlog - backlogLimit)
	const length =
		Math.round((paceRun * wait) / tick) +
		Math.ceil(behind * Math.min(1, Math.min(elapsed, wait * 2) / interval))
	return { wait, length }
}

/** The runs that are still fading at `now`. */
export function fadingRuns(runs: readonly Run[], now: number): readonly Run[] {
	const fading = runs.filter((run) => now - run.at < runFadeMs)
	return fading.length === runs.length ? runs : fading
}

function advance(pace: Pace, cursor: number, now: number): Pace {
	if (cursor <= pace.cursor) return pace
	return {
		...pace,
		cursor,
		stepped: now,
		runs: [...fadingRuns(pace.runs, now), { from: pace.cursor, to: cursor, at: now }],
	}
}

/**
 * The pace of a reply first drawn at `now`. One that was on screen before (`fresh` false: a
 * conversation opened again while it runs) starts with all that has arrived, so nothing is played
 * twice or taken away; a new one starts with its first step, or whole when it is already long.
 * What is shown whole is shown to its last character, finished or not.
 */
export function startPace(text: string, done: boolean, now: number, fresh: boolean): Pace {
	const whole = !fresh || text.length > firstTextAtOnce
	const ceiling = done || whole ? text.length : shownLimit(text)
	const pace: Pace = {
		text,
		done,
		cursor: fresh ? 0 : ceiling,
		ceiling,
		runs: [],
		stepped: now,
		delivered: now,
		interval: runFadeMs,
	}
	if (!fresh || ceiling === 0) return pace
	return advance(pace, whole ? ceiling : stepEnd(text, 0, ceiling), now)
}

/** More text arrived, or the text is now whole. */
export function deliverPace(pace: Pace, text: string, done: boolean, now: number): Pace {
	if (text === pace.text && done === pace.done) return pace
	const ceiling = done ? text.length : shownLimit(text)
	// A text that was rewritten under the cursor keeps the length already read.
	const cursor = text.startsWith(pace.text.slice(0, pace.cursor))
		? pace.cursor
		: Math.min(pace.cursor, ceiling)
	const arrived = text !== pace.text
	return {
		...pace,
		text,
		done,
		cursor,
		ceiling,
		delivered: arrived ? now : pace.delivered,
		interval: arrived
			? Math.min(runFadeMs, Math.max(75, now - pace.delivered, pace.interval * 0.8))
			: pace.interval,
	}
}

/**
 * Takes the next step if it is due. `wait` is how long until it is worth asking again, and is
 * absent once everything that may be shown is.
 */
export function tickPace(pace: Pace, now: number, unseen: boolean): { pace: Pace; wait?: number } {
	const backlog = pace.ceiling - pace.cursor
	if (backlog <= 0) return { pace }
	const elapsed = now - pace.stepped
	const step = paceStep({
		backlog,
		cursor: pace.cursor,
		unseen,
		elapsed,
		interval: pace.interval,
	})
	// Whole milliseconds: a timer set for a fraction of one would only find the step still not due.
	if (elapsed < step.wait) return { pace, wait: Math.ceil(step.wait - elapsed) }
	const next = advance(pace, stepEnd(pace.text, pace.cursor, pace.ceiling, step.length), now)
	return { pace: next, ...(next.cursor < next.ceiling ? { wait: 25 } : {}) }
}

/**
 * Everything at once: the reply ended, something followed it, or nobody is looking. With `fade`
 * the rest still comes in softly; without it nothing is left fading.
 */
export function flushPace(pace: Pace, text: string, now: number, fade: boolean): Pace {
	const whole = deliverPace(pace, text, true, now)
	if (!fade)
		return whole.cursor === text.length && !whole.runs.length
			? whole
			: { ...whole, cursor: text.length, runs: [] }
	return advance(whole, text.length, now)
}
