import type { PaneKind } from './pane-grid.js'

const drawn = (tile: HTMLElement) => tile.checkVisibility?.({ visibilityProperty: true }) !== false

/**
 * The panel "Close pane" closes: the one holding the keyboard, else the one in front of a narrow
 * window, else the last one opened, else the details panel.
 */
export function frontPane(host: HTMLElement, from: Element | null): PaneKind | undefined {
	const details = host.querySelector<HTMLElement>('.pane-session:not([data-mode="off"])')
	if (details?.contains(from)) return 'session'
	const tiles = [...host.querySelectorAll<HTMLElement>('.pane-grid > .pane-tile')].filter(drawn)
	const tile =
		tiles.find((item) => item.contains(from)) ??
		tiles.find((item) => item.dataset.pane === host.dataset.paneFront) ??
		tiles.at(-1)
	if (tile) return tile.dataset.pane as PaneKind
	return details && drawn(details) ? 'session' : undefined
}
