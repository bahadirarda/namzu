/**
 * Tells a one-line label that its words do not fit, so the style sheet can fade its end. One
 * observer serves every label: a long conversation has many work lines.
 */

let observer: ResizeObserver | undefined

function measure(label: Element): void {
	// A half pixel of rounding is not a cut word.
	label.toggleAttribute('data-cut', label.scrollWidth > label.clientWidth + 1)
}

/** Watches a label and the words in it; the returned function stops watching. */
export function watchCutLabel(label: HTMLElement): () => void {
	if (typeof ResizeObserver === 'undefined') return () => {}
	observer ??= new ResizeObserver((entries) => {
		for (const { target } of entries) {
			const watched = target.closest('.transcript-phase-label')
			if (watched) measure(watched)
		}
	})
	// The words are watched too: new words in a label already at its widest change only their size.
	const words = label.firstElementChild
	observer.observe(label)
	if (words) observer.observe(words)
	return () => {
		observer?.unobserve(label)
		if (words) observer?.unobserve(words)
	}
}
