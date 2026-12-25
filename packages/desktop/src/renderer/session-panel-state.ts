const KEY = 'namzu.session-panel-open'

/**
 * Whether the person left the session panel open. A window-wide choice kept in this browser only; a
 * window that has never been asked keeps it closed, so the conversation keeps its full width until the
 * person turns the panel on.
 */
export function readSessionPanelOpen(storage: Pick<Storage, 'getItem'> | undefined): boolean {
	try {
		return storage?.getItem(KEY) === '1'
	} catch {
		return false
	}
}

export function writeSessionPanelOpen(
	storage: Pick<Storage, 'setItem'> | undefined,
	open: boolean,
): void {
	try {
		storage?.setItem(KEY, open ? '1' : '0')
	} catch {
		// A blocked store only means the choice is not remembered.
	}
}

// The project chats whose panel has been opened for them once. It is opened for each only the first time,
// so a panel the person closed stays closed, also after a restart.
const SHOWN_KEY = 'namzu.overview-panel-shown'
// The oldest are forgotten first; a forgotten one has its panel opened once more.
const SHOWN_LIMIT = 100

function shownFor(storage: Pick<Storage, 'getItem'> | undefined): string[] {
	try {
		const kept: unknown = JSON.parse(storage?.getItem(SHOWN_KEY) ?? '[]')
		return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === 'string') : []
	} catch {
		return []
	}
}

export function overviewPanelWasShown(
	storage: Pick<Storage, 'getItem'> | undefined,
	sessionId: string,
): boolean {
	return shownFor(storage).includes(sessionId)
}

export function markOverviewPanelShown(
	storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
	sessionId: string,
): void {
	const next = [...shownFor(storage).filter((id) => id !== sessionId), sessionId]
	try {
		storage?.setItem(SHOWN_KEY, JSON.stringify(next.slice(-SHOWN_LIMIT)))
	} catch {
		// A blocked store only means the panel opens again after a restart.
	}
}

/**
 * True when a project's chat opens its panel by itself now; `fits` is whether it has room for it. A
 * panel seen open, however that came about, has had its one time: what the person then does stands.
 */
export function overviewPanelStep(
	storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
	{ sessionId, open, fits }: { sessionId: string; open: boolean; fits: boolean },
): boolean {
	if (overviewPanelWasShown(storage, sessionId) || !(open || fits)) return false
	markOverviewPanelShown(storage, sessionId)
	return !open
}
