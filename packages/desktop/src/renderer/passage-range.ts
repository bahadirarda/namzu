/**
 * Where a quoted passage stands in the replies on screen. The passage is what a selection gave,
 * so it is matched without regard to spaces and line breaks, which the page holds differently.
 */
import { QUOTE_SHORTENED } from './line-reference.js'

/** Which message a passage was selected in, and which of its appearances there. */
export interface PassagePlace {
	messageId: string
	/** Which piece of the reply's words, where work stands between them. */
	part?: string
	ordinal: number
}

const DRAWN = '[data-math-source], [data-diagram-words]'
// What a selection's words hold: not the name a code box shows over its code, which cannot be
// selected, but the heading over the footnotes, which only a screen reader sees and can be.
const SKIPPED =
	'.sr-only:not([id$="footnote-label"]), .chat-markdown-codeblock-language, [aria-hidden="true"], button, style, script'

interface Unit {
	node: Node
	offset: number
}

/** The letters of a reply without its spaces, and the place in the page of each. */
function letters(body: Element): { text: string; units: Unit[] } {
	let text = ''
	const units: Unit[] = []
	const add = (words: string, unit: (index: number) => Unit) => {
		for (let index = 0; index < words.length; index++) {
			if (/\s/.test(words[index] as string)) continue
			text += words[index]
			units.push(unit(index))
		}
	}
	const walk = (node: Node) => {
		if (node.nodeType === Node.TEXT_NODE) {
			add((node as Text).data, (offset) => ({ node, offset }))
			return
		}
		if (!(node instanceof Element) || node.matches(SKIPPED)) return
		// A formula or a diagram was selected as its source, and is marked whole.
		if (node !== body && node.matches(DRAWN)) {
			const words =
				node.getAttribute('data-math-source') ?? node.getAttribute('data-diagram-words') ?? ''
			add(words, () => ({ node, offset: -1 }))
			return
		}
		for (const child of node.childNodes) walk(child)
	}
	walk(body)
	return { text, units }
}

const unshortened = (passage: string) =>
	passage.endsWith(QUOTE_SHORTENED) ? passage.slice(0, -QUOTE_SHORTENED.length) : passage

/**
 * The passage as the page may hold it: as it was written, then without the marks of a list, which
 * the page draws and does not write. Code that begins its lines with them is found the first way.
 */
const needles = (passage: string): string[] => {
	const words = unshortened(passage)
	const written = words.replace(/\s+/g, '')
	const listed = words.replace(/^\s*(?:[-*•]|\d+\.)\s+/gm, '').replace(/\s+/g, '')
	return [...new Set([written, listed])].filter(Boolean)
}

function starts(text: string, needle: string): number[] {
	const at: number[] = []
	for (let index = text.indexOf(needle); index >= 0; index = text.indexOf(needle, index + 1))
		at.push(index)
	return at
}

function rangeOf(units: readonly Unit[], from: number, length: number): Range | undefined {
	const first = units[from]
	const last = units[from + length - 1]
	if (!first || !last) return undefined
	const range = document.createRange()
	if (first.offset < 0) range.setStartBefore(first.node)
	else range.setStart(first.node, first.offset)
	if (last.offset < 0) range.setEndAfter(last.node)
	else range.setEnd(last.node, last.offset + 1)
	return range
}

/** The replies of the conversation drawn under `root`. */
const replies = (root: Element) => [...root.querySelectorAll('.message-body')]
const messageOf = (body: Element) =>
	body.closest<HTMLElement>('[data-message-id]')?.dataset.messageId
const partOf = (body: Element) => body.closest<HTMLElement>('[data-text-part]')?.dataset.textPart

export function passageRange(
	root: Element,
	passage: string,
	place?: PassagePlace,
	/** Which of the passages with these words, for one whose place this window does not know. */
	nth = 0,
): Range | undefined {
	const bodies = replies(root)
	for (const needle of needles(passage)) {
		// The message it was selected in first; after a restart, the replies in their order.
		if (place) {
			const own = bodies.find(
				(body) => messageOf(body) === place.messageId && partOf(body) === place.part,
			)
			if (own) {
				const { text, units } = letters(own)
				const found = starts(text, needle)
				const at = found[place.ordinal] ?? found[0]
				if (at !== undefined) return rangeOf(units, at, needle.length)
			}
		}
		let left = nth
		let last: Range | undefined
		for (const body of bodies) {
			const { text, units } = letters(body)
			for (const at of starts(text, needle)) {
				last = rangeOf(units, at, needle.length)
				if (left-- <= 0) return last
			}
		}
		if (last) return last
	}
	return undefined
}

/** Where a selection that starts at `range` stands, to find the same words again. */
export function passagePlace(range: Range, passage: string): PassagePlace | undefined {
	const start =
		range.startContainer instanceof Element
			? range.startContainer
			: range.startContainer.parentElement
	const body = start?.closest('.message-body')
	const messageId = body && messageOf(body)
	if (!body || !messageId) return undefined
	const { text, units } = letters(body)
	const part = partOf(body)
	const at = { messageId, ...(part === undefined ? {} : { part }) }
	const needle = needles(passage).find((words) => text.includes(words))
	if (!needle) return { ...at, ordinal: 0 }
	// How many of its appearances stand wholly before the selection.
	const ordinal = starts(text, needle).filter((at) => {
		const held = rangeOf(units, at, needle.length)
		// `START_TO_END` compares where this appearance ends with where the selection starts.
		return held !== undefined && held.compareBoundaryPoints(Range.START_TO_END, range) <= 0
	}).length
	return { ...at, ordinal }
}
