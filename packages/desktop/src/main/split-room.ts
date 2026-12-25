/**
 * The room a split is made in, in the page's own pixels. The window measures itself in its own, so
 * on a zoomed page those are divided by the zoom; left as they are, a zoomed-out window refused
 * splits it had room for, and a zoomed-in one allowed ones it had not.
 */
export function splitRoom(
	content: readonly number[],
	zoom: number,
	asked?: { width: number; height: number },
): { width: number; height: number } {
	const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
	const width = Math.round((content[0] ?? 0) / scale)
	// Less the strip of tabs above the panes.
	const height = Math.max(1, Math.round((content[1] ?? 0) / scale) - 32)
	if (!asked || !Number.isFinite(asked.width) || !Number.isFinite(asked.height))
		return { width, height }
	return {
		width: Math.max(1, Math.min(width, asked.width)),
		height: Math.max(1, Math.min(height, asked.height)),
	}
}
