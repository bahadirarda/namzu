/**
 * Whether the person's cursor is in a field of a side pane that showing something would take from
 * them: a field of the pane it shows in (`into`, the Browser pane unless said), whose content would
 * change under it, of a pane that would lose its place to it (`staying` names the panes there
 * afterwards), or, where one pane lies over everything, of whichever pane it would cover.
 */
export function cursorHeldInPane(
	focused: Pick<Element, 'closest' | 'matches'> | null,
	overlaid: boolean,
	staying: readonly string[],
	into = 'browser',
): boolean {
	if (!focused?.matches('input, textarea, [contenteditable="true"]')) return false
	const pane = focused.closest('[data-pane]')
	if (!pane) return false
	const kind = pane.getAttribute('data-pane') ?? ''
	return overlaid || kind === into || !staying.includes(kind)
}
