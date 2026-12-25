/**
 * Everything the app knows of that a restart for an update would lose or cut short, in one list:
 * what is new and must hold a restart is added here. Only what lives in a window alone is told by
 * the window itself (`useUnsavedWork`, which arrives as 'unsaved-edits').
 */
import type { UpdateBlocker } from '../shared/update-protocol.js'

export interface RestartFacts {
	/** Replies, questions, background work, threads and scheduled runs, as the engines say. */
	engine: readonly UpdateBlocker[]
	commitUnderWay: boolean
	/** An account's or a connector's sign-in waits for the person, and would not survive. */
	signInWaiting: boolean
	terminalInUse: boolean
	programUpdating: boolean
	/** A scheduled run waits for an answer: its card holds what is written on it. */
	scheduledRunWaiting: boolean
	/** Dictation, or the control bar has work or live voice under way. */
	voiceUnderWay: boolean
	controlBarUnsent: boolean
	recordingHeld: boolean
	/** A waiting message, or a file of one, that the waiting list could not put on disk. */
	waitingInMemory: boolean
	/** The Quick Entry box is on screen. */
	quickEntryOpen: boolean
	/** Words of Quick Entry that no conversation has: in the hidden box, waiting or kept. */
	quickEntryUnsent: boolean
}

const holdsAs: Record<Exclude<keyof RestartFacts, 'engine'>, UpdateBlocker> = {
	commitUnderWay: 'commit-running',
	signInWaiting: 'sign-in-waiting',
	terminalInUse: 'terminal-open',
	programUpdating: 'program-update',
	scheduledRunWaiting: 'permission-pending',
	voiceUnderWay: 'voice-active',
	controlBarUnsent: 'control-bar-unsent',
	recordingHeld: 'recording-open',
	waitingInMemory: 'unsaved-edits',
	quickEntryOpen: 'typing-unsaved',
	quickEntryUnsent: 'unsaved-edits',
}

export function restartHolds({ engine, ...app }: RestartFacts): UpdateBlocker[] {
	const held = (Object.keys(app) as (keyof typeof app)[]).filter((fact) => app[fact])
	return [...engine, ...held.map((fact) => holdsAs[fact])]
}
