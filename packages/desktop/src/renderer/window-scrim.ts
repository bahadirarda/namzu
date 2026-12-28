/**
 * Keeps the window's own buttons dimmed with the page. A dialog or the picture viewer dims the page with
 * a scrim, but on Windows and Linux the buttons are drawn by the system above the page, so main has to
 * dim them: the renderer reports how strongly the page is dimmed (0 when it is not), and reports again
 * only when that changes.
 *
 * The count is of the scrims in the document, so a dialog opened over another is counted twice and the
 * buttons come back only when the last one is gone.
 */

/** Every class a scrim is drawn with. */
export const SCRIM_SELECTOR = [
	'.dialog-scrim',
	'.settings-dialog-scrim',
	'.command-palette-backdrop',
	'.update-dialog-backdrop',
	'.pal-customize-backdrop',
	'.pal-communication-backdrop',
	'.image-lightbox-backdrop',
].join(', ')

const FALLBACK_STRENGTH = 0.5

/** The opacity of a computed colour: `rgba(0, 0, 0, 0.4)`, `color(srgb 0 0 0 / 0.4)`; 1 when it has none. */
export function colorAlpha(color: string): number {
	const slash = color.match(/\/\s*([\d.]+)(%?)\s*\)/)
	if (slash) return Number(slash[1]) / (slash[2] ? 100 : 1)
	const parts = color
		.match(/^rgba?\(([^)]*)\)$/)?.[1]
		?.split(/[,\s]+/)
		.filter(Boolean)
	if (parts && parts.length === 4) return Number(parts[3])
	return 1
}

/** Combined strength of black scrims laid one over another: each leaves `1 - alpha` of what is below. */
export function combinedStrength(alphas: readonly number[]): number {
	const left = alphas.reduce((rest, alpha) => rest * (1 - Math.min(1, Math.max(0, alpha))), 1)
	return Math.round((1 - left) * 1000) / 1000
}

export type ScrimReporter = (strength: number) => void

/** Counts the scrims under `root`, and calls `report` when the combined strength changes. Returns a stop. */
export function watchScrims(
	root: Document,
	report: ScrimReporter,
	view: Pick<Window, 'getComputedStyle'> = window,
): () => void {
	let last = 0
	const scrims = new Set<Element>(root.querySelectorAll(SCRIM_SELECTOR))
	const measure = (records: Pick<MutationRecord, 'addedNodes'>[]) => {
		// Only what arrived is looked through: a running reply adds to the page all the time.
		for (const { addedNodes } of records)
			for (const node of addedNodes) {
				if (node.nodeType !== 1) continue
				const element = node as Element
				if (element.matches(SCRIM_SELECTOR)) scrims.add(element)
				if (element.firstElementChild)
					for (const inside of element.querySelectorAll(SCRIM_SELECTOR)) scrims.add(inside)
			}
		for (const scrim of scrims) if (!scrim.isConnected) scrims.delete(scrim)
		const strength = combinedStrength(
			Array.from(scrims, (element) => {
				const alpha = colorAlpha(view.getComputedStyle(element).backgroundColor)
				return alpha > 0 && alpha < 1 ? alpha : alpha === 1 ? 1 : FALLBACK_STRENGTH
			}),
		)
		if (strength === last) return
		last = strength
		report(strength)
	}
	const observer = new MutationObserver(measure)
	observer.observe(root.body, { childList: true, subtree: true })
	return () => observer.disconnect()
}
