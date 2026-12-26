/**
 * Finding words in code: the text is matched as it is written, letter case aside, so that what is
 * found is exactly what a replacement would take out.
 */

/** More matches than this are not counted; the count says there are more. */
export const MATCH_LIMIT = 10_000

/** `text` in lower case, with every character where it was. */
function lowered(text: string): string {
	const all = text.toLowerCase()
	if (all.length === text.length) return all
	return Array.from(text, (char) => {
		const low = char.toLowerCase()
		return low.length === char.length ? low : char
	}).join('')
}

/** Where `query` stands in `text`, as [start, end) places, left to right and not overlapping. */
export function findInCode(text: string, query: string, limit = MATCH_LIMIT): [number, number][] {
	const needle = lowered(query)
	if (!needle) return []
	const hay = lowered(text)
	const matches: [number, number][] = []
	for (
		let at = hay.indexOf(needle);
		at >= 0 && matches.length < limit;
		at = hay.indexOf(needle, at + needle.length)
	)
		matches.push([at, at + needle.length])
	return matches
}

export type DiffSide = 'deletions' | 'additions'

/**
 * The elements a code viewer draws lines in are inside their own shadow trees: every one of
 * them that stands under `container`, itself included.
 */
export function codeRoots(container: HTMLElement): ShadowRoot[] {
	const hosts = [
		...(container.shadowRoot ? [container] : []),
		...container.querySelectorAll<HTMLElement>('diffs-container'),
	]
	return hosts.flatMap((host) => (host.shadowRoot ? [host.shadowRoot] : []))
}

/**
 * The drawn rows of a file or of one diff, found by line. In a diff a line is named with its
 * side; a line no side changed stands among the additions.
 */
export function drawnLines(
	container: HTMLElement,
): (line: number, side?: DiffSide) => HTMLElement | undefined {
	const additions = new Map<number, HTMLElement>()
	const deletions = new Map<number, HTMLElement>()
	/** Unchanged rows of the old column, used only where no other column draws the line. */
	const beside = new Map<number, HTMLElement>()
	for (const root of codeRoots(container)) {
		for (const row of root.querySelectorAll<HTMLElement>('[data-line]')) {
			const line = Number(row.dataset.line)
			const old = Boolean(row.closest('[data-deletions]'))
			if (row.dataset.lineType === 'change-deletion') deletions.set(line, row)
			else if (old) beside.set(line, row)
			else if (!additions.has(line)) additions.set(line, row)
		}
	}
	return (line, side) =>
		side === 'deletions' ? deletions.get(line) : (additions.get(line) ?? beside.get(line))
}

/**
 * A line or paragraph taller than its pane can stand in view while the words of the match do not:
 * the page that scrolls is then moved to the words themselves.
 */
export function centerRange(range: Range): void {
	for (let at: Node | null = range.startContainer; at; ) {
		if (at instanceof HTMLElement && at.scrollHeight > at.clientHeight + 1) {
			const overflow = getComputedStyle(at).overflowY
			if (overflow === 'auto' || overflow === 'scroll') {
				const box = range.getBoundingClientRect()
				const view = at.getBoundingClientRect()
				if (box.top < view.top || box.bottom > view.bottom)
					at.scrollTop += box.top - view.top - view.height / 2
				return
			}
		}
		at = at instanceof ShadowRoot ? at.host : at.parentNode
	}
}

/** Brings a range into view, down the page and, for a long line that does not wrap, across it. */
export function showRange(row: HTMLElement, range: Range | undefined): void {
	row.scrollIntoView({ block: 'center', inline: 'nearest' })
	if (!range) return
	centerRange(range)
	const scroller = row.closest<HTMLElement>('[data-code]')
	if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return
	const box = range.getBoundingClientRect()
	const view = scroller.getBoundingClientRect()
	if (box.left < view.left || box.right > view.right)
		scroller.scrollLeft += box.left - view.left - view.width / 2
}

/** Brings a range inside one long block of text into view: the block itself is too tall to aim at. */
export function showInLongText(page: HTMLElement, block: HTMLElement, range: Range): void {
	const box = range.getBoundingClientRect()
	const view = page.getBoundingClientRect()
	page.scrollTop += box.top - view.top - view.height / 2
	const across = range.getBoundingClientRect()
	const own = block.getBoundingClientRect()
	if (across.left < own.left || across.right > own.right)
		block.scrollLeft += across.left - own.left - own.width / 2
}

/** The range of [start, end) within the words an element shows, across the spans that colour it. */
export function textRange(element: Node, start: number, end: number): Range | undefined {
	const walker = element.ownerDocument?.createTreeWalker(element, NodeFilter.SHOW_TEXT)
	if (!walker) return undefined
	let before = 0
	let from: [Node, number] | undefined
	for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
		const after = before + node.data.length
		if (!from && start < after) from = [node, start - before]
		if (from && end <= after) {
			const range = element.ownerDocument?.createRange()
			range?.setStart(from[0], from[1])
			range?.setEnd(node, end - before)
			return range
		}
		before = after
	}
	return undefined
}
