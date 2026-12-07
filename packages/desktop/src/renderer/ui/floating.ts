/**
 * Where floating content (tooltips, menus, popovers, hover cards, selects) may not go.
 *
 * The window's own buttons (minimize, maximize, close) are drawn by the system over the right end of the
 * header band, above all page content, so no z-index lifts anything over them; the rest of the band is
 * the drag strip. Floating content therefore keeps out of the whole band: it is given the band's height as
 * its top collision padding, so one that would open upward into it flips below its trigger, and one that
 * would slide up into it is held under it. The height is the header's (`--frame-header-height` in
 * theme.css, `WINDOW_CHROME_HEIGHT` in the main process); a test keeps the three equal.
 */
export const FLOATING_BAND_HEIGHT = 36

/** Collision padding for a floating positioner: `inset` from every edge, the header band on top. */
export function floatingPadding(inset = 5): {
	top: number
	right: number
	bottom: number
	left: number
} {
	return { top: Math.max(inset, FLOATING_BAND_HEIGHT), right: inset, bottom: inset, left: inset }
}

/** The default: the same 5 pixels the primitives keep from the edges, the band on top. */
export const FLOATING_PADDING = floatingPadding()
