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

/** Whether the host ran the command, routed only to the original live display peer. */
export type ScreenClickResult = {
	readonly sessionId: string
	readonly commandId: string
	readonly status: 'succeeded' | 'failed' | 'skipped' | 'interrupted'
	/** the live service's reason, for a native command: `invalid_command`, `execution_failed`, `user_input`… */
	readonly code?: ScreenResultCode
	/** Modifier keys still held after a native command, by the live service's names. */
	readonly held?: readonly string[]
	/** Why a native command did not run, for the model. Never screen content. */
	readonly output?: string
	/** When a native command finished, in seconds of the host's monotonic clock, which `wait` uses. */
	readonly timestamp?: number
}

/** A key, text, click, wheel or drag input a live session asked for. The host adds the shared screen. */
export type LiveModifierName = 'command' | 'control' | 'option' | 'shift' | 'fn'

export type LiveInputRequest =
	| {
			/** A named key, a modifier tapped on its own, or one character the helper finds on the layout. */
			readonly kind: 'key'
			readonly key: string
			readonly modifiers: readonly LiveModifierName[]
			readonly expiresAt: number
	  }
	| {
			/** Typed into the field that has the keyboard, as Unicode. No control characters. */
			readonly kind: 'text'
			readonly text: string
			readonly modifiers: readonly []
			readonly expiresAt: number
	  }
	| {
			/** One click without a control name, at a point of the shared screen, with the held keys. */
			readonly kind: 'click'
			readonly x: number
			readonly y: number
			readonly button?: 'left' | 'right' | 'middle'
			readonly modifiers: readonly LiveModifierName[]
			readonly expiresAt: number
	  }
	| {
			readonly kind: 'scroll'
			readonly x: number
			readonly y: number
			readonly dy: number
			readonly dx: number
			readonly modifiers: readonly LiveModifierName[]
			readonly expiresAt: number
	  }
	| {
			/** One drag inside one window, sent whole: the button goes down at the first point, passes
			 * each later one and comes up at the last. Points of the shared screen, like a click's. */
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

/** `refused` means nothing was sent. `uncertain` means the input may have gone out; for a drag the
 * engine stopped partway, its `cause` says what stopped it (`drag_input` for the person's own input
 * or Escape, `drag_stopped` for a stop the session asked for, `drag_cut`, `drag_system`), and the
 * button was let go before the answer. */
export type LiveInputReply =
	| { readonly status: 'sent' }
	| { readonly status: 'refused'; readonly cause: string }
	| { readonly status: 'uncertain'; readonly cause?: string }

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
	'endFailure',
	'endHostStop',
	'endHostFailure',
	'endSessionEnded',
	'input',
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
	'noiseSuppressionOn',
	'noiseSuppressionOff',
	'noiseSuppressionUnknown',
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
] as const
export type ScreenVoiceHealthStage = (typeof SCREEN_VOICE_HEALTH_STAGES)[number]

/** The bar can dictate on demand or listen until muted. It has no access to conversations or voice settings. */
export interface ControlBarVoiceApi {
	screenAccess?(): Promise<{ appName: string; granted: boolean }>
	screenAccessAction?(action: 'settings' | 'reveal' | 'drag'): Promise<void>
	screenVoicePrepare?(): Promise<void>
	screenVoiceStart?(offer: string): Promise<string>
	screenVoiceReady?(): Promise<boolean>
	screenVoiceAsk?(text: string): Promise<ScreenInput>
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
	screenQuestionStart?(offer: string, question: string): Promise<string>
	screenQuestionEvent?(data: unknown): void
	onScreenQuestionEnded?(listener: (success: boolean) => void): () => void
	planVoiceStart?(offer: string, confirmed: true, language?: string): Promise<string>
	onPlanProgress?(listener: (final?: boolean | 'handled') => void): () => void
	voiceStart(continuous?: boolean): Promise<void>
	voiceAudio(samples: Float32Array): Promise<void>
	voiceStop(): Promise<string>
	voiceCancel(): Promise<void>
	onVoiceTranscript?(listener: (text: string, dictation?: number) => void): () => void
	onVoiceFailed(listener: (message: string) => void): () => void
}

export const BAR_VOICE_MESSAGES = {
	screenAccess: 'Allow Screen & System Audio Recording in macOS Settings.',
	screenUnavailable: 'Could not start screen sharing. Focus the control bar and try again.',
	plan: 'Couldn’t start subscription voice. Check your connection and try again.',
	planCodex: 'Codex CLI was not found. Install Codex CLI to use subscription voice.',
	planAccount: 'Sign in to Codex with a supported ChatGPT subscription to use voice.',
	planTransport: 'The subscription voice connection was lost. Try again.',
	planHandoff:
		'The voice service started a separate task. Listening stopped to avoid running it twice.',
	consent: 'Set up voice input and allow microphone access in Settings → Desktop.',
	setup: 'Download voice input in Settings → Desktop to use the microphone.',
	focus: 'Focus the control bar before speaking.',
	busy: 'A voice request is already in progress.',
	ended: 'Voice input has stopped. Try again.',
	audio: 'The microphone audio was interrupted. Try again.',
	offline: 'Local listening stopped responding. Try again.',
	silence: 'No speech was recognized. Try speaking again.',
	limit: 'The spoken request was too long. Try a shorter one.',
	typedLimit: 'That question is too long for the screen session. Shorten it and try again.',
} as const

/** The service takes at most this many UTF-8 bytes of typed text in one event checks. */
export const SCREEN_TYPED_BYTES = 8192
