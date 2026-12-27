import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
	COMMAND_SETTLE_MS,
	type ControlBarVoiceApi,
	type MicrophoneTurn,
	type ScreenInput,
	type ScreenSet,
	type ScreenViewRequest,
	type ScreenVoiceHealthStage,
	barVoiceMessage,
	isPlanAllowance,
	BAR_VOICE_MESSAGES as messages,
} from '../shared/control-bar-voice.js'
import {
	type ScreenVoiceActivity,
	ScreenVoiceFeedback,
	prepareMicrophoneObserver,
} from './control-bar-turns.js'
import { REQUEST_LIMIT } from './control-task-queue.js'
import { PlanVoicePeer } from './plan-voice-peer.js'
import { type ScreenHidden, gateScreen, holdPicture } from './screen-denied-gate.js'
import { type CapturedScreen, type ScreenComposite, composeScreens } from './screen-strip.js'
import { SCREEN_MAX_FPS } from './screen-video-detail.js'
import {
	type CaptureEnvironment,
	CaptureError,
	VoiceCapture,
	browserEnvironment,
} from './voice-capture.js'
import { VOICE_CUE_MS, playVoiceCue } from './voice-cue.js'

export type ControlBarVoicePhase = 'off' | 'starting' | 'listening' | 'transcribing'

interface VoiceCallbacks {
	continuous?: boolean
	screenShareAvailable?: boolean
	fullAccess?: boolean
	feedbackBlocked?: boolean
	feedbackResult?: string
	/** False when the person switched the voice sounds off. */
	sounds?: boolean
	/** The person is typing in the bar. */
	typing?: boolean
	/** The bar has no task, request or question under way. */
	atRest?: boolean
	/** The answer in words to what was last said. */
	spokenReply?: string
	/** The name of the chosen microphone; absent is the system default. */
	microphone?: string
	onActivity?(activity?: ScreenVoiceActivity): void
	onLevel?(height: number): void
	onTranscript(text: string, dictation?: number): void
	onRepeat?(): void
	/** Typed words the connection was lost over before it was known that they arrived. */
	onUnconfirmed?(words: string): void
	/** Why nothing of the shared screen goes out, or that it does again. */
	onScreenHidden?(hidden: ScreenHidden): void
	onScreenShare?(active: boolean): void
	/** The microphone in use delivers nothing for a moment, or does again. */
	onMicrophone?(away: boolean): void
	/** The person muted the microphone, or no longer does. */
	onMuted?(muted: boolean): void
	/** Seconds until the next attempt to reconnect, 0 while one is under way, nothing once over. */
	onReconnect?(seconds: number | undefined): void
	/** `muted`: the person had muted the voice that failed. */
	onError(message: string, needsSetup: boolean, muted?: boolean): void
}

interface CaptureRun {
	/** Stops asking whether a share without a Denied apps list has one now. */
	unwatch?: () => void
	/** A selected stream is ours to release until ownership passes to PlanVoicePeer. */
	selecting?: MediaStream
	continuous: boolean
	shareScreen: boolean
	capture?: VoiceCapture
	peer?: PlanVoicePeer
	/** A subscription session's way to the service; a new connection goes the same way. */
	signal?: (offer: string) => Promise<string>
	screenEvents?: AbortController
	feedback?: ScreenVoiceFeedback
	hostStarted: boolean
	pending: Set<Promise<void>>
	/** Track live turns as soon as the sender starts, even during the handshake. */
	listening: boolean
	/** The mode at capture start. A mode change retires this run's speech metadata. */
	turnAccess?: boolean
	retireTurn?: (reason: 'question' | 'gap' | 'picture') => void
	/** The person sent typed words: what follows answers them, as it would speech. */
	typedTurn?: () => void
	screenReady?: boolean
	screenStalled?: boolean
	onBuffer?: (quiet: boolean) => void
	resetAudioCheck?: () => void
	asking?: boolean
	/** The shared display and the microphone of a screen session. A new connection takes them over. */
	screen?: MediaStream
	/** Set when `screen` is several screens in one picture. */
	composite?: ScreenComposite
	/** Stops hearing which screen is to be sent large. */
	unview?: () => void
	microphone?: MediaStream
	/** Changes when a connection is given up, so that nothing still under way for it applies. */
	generation: number
	/** The host has accepted the connection, so losing it is answered with a new one. */
	established?: boolean
	/** Attempts to reconnect since the last connection that held. */
	attempts: number
	listeningSince?: number
	/** Listening has begun: its end is to be heard. */
	heard?: boolean
	/** The microphone delivers nothing for now. */
	away?: boolean
	/** The person's own mute. It lasts across reconnects, and only they lift it. */
	muted?: boolean
	/** Muted by the voice this one took over from. The person has just asked for this one, as with a
	 * share, so it does not end by itself until they mute it. */
	carried?: boolean
	/** Muted and nothing under way: voice ends when this runs out. */
	rest?: ReturnType<typeof setTimeout>
	/** Until when the answer to what was said before the mute may still come. */
	answerBy?: number
	/** When an answer in words last came. */
	repliedAt?: number
	/** Stops the level meter of a subscription voice that shares no screen. */
	meter?: AbortController
	/** The level last drawn of a voice that shares no screen. */
	level?: number
	/** The start sound is playing and the microphone is held back until it is over. */
	cueing?: ReturnType<typeof setTimeout>
	/** Counting down to the next attempt. */
	waiting?: boolean
	retry?: ReturnType<typeof setTimeout>
}

// The host parses the payload. Only the text stream can use live speech
// evidence or bind a local utterance to a reviewed draft preview.
function textUpdate(update: unknown) {
	if (!update || typeof update !== 'object' || !('op' in update)) return false
	if (update.op === 'begin')
		return 'command_type' in update && update.command_type === 'computer.text'
	if (update.op === 'delta') return 'field' in update && update.field === 'text'
	if (update.op !== 'ready' || !('command' in update)) return false
	const { command } = update
	return (
		!!command &&
		typeof command === 'object' &&
		'type' in command &&
		command.type === 'computer.text'
	)
}

/** A typed question reads one still screen: a few pictures a second are enough. */
const QUESTION_FRAME_RATE = { ideal: 3, max: 5 }
/** A live conversation follows the screen as it changes. The capture cannot be
 * raised later, so it is asked for at this rate from the start. */
const LIVE_FRAME_RATE = { ideal: SCREEN_MAX_FPS, max: SCREEN_MAX_FPS }
/** A screen that is only shown small needs a new picture now and then. */
const IDLE_FRAME_RATE = { max: 1 }

function displayRequest(frameRate: MediaTrackConstraints['frameRate']): DisplayMediaStreamOptions {
	return {
		audio: false,
		video: { frameRate, width: { ideal: 2720 }, height: { ideal: 2720 } },
	}
}

export const SCREEN_CAPTURE = displayRequest(QUESTION_FRAME_RATE)
const LIVE_SCREEN_CAPTURE = displayRequest(LIVE_FRAME_RATE)
/** Preserve the source aspect ratio while keeping the capture affordable to encode. */
export function screenCaptureSize(
	width: number,
	height: number,
): { width: number; height: number } | undefined {
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
		return undefined
	const scale = Math.min(1, 2720 / Math.max(width, height), Math.sqrt(2_500_000 / (width * height)))
	return {
		width: Math.max(1, Math.floor(width * scale)),
		height: Math.max(1, Math.floor(height * scale)),
	}
}

export function constrainScreenCapture(
	screen: MediaStream,
	/** `idle`: a screen of a share with several that is not the large one now. */
	mode?: 'voice' | 'idle',
	/** The display's own size, where the capture is not of the bar's display. */
	known?: { readonly width: number; readonly height: number },
): Promise<void> | undefined {
	const track = screen.getVideoTracks()[0]
	const settings = track?.getSettings?.()
	const display = typeof window === 'undefined' ? undefined : window.screen
	const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
	// Chromium can echo the square getDisplayMedia ideals before the first frame.
	// The host binds this track to the bar's display. Use its actual aspect ratio
	// instead of budgeting pixels against a placeholder (e.g. 2720 × 2720).
	const placeholder =
		settings?.width === settings?.height &&
		display?.width &&
		display.height &&
		display.width !== display.height
	const size = screenCaptureSize(
		known?.width || (!placeholder && settings?.width) || (display?.width ?? 0) * ratio,
		known?.height || (!placeholder && settings?.height) || (display?.height ?? 0) * ratio,
	)
	if (!size || !track?.applyConstraints) return
	const constraints = {
		width: { ideal: size.width, max: size.width },
		height: { ideal: size.height, max: size.height },
		frameRate:
			mode === 'voice' ? LIVE_FRAME_RATE : mode === 'idle' ? IDLE_FRAME_RATE : QUESTION_FRAME_RATE,
	}
	const normal = () => track.applyConstraints(constraints).catch(() => {})
	if (!mode) return normal()
	// Only a live conversation needs new pictures while the display is still.
	// A minimum is allowed on the granted track, never in the initial capture request.
	return track
		.applyConstraints({
			...constraints,
			frameRate: { ...constraints.frameRate, min: mode === 'voice' ? 2 : 1 },
		})
		.catch(() => {
			if (track.readyState !== 'ended') return normal()
		})
}

const SCREEN_ENDED = 'Screen sharing ended. Start voice input again.'
const MICROPHONE_START_MS = 3000
/** How long until a share whose first connection still opens is given its gate. */
const FIRST_CONNECTION_MS = 500
const NO_INPUT = 'Could not start microphone input. Check your input device and try again.'
/** A muted voice with nothing under way ends this long after the last thing that happened. */
const MUTED_SETTLE_MS = 1_500
/** How long the answer to what was said just before a mute is waited for. */
const MUTED_ANSWER_MS = 6_000
/** An answer given while a task runs goes with the voice: it is on the bar this long first. */
const MUTED_REPLY_MS = 10_000
/** A lost screen session is opened again after 1, 2, 4, 8, 10 and 10 seconds, then voice ends. */
const RECONNECT_ATTEMPTS = 6
const RECONNECT_LONGEST_S = 10
/** A connection that listened this long had recovered: its loss starts the waits over. */
const RECONNECT_STEADY_MS = 30_000
/** Another attempt cannot change these answers, nor a used-up allowance. */
const FINAL_REFUSALS: readonly string[] = [
	messages.planAccount,
	messages.planSwitched,
	messages.setup,
	messages.screenAccess,
	messages.planCodex,
	messages.planRefused,
	messages.microphone,
]

/** Why the shared display can no longer serve a new connection. A microphone that went away is
 * opened again by the connection that takes over. */
function sourceLost(run: CaptureRun): string | undefined {
	if (run.screen?.getVideoTracks()[0]?.readyState === 'ended') return SCREEN_ENDED
	return undefined
}

export function failureMessage(error: unknown, fallback: string = messages.ended): string {
	if (error instanceof CaptureError) {
		return error.kind === 'denied' ? messages.microphone : error.message
	}
	// A rejected preload promise can cross isolated worlds without its Error prototype.
	const detail =
		error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
			? error.message
			: ''
	return barVoiceMessage(detail) ?? fallback
}

/** A sent picture's size as the host reads it: of the large screen, where it holds several. */
function measured<Size extends { readonly width: number; readonly height: number }>(
	composite: ScreenComposite | undefined,
	size: Size | undefined,
) {
	return size && composite ? composite.measure(size) : size
}

/** The size with the time the picture was last established again, when it was after a gap. */
function withBoundary<Size extends object>(
	peer: PlanVoicePeer | undefined,
	size: Size | undefined,
) {
	const since = peer?.pictureSince
	return size && since !== undefined ? { ...size, since } : size
}

/** Mounting the bar only subscribes to failures. A button press starts one capture. */
export class ControlBarVoiceController {
	private current: CaptureRun | undefined
	private typing = false
	/** The bar shows nothing under way: no task, request or question. */
	private idle = false
	/** Until when the end sound still plays. */
	private soundEnds = 0

	constructor(
		private readonly api: ControlBarVoiceApi,
		private readonly callbacks: VoiceCallbacks & {
			onPhase(phase: ControlBarVoicePhase): void
		},
		private readonly environment: (
			deviceId?: string,
			name?: string,
		) => CaptureEnvironment = browserEnvironment,
		private readonly play: (kind: 'start' | 'end') => boolean = playVoiceCue,
	) {}

	/** The person is typing, or no longer is. Nothing from the microphone is sent while they do. */
	hold = (typing: boolean): void => {
		if (typing === this.typing) return
		this.typing = typing
		if (this.current) this.applyHold(this.current)
	}

	/** The bar has something under way, or no longer does. */
	atRest = (idle: boolean): void => {
		if (idle === this.idle) return
		this.idle = idle
		if (this.current) this.rest(this.current)
	}

	/** An answer in words is on the bar now. */
	replied = (): void => {
		const run = this.current
		if (!run) return
		run.repliedAt = performance.now()
		run.answerBy = undefined
		this.rest(run)
	}

	/** Something came of the session: what is still to come of it is waited for again. */
	private stirred(run: CaptureRun): void {
		if (this.current !== run) return
		run.answerBy = undefined
		this.rest(run)
	}

	/** A muted voice with nothing left to do ends by itself, so that muting is enough to be done.
	 * It waits for what was said before the mute to be answered and for running work to end. */
	private rest(run: CaptureRun): void {
		clearTimeout(run.rest)
		run.rest = undefined
		if (this.current !== run || !run.muted || run.carried || !run.heard || !this.idle) return
		const now = performance.now()
		const at = Math.max(
			now + MUTED_SETTLE_MS,
			run.answerBy ?? 0,
			run.repliedAt === undefined ? 0 : run.repliedAt + MUTED_REPLY_MS,
		)
		run.rest = setTimeout(() => void this.finishMuted(run), at - now)
	}

	private async finishMuted(run: CaptureRun): Promise<void> {
		run.rest = undefined
		const { generation } = run
		// The host alone knows of typing and clicks that are still going out.
		const rested = (await this.api.voiceAtRest?.().catch(() => false)) ?? true
		// Unmuted, ended or stirred while it answered.
		if (this.current !== run || !run.muted || !this.idle || run.rest !== undefined) return
		// An answer about a session that was lost since says nothing of the one that takes over.
		if (!rested || run.generation !== generation) return this.rest(run)
		this.end('endDone')
	}

	/** The level of a voice that shares no screen, in the steps the shared screen's meter draws. */
	private drawLevel(run: CaptureRun, rms: number): void {
		if (this.current !== run) return
		const height = Math.round(Math.min(1, Math.sqrt(rms * 12)) * 16) / 16
		if (height === (run.level ?? 0)) return
		run.level = height
		this.callbacks.onLevel?.(height)
	}

	/** Another microphone was chosen while a live session listens. */
	followMicrophone = (): void => {
		const run = this.current
		if (run?.capture && run.continuous && run.listening) void this.reopenCapture(run)
		else run?.peer?.followMicrophone()
	}

	/** Local listening opens the chosen microphone anew: the one in use would go on being heard. */
	private async reopenCapture(run: CaptureRun): Promise<void> {
		const before = run.capture
		const next: VoiceCapture = new VoiceCapture(
			this.environment(undefined, this.callbacks.microphone),
			(samples) => {
				if (run.capture === next) this.send(run, samples)
			},
			(error) => {
				if (run.capture === next) this.fail(run, failureMessage(error))
			},
			() => this.held(run),
		)
		run.capture = next
		before?.stop()
		try {
			await next.start()
		} catch (error) {
			if (run.capture === next) this.fail(run, failureMessage(error))
			return
		}
		// Ended, or chosen again, while it opened.
		if (this.current !== run || run.capture !== next || !run.listening) next.stop()
	}

	/** Milliseconds the end sound still needs, for a window that is about to close. */
	cueLeft = (): number => Math.max(0, Math.ceil(this.soundEnds - performance.now()))

	private held(run: CaptureRun): boolean {
		return this.typing || !!run.muted || run.cueing !== undefined
	}

	/** Whether what was said and not yet used goes with the hold. */
	private discards(run: CaptureRun): boolean {
		return this.typing || !!run.muted
	}

	private applyHold(run: CaptureRun): void {
		// What was said before the typing or the mute and not yet used goes with it.
		run.peer?.hold(this.held(run), this.discards(run))
		// A level, a wait or a counter from before says nothing about what is sent now.
		if (this.discards(run)) run.feedback?.reset()
		if (this.held(run)) this.drawLevel(run, 0)
		run.resetAudioCheck?.()
	}

	/** Listening begins. The first time, the start sound plays with the microphone held back until it
	 * is over, and only then does the bar say that it listens. */
	private listen(run: CaptureRun): void {
		const first = !run.heard
		run.heard = true
		if (first) this.api.voiceListening?.()
		if (!first || this.callbacks.sounds === false || !this.play('start')) {
			this.callbacks.onPhase('listening')
			this.rest(run)
			return
		}
		run.cueing = setTimeout(() => {
			run.cueing = undefined
			if (this.current !== run) return
			this.applyHold(run)
			this.callbacks.onPhase('listening')
			this.rest(run)
		}, VOICE_CUE_MS)
		this.applyHold(run)
	}

	private microphoneAway(run: CaptureRun, away: boolean): void {
		if (!!run.away === away) return
		run.away = away
		this.callbacks.onMicrophone?.(away)
	}

	/** The end sound, once, and only for a run that was listening. */
	private hush(run: CaptureRun): void {
		clearTimeout(run.cueing)
		run.cueing = undefined
		if (!run.heard) return
		run.heard = false
		if (this.callbacks.sounds !== false && this.play('end'))
			this.soundEnds = performance.now() + VOICE_CUE_MS
	}

	connect(): () => void {
		const unsubscribe = this.api.onVoiceFailed((message) => {
			if (!message || message === 'Voice input stopped.') this.end('endHostStop')
			else if (this.current) this.fail(this.current, message, 'endHostFailure')
		})
		const unsubscribeLost = this.api.onScreenVoiceLost?.((startOver) => {
			if (this.current) this.lose(this.current, startOver === true)
		})
		const unsubscribeMemory = this.api.onScreenMemory?.((reply) =>
			this.current?.peer?.memoryReply(reply),
		)
		const unsubscribeProgress = this.api.onPlanProgress?.((final = false) => {
			const run = this.current
			if (!run?.peer || !run.listening || run.shareScreen) return
			run.peer.transcriptProgress(final === true || final === 'handled')
			if (final) run.feedback?.written()
			if (final === true) this.callbacks.onRepeat?.()
		})
		const unsubscribeText = this.api.onVoiceTranscript?.((text, dictation) => {
			if (
				!this.current?.continuous ||
				!this.current.listening ||
				this.current.shareScreen ||
				!text.trim()
			)
				return
			// Also one that ends after a mute: it was said before it, nothing of the microphone is
			// sent from the press on.
			const run = this.current
			run.peer?.transcriptProgress(true)
			run.feedback?.written()
			this.stirred(run)
			this.callbacks.onTranscript(text.trim(), dictation)
		})
		return () => {
			unsubscribeProgress?.()
			unsubscribeText?.()
			unsubscribeLost?.()
			unsubscribeMemory?.()
			unsubscribe()
			this.cancel()
		}
	}

	disableContinuous(): void {
		if (this.current?.continuous) this.cancel()
	}

	disableScreenShare(): void {
		if (this.current?.shareScreen) this.cancel()
	}

	syncAccess(fullAccess: boolean | undefined) {
		const run = this.current
		if (run?.shareScreen && run.turnAccess !== fullAccess) run.turnAccess = undefined
	}

	resetFeedback() {
		// Only a shared screen shows what was heard. Without one it is kept for a mute, and a reply
		// or a result on the bar does not write it down.
		if (this.current?.shareScreen) this.current.feedback?.reset()
	}

	cancel = (): void => this.end('endCancel')

	private end(stage: Extract<ScreenVoiceHealthStage, `end${string}`>): void {
		const run = this.current
		if (!run) return
		this.current = undefined
		run.feedback?.reset()
		if (run.screenStalled) this.callbacks.onActivity?.(undefined)
		run.screenEvents?.abort()
		for (const track of run.selecting?.getTracks() ?? []) track.stop()
		run.selecting = undefined
		clearTimeout(run.retry)
		clearTimeout(run.rest)
		run.meter?.abort()
		if (run.level) this.callbacks.onLevel?.(0)
		run.unwatch?.()
		run.unview?.()
		this.callbacks.onScreenHidden?.(undefined)
		run.peer?.close()
		// A screen session's sources outlive its connections, so they are stopped here.
		for (const stream of [run.screen, run.microphone])
			for (const track of stream?.getTracks() ?? []) {
				track.onended = null
				track.onmute = null
				track.stop()
			}
		run.capture?.stop()
		// After the microphone is let go of, so that the sound is never sent.
		this.hush(run)
		this.microphoneAway(run, false)
		if (run.muted) this.callbacks.onMuted?.(false)
		if (run.attempts) this.callbacks.onReconnect?.(undefined)
		if (run.shareScreen) this.callbacks.onScreenShare?.(false)
		// An idle picker alone cannot tell us why a live share ended. Report
		// one local cause after releasing media, before cancelling the host.
		if (run.shareScreen && run.screenReady) {
			try {
				this.api.screenVoiceHealth?.(stage)
			} catch {
				// A disconnected diagnostic bridge must not block teardown.
			}
		}
		if (run.hostStarted)
			void this.api.voiceCancel(...(stage === 'endDone' ? [true] : [])).catch(() => {})
		this.callbacks.onPhase('off')
	}

	private fail(
		run: CaptureRun,
		message: string,
		stage: 'endFailure' | 'endHostFailure' = 'endFailure',
	): void {
		if (run !== this.current) return
		const { muted } = run
		const words = run.peer?.unconfirmed?.()
		this.end(stage)
		const needsSetup = message === messages.setup
		this.callbacks.onError(message, needsSetup, ...(muted ? [true] : []))
		if (words) this.callbacks.onUnconfirmed?.(words)
	}

	/** A typed question can use only the original, still-visible microphone and display peer. */
	ask = async (draft: string): Promise<boolean> => {
		const run = this.current
		const signal = run?.screenEvents?.signal
		const subscribe = this.api.onScreenVoiceAnswer
		const text = draft.trim()
		const active = () =>
			run?.screenReady === true &&
			run.shareScreen &&
			this.callbacks.continuous === true &&
			this.callbacks.screenShareAvailable === true &&
			!document.hidden
		if (
			!run?.peer ||
			!signal ||
			signal.aborted ||
			!subscribe ||
			run.asking ||
			!active() ||
			!this.api.screenVoiceAsk ||
			!text ||
			text.length > REQUEST_LIMIT ||
			text.includes('\0')
		)
			return false
		run.asking = true
		run.feedback?.reset()
		let accepted = false
		let unsubscribe: (() => void) | undefined
		let finish!: (displayed: boolean) => void
		const answer = new Promise<boolean>((resolve) => {
			finish = resolve
		})
		const abort = () => finish(false)
		signal.addEventListener('abort', abort, { once: true })
		try {
			// Until a request ID is assigned, only cancellation can settle the answer.
			const request = await Promise.race([this.api.screenVoiceAsk(text), answer])
			if (typeof request === 'boolean' || this.current !== run || signal.aborted) return false
			accepted = true
			if (!active()) {
				this.cancel()
				return false
			}
			unsubscribe = subscribe((result) => {
				if (result.eventId === request.eventId) finish(result.answered === true)
			})
			if (request.text === text && run.peer.ask(request)) {
				const displayed = await answer
				return displayed && this.current === run && active()
			}
			if (!signal.aborted) this.fail(run, messages.planTransport)
		} catch (error) {
			// Once the host is waiting, a failed send must release that run. Never retry.
			if (accepted && !signal.aborted) this.fail(run, messages.planTransport)
			else if (this.current === run && active())
				this.callbacks.onError(
					failureMessage(error, 'Couldn’t send the screen question. Try again.'),
					false,
				)
		} finally {
			// A spoken request during a read-only question cannot become a
			// reviewed change when the question finishes.
			if (this.current === run && run.turnAccess !== undefined) run.retireTurn?.('question')
			run.asking = false
			signal.removeEventListener('abort', abort)
			unsubscribe?.()
		}
		return false
	}

	/** Typed words join the running live session, with the authority speech has. False when there
	 * is no session that could take them, and the draft then stays. Rejects with the host's reason. */
	type = async (draft: string): Promise<boolean> => {
		const text = draft.trim()
		if (!this.api.screenVoiceType || !text || text.length > REQUEST_LIMIT || text.includes('\0'))
			return false
		return this.join(() => this.api.screenVoiceType?.(text), text)
	}

	/** The person's approval of the blocked action on the card, sent once as their typed words are. */
	approve = async (cardId: string): Promise<boolean> => {
		if (!this.api.screenVoiceApprove) return false
		return this.join(() => this.api.screenVoiceApprove?.(cardId))
	}

	/** Sends what the host asks to have sent into the running live session. `text`: what it must be. */
	private async join(ask: () => Promise<ScreenInput> | undefined, text?: string): Promise<boolean> {
		const run = this.current
		const signal = run?.screenEvents?.signal
		const active = () =>
			run?.screenReady === true &&
			run.shareScreen &&
			this.current === run &&
			this.callbacks.continuous === true &&
			this.callbacks.screenShareAvailable === true &&
			!document.hidden
		if (!run?.peer || !signal || signal.aborted || run.asking || !active()) return false
		const peer = run.peer
		// The host first stops what was not sent yet, so that its answers go out before the words.
		const request = await ask()
		if (!request) return false
		if (
			!active() ||
			signal.aborted ||
			run.peer !== peer ||
			(text !== undefined && request.text !== text) ||
			!peer.type(request)
		) {
			this.api.screenVoiceUnsent?.(request.eventId)
			return false
		}
		run.feedback?.reset()
		run.typedTurn?.()
		// Typed words are answered too, also in a muted session.
		if (run.muted) {
			run.answerBy = performance.now() + MUTED_ANSWER_MS
			this.rest(run)
		}
		return true
	}

	/** The peer may send silence before it enables the mic. Use a new baseline
	 * after enablement. Neither local RTP progress nor a buffer proves speech. */
	private async startScreenAudio(run: CaptureRun, peer: PlanVoicePeer, signal: AbortSignal) {
		// Speech can begin and end while the host verifies the session. Keep
		// only whether to check the sender. Readiness still needs a new buffer.
		let activeInput = false
		run.onBuffer = (quiet) => {
			if (!quiet) activeInput = true
		}
		const initialCounters = peer.microphoneCounters()
		const ready = await this.api.screenVoiceReady?.()
		if (signal.aborted) return
		if (!ready) return run.attempts ? this.lose(run) : this.fail(run, messages.planTransport)
		run.established = true
		const deadline = setTimeout(() => {
			this.api.screenVoiceHealth?.('stalled')
			this.fail(run, NO_INPUT)
		}, MICROPHONE_START_MS)
		const clear = () => clearTimeout(deadline)
		signal.addEventListener('abort', clear, { once: true })
		const baseline = await initialCounters
		if (signal.aborted) return
		let checking = false
		run.onBuffer = async (quiet) => {
			if (!quiet) activeInput = true
			if (checking) return
			checking = true
			// WebRTC can suppress silence indefinitely. Never make someone speak
			// in order to see Listening. Check progress if input is already active.
			if (baseline && activeInput && !this.held(run)) {
				const now = await peer.microphoneCounters()
				if (signal.aborted) return
				if (
					!now ||
					now.id !== baseline.id ||
					now.packets <= baseline.packets ||
					now.bytes <= baseline.bytes
				) {
					checking = false
					return
				}
			}
			run.onBuffer = undefined
			clear()
			signal.removeEventListener('abort', clear)
			run.screenReady = true
			run.listeningSince = performance.now()
			if (run.attempts) this.callbacks.onReconnect?.(undefined)
			this.observeScreenAudio(run, peer, signal)
			this.listen(run)
			this.api.screenVoiceHealth?.('listening')
		}
	}

	/** A continuous utterance need never reach the quiet-time feedback check.
	 * Sample only while fresh buffers arrive. A sender report is not a reply. */
	private observeScreenAudio(run: CaptureRun, peer: PlanVoicePeer, signal: AbortSignal) {
		if (!this.api.screenVoiceHealth) return
		const interval = 3_000
		const maxGap = 250
		type Activity = {
			start: number
			last: number
			before?: Awaited<ReturnType<PlanVoicePeer['microphoneCounters']>>
		}
		let active: Activity | undefined
		let next = 0
		let pending = false
		const live = () =>
			this.current === run &&
			run.listening &&
			run.shareScreen &&
			!signal.aborted &&
			!run.asking &&
			!run.screenStalled &&
			!this.held(run)
		const check = async (sample: Activity, started: number) => {
			try {
				const after = await peer.microphoneCounters()
				const now = performance.now()
				if (!live() || active !== sample || now - sample.last > maxGap || now - started > 500)
					return
				const { before } = sample
				sample.before = after
				if (
					!before ||
					!after ||
					before.id !== after.id ||
					Math.abs(after.at - before.at - interval) > 500
				)
					return
				if (after.packets > before.packets && after.bytes > before.bytes)
					this.api.screenVoiceHealth?.('outbound')
				else if (
					after.packets === before.packets &&
					after.bytes === before.bytes &&
					before.energy !== undefined &&
					after.energy !== undefined &&
					after.energy > before.energy
				)
					this.api.screenVoiceHealth?.('stalled')
			} catch {
				// A failed diagnostic must not change the meter, the turn or the session.
			} finally {
				pending = false
			}
		}
		run.resetAudioCheck = () => {
			active = undefined
		}
		run.onBuffer = (quiet) => {
			if (!live()) {
				active = undefined
				return
			}
			if (quiet) return
			const now = performance.now()
			if (!active || now - active.last > maxGap) active = { start: now, last: now }
			active.last = now
			if (pending || now < next || now - active.start < 128) return
			next = now + interval
			pending = true
			void check(active, now)
		}
	}

	/** The connection of a live session was lost. The microphone, and a shared display, stay as the
	 * person chose them, nothing is sent from them, and a new session is opened after a wait. */
	private lose(run: CaptureRun, startOver = false): void {
		if (run !== this.current || !run.signal || run.waiting) return
		if (!startOver && !run.established && !run.attempts) {
			this.fail(run, messages.planTransport)
			return
		}
		if (
			run.listeningSince !== undefined &&
			performance.now() - run.listeningSince >= RECONNECT_STEADY_MS
		)
			run.attempts = 0
		if (run.attempts >= RECONNECT_ATTEMPTS) {
			this.fail(run, messages.reconnect, 'endHostFailure')
			return
		}
		run.attempts++
		run.generation++
		run.waiting = true
		run.screenEvents?.abort()
		run.meter?.abort()
		this.drawLevel(run, 0)
		run.feedback?.reset()
		// What was said before the loss gets no answer any more.
		run.answerBy = undefined
		const words = run.peer?.unconfirmed?.()
		run.peer?.close()
		run.peer = undefined
		if (words) this.callbacks.onUnconfirmed?.(words)
		run.listening = false
		run.established = false
		run.screenReady = false
		run.screenStalled = false
		run.listeningSince = undefined
		run.onBuffer = undefined
		run.resetAudioCheck = undefined
		run.retireTurn = undefined
		run.typedTurn = undefined
		clearTimeout(run.cueing)
		run.cueing = undefined
		this.microphoneAway(run, false)
		this.callbacks.onActivity?.(undefined)
		this.callbacks.onPhase('starting')
		const wait = Math.min(2 ** (run.attempts - 1), RECONNECT_LONGEST_S)
		const count = (left: number) => {
			if (run !== this.current) return
			const gone = sourceLost(run)
			if (gone) return this.fail(run, gone)
			this.callbacks.onReconnect?.(left)
			run.retry = setTimeout(() => {
				if (left > 1) count(left - 1)
				else void this.reconnect(run)
			}, 1_000)
		}
		this.callbacks.onReconnect?.(wait)
		// The host lets go of the lost session first, so that nothing of it can still run.
		void Promise.resolve(this.api.screenVoiceLost?.()).then(
			(held) => {
				if (held) count(wait)
				else this.fail(run, messages.planTransport)
			},
			() => this.fail(run, messages.planTransport),
		)
	}

	private async reconnect(run: CaptureRun): Promise<void> {
		const signal = run.signal
		if (run !== this.current || !signal) return
		const gone = sourceLost(run)
		if (gone) return this.fail(run, gone)
		run.waiting = false
		const generation = run.generation
		this.callbacks.onReconnect?.(0)
		try {
			await this.connectPeer(run, signal)
		} catch (error) {
			if (run !== this.current || run.generation !== generation) return
			const message = failureMessage(error, '')
			if (FINAL_REFUSALS.includes(message) || isPlanAllowance(message))
				return this.fail(run, message)
			this.lose(run)
		}
	}

	private send(run: CaptureRun, samples: Float32Array): void {
		if (this.current !== run) return
		if (!this.held(run)) {
			let sum = 0
			for (const sample of samples) sum += sample * sample
			this.drawLevel(run, samples.length ? Math.sqrt(sum / samples.length) : 0)
		}
		// Silence keeps the host's timing while nothing of the microphone is to be sent.
		const sent = this.api
			.voiceAudio(this.held(run) ? new Float32Array(samples.length) : samples)
			.catch((error) => this.fail(run, failureMessage(error)))
		run.pending.add(sent)
		void sent.then(() => run.pending.delete(sent))
	}

	/** One connection and everything bound to it. A screen session opens another one after a lost
	 * connection, on the same display and microphone. */
	private async connectPeer(
		run: CaptureRun,
		signal: (offer: string) => Promise<string>,
	): Promise<void> {
		const generation = run.generation
		const screen = run.screen
		const screenEvent = this.api.screenVoiceEvent
		const canShare = () => this.callbacks.screenShareAvailable !== false
		// Audio dictation and screen events use separate host handlers.
		let microphoneTurn:
			| ((purpose?: 'observe' | 'command' | 'retire' | 'typed') => MicrophoneTurn | undefined)
			| undefined
		let retiredTurn = 0
		let retiredLive = 0
		let gapTurn = 0
		let boundary:
			| { turn: number; until: number; peer: string; capture?: number; reportedTail?: true }
			| undefined
		const retireTurn = (reason: 'question' | 'gap' | 'picture') => {
			boundary = undefined
			const recent = microphoneTurn?.('retire')
			const serial = typeof recent === 'number' ? recent : (recent?.speaking ?? 0)
			// Short picture losses and typed questions must not carry live
			// speech evidence into a later command. Keep settled-turn policy.
			if (reason !== 'gap' && run.turnAccess === true) {
				retiredLive = Math.max(retiredLive, serial)
				return
			}
			retiredTurn = Math.max(retiredTurn, serial)
			if (reason !== 'question') gapTurn = retiredTurn
		}
		if (screen) {
			run.retireTurn = retireTurn
			run.typedTurn = () => {
				// A command of the words spoken before is not finished by what was typed after them.
				boundary = undefined
				microphoneTurn?.('typed')
			}
			run.screenEvents = new AbortController()
			run.feedback = new ScreenVoiceFeedback(
				() =>
					this.current === run &&
					run.listening &&
					!run.asking &&
					!this.held(run) &&
					!this.callbacks.feedbackBlocked,
				(activity) => {
					if (!run.screenStalled) this.callbacks.onActivity?.(activity)
					if (activity && this.current === run)
						this.api.screenVoiceHealth?.(
							activity === 'audio' ? 'input' : activity === 'sent' ? 'outbound' : activity,
						)
				},
				() => run.peer?.microphoneCounters(),
				(height) => {
					if (this.current === run) this.callbacks.onLevel?.(height)
				},
			)
		}
		const noMeter = () => {
			if (this.current !== run) return
			this.api.screenVoiceHealth?.('meterUnavailable')
			this.fail(run, NO_INPUT)
		}
		let first = true
		let earlyInput = false
		let meterStage: ScreenVoiceHealthStage | undefined
		const reportTurnHealth = (stage: ScreenVoiceHealthStage) => {
			if (this.current !== run || !run.shareScreen || run.asking || run.screenStalled) return
			try {
				this.api.screenVoiceHealth?.(stage)
			} catch {
				// A diagnostic must never interrupt or retry a live command.
			}
		}
		// A ready packet can precede the last few microphone samples. A
		// matching local reading may finish that turn even if no more
		// packets arrive. Never buffer or resend the peer's command here.
		const checkBoundary = () => {
			const pending = boundary
			if (!pending) return
			const peer = run.peer
			if (
				!peer ||
				pending.peer !== peer.activeScreenId ||
				performance.now() >= pending.until ||
				!run.listening ||
				!run.screenReady ||
				run.turnAccess !== true ||
				this.callbacks.fullAccess !== true ||
				!this.callbacks.continuous ||
				this.callbacks.screenShareAvailable !== true ||
				run.asking ||
				run.screenStalled ||
				(typeof document !== 'undefined' && document.hidden)
			) {
				boundary = undefined
				return
			}
			const recent = microphoneTurn?.('command')
			const same = typeof recent === 'object' && recent.speaking === pending.turn
			if (same && (!recent.tail || pending.reportedTail)) return
			const size = withBoundary(
				peer,
				measured(run.composite, peer.pictureSize(undefined, pending.capture)),
			)
			// The synchronous picture measurement can itself report a gap.
			if (boundary !== pending) return
			if (same && pending.turn > Math.max(retiredTurn, retiredLive)) {
				// The weaker signal can complete only a single, named action.
				// Keep checking for real quiet for a route, without extending its deadline.
				pending.reportedTail = true
				this.api.screenSpeechSettled?.({ speaking: pending.turn, tail: true }, size, pending.peer)
				return
			}
			boundary = undefined
			if (recent === pending.turn && recent > Math.max(retiredTurn, retiredLive))
				this.api.screenSpeechSettled?.(recent, size, pending.peer)
		}
		const observe = run.screenEvents
			? prepareMicrophoneObserver(
					run.screenEvents.signal,
					run.feedback,
					noMeter,
					(quiet) => {
						if (this.current !== run) return
						if (first) {
							first = false
							this.api.screenVoiceHealth?.('firstBuffer')
						}
						if (!quiet && !run.screenReady && !earlyInput) {
							earlyInput = true
							this.api.screenVoiceHealth?.('inputBeforeReady')
						}
						run.onBuffer?.(quiet)
						checkBoundary()
					},
					() => {
						if (this.current === run) this.api.screenVoiceHealth?.('silentInput')
					},
					(stage) => {
						if (
							stage === 'turnBegan' ||
							stage === 'noiseAdapted' ||
							stage === 'finishedReplaced' ||
							stage === 'speechRetracted' ||
							stage === 'speechRestored'
						)
							reportTurnHealth(stage)
						else meterStage = stage
					},
					() => this.held(run),
				)
			: undefined
		let level: ((track: MediaStreamTrack) => void) | undefined
		if (!screen) {
			run.meter?.abort()
			run.meter = new AbortController()
			// Heard as a shared screen's microphone is, with nothing shown: at a mute it says whether
			// something was said that is not written down yet.
			const heard = new ScreenVoiceFeedback(
				() => this.current === run && !this.held(run),
				() => {},
			)
			run.feedback = heard
			level = prepareMicrophoneObserver(
				run.meter.signal,
				{
					sample: (rms, at) => {
						this.drawLevel(run, rms)
						heard.sample(rms, at)
					},
					reset: () => {
						this.drawLevel(run, 0)
						heard.reset()
					},
				},
				undefined,
				undefined,
				undefined,
				undefined,
				() => this.held(run),
			)
		}
		let warned = false
		const screenWarning = () => {
			if (warned || this.current !== run || !run.screenStalled) return
			warned = true
			this.callbacks.onActivity?.('screenStalled')
		}
		run.peer = new PlanVoicePeer({
			...(screen ? { screen, screenArea: () => run.composite?.area() } : {}),
			screenHealth: (stage) => {
				if (this.current === run && run.shareScreen) this.api.screenVoiceHealth?.(stage)
			},
			screenFlow: (paused) => {
				if (this.current !== run || !run.shareScreen) return
				// A burst of late commands can arrive with the first new frame.
				// A turn observed during the gap cannot authorize that backlog.
				run.screenStalled = paused
				warned = false
				run.resetAudioCheck?.()
				retireTurn('gap')
				this.callbacks.onActivity?.(undefined)
				try {
					this.api.screenVoiceHealth?.(paused ? 'screenStalled' : 'screenResumed')
				} catch {
					// A diagnostic failure must not prevent picture invalidation.
				}
			},
			screenWarning,
			pictureGap: (id) => {
				if (this.current !== run || !run.shareScreen) return
				run.resetAudioCheck?.()
				if (run.turnAccess !== undefined && !run.screenStalled) retireTurn('picture')
				this.api.screenPictureGap?.(id)
			},
			microphone: (track) => {
				if (this.current !== run) return
				level?.(track)
				const recent = observe?.(track)
				if (run.shareScreen && !recent) noMeter()
				this.syncAccess(this.callbacks.fullAccess)
				if (run.turnAccess !== undefined) microphoneTurn = recent
			},
			microphoneAway: (away) => {
				if (this.current === run) this.microphoneAway(run, away)
			},
			microphoneName: () => this.callbacks.microphone,
			signal: (offer) => {
				run.hostStarted = true
				return signal(offer)
			},
			event: (event) => {
				if (!run.shareScreen || this.current !== run) return
				this.syncAccess(this.callbacks.fullAccess)
				const commands =
					event &&
					typeof event === 'object' &&
					'type' in event &&
					event.type === 'computer.commands'
						? event
						: undefined
				const updates =
					commands && 'updates' in commands && Array.isArray(commands.updates)
						? commands.updates
						: undefined
				if (
					commands ||
					(event &&
						typeof event === 'object' &&
						'type' in event &&
						(event.type === 'computer.command.cancelled' ||
							event.type === 'computer.input.nack' ||
							event.type === 'computer.safety.started'))
				)
					boundary = undefined
				if (commands) this.stirred(run)
				// Measuring may synchronously report a picture gap. Retire the
				// old utterance before binding a review to this packet.
				const size =
					run.listening && !run.screenStalled && !run.asking && commands
						? withBoundary(run.peer, measured(run.composite, run.peer?.pictureSize?.(commands)))
						: undefined
				const textBatch =
					run.screenReady &&
					!run.asking &&
					this.callbacks.screenShareAvailable === true &&
					(typeof document === 'undefined' || !document.hidden) &&
					this.callbacks.continuous === true &&
					updates?.length &&
					updates.length <= 64 &&
					updates.every(textUpdate)
				// The observer reports synchronously during this same local read.
				// Never sample again for diagnostics or reuse a previous reading.
				meterStage = undefined
				const readTurn =
					run.listening && (run.turnAccess === true || (run.turnAccess === false && textBatch))
				// Reading a command can mark a pause as a speech boundary.
				// Status labels only need the serial and cannot establish quiet.
				const labelOnly =
					event &&
					typeof event === 'object' &&
					'type' in event &&
					event.type === 'computer.label.updated' &&
					!('updates' in event) &&
					!('command' in event)
				const recent = readTurn ? microphoneTurn?.(labelOnly ? 'observe' : 'command') : undefined
				const serial = typeof recent === 'number' ? recent : recent?.speaking
				let turn = !run.screenStalled && serial && serial > retiredTurn ? recent : undefined
				if (labelOnly && typeof turn === 'number') turn = { speaking: turn }
				if (
					typeof turn === 'object' &&
					(turn.live || turn.tail) &&
					(run.turnAccess !== true || !textBatch || turn.speaking <= retiredLive)
				)
					turn = { speaking: turn.speaking }
				// A command means the session heard the request end. With Full access the
				// utterance it answers counts as finished now, so the command runs without waiting for
				// local quiet. A picture loss or typed question still retires older speech first.
				const spoken = typeof turn === 'object'
				const endsSpeech =
					typeof turn === 'object' &&
					!labelOnly &&
					!run.asking &&
					run.screenReady &&
					this.callbacks.screenShareAvailable === true &&
					this.callbacks.continuous === true &&
					(typeof document === 'undefined' || !document.hidden) &&
					run.turnAccess === true &&
					this.callbacks.fullAccess === true &&
					turn.speaking > retiredLive &&
					!!updates?.some((update) => update?.op === 'begin' || update?.op === 'ready')
				if (endsSpeech && typeof turn === 'object') turn = turn.speaking
				if (readTurn && (!serial || turn) && updates?.length && updates.length <= 64) {
					const begin = updates.some((update) => update?.op === 'begin')
					const ready = updates.find((update) => update?.op === 'ready')
					const peer = run.peer?.activeScreenId
					if (
						ready &&
						peer &&
						typeof turn === 'object' &&
						turn.live &&
						this.api.screenSpeechSettled
					)
						boundary = {
							turn: turn.speaking,
							peer,
							until: performance.now() + COMMAND_SETTLE_MS,
							capture:
								size && Number.isSafeInteger(ready.input_video_capture_ntp_ms)
									? ready.input_video_capture_ntp_ms
									: undefined,
						}
					if (begin || ready) {
						const phase = begin ? (ready ? 'Both' : 'Begin') : 'Ready'
						const state = !turn ? 'Missing' : spoken ? 'Speaking' : 'Settled'
						if (meterStage) reportTurnHealth(meterStage)
						if (endsSpeech) reportTurnHealth('commandEndsSpeech')
						if (typeof turn === 'object' && (turn.live || turn.tail))
							reportTurnHealth(turn.tail ? 'foregroundDrop' : 'liveInput')
						reportTurnHealth(`command${phase}${state}`)
					}
				}
				if (
					!turn &&
					(run.screenStalled || (serial && serial <= gapTurn)) &&
					updates?.some((update) => update?.op === 'ready')
				) {
					// A blocked command makes even a brief interruption visible.
					screenWarning()
					this.api.screenVoiceHealth?.(run.screenStalled ? 'commandDuringGap' : 'commandAfterGap')
				}
				if (size) return screenEvent?.(event, turn, size)
				if (turn) return screenEvent?.(event, turn)
				return screenEvent?.(event)
			},
			retain: {
				...(run.microphone ? { microphone: run.microphone } : {}),
				captured: (microphone: MediaStream) => {
					run.microphone = microphone
				},
			},
			failed: (reason) => {
				if (run.peer?.allowance) return this.fail(run, run.peer.allowance)
				if (!reason && run.peer?.recoverable && (run.established || run.attempts))
					return this.lose(run)
				this.fail(
					run,
					reason === 'microphone-denied'
						? messages.microphone
						: reason === 'no-transcript'
							? 'No transcript arrived. Try again or choose On this device.'
							: reason === 'microphone-muted'
								? 'The microphone stayed muted. Check your input device and start listening again.'
								: reason === 'microphone-lost'
									? 'The microphone was disconnected. Connect one and start listening again.'
									: 'The voice connection was interrupted. Try again or choose On this device.',
				)
			},
		})
		if (this.held(run)) run.peer.hold(true, this.discards(run))
		run.selecting = undefined
		if (screen && run.screenEvents) {
			const video = screen.getVideoTracks()[0]
			if (!video || video.readyState === 'ended') throw new Error(SCREEN_ENDED)
			video.addEventListener('ended', () => this.fail(run, SCREEN_ENDED), {
				once: true,
				signal: run.screenEvents.signal,
			})
			const unsubscribe = this.api.onScreenInspect?.((detailRequest) => {
				if (this.current === run && canShare() && !document.hidden) run.peer?.inspect(detailRequest)
			})
			if (unsubscribe)
				run.screenEvents.signal.addEventListener('abort', () => unsubscribe(), { once: true })
			// A result tells of something that already happened: only the session that
			// asked for it limits where it goes, never a gap, a mute or a typed question.
			const unsubscribeClick = this.api.onScreenClickResult?.((result) => {
				if (this.current === run) run.peer?.clickResult(result)
			})
			if (unsubscribeClick)
				run.screenEvents.signal.addEventListener('abort', () => unsubscribeClick(), {
					once: true,
				})
			// A command that ran is the reply to what was said, also with no words and nothing shown.
			const unsubscribeActed = this.api.onScreenVoiceActed?.((plannedAt) => {
				if (this.current !== run) return
				run.feedback?.answered(plannedAt)
				this.stirred(run)
			})
			if (unsubscribeActed)
				run.screenEvents.signal.addEventListener('abort', () => unsubscribeActed(), {
					once: true,
				})
			const unsubscribeNotice = this.api.onScreenInputNotice?.((notice) => {
				if (this.current === run && run.listening) run.peer?.inputNotice(notice)
			})
			if (unsubscribeNotice)
				run.screenEvents.signal.addEventListener('abort', () => unsubscribeNotice(), {
					once: true,
				})
			this.callbacks.onScreenShare?.(true)
		}
		if (this.current !== run) return
		await run.peer.start()
		if (this.current !== run || run.generation !== generation) return
		run.listening = true
		if (run.screenEvents) return await this.startScreenAudio(run, run.peer, run.screenEvents.signal)
		run.established = true
		run.listeningSince = performance.now()
		if (run.attempts) this.callbacks.onReconnect?.(undefined)
		this.listen(run)
	}

	/** Sends another of the shared screens large, and tells the host whether it now is. */
	private async showScreen(run: CaptureRun, view: ScreenViewRequest) {
		const shown =
			this.current === run &&
			!!run.composite &&
			(await run.composite.view(view.number, view.only === true))
		this.api.screenViewed?.(view.request, shown)
	}

	/** The captures of the other screens, asked for right after the bar's own. The host hands them
	 * out in the order of its numbers, so after one that cannot be had no more are asked for: none
	 * is ever called by another's number. */
	private async captureOthers(set: ScreenSet): Promise<CapturedScreen[]> {
		const others: CapturedScreen[] = []
		for (const number of set.screens.slice(1)) {
			try {
				const stream = await navigator.mediaDevices.getDisplayMedia(LIVE_SCREEN_CAPTURE)
				others.push({ number, stream })
			} catch {
				// The share goes on with the screens it has.
				break
			}
		}
		return others
	}

	/** One picture of the bar's screen and the others. Where that cannot be made, the bar's own. */
	private async withOthers(
		run: CaptureRun,
		screen: MediaStream,
		set: ScreenSet,
		others: CapturedScreen[],
	): Promise<MediaStream> {
		const sizes = new Map(set.screens.map((number, at) => [number, set.sizes[at]]))
		const own = set.screens[0] as number
		try {
			const composite = await composeScreens({
				screens: [{ number: own, stream: screen }, ...others],
				denied: this.api.screenDenied,
				rate: (number, stream, large) =>
					constrainScreenCapture(stream, large ? 'voice' : 'idle', sizes.get(number)),
				reshaped: () => {
					if (this.current === run) void run.peer?.rebindScreen()
				},
				lost: () => {
					if (this.current === run) this.api.screensShared?.(run.composite?.numbers() ?? [])
				},
			})
			run.composite = composite
			return composite.stream
		} catch {
			for (const { stream } of others) for (const track of stream.getTracks()) track.stop()
			await constrainScreenCapture(screen, 'voice', sizes.get(own))
			return screen
		}
	}

	private hidden(run: CaptureRun, hidden: ScreenHidden) {
		if (this.current === run) this.callbacks.onScreenHidden?.(hidden)
	}

	private gate(run: CaptureRun, screen: MediaStream): MediaStream {
		const check = this.api.screenDenied
		if (!check) return screen
		return gateScreen(screen, check, (hidden) => this.hidden(run, hidden))
	}

	/** The captured screen as it may be sent. Without a Denied apps list it is the capture itself. */
	private async withoutDenied(run: CaptureRun, screen: MediaStream): Promise<MediaStream> {
		const check = this.api.screenDenied
		if (!check) return screen
		let later: ReturnType<typeof setTimeout> | undefined
		let asking = false
		/** A change that came while one was being asked about. */
		let again = false
		let gated: MediaStream | undefined
		// The connection takes the gated picture in place of the capture. Nothing else of it changes.
		const take = async () => {
			if (this.current !== run || !gated) return
			// A connection still being made is let finish first; its picture stays held.
			if (run.peer && !run.waiting && !run.listening) {
				later = setTimeout(() => void take(), FIRST_CONNECTION_MS)
				return
			}
			run.screen = gated
			const peer = run.waiting ? undefined : run.peer
			try {
				await peer?.replaceScreen(gated)
			} catch {
				if (this.current === run && run.peer === peer) this.lose(run)
			}
			holdPicture(screen, false)
		}
		// The list may be another one now: the picture is held until it is read.
		const review = async () => {
			if (this.current !== run || gated) return
			holdPicture(screen, true)
			if (asking) {
				again = true
				return
			}
			asking = true
			let listed: boolean
			do {
				again = false
				listed = (await check().catch(() => ({ listed: true }))).listed
				if (this.current !== run) return
			} while (again && !listed)
			asking = false
			if (!listed) return holdPicture(screen, false)
			try {
				gated = this.gate(run, screen)
			} catch (error) {
				this.fail(run, failureMessage(error, messages.screenUnavailable))
				return
			}
			await take()
		}
		const unsubscribe = this.api.onScreenDeniedChanged?.(() => void review())
		run.unwatch = () => {
			clearTimeout(later)
			unsubscribe?.()
		}
		asking = true
		const answer = await check().catch(() => ({ listed: true }))
		asking = false
		if (this.current !== run) return screen
		if (answer.listed) {
			run.unwatch()
			const first = this.gate(run, screen)
			holdPicture(screen, false)
			run.selecting = first
			return first
		}
		if (again) void review()
		return screen
	}

	private async start(
		plan: boolean,
		language: string | undefined,
		shareScreen: boolean,
		muted: boolean,
	): Promise<void> {
		const run: CaptureRun = {
			...(muted ? { muted, carried: true } : {}),
			shareScreen: plan && shareScreen,
			turnAccess: this.callbacks.fullAccess,
			hostStarted: false,
			pending: new Set(),
			listening: false,
			continuous: this.callbacks.continuous === true,
			generation: 0,
			attempts: 0,
		}
		this.current = run
		if (muted) this.callbacks.onMuted?.(true)
		this.callbacks.onPhase('starting')
		try {
			if (plan) {
				const planSignal = this.api.planVoiceStart
				const screenEvent = this.api.screenVoiceEvent
				const prepareScreen = this.api.screenVoicePrepare
				const canShare = () => this.callbacks.screenShareAvailable !== false
				const signal = run.shareScreen
					? this.api.screenVoiceStart
					: planSignal && ((offer: string) => planSignal(offer, true, language))
				if (
					!run.continuous ||
					!signal ||
					(run.shareScreen &&
						(!screenEvent || !prepareScreen || !this.api.screenVoiceReady || !canShare()))
				)
					throw new Error(messages.plan)
				let screen: MediaStream | undefined
				if (run.shareScreen && prepareScreen) {
					// The host arms one display request for this explicit Subscription click, and one more
					// for each other screen the person shares.
					run.hostStarted = true
					const set = (await prepareScreen(true)) as ScreenSet | undefined
					if (this.current !== run) return
					// Heard for as long as the screens are held, also while a connection is replaced.
					if (set) run.unview = this.api.onScreenView?.((view) => void this.showScreen(run, view))
					if (!canShare()) {
						this.cancel()
						return
					}
					try {
						screen = await navigator.mediaDevices.getDisplayMedia(LIVE_SCREEN_CAPTURE)
						if (this.current !== run) {
							for (const track of screen.getTracks()) track.stop()
							return
						}
						run.selecting = screen
						const others = set && set.screens.length > 1 ? await this.captureOthers(set) : []
						if (this.current !== run) {
							for (const stream of [screen, ...others.map((other) => other.stream)])
								for (const track of stream.getTracks()) track.stop()
							return
						}
						if (set && others.length) {
							screen = await this.withOthers(run, screen, set, others)
							if (this.current !== run) {
								for (const track of screen.getTracks()) track.stop()
								return
							}
							run.selecting = screen
						} else {
							const sizing = constrainScreenCapture(screen, 'voice')
							if (sizing) await sizing
						}
						if (this.current !== run) return
						// What is in the picture now, which may be fewer screens than were asked for.
						if (set) this.api.screensShared?.(run.composite?.numbers() ?? set.screens.slice(0, 1))
					} catch {
						if (this.current !== run) return
						// Electron can also reject on lost focus, an unplugged display or a stale gesture.
						const access = await this.api.screenAccess?.().catch(() => undefined)
						this.fail(
							run,
							access?.granted === false ? messages.screenAccess : messages.screenUnavailable,
						)
						return
					}
					if (this.current !== run) return
					if (!canShare()) {
						this.cancel()
						return
					}
				}
				if (screen && this.api.screenDenied) {
					screen = await this.withoutDenied(run, screen)
					if (this.current !== run) return
				}
				run.screen = screen
				run.signal = signal
				return await this.connectPeer(run, signal)
			}
			run.hostStarted = true
			await this.api.voiceStart(run.continuous)
			if (this.current !== run) return
			const microphone = this.callbacks.microphone
			run.capture = new VoiceCapture(
				this.environment(undefined, microphone),
				(samples) => this.send(run, samples),
				(error) => this.fail(run, failureMessage(error)),
				() => this.held(run),
			)
			await run.capture.start()
			if (this.current !== run) return
			run.listening = true
			this.listen(run)
			// Chosen anew while it opened.
			if (microphone !== this.callbacks.microphone) this.followMicrophone()
		} catch (error) {
			// A first connection given up for a successor fails as it is closed: the successor goes on.
			if (run.generation) return
			this.fail(
				run,
				plan
					? error instanceof Error &&
						(error.message.includes('microphone') || error.message === SCREEN_ENDED)
						? error.message
						: failureMessage(error, messages.plan)
					: failureMessage(error),
			)
		}
	}

	/** `muted`: the voice this one takes over from was muted, and only the person lifts that. */
	toggle = async (
		plan = false,
		language?: string,
		shareScreen = false,
		muted = false,
	): Promise<void> => {
		const run = this.current
		if (!run) return this.start(plan, language, shareScreen, muted)
		// A session that goes on is muted, not ended: the screen and running work stay.
		if (run.continuous || run.shareScreen) {
			run.muted = !run.muted
			run.carried = undefined
			// Read before the hold resets the meter: was something said that may still be answered?
			// What an earlier press found stays owed, also through an unmute and another press.
			if (run.muted && run.feedback?.awaiting) run.answerBy = performance.now() + MUTED_ANSWER_MS
			this.applyHold(run)
			this.callbacks.onMuted?.(run.muted)
			this.rest(run)
			return
		}
		if (!run.listening) return this.end('endMicToggle')
		run.listening = false
		run.capture?.stop()
		this.hush(run)
		this.callbacks.onPhase('transcribing')
		let text: string
		try {
			await Promise.all(run.pending)
			if (this.current !== run) return
			text = (await this.api.voiceStop()).trim()
			if (!text) throw new Error(messages.silence)
		} catch (error) {
			return this.fail(run, failureMessage(error))
		}
		if (this.current !== run) return
		this.current = undefined
		this.callbacks.onPhase('off')
		this.callbacks.onTranscript(text)
	}
}

export function useControlBarVoice(api: ControlBarVoiceApi, callbacks: VoiceCallbacks) {
	const [phase, setPhase] = useState<ControlBarVoicePhase>('off')
	const [sharingScreen, setSharingScreen] = useState(false)
	const [muted, setMuted] = useState(false)
	const [hidden, setHidden] = useState<ScreenHidden>()
	const latest = useRef(callbacks)
	latest.current = callbacks
	const voice = useMemo(
		() =>
			new ControlBarVoiceController(api, {
				get continuous() {
					return latest.current.continuous
				},
				get screenShareAvailable() {
					return latest.current.screenShareAvailable
				},
				get fullAccess() {
					return latest.current.fullAccess
				},
				get microphone() {
					return latest.current.microphone
				},
				get feedbackBlocked() {
					return latest.current.feedbackBlocked
				},
				get sounds() {
					return latest.current.sounds
				},
				onActivity: (activity) => latest.current.onActivity?.(activity),
				onReconnect: (seconds) => latest.current.onReconnect?.(seconds),
				onMicrophone: (away) => latest.current.onMicrophone?.(away),
				onMuted: setMuted,
				onLevel: (height) => latest.current.onLevel?.(height),
				onPhase: setPhase,
				onScreenShare: setSharingScreen,
				onScreenHidden: setHidden,
				onTranscript: (text, dictation) => latest.current.onTranscript(text, dictation),
				onRepeat: () => latest.current.onRepeat?.(),
				onUnconfirmed: (words) => latest.current.onUnconfirmed?.(words),
				onError: (message, setup, muted) => latest.current.onError(message, setup, muted),
			}),
		[api],
	)
	useEffect(() => voice.connect(), [voice])
	useEffect(() => voice.atRest(callbacks.atRest === true), [voice, callbacks.atRest])
	useEffect(() => {
		if (callbacks.spokenReply) voice.replied()
	}, [voice, callbacks.spokenReply])
	// Before the bar is drawn again: it never says paused while the microphone still sends.
	useLayoutEffect(() => voice.hold(callbacks.typing === true), [voice, callbacks.typing])
	useEffect(() => {
		// The host publishes accepted replies and task progress after validating the command.
		if (callbacks.feedbackBlocked || callbacks.feedbackResult) voice.resetFeedback()
	}, [voice, callbacks.feedbackBlocked, callbacks.feedbackResult])
	useEffect(() => {
		if (!callbacks.continuous) voice.disableContinuous()
	}, [voice, callbacks.continuous])
	useEffect(() => {
		if (callbacks.screenShareAvailable === false) voice.disableScreenShare()
	}, [voice, callbacks.screenShareAvailable])
	useEffect(() => {
		voice.syncAccess(callbacks.fullAccess)
	}, [voice, callbacks.fullAccess])
	// biome-ignore lint/correctness/useExhaustiveDependencies: a changed choice is what asks again.
	useEffect(() => voice.followMicrophone(), [voice, callbacks.microphone])
	// Optional: a view that has no live session to type into has none of this.
	const typing: {
		type?: (draft: string) => Promise<boolean>
		approve?: (cardId: string) => Promise<boolean>
		cueLeft?: () => number
	} = {
		type: voice.type,
		approve: voice.approve,
		cueLeft: voice.cueLeft,
	}
	return {
		...(hidden ? { hidden } : {}),
		...(muted ? { muted } : {}),
		phase,
		sharingScreen,
		toggle: voice.toggle,
		cancel: voice.cancel,
		ask: voice.ask,
		...typing,
	}
}
