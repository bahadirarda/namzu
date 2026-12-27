import type { ControlBarVoiceApi } from './control-bar-voice.js'
import type { DesktopApi } from './protocol.js'

/** Viewport coordinates of an opaque part of the floating panel. */
export interface ControlBarHitRegion {
	x: number
	y: number
	width: number
	height: number
	radius: number
}

export interface ControlBarPositionApi {
	hitRegions(regions: ControlBarHitRegion[]): void
	dragStart(): void
	dragEnd(): void
	pointerHeld(held: boolean): void
}

/** The person's own stop, as the bar says it: told once, with nothing to act on. */
export const TASK_STOPPED = 'Task stopped.'

export interface ControlBarState {
	running: boolean
	/** The permission mode currently in effect for this panel. */
	fullAccess?: boolean
	continuous?: boolean
	/** False when the person switched the voice sounds off. */
	voiceSounds?: false
	/** The voice source used last, which the next press of the microphone starts again. */
	voiceSource?: 'plan' | 'local'
	/** Subscription voice was last chosen with the screen, so the next start shares it too. */
	voiceShares?: boolean
	/** How many screens there are, where there is more than one and they can be shared. */
	screens?: number
	/** What the person said about sharing the other ones; absent until they were asked. */
	shareScreens?: 'all' | 'one'
	/** How many screens the live session is being sent now, where that is more than one. */
	sharedScreens?: number
	shareScreenAvailable?: boolean
	docked?: boolean
	/** Physical gap in the camera strip, in logical screen points. */
	notch?: { width: number; height: number }
	paused?: boolean
	/** The live model's name for the work it is on. */
	title?: string
	/** Nothing has been asked in the bar yet: it offers a few requests to try. */
	firstTry?: true
	/** Words typed in this project's bar and not sent. */
	draft?: string
	/** macOS refused the Mac helper this many times; the permissions are read again. */
	helperNeeded?: number
	/** The keys that stop from anywhere, while they are registered. */
	stopKeys?: string
	/** The person pressed the key that starts talking; taken once by its number. */
	voiceAsked?: number
	/** The name of the microphone to listen with; absent is the system default. */
	microphone?: string
	/** The live session's watch reads Escape from anywhere, the bar included: one press interrupts and
	 * two end the session, so the bar leaves the key to it. */
	escapeWatched?: true
	/** The voice service is checking an action of the live session before it may run. */
	checking?: true
	step?: string
	app?: string
	result?: string
	/** Local identity of a screen reply or overlay the host displayed. Stable across status updates. */
	replyId?: string
	/** A read-only interjection, independent of the current task and its result. */
	voiceNote?: { id: string; text: string }
	/** Something claimed in live voice that nothing confirmed. It stays until the person dismisses it. */
	voiceWarning?: { id: string; text: string }
	error?: string
	/** What the voice service's safety check blocked. The person can allow it, or dismiss the card. */
	blocked?: { id: string; title: string; reason?: string; approvable?: true }
	approval?: {
		id: string
		title: string
		detail?: string
		once: boolean
		/** The card may offer "Always allow" for the applications it names. */
		always?: true
		provider?: { allow: string; keep: string }
	}
}

export interface ControlBarApi
	extends ControlBarVoiceApi,
		Pick<DesktopApi, 'macHelperPermissions' | 'macHelperAction'> {
	state(): Promise<ControlBarState>
	onState(listener: (state: ControlBarState) => void): () => void
	/** Resolves with `'stopped'` when the words only stopped the work under way and went no further,
	 * and with nothing otherwise. */
	send(text: string, dictation?: number): Promise<void>
	/** Whether a draft stands in the field, and whether the person is typing now. */
	draftPresence(present: boolean, typing?: boolean): void
	/** The unsent words, to be there when the bar is opened again. */
	keepDraft?(text: string): void
	/** Whether the task queue holds a request or one being written; both live only in the bar. */
	queuePresence?(present: boolean): void
	close(): void
	stop(): void
	resize(height: number): void
	position?: ControlBarPositionApi
	answer(id: string, choice: 'allow' | 'once' | 'deny' | 'always'): Promise<void>
	settings(): void
	/** Opens the window with what was asked, answered and done here. */
	history?(): void
	/** Opens the system's page where microphone access is given; absent where it has none. */
	microphoneSettings?(): void
	/** The `voiceAsked` request is being acted on. */
	voiceAskTaken?(id: number): void
	/** The person turned down the screen share voice offered: the next start does not share. */
	voiceShareDeclined?(): void
}

declare global {
	interface Window {
		readonly controlBar: ControlBarApi
	}
}
