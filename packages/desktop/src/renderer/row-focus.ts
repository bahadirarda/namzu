const ROW = '[data-thread-item][data-session-id]'

// Rows of a folded section or project stay in the page but cannot take the keyboard.
const rowsIn = (sidebar: Element) =>
	[...sidebar.querySelectorAll<HTMLElement>(ROW)].filter((row) => !row.closest('[hidden], [inert]'))
const buttonOf = (row: HTMLElement | undefined) =>
	row?.querySelector<HTMLElement>('.sidebar-conversation-button') ?? null

/**
 * The rows around this one, those after it first, then those before it, nearest first. A conversation
 * can be listed twice, so they are taken from this row, not from its id.
 */
function neighboursOf(sidebar: Element, row: HTMLElement): HTMLElement[] {
	const rows = rowsIn(sidebar)
	const at = rows.indexOf(row)
	return [...rows.slice(at + 1), ...rows.slice(0, at).reverse()]
}

/** The nearest row that stayed, else one of them drawn anew. */
function remaining(sidebar: Element, neighbours: HTMLElement[]): HTMLElement | undefined {
	const now = rowsIn(sidebar)
	return (
		neighbours.find((item) => now.includes(item)) ??
		neighbours
			.map((item) => now.find((other) => other.dataset.sessionId === item.dataset.sessionId))
			.find(Boolean)
	)
}

/**
 * Asked while the row is still there, for a confirmation that removes it: the button of the next row
 * once it has gone.
 */
export function nextRowButton(button: HTMLElement | null): () => HTMLElement | null {
	const row = button?.closest<HTMLElement>(ROW)
	const sidebar = row?.closest('[data-app-sidebar]')
	if (!row || !sidebar) return () => null
	const neighbours = neighboursOf(sidebar, row)
	return () => buttonOf(remaining(sidebar, neighbours))
}

/**
 * The button of a conversation's row as it stands now: `button` while it is in the page, else the
 * one drawn for it since, as when a remembered row is listed by its project.
 */
export function currentRowButton(button: HTMLElement | null, id: string): HTMLElement | null {
	if (button?.isConnected) return button
	const sidebar = document.querySelector('[data-app-sidebar]')
	const row = sidebar ? rowsIn(sidebar).find((item) => item.dataset.sessionId === id) : undefined
	return buttonOf(row)
}

/**
 * A menu's Pin, Unpin or Archive draws the row somewhere else or takes it away, which leaves the
 * keyboard nowhere. Call with the row's own button before the action: once the row has moved or
 * gone, focus goes to it where it now is, or else to the next row.
 */
export function keepRowFocus(button: HTMLElement | null): void {
	const row = button?.closest<HTMLElement>(ROW)
	const sidebar = row?.closest('[data-app-sidebar]')
	const id = row?.dataset.sessionId
	if (!row || !sidebar || !id) return
	const neighbours = neighboursOf(sidebar, row)
	const stop = () => {
		observer.disconnect()
		document.removeEventListener('pointerdown', stop, true)
		document.removeEventListener('keydown', stop, true)
	}
	const observer = new MutationObserver((changes) => {
		const touched = changes.some((change) =>
			[...change.removedNodes].some((node) => node === row || node.contains(row)),
		)
		if (!touched) return
		stop()
		const active = document.activeElement
		// Something else already took the keyboard: it keeps it. A menu that is closing does not count.
		if (
			active &&
			active !== document.body &&
			active.isConnected &&
			!active.closest('[role="menu"]')
		)
			return
		// Where this conversation is now, else the next one.
		const next =
			rowsIn(sidebar).find((item) => item.dataset.sessionId === id) ??
			remaining(sidebar, neighbours)
		const target = buttonOf(next) ?? sidebar.querySelector<HTMLElement>('.sidebar-new-conversation')
		target?.focus()
	})
	observer.observe(sidebar, { childList: true, subtree: true })
	// The person went on to something else.
	document.addEventListener('pointerdown', stop, true)
	document.addEventListener('keydown', stop, true)
}
