/** A complete first response can take over four seconds after speech ends. */
export const VOICE_RESPONSE_WINDOW_MS = 6000
/** Upper bound for matching a complete command with the next local quiet blocks. */
export const COMMAND_SETTLE_MS = 750

/** A number marks settled speech. A live reading is local evidence of ongoing
 * strong input, never a settled turn or permission from the peer. A sustained
 * drop is separate from quiet and applies only to a single named selection. */
export type MicrophoneTurn = number | { speaking: number; live?: true; tail?: true }

/** A detail request checked by the host, bound to the originating media peer. */
export interface ScreenInspection {
	readonly sessionId: string
	readonly commandId: string
	readonly captureNtp: number
}

/** Whether the host ran the command, routed only to the original live display peer. The result the
 * service gets carries no words, only the status and the code: why a command failed is told beside
 * it, from `reason`. */
export type ScreenClickResult = {
	readonly sessionId: string
	readonly commandId: string
	readonly status: 'succeeded' | 'failed' | 'skipped' | 'interrupted'
	/** The reason for anything but success: `invalid_command`, `execution_failed`, `user_input`…
	 * A click's receipt has none; the peer gives it the one its status calls for. */
	readonly code?: ScreenResultCode
	/** What the host has to say of the command: notes of what the person did to drawings and panels,
	 * then why it did not run. It stays in the app. */
	readonly output?: string
	/** Why a failed command did not run, in one plain sentence without any note. */
	readonly reason?: string
	/** Modifier keys still held after a native command, by the service's names. Only a native command's
	 * result has it, also when it is empty. */
	readonly held?: readonly string[]
	/** When the command finished, in seconds of the host's monotonic clock, which `wait` uses. Only a
	 * result that succeeded has it. */
	readonly timestamp?: number
}

/** The person used the computer while a live session was on: what the live model is told, once for each
 * stretch of use. It names no key and nothing on the screen, only times of the host's monotonic clock. */
export type ScreenInputNotice = {
	readonly sessionId: string
	readonly nack: string
	readonly heldModifiers: readonly string[]
}

/** A key, system shortcut, text, click, wheel or drag input a live session asked for. The host adds the
 * shared screen. */
export type LiveModifierName = 'command' | 'control' | 'option' | 'shift' | 'fn'

export type LiveInputRequest =
	| {
			/** Only asks what a press or a key would reach, for the question to the person. Nothing is
			 * sent. */
			readonly kind: 'describe'
			/** A point of the shared screen, like a click's; absent for the window that has the keyboard. */
			readonly x?: number
			readonly y?: number
			readonly modifiers: readonly []
			readonly expiresAt: number
	  }
	| {
			/** A system shortcut by name. macOS takes it, whichever window has the keyboard. */
			readonly kind: 'hotkey'
			readonly name: 'spotlight' | 'space_left' | 'space_right'
			readonly modifiers: readonly []
			readonly expiresAt: number
	  }
	| {
			/** A named key, a modifier tapped on its own, or one character the helper finds on the layout. */
			readonly kind: 'key'
			readonly key: string
			readonly modifiers: readonly LiveModifierName[]
			readonly expiresAt: number
			/** The rest of a typed text: it goes only to the window that took the part before it. */
			readonly continues?: true
			/** Meant for the system search a shortcut of this session opened: that search or nothing. */
			readonly search?: true
			/** As for a click. */
			readonly holding?: number
	  }
	| {
			/** Typed into the field that has the keyboard, as Unicode. No control characters. */
			readonly kind: 'text'
			readonly text: string
			readonly modifiers: readonly []
			readonly expiresAt: number
			/** The only window the text may go to. Without it, the window that has the keyboard. */
			readonly window?: LiveTextWindow
			/** As for a key. */
			readonly continues?: true
			/** As for a key. */
			readonly search?: true
	  }
	| {
			/** One click without a control name, at a point of the shared screen, with the held keys. */
			readonly kind: 'click'
			readonly x: number
			readonly y: number
			readonly button?: 'left' | 'right' | 'middle'
			readonly modifiers: readonly LiveModifierName[]
			readonly expiresAt: number
			/** The name of what is held for it: not sent once that was let go. */
			readonly holding?: number
	  }
	| {
			readonly kind: 'scroll'
			readonly x: number
			readonly y: number
			readonly dy: number
			readonly dx: number
			readonly modifiers: readonly LiveModifierName[]
			readonly expiresAt: number
			/** As for a click. */
			readonly holding?: number
	  }
	| {
			/** One drag inside one window, sent whole: the button goes down at the first point, passes
			 * each later one and comes up at the last. Points of the shared screen, like a click's. A
			 * voice session drags with a held button instead. */
			readonly kind: 'drag'
			/** 2 to 32 points. */
			readonly path: readonly { readonly x: number; readonly y: number }[]
			/** Milliseconds for each leg between consecutive points, 0 to 5000 each and at most 10000
			 * together. 0 leaves the pace of that leg to the helper. */
			readonly durations: readonly number[]
			/** Left when absent. */
			readonly button?: 'left' | 'right' | 'middle'
			readonly modifiers: readonly LiveModifierName[]
			/** Bounds when the drag may start, not how long it lasts. */
			readonly expiresAt: number
	  }
	| {
			/** Puts a key or modifier down and leaves it down. The helper lets it go on its own when the
			 * lease is not renewed, among other ends. */
			readonly kind: 'hold'
			readonly key: string
			/** Names what the session holds. */
			readonly lease: number
			/** The first thing held under its lease. Without it the input adds to what the lease holds. */
			readonly opens?: true
			readonly modifiers: readonly LiveModifierName[]
			readonly expiresAt: number
	  }
	| {
			/** As for a held key, a mouse button at a point of the shared screen. */
			readonly kind: 'hold'
			readonly button: 'left' | 'right' | 'middle'
			readonly x: number
			readonly y: number
			readonly lease: number
			/** As for a held key. */
			readonly opens?: true
			readonly modifiers: readonly LiveModifierName[]
			readonly expiresAt: number
	  }
	| {
			/** The session's pointer to a point. With a lease its held button is dragged there, in `ms`
			 * or at the helper's pace; without one the app under it sees a pointer, for hover. */
			readonly kind: 'move'
			readonly x: number
			readonly y: number
			readonly ms?: number
			readonly lease?: number
			/** A hover without `lease`: the lease its held modifiers rely on. */
			readonly holding?: number
			readonly modifiers: readonly LiveModifierName[]
			readonly expiresAt: number
	  }
	| {
			/** Lets go of what is held under `lease`. Never refused for a screen or a grant that changed. */
			readonly kind: 'release'
			readonly lease: number
			/** Only for the release the model asked for: a dragged button comes up where it is. Otherwise it
			 * comes up where it went down, so that nothing is dropped. */
			readonly drop?: true
			readonly modifiers: readonly []
			readonly expiresAt: number
	  }

/** What the helper says it holds under the session's lease, and why it let something go, once it did. */
export interface LiveHeld {
	readonly keys: number
	readonly button: boolean
	readonly lost?: string
}

/** `refused` means nothing was sent. `uncertain` means the input may have gone out; for a drag move the
 * engine stopped partway, its `cause` says what stopped it (`drag_input` for the person's own input
 * or Escape, `drag_stopped` for a stop the session asked for, `drag_cut`, `drag_system`), and the
 * button was let go before the answer. */
/** The words by which the engine says which check refused an input, each counted in the log as it is. */
export const LIVE_REFUSAL_CHECKS = [
	// Before the helper was asked.
	'host_no_window',
	'host_own_window',
	// The window at the point.
	'no_window',
	'window_differs',
	'window_moved',
	'own_process',
	'app_protected',
	// The element at the point.
	'element_unreadable',
	'element_other_process',
	'element_other_window',
	'element_protected',
	'element_changing',
	'no_answer',
	// A menu bar item, the Dock, an open menu or a panel.
	'surface_own_process',
	'surface_protected_app',
	'surface_press',
	'surface_changing',
] as const
export type LiveRefusalCheck = (typeof LIVE_REFUSAL_CHECKS)[number]

export type LiveInputReply =
	| {
			readonly status: 'sent'
			/** For a click, the window it went to and that window's process, when the engine named both. */
			readonly hwnd?: number
			readonly pid?: number
			/** A key or shortcut left the system search with the keyboard. */
			readonly search?: true
			/** A key or shortcut showed another desktop. */
			readonly desktop?: true
			/** For a release: all is up, and something was let go before, or not where asked. Why. */
			readonly lost?: string
			/** For `describe`: what was read of the target. */
			readonly about?: {
				readonly app?: string
				readonly window?: string
				readonly hwnd?: number
				readonly control?: string
				readonly dialog?: string
				readonly button?: string
			}
	  }
	| {
			readonly status: 'refused'
			readonly cause: string
			/** A fixed code word for the check that refused, where the engine names one. */
			readonly check?: string
	  }
	| {
			readonly status: 'uncertain'
			readonly cause?: string
			/** For a text that stopped partway: how many of its UTF-16 units went out. */
			readonly typed?: number
	  }

/**
 * The window a live text is bound to: the one a live click just went to, and the app the model named
 * for it. The engine types nothing unless that window still has the keyboard and its app has that name.
 */
export interface LiveTextWindow {
	readonly hwnd: number
	readonly pid: number
	readonly app: string
}

/** A window number and its process as the engine takes them. */
export function liveWindowIds(hwnd: unknown, pid: unknown): boolean {
	return (
		typeof hwnd === 'number' &&
		Number.isSafeInteger(hwnd) &&
		hwnd > 0 &&
		hwnd <= 0xffffffff &&
		typeof pid === 'number' &&
		Number.isSafeInteger(pid) &&
		pid > 0 &&
		pid <= 0x7fffffff
	)
}

/** An app name as the engine takes it for a live text: a plain name, never words around it. */
export function liveTextApp(app: unknown): app is string {
	return (
		typeof app === 'string' &&
		app.trim() === app &&
		/^\p{L}[\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(app)
	)
}

/** Whether a live text's window is exactly what the engine takes, and nothing more. */
export function liveTextWindow(value: unknown): value is LiveTextWindow {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false
	const { hwnd, pid, app } = value as Record<string, unknown>
	return (
		Object.keys(value).sort().join(',') === 'app,hwnd,pid' &&
		liveWindowIds(hwnd, pid) &&
		liveTextApp(app)
	)
}

export type ScreenResultCode =
	| 'invalid_command'
	| 'execution_failed'
	| 'user_input'
	| 'stale_context'
	| 'turn_ended'

/** One explicit question for the display already being shared, never an action grant. */
export interface ScreenInput {
	readonly sessionId: string
	readonly eventId: string
	readonly text: string
	/** The person's approval of a blocked action: the service is told so by the input's id. */
	readonly approval?: true
}

/** The IPC receiver and diagnostic sink share this closed list. No IDs or sample values. */
export const SCREEN_VOICE_HEALTH_STAGES = [
	'firstPicture',
	'pictureFlow',
	'videoSourceIdle',
	'videoEncodeIdle',
	'videoSendIdle',
	'videoStatsUnknown',
	'commandDuringGap',
	'commandAfterGap',
	'inputBeforeReady',
	'listening',
	'firstBuffer',
	'silentInput',
	'screenStalled',
	'screenResumed',
	'endMicToggle',
	'endCancel',
	'endDone',
	'endFailure',
	'endHostStop',
	'endHostFailure',
	'endSessionEnded',
	'input',
	'turnBegan',
	'waiting',
	'low',
	'outbound',
	'stalled',
	'unanswered',
	'meterUnavailable',
	'meterStale',
	'speechActive',
	'quietPending',
	'speechExpired',
	'speechBrief',
	'quietReady',
	'noiseAdapted',
	'finishedReplaced',
	'speechRetracted',
	'speechRestored',
	'noiseSuppressionOn',
	'noiseSuppressionOff',
	'noiseSuppressionUnknown',
	'commandErrorSent',
	'commandErrorFailed',
	'foregroundDrop',
	'liveInput',
	'commandBeginMissing',
	'commandBeginSpeaking',
	'commandBeginSettled',
	'commandReadyMissing',
	'commandReadySpeaking',
	'commandReadySettled',
	'commandBothMissing',
	'commandBothSpeaking',
	'commandBothSettled',
	'commandEndsSpeech',
	/** One result the peer sent, by its status, and whether it carried words or a clock. */
	'resultSent.succeeded',
	'resultSent.failed',
	'resultSent.skipped',
	'resultSent.interrupted',
	'resultSent.unsupported',
	'resultSent.inspect',
	'resultHasOutput',
	'resultHasTimestamp',
	/** The peer told the model that the person used the computer. */
	'inputNoticeSent',
	/** The service asked for a tool, and was told that there is none. */
	'toolCallRefused',
	/** A sharper picture was not reported by the service in time. */
	'inspectUnconfirmed',
] as const
export type ScreenVoiceHealthStage = (typeof SCREEN_VOICE_HEALTH_STAGES)[number]

/** Whether the shared screen may be sent, for the Denied apps list. */
export interface ScreenDenied {
	/** The list names at least one application. */
	readonly listed: boolean
	/** An application on it that has a window on the shared display. */
	readonly app?: string
	/** The list or the windows cannot be read: nothing may be sent. */
	readonly unknown?: true
}

/** The bar can dictate on demand or listen until muted. It has no access to conversations or voice settings. */
/** What the person said about their other screens in a live session. */
export type ScreensChoice = 'all' | 'one'

/** The screens a share with others captures, by the numbers they are called by. In the order of
 * capture: the one sent large first. */
export interface ScreenSet {
	readonly screens: readonly number[]
	/** Each screen's size in its own pixels, in the same order. */
	readonly sizes: readonly { readonly width: number; readonly height: number }[]
}

/** The screen of this number is to be sent large. `only`: and the others not at all. */
export interface ScreenViewRequest {
	readonly request: number
	readonly number: number
	readonly only?: true
}

export interface ControlBarVoiceApi {
	screenAccess?(): Promise<{ appName: string; granted: boolean }>
	screenAccessAction?(action: 'settings' | 'reveal' | 'drag'): Promise<void>
	/** `others`: a live session, which also sees the other screens where the person said so. */
	// biome-ignore lint/suspicious/noConfusingVoidType: nothing comes back for one screen.
	screenVoicePrepare?(others?: boolean): Promise<ScreenSet | void>
	chooseScreens?(choice: ScreensChoice): void
	/** The screens that are in the page's picture, by number: said once they are captured, and again
	 * when a capture ends. The host points at no other. */
	screensShared?(numbers: readonly number[]): void
	onScreenView?(listener: (view: ScreenViewRequest) => void): () => void
	/** The page's answer to a view request: whether the picture now shows that screen large. */
	screenViewed?(request: number, shown: boolean): void
	/** Read now: the windows are looked at after this is asked. */
	screenDenied?(): Promise<ScreenDenied>
	/** A share answered that there is no list has to ask again; its picture waits for the answer. */
	onScreenDeniedChanged?(listener: () => void): () => void
	screenVoiceStart?(offer: string): Promise<string>
	screenVoiceReady?(): Promise<boolean>
	/** The connection of a live session was lost and a new one is to take over. False when there is
	 * nothing that a new one could take over. */
	screenVoiceLost?(): Promise<boolean>
	/** The host saw the live screen session end in a way a new one may take over. `startOver`: also
	 * one that had not yet listened. */
	onScreenVoiceLost?(listener: (startOver?: boolean) => void): () => void
	/** What the service is to be told of an update of its own memory. */
	onScreenMemory?(listener: (reply: ScreenMemoryReply) => void): () => void
	screenVoiceAsk?(text: string): Promise<ScreenInput>
	/** Words typed for the running live work. They act as speech does. */
	screenVoiceType?(text: string): Promise<ScreenInput>
	/** The person's approval of the blocked action on the card: the words to send for it. */
	screenVoiceApprove?(cardId: string): Promise<ScreenInput>
	/** The blocked action's card was dismissed, or whether its approval was sent. */
	screenVoiceBlocked?(cardId: string, outcome: 'dismissed' | 'sent' | 'unsent'): void
	/** Typed words the host handed out did not leave the bar. */
	screenVoiceUnsent?(eventId: string): void
	/** Local loss of picture continuity can only invalidate a pending selection. */
	screenPictureGap?(sessionId: string): void
	/** Local microphone evidence only. Never carry a remote event or any audio. */
	screenSpeechSettled?(
		turn: number | { speaking: number; tail: true },
		size: { width: number; height: number } | undefined,
		sessionId: string,
	): void
	onScreenVoiceAnswer?(
		listener: (result: { eventId: string; answered: boolean }) => void,
	): () => void
	/** Optional locally measured picture dimensions, separate from the remote event. */
	screenVoiceEvent?(
		data: unknown,
		microphoneTurn?: MicrophoneTurn,
		size?: { width: number; height: number },
		/** Restrict this peer to reviewed actions after a missing response. */
		reviewOnly?: true,
	): undefined | Promise<boolean>
	screenVoiceHealth?(stage: ScreenVoiceHealthStage): void
	onScreenInspect?(listener: (request: ScreenInspection) => void): () => void
	onScreenClickResult?(listener: (result: ScreenClickResult) => void): () => void
	/** The host answered a command of the live session. `plannedAt` is when the picture it was planned
	 * on was taken, where that is known. */
	onScreenVoiceActed?(listener: (plannedAt?: number) => void): () => void
	onScreenInputNotice?(listener: (notice: ScreenInputNotice) => void): () => void
	screenQuestionStart?(offer: string, question: string): Promise<string>
	screenQuestionEvent?(data: unknown): void
	/** `result`: whether an answer is shown, or what to say instead where the reason is known. */
	onScreenQuestionEnded?(listener: (result: boolean | string) => void): () => void
	planVoiceStart?(offer: string, confirmed: true, language?: string): Promise<string>
	onPlanProgress?(listener: (final?: boolean | 'handled') => void): () => void
	voiceStart(continuous?: boolean): Promise<void>
	voiceAudio(samples: Float32Array): Promise<void>
	/** The microphone of this voice is open and listening. */
	voiceListening?(): void
	voiceStop(): Promise<string>
	/** Whether nothing that voice asked for is still under way in the app, typing and clicks
	 * included. A muted voice asks before it ends by itself. */
	voiceAtRest?(): Promise<boolean>
	/** `done`: a muted voice ends by itself, so what it last answered and drew stays. */
	voiceCancel(done?: boolean): Promise<void>
	onVoiceTranscript?(listener: (text: string, dictation?: number) => void): () => void
	onVoiceFailed(listener: (message: string) => void): () => void
}

/** How a message about a used-up allowance begins; what follows says when to come back. */
const PLAN_LIMIT = 'Your ChatGPT usage limit was reached.'

export const BAR_VOICE_MESSAGES = {
	screenAccess: 'Allow Screen & System Audio Recording in macOS Settings.',
	accessibility: 'Turn on Accessibility for Namzu Computer Use in macOS Settings.',
	// The same switch, as macOS 27 names it.
	deviceControl: 'Turn on Device Control and Data Access for Namzu Computer Use in macOS Settings.',
	screenUnavailable: 'Could not start screen sharing. Focus the control bar and try again.',
	plan: 'Couldn’t start subscription voice. Check your connection and try again.',
	planCodex: 'Codex CLI was not found. Install Codex CLI to use subscription voice.',
	planAccount: 'Sign in to Codex with a supported ChatGPT subscription to use voice.',
	planSwitched: 'The ChatGPT sign-in changed, so voice ended. Start voice input again.',
	planUnidentified:
		'Namzu couldn’t confirm which ChatGPT workspace this is, so voice ended. Start voice input again.',
	planTransport: 'The subscription voice connection was lost. Try again.',
	planRefused: 'The voice service refused the request, so voice ended. Start voice input again.',
	planAllowance: `${PLAN_LIMIT} Try voice again later.`,
	reconnect: 'Couldn’t reconnect voice. Start voice input again.',
	planHandoff:
		'The voice service started a separate task. Listening stopped to avoid running it twice.',
	microphone: 'Allow microphone access in your system settings, then try again.',
	setup: 'Download voice input in Settings → Desktop app to use the microphone.',
	deniedChanged: 'Your Denied apps list changed. Ask again.',
	focus: 'Focus the control bar before speaking.',
	busy: 'A voice request is already in progress.',
	ended: 'Voice input has stopped. Try again.',
	audio: 'The microphone audio was interrupted. Try again.',
	offline: 'Local listening stopped responding. Try again.',
	silence: 'No speech was recognized. Try speaking again.',
	limit: 'The spoken request was too long. Try a shorter one.',
	typedLimit: 'That question is too long for the screen session. Shorten it and try again.',
} as const

const DAY_MS = 24 * 60 * 60 * 1000
/** A moment further ahead than this is not believed. */
const LONGEST_WAIT_MS = 62 * DAY_MS

/** What a used-up allowance says: when voice is available again, in the person's own clock, where the
 * refusal said so, and otherwise only that it is used up. */
export function planAllowanceMessage(resetsAt?: unknown, now: number = Date.now()): string {
	if (typeof resetsAt !== 'number' || !(resetsAt > now && resetsAt - now <= LONGEST_WAIT_MS))
		return BAR_VOICE_MESSAGES.planAllowance
	const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(
		resetsAt,
	)
	if (resetsAt - now <= DAY_MS) return `${PLAN_LIMIT} Voice is available again at ${time}.`
	const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(resetsAt)
	return `${PLAN_LIMIT} Voice is available again on ${day} at ${time}.`
}

export function isPlanAllowance(message: string): boolean {
	return message.startsWith(PLAN_LIMIT)
}

/** The bar's own message that `text` ends with, as an error that crossed a process boundary does. */
export function barVoiceMessage(text: string): string | undefined {
	const limit = text.indexOf(PLAN_LIMIT)
	if (limit >= 0) return text.slice(limit)
	return Object.values(BAR_VOICE_MESSAGES).find((message) => text.endsWith(message))
}

/** When a refusal of the voice service says the allowance comes back, in ms. Read only from the
 * fields it carries, also where they are quoted inside an error's text; never guessed. */
export function refusalReset(refusal: unknown, now: number = Date.now()): number | undefined {
	const fields = refusal && typeof refusal === 'object' ? (refusal as Record<string, unknown>) : {}
	const quoted = (name: string) =>
		typeof refusal === 'string'
			? Number(new RegExp(`${name}\\\\?"?\\s*:\\s*(\\d{1,12})`, 'u').exec(refusal)?.[1])
			: Number(typeof fields[name] === 'number' ? fields[name] : Number.NaN)
	const at = quoted('resets_at')
	if (Number.isFinite(at) && at > 0) return at * 1000
	const after = quoted('resets_in_seconds')
	return Number.isFinite(after) && after > 0 ? now + after * 1000 : undefined
}

export interface ScreenMemoryReply {
	/** The live session whose memory it is. */
	readonly sessionId: string
	readonly answer: {
		readonly type: 'memory.updated'
		readonly event_id: string
		readonly update_id: string
		readonly outcome: 'committed' | 'rejected'
		readonly revision: number
		readonly reason?: string
	}
}

/** What a live screen session that takes over is told about the one that was lost. */
export interface ScreenResume {
	/** What the person typed for the live work, once the service had taken it: the newest message. */
	readonly request?: string
	/** What they typed before it, oldest first. */
	readonly before?: readonly string[]
	/** The last task the lost session was given, in the live model's words. */
	readonly task?: string
	/** The title the live model gave its work. */
	readonly title?: string
	/** A typed question that got no answer. */
	readonly typed?: string
	/** The person stopped the work and has asked for nothing since. */
	readonly stopped?: boolean
	readonly done: readonly string[]
	/** Under way when the connection was lost: it may or may not have happened. */
	readonly unsure: readonly string[]
	/** Something was under way, or had just been. */
	readonly unfinished: boolean
}

/** The service takes at most this many UTF-8 bytes of typed text in one event. */
export const SCREEN_TYPED_BYTES = 8192
/** What marks the Ask button's message as a question. Any other typed message is a request. */
export const SCREEN_ASK_MARK =
	'Question only: answer it with a reply or a clarify, and do nothing else.\n'

/** What listens for whose a key is while a live session runs, for diagnostics. */
export const KEY_LISTENERS = ['tap', 'monitor', 'none'] as const
/** How the helper saw a key of the person's: posted by another process, by none, or counted by macOS
 * and seen by nothing. */
export const KEY_SOURCES = ['foreign', 'unmarked', 'unseen'] as const
export const KEY_KINDS = ['deletion', 'selection', 'movement', 'shortcut', 'other'] as const
