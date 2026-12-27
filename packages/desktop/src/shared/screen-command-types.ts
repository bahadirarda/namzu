/** The one command type whose body the host reads, as an intent. */
export const SCREEN_TEXT_COMMAND = 'computer.text'
export const SCREEN_INSPECT_COMMAND = 'computer.inspect'

/** Commands about a task of the service's own memory. Nothing on the screen is done for them. */
export const TASK_SCREEN_COMMANDS: ReadonlySet<string> = new Set([
	'computer.task.activate',
	'computer.task.finish',
	'computer.task.dismiss',
])

/** Accepted for their framing only, where native commands do not run. Their body never reaches a tool. */
export const INERT_SCREEN_COMMANDS: ReadonlySet<string> = new Set([
	'computer.click',
	'computer.move',
	...TASK_SCREEN_COMMANDS,
	'computer.press',
])

/** Writes or draws on the screen, or clears it. Nothing is pressed or typed. */
export const DRAWING_SCREEN_COMMANDS: ReadonlySet<string> = new Set([
	'computer.label',
	'computer.box',
	'computer.rect',
	'computer.fill',
	'computer.line',
	'computer.circle',
	'computer.arc',
	'computer.polyline',
	'computer.platter',
	'computer.ink',
	'computer.annotations.clear',
])

/** The keyboard, wheel, timing and drawing commands. Each one is run and answered on its own. */
export const NATIVE_SCREEN_COMMANDS: ReadonlySet<string> = new Set([
	...DRAWING_SCREEN_COMMANDS,
	/** The host's own name for text at the keyboard, which arrives as the body of a text command. */
	'computer.type',
	'computer.press',
	'computer.hold',
	'computer.release',
	'computer.scroll',
	'computer.hotkey',
	'computer.sleep',
	'computer.wait',
	/** Turns the drawn pointer. Answered, so a begun one does not end the session. */
	'computer.angle',
	/** Holds a button where the pointer is. Each move after it drags, and release lifts it. The button
	 * stays down between commands, and the engine lets it go on its own when anything ends the work. */
	'computer.drag',
	/** The model says its work is done. Held keys and buttons come up and the session goes on. */
	'computer.stop',
	/** Ends the session once the commands before it are answered, as the stop button would. */
	'computer.hangup',
])

/** A command type the host can drop: opaque, never an intent. Anything with the shape of a command
 * name counts, so that one this host does not know is answered instead of ending the session. It is
 * never read as a safety outcome, an approval or a lifecycle event: those are event types of their
 * own, not commands. */
export function droppableScreenCommand(type: string): boolean {
	return type.length <= 128 && /^computer\.[a-z][a-zA-Z0-9_]*(?:\.[a-z][a-zA-Z0-9_]*)*$/u.test(type)
}

/** A command the host never runs in any form. Every command gets a result, so this one is answered
 * at once as failed with invalid_command: nothing ran, and the model can take another way instead of
 * telling the speaker the action is impossible. */
export function unsupportedScreenCommand(type: unknown): boolean {
	return (
		typeof type === 'string' &&
		type !== SCREEN_TEXT_COMMAND &&
		type !== SCREEN_INSPECT_COMMAND &&
		!INERT_SCREEN_COMMANDS.has(type) &&
		!NATIVE_SCREEN_COMMANDS.has(type) &&
		droppableScreenCommand(type)
	)
}

/** The one event after which the session is over: the receipts and the picture go at once, and the
 * host ends the session by the reason it names. Every other event, an `error` included, leaves the
 * receipts in place, so that the host can still decide by them. */
export const SCREEN_TERMINAL_EVENTS: ReadonlySet<string> = new Set(['session.closed'])

/** Event types that are not acted on. One is noted and ignored, like an
 * event type that cannot be read; a `computer.hangup` command still ends the session. */
export const SCREEN_LIFECYCLE_EVENTS: ReadonlySet<string> = new Set([
	'hangup',
	'session.error',
	'session.cancelled',
	'session.hangup',
	'computer.error',
	'computer.hangup',
])

/** What the peer sent that an `error` event can name by its `client_event_id`. */
export const SCREEN_INPUT_KINDS = [
	'resultSucceeded',
	'resultFailed',
	'resultSkipped',
	'resultInterrupted',
	'resultUnsupported',
	'inspectSkipped',
	'toolResult',
	'typedAsk',
	'inputNotice',
] as const
export type ScreenInputKind = (typeof SCREEN_INPUT_KINDS)[number]

/** How long before the error the named input went out. */
export const SCREEN_INPUT_AGES = ['lt100ms', 'lt1s', 'ge1s'] as const
export type ScreenInputAge = (typeof SCREEN_INPUT_AGES)[number]

/**
 * What the peer itself knows of the input an `error` event names: which kind it was, whether the
 * service had not yet accepted it, and how long ago it went out. Never the id.
 *
 * The peer forwards an `error` as a new object of its own, `{ type, error, [SCREEN_ERROR_INPUT] }`:
 * this field is always the peer's, never the service's. `kind` is `none` when the id names nothing
 * the peer still remembers; an input it no longer remembers is not pending.
 */
export const SCREEN_ERROR_INPUT = 'namzuInput'
export interface ScreenErrorInput {
	readonly kind: ScreenInputKind | 'none'
	readonly pending: boolean
	readonly age?: ScreenInputAge
}

/** Reads the peer's own note back, with every value from the closed lists above or not at all. */
export function screenErrorInput(event: Record<string, unknown>): ScreenErrorInput | undefined {
	const value = event[SCREEN_ERROR_INPUT]
	if (!value || typeof value !== 'object' || Array.isArray(value)) return
	const { kind, pending, age } = value as Record<string, unknown>
	if (kind !== 'none' && !SCREEN_INPUT_KINDS.includes(kind as ScreenInputKind)) return
	const known = SCREEN_INPUT_AGES.includes(age as ScreenInputAge)
		? (age as ScreenInputAge)
		: undefined
	return {
		kind: kind as ScreenErrorInput['kind'],
		pending: kind !== 'none' && pending === true,
		...(known && kind !== 'none' ? { age: known } : {}),
	}
}

/**
 * A voice service's error code or type, as a word it may be logged by: only a plain code word, and
 * `other` for anything else. Never the message or any other field of the error.
 */
export function serverCodeWord(value: unknown): string {
	return typeof value === 'string' && /^[a-z0-9_.]{1,64}$/u.test(value) ? value : 'other'
}

/**
 * Why a live click or text of a draft was refused, as the host, the engine or the helper said it:
 * `unsent` when this app refused it before the engine was asked. Anything else is `other`.
 */
export const DRAFT_INPUT_CAUSES = [
	'unsent',
	'unavailable',
	'busy',
	'frame',
	'locked',
	'owner',
	'app',
	'app_keys',
	'setting',
	'button',
	'text',
	'key',
	'path',
	'aborted',
	'read',
	'input',
	'bad_request',
	'unknown_command',
	'accessibility_denied',
	'visual_frame',
	'visual_owner',
	'visual_surface',
	'visual_input',
	'visual_secure',
	'visual_terminal',
	'visual_label',
	'visual_patch',
	'visual_event',
	'visual_path',
	'other',
] as const
export type DraftInputCause = (typeof DRAFT_INPUT_CAUSES)[number]

export function draftInputCause(cause: unknown): DraftInputCause {
	return DRAFT_INPUT_CAUSES.includes(cause as DraftInputCause)
		? (cause as DraftInputCause)
		: 'other'
}

/**
 * Which check of the helper refused a draft's field, the same words as `DRAFT_CHECKS` of
 * `@namzu/computer-use`, and `other` for a word this app does not know.
 */
export const DRAFT_CHECK_WORDS = [
	'capture_denied',
	'accessibility',
	'input_held',
	'input_changed',
	'secure_input',
	'no_window',
	'own_window',
	'owner_name',
	'not_terminal',
	'terminal_app',
	'process',
	'hit_failed',
	'hit_other_pid',
	'hit_other_window',
	'hit_not_field',
	'not_focused',
	'not_settable',
	'drawn_settable',
	'secure_field',
	'protected',
	'field_state',
	'modal',
	'dialog',
	'enclosure',
	'search_field',
	'chain',
	'field_bounds',
	'caret',
	'caret_moved',
	'selection',
	'visible_text',
	'value',
	'boundary_text',
	'prompt_row',
	'aim_row',
	'prompt_changed',
	'busy',
	'expired',
	'grant',
	'scale',
	'front_changed',
	'activation',
	'surface',
	'surface_changed',
	'press_changed',
	'event',
	'focus_timeout',
	'after_press',
	'other',
] as const
export type DraftCheckWord = (typeof DRAFT_CHECK_WORDS)[number]

/** The helper's check word of a refusal, if it named one. */
export function draftCheckWord(check: unknown): DraftCheckWord | undefined {
	if (typeof check !== 'string') return
	return DRAFT_CHECK_WORDS.includes(check as DraftCheckWord) ? (check as DraftCheckWord) : 'other'
}

/**
 * What became of a draft whose field the check could not confirm, in fixed words only: the helper's
 * check, the virtual click that may stand in for it, the text after it, and whether the command was
 * answered. Each one is always recorded, so a log can say which way a draft went.
 */
export type VoiceDraftRoute =
	| 'voiceDraftFocusCheck'
	| 'voiceDraftPressUncertain'
	| 'voiceDraftFallbackClick'
	| 'voiceDraftClickSent'
	| 'voiceDraftClickUncertain'
	| 'voiceDraftClickUnbound'
	| `voiceDraftClickRefused.${DraftInputCause}`
	| `voiceDraftTextRefused.${DraftInputCause}`
	| `voiceDraftAnswered.${'failed' | 'succeeded'}`
	| 'voiceDraftUnanswered'
	| `voiceDraftCheck.${DraftCheckWord}`

export const VOICE_DRAFT_ROUTES: readonly VoiceDraftRoute[] = [
	'voiceDraftFocusCheck',
	'voiceDraftPressUncertain',
	'voiceDraftFallbackClick',
	'voiceDraftClickSent',
	'voiceDraftClickUncertain',
	'voiceDraftClickUnbound',
	...DRAFT_INPUT_CAUSES.map((cause) => `voiceDraftClickRefused.${cause}` as const),
	...DRAFT_INPUT_CAUSES.map((cause) => `voiceDraftTextRefused.${cause}` as const),
	'voiceDraftAnswered.failed',
	'voiceDraftAnswered.succeeded',
	'voiceDraftUnanswered',
	...DRAFT_CHECK_WORDS.map((check) => `voiceDraftCheck.${check}` as const),
]
