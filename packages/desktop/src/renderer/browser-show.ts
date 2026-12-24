/**
 * Whether the person's cursor is in a field of a side pane that showing the Browser pane would take
 * from them: a field of the Browser pane itself, whose page would change under it, of a pane the
 * Browser pane would take the place of (`staying` names the panes there afterwards), or, where one
 * pane lies over everything, of whichever pane it would cover.
 */
export function cursorHeldInPane(
	focused: Pick<Element, 'closest' | 'matches'> | null,
	overlaid: boolean,
	staying: readonly string[],
): boolean {
	if (!focused?.matches('input, textarea, [contenteditable="true"]')) return false
	const pane = focused.closest('[data-pane]')
	if (!pane) return false
	const kind = pane.getAttribute('data-pane') ?? ''
	return overlaid || kind === 'browser' || !staying.includes(kind)
}
