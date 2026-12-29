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
 * Follows `row` while nothing else has the keyboard: once it has moved or gone, focus goes to what
 * `target` then names. The person's next press or key ends it.
 */
function follow(row: Element, sidebar: Element, target: () => HTMLElement | null): void {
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
		target()?.focus()
	})
	observer.observe(sidebar, { childList: true, subtree: true })
	// The person went on to something else.
	document.addEventListener('pointerdown', stop, true)
	document.addEventListener('keydown', stop, true)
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
	follow(row, sidebar, () => {
		// Where this conversation is now, else the next one.
		const next =
			rowsIn(sidebar).find((item) => item.dataset.sessionId === id) ??
			remaining(sidebar, neighbours)
		return buttonOf(next) ?? sidebar.querySelector<HTMLElement>('.sidebar-new-conversation')
	})
}

const PROJECT = '[data-project-group]'
// A project whose folder is gone has no row button: its own buttons stand for it.
const PROJECT_BUTTON = '.project-row, .sidebar-project-missing-actions button'

const drawnProjectButtons = (id: string) =>
	document.querySelectorAll<HTMLElement>(
		`[data-app-sidebar] [data-project-group="${CSS.escape(id)}"] :is(${PROJECT_BUTTON})`,
	)

/**
 * The button of a project's row as it stands now: a move can have drawn it anew. None for a row in a
 * folded section, which stays in the page but cannot take the keyboard.
 */
export function projectRowButton(id: string): HTMLElement | null {
	return [...drawnProjectButtons(id)].find((button) => !button.closest('[hidden], [inert]')) ?? null
}

/**
 * Asked while the project is still listed, for a confirmation that removes it: the button of the
 * next project once it has gone, else of the one before.
 */
export function nextProjectButton(button: HTMLElement | null): () => HTMLElement | null {
	const group = button?.closest<HTMLElement>(PROJECT)
	const sidebar = group?.closest('[data-app-sidebar]')
	if (!group || !sidebar) return () => null
	const groups = [...sidebar.querySelectorAll<HTMLElement>(PROJECT)]
	const at = groups.indexOf(group)
	const ids = [...groups.slice(at + 1), ...groups.slice(0, at).reverse()].map(
		(item) => item.dataset.projectGroup,
	)
	return () => {
		for (const id of ids) {
			const next = id ? projectRowButton(id) : null
			if (next) return next
		}
		return null
	}
}

const handedBack = new WeakSet<Element>()

/**
 * Names `button` as one a closing menu or dialog gives the keyboard back to. That is not the person
 * arriving on it, so what the row raises on focus, its hover card, stays down.
 */
export function handBack<T extends HTMLElement | null>(button: T): T {
	if (button && button !== document.activeElement) handedBack.add(button)
	return button
}

/**
 * For a keyboard that comes back to `button` by itself, from a dialog that closes on its own or a
 * window the person returns to: it raises nothing there either. The keyboard going anywhere else
 * first ends it.
 */
export function expectHandBack(button: Element | null): void {
	if (!button) return
	handedBack.add(button)
	document.addEventListener(
		'focusin',
		(event) => {
			if (event.target !== button) handedBack.delete(button)
		},
		{ capture: true, once: true },
	)
}

/** Whether this focus is one handed back; asked once. */
export const wasHandedBack = (button: Element): boolean => handedBack.delete(button)

/**
 * The same for a project's row: a menu's Pin, Move up, Move down, Reset order or Move to section
 * draws it somewhere else. Returns the button to give the keyboard to now.
 */
export function keepProjectFocus(id: string): HTMLElement | null {
	const button = projectRowButton(id)
	if (!button) {
		// Moved into a folded section: the nearest project still listed stands for it.
		const folded = drawnProjectButtons(id)[0]
		if (!folded) return null
		return handBack(
			nextProjectButton(folded)() ??
				document.querySelector<HTMLElement>('[data-app-sidebar] .sidebar-new-conversation'),
		)
	}
	const group = button.closest<HTMLElement>(PROJECT)
	const sidebar = group?.closest('[data-app-sidebar]')
	if (!group || !sidebar) return button
	const next = nextProjectButton(button)
	follow(group, sidebar, () =>
		handBack(
			projectRowButton(id) ??
				next() ??
				sidebar.querySelector<HTMLElement>('.sidebar-new-conversation'),
		),
	)
	return handBack(button)
}
