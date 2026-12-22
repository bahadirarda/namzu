import type { UpdateBlocker, UpdateState, UpdateUiBusy } from '../shared/update-protocol.js'

/** Typing within this window counts as someone at the keyboard. */
export const typingQuietMs = 3_000

/**
 * What a window can do about the app's update. One object, handed to everything that draws it: the
 * notice at the sidebar's foot, the rail button, the menu and Settings.
 */
export interface UpdateControls {
	state: UpdateState
	onOpen: () => void
	onCheck: () => void
	/** The menu's check, answered by a dialog of the system's own. */
	onCheckByHand?: () => void
	/** Answers when main has decided: the app restarts, or it says what is in the way. */
	onRestart?: () => unknown
	onDownload?: () => void
	/** Don't restart: the waiting request is taken back. */
	onCancel?: () => void
	onCloseCopies?: () => unknown
	/** Try the update again after it did not finish. */
	onRetry?: () => unknown
	/** Put away the line about a version that did not start. */
	onDismiss?: () => void
}

export type UpdateBadge = { visible: false } | { visible: true; label: string; tooltip: string }

/** The name of the rail button that stands for the notice while the sidebar is away. */
export function updateBadge(state: UpdateState): UpdateBadge {
	const model = updateBannerModel(state)
	if (!model) return { visible: false }
	const more = model.detail ?? model.hover
	return {
		visible: true,
		label: more ? `${model.text}. ${more}` : model.text,
		tooltip: model.hover ?? model.text,
	}
}

/**
 * One polite announcement as the notice becomes something new: found, ready, waiting or failed.
 * Progress is not announced.
 */
export function updateAnnouncement(previous: UpdateState, next: UpdateState): string {
	const model = updateBannerModel(next)
	if (!model || model.kind === 'downloading') return ''
	const before = updateBannerModel(previous)
	const failed = model.kind === 'failed' || model.kind === 'download-failed'
	if (before?.kind === model.kind && (!failed || before.detail === model.detail)) return ''
	switch (model.kind) {
		case 'available':
			return `Update available. ${model.hover}`
		case 'ready':
			// A restart taken back returns to a button that was announced already.
			return previous.status === 'ready' ? '' : `${model.hover}. ${model.text}.`
		default:
			return model.detail ? `${model.text}. ${model.detail}` : model.text
	}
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
	'turn-running': 'Restarts when the reply finishes',
	'permission-pending': 'Restarts when you answer the permission request',
	'background-work': 'Restarts when background work finishes',
	'thread-working': 'Restarts when the threads finish',
	'scheduled-run-working': 'Restarts when the scheduled task finishes',
	'dialog-open': 'Restarts when you close the open dialog',
	'typing-unsaved': 'Restarts when you stop typing',
	'computer-session': 'Restarts when the computer view closes',
	'unsaved-edits': 'Restarts when your unsaved changes are saved or discarded',
	'terminal-open': 'Restarts when you close the terminals you used',
	'program-update': 'Restarts when the program update finishes',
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

/**
 * The one line that says what the restart waits for. `inSettings`: the line is read inside the
 * Settings window, so the dialog in the way is that window.
 */
export function waitingBody(waiting: readonly UpdateBlocker[], inSettings = false): string {
	const first = blockerOrder.find((reason) => waiting.includes(reason))
	if (first === 'dialog-open' && inSettings) return 'Restarts when you close Settings'
	return first ? waitingFor[first] : 'Restarts when the work in the way is done'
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

export type UpdateBannerAction =
	| 'restart'
	| 'download'
	| 'retry'
	| 'close-copies'
	| 'cancel'
	| 'check'

export interface UpdateBannerModel {
	kind: 'available' | 'downloading' | 'ready' | 'waiting' | 'failed' | 'download-failed'
	/** The notice's one line, or its title when it has more. */
	text: string
	/** A second line: why it waits, or why it did not happen. */
	detail?: string
	/** Said on hover and as part of the name: the version, the progress. */
	hover?: string
	actions: UpdateBannerAction[]
}

const heldText: Record<'metered' | 'off', string> = {
	metered: 'Downloads are paused on a metered connection',
	off: 'Automatic download is off',
}

const versionName = (version: string | undefined) =>
	version && version !== 'new' ? `Namzu ${version}` : 'A new version'

/**
 * The one notice about the app's own update, or nothing. Checking and downloading that the person
 * did not ask for draw nothing, and so does a failure of either.
 */
export function updateBannerModel(
	state: UpdateState,
	options: { inSettings?: boolean } = {},
): UpdateBannerModel | undefined {
	switch (state.status) {
		case 'available':
			return {
				kind: 'available',
				text: 'Download update',
				hover: [
					state.version === 'new' ? 'A new version' : `Version ${state.version}`,
					...(state.held ? [heldText[state.held]] : []),
				].join('. '),
				actions: ['download'],
			}
		case 'downloading':
			if (!state.asked) return undefined
			return {
				kind: 'downloading',
				text: state.percent >= 100 ? 'Preparing update…' : 'Downloading update…',
				hover: state.percent >= 100 ? 'Almost ready' : `${state.percent}% downloaded`,
				actions: [],
			}
		case 'ready':
			if (state.error)
				return {
					kind: 'failed',
					text: 'Update didn’t finish',
					detail: state.error,
					actions: state.closable ? ['close-copies', 'retry'] : ['retry'],
				}
			if (state.waiting)
				return {
					kind: 'waiting',
					text: 'Update waiting',
					detail: waitingBody(state.waiting, options.inSettings),
					actions: ['cancel'],
				}
			return {
				kind: 'ready',
				text: 'Restart to update',
				hover: `${versionName(state.version)} is ready`,
				actions: ['restart'],
			}
		case 'error':
			if (state.step !== 'download' || !state.asked) return undefined
			return {
				kind: 'download-failed',
				text: 'Update didn’t download',
				detail: state.message,
				actions: ['check'],
			}
		default:
			return undefined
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
