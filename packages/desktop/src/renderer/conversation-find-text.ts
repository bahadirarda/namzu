import { foldSearchText } from './text-fold.js'

/**
 * Finding words in the text a conversation shows. Case, accents and the Turkish dotted and
 * dotless i are ignored, and a run of white space reads as one space, as it does on screen.
 */

/** `text` folded for matching, with the place in `text` every folded unit came from. */
function folded(text: string): { out: string; from: number[]; size: number[] } {
	let out = ''
	const from: number[] = []
	const size: number[] = []
	for (let at = 0; at < text.length; ) {
		const code = text.codePointAt(at) as number
		const char = String.fromCodePoint(code)
		const space = /\s/.test(char)
		// Plain letters need no decomposing, and most of what is read is made of them.
		const piece = space
			? out.endsWith(' ')
				? ''
				: ' '
			: code < 128
				? char.toLowerCase()
				: foldSearchText(char)
		for (let index = 0; index < piece.length; index++) {
			from.push(at)
			size.push(char.length)
		}
		out += piece
		at += char.length
	}
	return { out, from, size }
}

/** Where `query` stands in `text`, as [start, end) places in `text`, left to right. */
export function findInText(text: string, query: string): [number, number][] {
	const needle = folded(query.trim()).out
	if (!needle) return []
	const hay = folded(text)
	const matches: [number, number][] = []
	for (
		let at = hay.out.indexOf(needle);
		at >= 0;
		at = hay.out.indexOf(needle, at + needle.length)
	) {
		const last = at + needle.length - 1
		matches.push([hay.from[at] as number, (hay.from[last] as number) + (hay.size[last] as number)])
	}
	return matches
}

/** Text of these is read as one line, so a word split by bold or a link is still one word. */
const BLOCKS =
	'p, li, pre, td, th, h1, h2, h3, h4, h5, h6, blockquote, summary, dt, dd, div, section, article, button:not(.document-file-link), output'
/** Controls, clocks and words only a screen reader hears are not the conversation. */
const SKIPPED =
	'.sr-only, .transcript-visually-hidden, .message-footer, .person-text-more, [aria-hidden="true"], textarea, input, select, script, style, button:not(.tool-trigger):not(.activity-trigger):not(.document-file-link), [data-find-skip]'

/** The last node that starts before `end`, by its place in the line. */
function holding(nodes: readonly { at: number }[], end: number): number {
	let index = nodes.length - 1
	while (index >= 0 && (nodes[index]?.at ?? 0) >= end) index--
	return index
}

/** Every place `query` stands in what `root` holds, folded parts included, in reading order. */
export function findRanges(root: HTMLElement, query: string): Range[] {
	if (!query.trim()) return []
	const rows = new Map<Element, boolean>()
	const spaced = (block: Element) => {
		let known = rows.get(block)
		if (known === undefined) {
			known = /flex|grid/.test(getComputedStyle(block).display)
			rows.set(block, known)
		}
		return known
	}
	const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
	const lines: { block: Element | null; text: string; nodes: { node: Text; at: number }[] }[] = []
	for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
		const parent = node.parentElement
		if (!parent || !node.data) continue
		const skipped = parent.closest(SKIPPED)
		if (skipped && root.contains(skipped)) continue
		const block = parent.closest(BLOCKS)
		let line = lines.at(-1)
		if (!line || line.block !== block) {
			line = { block, text: '', nodes: [] }
			lines.push(line)
		}
		const previous = line.nodes.at(-1)?.node.parentElement
		// Items of a row stand apart on screen with no space between them in the page.
		if (block && previous && previous !== parent && spaced(block) && !/\s$/.test(line.text))
			line.text += ' '
		line.nodes.push({ node, at: line.text.length })
		line.text += node.data
	}
	const ranges: Range[] = []
	for (const line of lines) {
		for (const [start, end] of findInText(line.text, query)) {
			const first = line.nodes[holding(line.nodes, start + 1)]
			const last = line.nodes[holding(line.nodes, end)]
			if (!first || !last) continue
			const range = root.ownerDocument.createRange()
			range.setStart(first.node, Math.min(start - first.at, first.node.length))
			range.setEnd(last.node, Math.min(end - last.at, last.node.length))
			ranges.push(range)
		}
	}
	return ranges
}

/** How long an opening fold takes before what is inside it can be scrolled to. */
export const UNFOLD_MS = 260

/**
 * Opens whatever stands folded around a match: the work blocks above it, outermost first, and a
 * long message of the person. True when something had to be opened and is still on its way.
 */
export function revealRange(root: HTMLElement, range: Range): boolean {
	const element = range.startContainer.parentElement
	if (!element) return false
	const closed: HTMLElement[] = []
	for (let at: HTMLElement | null = element; at && at !== root; at = at.parentElement)
		if (at.hidden && at.dataset.slot === 'collapsible-panel') closed.unshift(at)
	let opened = false
	// A closed disclosure around the match, such as a notebook's cell or its raw output.
	for (let at = element.closest('details'); at && root.contains(at); ) {
		if (!at.open) {
			at.open = true
			opened = true
		}
		at = at.parentElement?.closest('details') ?? null
	}
	for (const panel of closed) {
		const fold = panel.parentElement?.closest<HTMLElement>('[data-slot="collapsible"]')
		const trigger = fold
			? [...fold.querySelectorAll<HTMLElement>('[aria-expanded="false"]')].find(
					(item) => item.closest('[data-slot="collapsible"]') === fold,
				)
			: undefined
		if (!trigger) continue
		trigger.click()
		opened = true
	}
	const long = element.closest<HTMLElement>('.person-text[data-folded]')
	const more = long?.nextElementSibling
	if (more instanceof HTMLElement && more.classList.contains('person-text-more')) {
		more.click()
		opened = true
	}
	return opened
}

/** Two highlights for the whole window; each find bar gives its own matches to both. */
const owners = new Map<object, { all: Range[]; current?: Range }>()

export function paintMatches(owner: object, all: Range[] | null, current?: Range): void {
	if (typeof CSS === 'undefined' || !('highlights' in CSS)) return
	if (all) owners.set(owner, { all, ...(current ? { current } : {}) })
	else owners.delete(owner)
	const every = [...owners.values()]
	const set = (name: string, ranges: Range[]) => {
		if (!ranges.length) {
			CSS.highlights.delete(name)
			return
		}
		// One at a time: a very common word is more ranges than a call takes as arguments.
		const highlight = new Highlight()
		for (const range of ranges) highlight.add(range)
		CSS.highlights.set(name, highlight)
	}
	set(
		'namzu-find',
		every.flatMap((item) => item.all),
	)
	set(
		'namzu-find-current',
		every.flatMap((item) => (item.current ? [item.current] : [])),
	)
}
