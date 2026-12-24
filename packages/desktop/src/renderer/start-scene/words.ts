/** Every readable or pressable thing on the first screen, in the pane's pixels. */
import type { Word } from './measure.js'

export function readWords(pane: HTMLElement, host: HTMLElement): Word[] {
	const base = host.getBoundingClientRect()
	const at = (node: Element) => {
		const r = node.getBoundingClientRect()
		return {
			x: r.left - base.left,
			y: r.top - base.top,
			w: r.width,
			h: r.height,
		}
	}
	const words: Word[] = []
	for (const node of pane.querySelectorAll(':scope > .topbar, :scope > .connection-error'))
		words.push({ kind: 'title', ...at(node) })
	const heading = pane.querySelector('[data-composer-heading]')
	if (heading) {
		const rect = at(heading)
		// A crowded pane keeps the heading only as the box's description, one pixel large.
		if (rect.w > 1 && rect.h > 1) words.push({ kind: 'heading', ...rect })
	}
	const stack = pane.querySelector('[data-chat-composer-stack]')
	if (stack) {
		const rect = at(stack)
		const box = stack.querySelector('[data-slot="composer-shell"]')
		const under = box ? at(box) : undefined
		words.push({
			kind: 'dock',
			...rect,
			...(under ? { row: rect.y + rect.h - (under.y + under.h) } : {}),
		})
	}
	const ideas = pane.querySelector('.home-ideas')
	if (ideas) {
		const rect = at(ideas)
		if (rect.h > 0) {
			const sizes = Array.from(ideas.children, (child) => child.getBoundingClientRect())
			const style = getComputedStyle(ideas)
			words.push({
				kind: 'ideas',
				...rect,
				...(sizes[0]
					? {
							ideas: {
								widths: sizes.map((size) => size.width),
								height: sizes[0].height,
								columnGap: Number.parseFloat(style.columnGap) || 0,
								rowGap: Number.parseFloat(style.rowGap) || 0,
							},
						}
					: {}),
			})
		}
	}
	const note = pane.querySelector('.home-below .provider-auto-note')
	if (note) {
		const rect = at(note)
		if (rect.h > 0) words.push({ kind: 'note', ...rect })
	}
	return words
}
