/** What keeps the app from restarting right now, in terms a person can act on. */
export type UpdateBlocker =
	| 'turn-running'
	| 'permission-pending'
	| 'background-work'
	| 'thread-working'
	| 'scheduled-run-working'
	| 'commit-running'
	/** An account's or a connector's sign-in is not finished. */
	| 'sign-in-waiting'
	| 'dialog-open'
	| 'typing-unsaved'
	| 'computer-session'
	/** An editor holds changes that live only in memory until saved. */
	| 'unsaved-edits'
	/** A terminal the person used, or one running a command Namzu started. */
	| 'terminal-open'
	/** A program Namzu works with is being updated. */
	| 'program-update'
	/** The microphone is on, or the control bar has work or voice under way. */
	| 'voice-active'
	/** The control bar holds words that are not sent, or queued requests. */
	| 'control-bar-unsent'
	/** A screen recording is running, or waits to be sent or discarded. */
	| 'recording-open'

/**
 * The work a restart can end, by what a person calls it. Whatever else holds a restart back keeps
 * something only the person can finish, so nothing restarts over it.
 */
export const stoppableWork: Partial<Record<UpdateBlocker, string>> = {
	'turn-running': 'running replies',
	'background-work': 'background work',
	'thread-working': 'the threads at work',
}

/**
 * One state for every window. `ready` keeps the downloaded version; `waiting` is set only after
 * the person chose Restart while something blocked it, and it is cleared by Later.
 */
export type UpdateState =
	| { status: 'disabled' }
	/** `rolledBack`: this version was started and failed, so the one before it runs again. */
	| { status: 'idle'; rolledBack?: string }
	| { status: 'checking' }
	/** Found, not downloaded: nothing starts it until the person asks. `held` says why. */
	| { status: 'available'; version: string; held?: 'metered' | 'off' }
	/** `asked`: the person wanted this download, so the screens show it; otherwise it is silent. */
	| {
			status: 'downloading'
			percent: number
			bytesPerSecond: number
			version?: string
			asked?: boolean
	  }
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
	/** `step` says what failed; `asked` that the person was waiting for it. */
	| {
			status: 'error'
			message: string
			step?: 'check' | 'download'
			asked?: boolean
			rolledBack?: string
	  }

/** What the person chose when they pressed Restart. */
export interface UpdateInstallOptions {
	/** Close another open copy of Namzu of this install and go on with the update. */
	closeCopies?: boolean
	/** "Restart now": the work the notice named. It does not hold the restart; anything else does. */
	stopWork?: UpdateBlocker[]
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
	'commit-running': 'A commit or push is still running',
	'sign-in-waiting': 'A sign-in is not finished',
	'dialog-open': 'A dialog is open',
	'typing-unsaved': 'You are typing',
	'computer-session': 'A Pal’s computer is open',
	'unsaved-edits': 'Something is not sent or saved yet',
	'terminal-open': 'A terminal you used is still open',
	'program-update': 'A program is still updating',
	'voice-active': 'Voice input is on',
	'control-bar-unsent': 'The control bar holds something not sent',
	'recording-open': 'A recording is not sent yet',
}

/** The one row a menu carries for updates: what it says, and what choosing it does. */
export interface UpdateMenuEntry {
	label: string
	/** Absent while there is nothing to choose: the row is shown dimmed. */
	action?: 'check' | 'download' | 'restart'
}

/** Undefined in a copy that cannot update itself: a menu row that does nothing is not drawn. */
export function updateMenuEntry(state: UpdateState): UpdateMenuEntry | undefined {
	switch (state.status) {
		case 'disabled':
			return undefined
		case 'idle':
		case 'error':
			return { label: 'Check for updates…', action: 'check' }
		case 'checking':
			return { label: 'Checking for updates…' }
		case 'available':
			return { label: 'Download update', action: 'download' }
		case 'downloading':
			return { label: 'Downloading update…' }
		case 'ready':
			return state.waiting
				? { label: 'Waiting to restart…' }
				: { label: 'Restart to update', action: 'restart' }
		case 'installing':
			return { label: 'Restarting…' }
	}
}

/** Facts the Settings page shows beside the state. */
export interface UpdateInfo {
	currentVersion: string
	/** When a check last finished, in milliseconds since the epoch. */
	lastCheckedAt?: number
	/** What the last switch to a new version did, in one plain sentence (told once). */
	notice?: string
}
