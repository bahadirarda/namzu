/** What keeps the app from restarting right now, in terms a person can act on. */
export type UpdateBlocker =
	| 'turn-running'
	| 'permission-pending'
	| 'background-work'
	| 'thread-working'
	| 'scheduled-run-working'
	| 'dialog-open'
	| 'typing-unsaved'
	| 'computer-session'
	/** An editor holds changes that live only in memory until saved. */
	| 'unsaved-edits'
	/** A terminal the person used, or one running a command Namzu started. */
	| 'terminal-open'
	/** A program Namzu works with is being updated. */
	| 'program-update'

/**
 * One state for every window. `ready` keeps the downloaded version; `waiting` is set only after
 * the person chose Restart while something blocked it, and it is cleared by Later.
 */
export type UpdateState =
	| { status: 'disabled' }
	| { status: 'idle' }
	| { status: 'checking' }
	/** Found, not downloaded: automatic download is off and the person has not asked yet. */
	| { status: 'available'; version: string }
	| { status: 'downloading'; percent: number; bytesPerSecond: number }
	| {
			status: 'ready'
			version: string
			waiting?: UpdateBlocker[]
			error?: string
			/** The new copy is already unpacked beside the installed one, so the restart is quick. */
			staged?: boolean
			/** Another copy of Namzu is open and may be closed on the person's word (one button). */
			closable?: boolean
	  }
	| { status: 'installing'; version: string; phase: 'preparing' | 'installing' | 'restarting' }
	| { status: 'error'; message: string }

/** What the person chose when they pressed Restart. */
export interface UpdateInstallOptions {
	/** Close another open copy of Namzu of this install and go on with the update. */
	closeCopies?: boolean
}

export type UpdateInstallResult =
	| { ok: true }
	| { ok: false; blockers: UpdateBlocker[] }
	| { ok: false; error: string }

/** The renderer's own facts, which the main process cannot see. */
export interface UpdateUiBusy {
	/** A dialog other than the update dialog is open. */
	dialogOpen: boolean
	/** Text was typed within the last few seconds. */
	typingRecent: boolean
	/** A Pal computer view is on screen. */
	computerSession: boolean
	/** An editor holds changes that are not saved yet. Absent means none. */
	unsaved?: boolean
}

export const quietUiBusy: UpdateUiBusy = {
	dialogOpen: false,
	typingRecent: false,
	computerSession: false,
}

export function isUpdateUiBusy(value: unknown): value is UpdateUiBusy {
	if (!value || typeof value !== 'object') return false
	const item = value as Record<string, unknown>
	return (
		typeof item.dialogOpen === 'boolean' &&
		typeof item.typingRecent === 'boolean' &&
		typeof item.computerSession === 'boolean' &&
		(item.unsaved === undefined || typeof item.unsaved === 'boolean')
	)
}

export const updateBlockerText: Record<UpdateBlocker, string> = {
	'turn-running': 'A reply is still running',
	'permission-pending': 'A permission request is waiting for an answer',
	'background-work': 'Background work is still running',
	'thread-working': 'A project’s thread is still working',
	'scheduled-run-working': 'A scheduled task is still running',
	'dialog-open': 'A dialog is open',
	'typing-unsaved': 'You are typing',
	'computer-session': 'A Pal’s computer is open',
	'unsaved-edits': 'Changes are not saved yet',
	'terminal-open': 'A terminal you used is still open',
	'program-update': 'A program is still updating',
}

/** Facts the Settings page shows beside the state. */
export interface UpdateInfo {
	currentVersion: string
	/** When a check last finished, in milliseconds since the epoch. */
	lastCheckedAt?: number
	/** What the last switch to a new version did, in one plain sentence (told once). */
	notice?: string
}
