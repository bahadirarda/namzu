/** Every readable or pressable thing on the first screen, in the pane's pixels. */
import type { IdeaSizes, Span, Word } from './measure.js'
import type { Scene } from './pen.js'

/** How far an `ink` scene keeps from each, beyond its own rectangle. A `glass` scene takes none. */
const CLEAR = { title: 8, heading: 14, row: 4, ideas: 8, note: 8 }

interface Rect {
	x: number
	y: number
	w: number
	h: number
}

const grow = (r: Rect, by: number): Rect => ({
	x: r.x - by,
	y: r.y - by,
	w: r.w + by * 2,
	h: r.h + by * 2,
})

function union(first: Rect, ...rest: Rect[]): Rect {
	let { x, y } = first
	let right = first.x + first.w
	let lower = first.y + first.h
	for (const r of rest) {
		x = Math.min(x, r.x)
		y = Math.min(y, r.y)
		right = Math.max(right, r.x + r.w)
		lower = Math.max(lower, r.y + r.h)
	}
	return { x, y, w: right - x, h: lower - y }
}

function ideaSizes(ideas: Element): IdeaSizes | undefined {
	const sizes = Array.from(ideas.children, (child) => child.getBoundingClientRect())
	if (!sizes[0]) return undefined
	const style = getComputedStyle(ideas)
	return {
		widths: sizes.map((size) => size.width),
		height: sizes[0].height,
		columnGap: Number.parseFloat(style.columnGap) || 0,
		rowGap: Number.parseFloat(style.rowGap) || 0,
	}
}

/** The panes of the workspace standing in one row with this one, left to right. */
function rowOf(pane: HTMLElement): HTMLElement[] {
	const own = pane.parentElement
	if (!own?.classList?.contains('workspace-canvas-pane') || !own.parentElement) return []
	const row = (Array.from(own.parentElement.children) as HTMLElement[])
		.filter(
			(cell) =>
				cell.classList.contains('workspace-canvas-pane') &&
				Math.abs(cell.offsetTop - own.offsetTop) <= 1 &&
				Math.abs(cell.offsetHeight - own.offsetHeight) <= 1,
		)
		.sort((a, b) => a.offsetLeft - b.offsetLeft)
	// Only what touches: a divider is all that may stand between two.
	const touches = (a: HTMLElement, b: HTMLElement) =>
		b.offsetLeft - a.offsetLeft - a.offsetWidth <= 16
	let from = row.indexOf(own)
	let to = from
	while (from > 0 && touches(row[from - 1], row[from])) from--
	while (to < row.length - 1 && touches(row[to], row[to + 1])) to++
	return to > from ? row.slice(from, to + 1) : []
}

/** Where this pane stands among the first screens beside it; nothing when it stands alone. */
export function readSpan(pane: HTMLElement): Span | undefined {
	const row = rowOf(pane)
	const last = row.at(-1)
	const own = pane.parentElement
	if (!last || !own) return undefined
	return {
		width: last.offsetLeft + last.offsetWidth - row[0].offsetLeft,
		origin: own.offsetLeft - row[0].offsetLeft,
	}
}

export function readWords(pane: HTMLElement, host: HTMLElement, look: Scene['look']): Word[] {
	const base = host.getBoundingClientRect()
	const local = (r: DOMRect): Rect => ({
		x: r.left - base.left,
		y: r.top - base.top,
		w: r.width,
		h: r.height,
	})
	const at = (node: Element) => local(node.getBoundingClientRect())
	const ink = look === 'ink'
	const words: Word[] = []
	for (const node of pane.querySelectorAll(':scope > .topbar, :scope > .connection-error'))
		words.push({ kind: 'title', ...at(node) })
	if (ink) {
		// The bar itself is transparent: what is read in it is its controls and names.
		for (const node of pane.querySelectorAll(':scope > .topbar :is(button, a, span, h2, output)')) {
			const rect = at(node)
			if (rect.w > 0 && rect.y < 36) words.push({ kind: 'title', ...grow(rect, CLEAR.title) })
		}
	}
	const heading = pane.querySelector('[data-composer-heading]')
	if (heading) {
		let rect = at(heading)
		// A crowded pane keeps the heading only as the box's description, one pixel large.
		if (rect.w > 1 && rect.h > 1) {
			// An `ink` scene comes up to the letters themselves, not to the column they are set in.
			if (ink) {
				const range = document.createRange()
				range.selectNodeContents(heading)
				rect = grow(local(range.getBoundingClientRect()), CLEAR.heading)
			}
			words.push({ kind: 'heading', ...rect })
		}
	}
	const stack = pane.querySelector('[data-chat-composer-stack]')
	if (stack) {
		const rect = at(stack)
		const box = stack.querySelector('[data-slot="composer-shell"]')
		const under = box ? at(box) : undefined
		const row = ink ? stack.querySelector('[data-composer-row]') : null
		words.push({
			kind: 'dock',
			...(row ? union(rect, grow(at(row), CLEAR.row)) : rect),
			...(under ? { row: rect.y + rect.h - (under.y + under.h) } : {}),
		})
	}
	const ideas = pane.querySelector('.home-ideas')
	if (ideas) {
		let rect = at(ideas)
		if (rect.h > 0) {
			const sizes = ideaSizes(ideas)
			const each = ink ? Array.from(ideas.children, at) : []
			if (each[0]) rect = grow(union(each[0], ...each.slice(1)), CLEAR.ideas)
			const beside = rowOf(pane)
				.filter((cell) => cell !== pane.parentElement)
				.flatMap((cell) => {
					const other = cell.querySelector('.home-ideas')
					return (other && ideaSizes(other)) || []
				})
			words.push({
				kind: 'ideas',
				...rect,
				...(sizes ? { ideas: sizes } : {}),
				...(beside.length ? { beside } : {}),
			})
		}
	}
	const note = pane.querySelector('.home-below .provider-auto-note')
	if (note) {
		const rect = at(note)
		if (rect.h > 0) words.push({ kind: 'note', ...(ink ? grow(rect, CLEAR.note) : rect) })
	}
	return words
}
