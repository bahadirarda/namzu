import type { UpdateBlocker, UpdateState, UpdateUiBusy } from '../shared/update-protocol.js'

/** Typing within this window counts as someone at the keyboard. */
export const typingQuietMs = 3_000

export type UpdateBadge = { visible: false } | { visible: true; label: string; tooltip: string }

/** The small download button above the profile avatar, shown only for an installable update. */
export function updateBadge(state: UpdateState): UpdateBadge {
	if (state.status === 'available')
		return {
			visible: true,
			label: `Update available. Download version ${state.version}`,
			tooltip: 'Update available — download',
		}
	if (state.status !== 'ready') return { visible: false }
	return {
		visible: true,
		label: `Update ready. Restart Namzu to install version ${state.version}`,
		tooltip: 'Update ready — restart to install',
	}
}

/** One polite announcement when an update first becomes ready; nothing else is announced. */
export function updateAnnouncement(previous: UpdateState, next: UpdateState): string {
	if (next.status === 'available' && previous.status !== 'available')
		return `Update available. Download version ${next.version}.`
	if (next.status === 'ready' && previous.status !== 'ready')
		return `Update downloaded. Restart Namzu to install version ${next.version}.`
	return ''
}

export type UpdateDialogAction = 'download' | 'restart' | 'retry' | 'later' | 'close'

export interface UpdateDialogModel {
	title: string
	body: string
	/** Plain-language reasons a restart is waiting. */
	reasons: string[]
	/** `value` null is an indeterminate bar; no install percentage is ever invented. */
	progress?: { value: number | null; text: string }
	actions: UpdateDialogAction[]
	/** Escape and the backdrop close it, except while the installer is taking over. */
	dismissible: boolean
}

/** What a restart is waiting for, in the words of the first thing in the way. */
const waitingFor: Record<UpdateBlocker, string> = {
	'turn-running': 'Waiting for the reply to finish',
	'permission-pending': 'Waiting for you to answer a permission request',
	'background-work': 'Waiting for background work to finish',
	'thread-working': 'Waiting for a project’s threads to finish',
	'scheduled-run-working': 'Waiting for a scheduled task to finish',
	'dialog-open': 'Waiting for you to close the open dialog',
	'typing-unsaved': 'Waiting for you to finish typing',
	'computer-session': 'Waiting for the computer to finish',
	'unsaved-edits': 'Waiting for your unsaved changes to be saved or discarded',
	'terminal-open': 'Waiting for you to close the terminals you used',
	'program-update': 'Waiting for the program update to finish',
}
const blockerOrder: UpdateBlocker[] = [
	'turn-running',
	'permission-pending',
	'background-work',
	'thread-working',
	'scheduled-run-working',
	'dialog-open',
	'typing-unsaved',
	'computer-session',
	'unsaved-edits',
	'terminal-open',
	'program-update',
]

/** The one line that says what the restart waits for. */
export function waitingBody(waiting: readonly UpdateBlocker[]): string {
	const first = blockerOrder.find((reason) => waiting.includes(reason))
	return `${first ? waitingFor[first] : 'Waiting to restart'}. Namzu restarts by itself after that.`
}

const restartBody = 'Namzu will restart when installation finishes.'

export function updateDialogModel(state: UpdateState): UpdateDialogModel | undefined {
	switch (state.status) {
		case 'available':
			return {
				title: 'Update available',
				body: `Version ${state.version} is available. Download it now, then restart when you are ready.`,
				reasons: [],
				actions: ['download', 'later'],
				dismissible: true,
			}
		case 'downloading':
			return {
				title: 'Downloading update',
				body: 'Namzu will offer to restart when the download finishes.',
				reasons: [],
				progress: { value: state.percent, text: `${state.percent}%` },
				actions: ['close'],
				dismissible: true,
			}
		// A ready update is not a dialog: it interrupts nothing. See `updateBannerModel`.
		case 'ready':
			return undefined
		case 'installing':
			// The versioned layout only switches folders: a small line, never a window (see `updateBannerModel`).
			if (state.phase === 'restarting') return undefined
			return {
				title: 'Installing update',
				body: `Namzu closes while the update installs. ${restartBody}`,
				reasons: [],
				progress: {
					value: null,
					text: state.phase === 'preparing' ? 'Preparing…' : 'Installing…',
				},
				actions: [],
				dismissible: false,
			}
		default:
			return undefined
	}
}

export type UpdateBannerAction = 'restart' | 'retry' | 'later' | 'close-copies'

export interface UpdateBannerModel {
	/** One line. */
	text: string
	actions: UpdateBannerAction[]
}

/**
 * The quiet line shown while an update is ready: no dialog, nothing in the way. The restart is
 * the person's choice; Later hides the line until the next start.
 */
export function updateBannerModel(state: UpdateState): UpdateBannerModel | undefined {
	if (state.status === 'installing' && state.phase === 'restarting')
		return { text: 'Restarting to update…', actions: [] }
	if (state.status !== 'ready') return undefined
	if (state.error)
		return {
			text: state.error,
			actions: state.closable ? ['close-copies', 'retry', 'later'] : ['retry', 'later'],
		}
	if (state.waiting) return { text: waitingBody(state.waiting), actions: ['later'] }
	return {
		text: `Namzu ${state.version} is ready. Restart to update.`,
		actions: ['restart', 'later'],
	}
}

/** What the renderer knows that the main process cannot see. */
export function readUiBusy(facts: {
	foreignDialogs: number
	computerViews: number
	lastInputAt: number | undefined
	unsavedEdits?: number
	now: number
}): UpdateUiBusy {
	return {
		dialogOpen: facts.foreignDialogs > 0,
		typingRecent: facts.lastInputAt !== undefined && facts.now - facts.lastInputAt < typingQuietMs,
		computerSession: facts.computerViews > 0,
		...(facts.unsavedEdits ? { unsaved: true } : {}),
	}
}

export function sameUiBusy(a: UpdateUiBusy, b: UpdateUiBusy): boolean {
	return (
		a.dialogOpen === b.dialogOpen &&
		a.typingRecent === b.typingRecent &&
		a.computerSession === b.computerSession &&
		(a.unsaved === true) === (b.unsaved === true)
	)
}
