/** Letters as the app's own search compares them: case, accents and the dotless i do not count. */
export function foldSearchText(text: string): string {
	return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i').toLowerCase()
}

/** Where `query` first appears in `flat` once both are folded, as a position in `flat` itself. */
function foundAt(flat: string, query: string): number {
	const needle = foldSearchText(query)
	const at = foldSearchText(flat).indexOf(needle)
	if (at <= 0 || !needle) return at
	// Folding can shorten or lengthen a letter; walk the original to the same folded position.
	let folded = 0
	let original = 0
	for (const letter of flat) {
		if (folded >= at) break
		folded += foldSearchText(letter).length
		original += letter.length
	}
	return original
}

/** A short single-line window of `excerpt` around the first place `query` appears in it. */
export function searchExcerpt(excerpt: string, query: string): string {
	const flat = excerpt.replace(/\s+/g, ' ').trim()
	const at = foundAt(flat, query)
	if (at < 0) return flat.length > 140 ? `${flat.slice(0, 139)}…` : flat
	let start = Math.max(0, at - 40)
	// Begin on a whole word when the window opens mid-word.
	if (start > 0) {
		const space = flat.indexOf(' ', start)
		if (space !== -1 && space < at) start = space + 1
	}
	const end = Math.min(flat.length, at + query.length + 80)
	return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

/**
 * What the search list shows for one hit. A reply is shown as its text around the match. What a tool
 * returned can hold anything it read (a settings file, a key), and the list is always one keystroke
 * away, so a match inside tool output says only that it was found there.
 */
export function searchHitExcerpt(
	hit: { readonly source: string; readonly toolName?: string; readonly excerpt: string },
	query: string,
): string {
	if (hit.source === 'tool_completed' || hit.source.endsWith(':tool'))
		return hit.toolName
			? `Found in what “${hit.toolName}” returned`
			: 'Found in what a tool returned'
	return searchExcerpt(hit.excerpt, query)
}
