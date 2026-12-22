import { useEffect, useMemo, useRef, useState } from 'react'
import {
	COMMAND_SETTLE_MS,
	type ControlBarVoiceApi,
	type MicrophoneTurn,
	type ScreenVoiceHealthStage,
	BAR_VOICE_MESSAGES as messages,
} from '../shared/control-bar-voice.js'
import {
	type ScreenVoiceActivity,
	ScreenVoiceFeedback,
	prepareMicrophoneObserver,
} from './control-bar-turns.js'
import { REQUEST_LIMIT } from './control-task-queue.js'
import { PlanVoicePeer } from './plan-voice-peer.js'
import { SCREEN_MAX_FPS } from './screen-video-detail.js'
import {
	type CaptureEnvironment,
	CaptureError,
	VoiceCapture,
	browserEnvironment,
} from './voice-capture.js'

export type ControlBarVoicePhase = 'off' | 'starting' | 'listening' | 'transcribing'

interface VoiceCallbacks {
	continuous?: boolean
	screenShareAvailable?: boolean
	fullAccess?: boolean
	feedbackBlocked?: boolean
	feedbackResult?: string
	onActivity?(activity?: ScreenVoiceActivity): void
	onLevel?(height: number): void
	onTranscript(text: string, dictation?: number): void
	onRepeat?(): void
	onScreenShare?(active: boolean): void
	onError(message: string, needsSetup: boolean): void
}

interface CaptureRun {
	/** A selected stream is ours to release until ownership passes to PlanVoicePeer. */
	selecting?: MediaStream
	continuous: boolean
	shareScreen: boolean
	capture?: VoiceCapture
	peer?: PlanVoicePeer
	screenEvents?: AbortController
	feedback?: ScreenVoiceFeedback
	hostStarted: boolean
	pending: Set<Promise<void>>
	/** Track live turns as soon as the sender starts, even during the handshake. */
	listening: boolean
	/** The mode at capture start. A mode change retires this run's speech metadata. */
	turnAccess?: boolean
	retireTurn?: (reason: 'question' | 'gap' | 'picture') => void
	screenReady?: boolean
	screenStalled?: boolean
	onBuffer?: (quiet: boolean) => void
	resetAudioCheck?: () => void
	asking?: boolean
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
	mode?: 'voice',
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
		(!placeholder && settings?.width) || (display?.width ?? 0) * ratio,
		(!placeholder && settings?.height) || (display?.height ?? 0) * ratio,
	)
	if (!size || !track?.applyConstraints) return
	const constraints = {
		width: { ideal: size.width, max: size.width },
		height: { ideal: size.height, max: size.height },
		frameRate: mode === 'voice' ? LIVE_FRAME_RATE : QUESTION_FRAME_RATE,
	}
	const normal = () => track.applyConstraints(constraints).catch(() => {})
	if (mode !== 'voice') return normal()
	// Only a live conversation needs new pictures while the display is still.
	// A minimum is allowed on the granted track, never in the initial capture request.
	return track
		.applyConstraints({
			...constraints,
			frameRate: { ...LIVE_FRAME_RATE, min: 2 },
		})
		.catch(() => {
			if (track.readyState !== 'ended') return normal()
		})
}

const SCREEN_ENDED = 'Screen sharing ended. Start voice input again.'
const MICROPHONE_START_MS = 3000
const NO_INPUT = 'Could not start microphone input. Check your input device and try again.'

export function failureMessage(error: unknown, fallback: string = messages.ended): string {
	if (error instanceof CaptureError) {
		return error.kind === 'denied'
			? 'Allow microphone access in your system settings, then try again.'
			: error.message
	}
	// A rejected preload promise can cross isolated worlds without its Error prototype.
	const detail =
		error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
			? error.message
			: ''
	return Object.values(messages).find((message) => detail.endsWith(message)) ?? fallback
}

/** Mounting the bar only subscribes to failures. A button press starts one capture. */
export class ControlBarVoiceController {
	private current: CaptureRun | undefined

	constructor(
		private readonly api: ControlBarVoiceApi,
		private readonly callbacks: VoiceCallbacks & {
			onPhase(phase: ControlBarVoicePhase): void
		},
		private readonly environment: () => CaptureEnvironment = browserEnvironment,
	) {}

	connect(): () => void {
		const unsubscribe = this.api.onVoiceFailed((message) => {
			if (!message || message === 'Voice input stopped.') this.end('endHostStop')
			else if (this.current) this.fail(this.current, message, 'endHostFailure')
		})
		const unsubscribeProgress = this.api.onPlanProgress?.((final = false) => {
			const run = this.current
			if (!run?.peer || !run.listening || run.shareScreen) return
			run.peer.transcriptProgress(final === true || final === 'handled')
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
			this.current.peer?.transcriptProgress(true)
			this.callbacks.onTranscript(text.trim(), dictation)
		})
		return () => {
			unsubscribeProgress?.()
			unsubscribeText?.()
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
		this.current?.feedback?.reset()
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
		run.peer?.close()
		run.capture?.stop()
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
		if (run.hostStarted) void this.api.voiceCancel().catch(() => {})
		this.callbacks.onPhase('off')
	}

	private fail(
		run: CaptureRun,
		message: string,
		stage: 'endFailure' | 'endHostFailure' = 'endFailure',
	): void {
		if (run !== this.current) return
		this.end(stage)
		this.callbacks.onError(message, message === messages.consent || message === messages.setup)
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
			if (typeof request === 'boolean' || this.current !== run) return false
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
			this.fail(run, messages.planTransport)
		} catch (error) {
			// Once the host is waiting, a failed send must release that run. Never retry.
			if (accepted) this.fail(run, messages.planTransport)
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
		if (!(await this.api.screenVoiceReady?.())) return this.fail(run, messages.planTransport)
		if (signal.aborted) return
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
			if (baseline && activeInput) {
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
			this.observeScreenAudio(run, peer, signal)
			this.callbacks.onPhase('listening')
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
			!run.screenStalled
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

	private send(run: CaptureRun, samples: Float32Array): void {
		if (this.current !== run) return
		const sent = this.api
			.voiceAudio(samples)
			.catch((error) => this.fail(run, failureMessage(error)))
		run.pending.add(sent)
		void sent.then(() => run.pending.delete(sent))
	}

	private async start(
		plan: boolean,
		language: string | undefined,
		shareScreen: boolean,
	): Promise<void> {
		const run: CaptureRun = {
			shareScreen: plan && shareScreen,
			turnAccess: this.callbacks.fullAccess,
			hostStarted: false,
			pending: new Set(),
			listening: false,
			continuous: this.callbacks.continuous === true,
		}
		this.current = run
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
					// The host arms one display request for this explicit Subscription click.
					run.hostStarted = true
					await prepareScreen()
					if (this.current !== run) return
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
						const sizing = constrainScreenCapture(screen, 'voice')
						if (sizing) await sizing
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
				// Audio dictation and screen events use separate host handlers.
				let microphoneTurn:
					| ((purpose?: 'observe' | 'command' | 'retire') => MicrophoneTurn | undefined)
					| undefined
				let retiredTurn = 0
				let retiredLive = 0
				let gapTurn = 0
				let boundary:
					| { turn: number; until: number; peer: string; capture?: number; reportedTail?: true }
					| undefined
				// A late response can begin *after* another utterance. The local
				// serial then describes the new audio, even for the old action.
				// Only a new peer can rule out more responses from that backlog.
				let reviewOnly = false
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
					run.screenEvents = new AbortController()
					run.feedback = new ScreenVoiceFeedback(
						() =>
							this.current === run &&
							run.listening &&
							!run.asking &&
							!this.callbacks.feedbackBlocked,
						(activity) => {
							if (activity === 'unanswered' && run.turnAccess === true) reviewOnly = true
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
						reviewOnly ||
						run.screenStalled ||
						(typeof document !== 'undefined' && document.hidden)
					) {
						boundary = undefined
						return
					}
					const recent = microphoneTurn?.('command')
					const same = typeof recent === 'object' && recent.speaking === pending.turn
					if (same && (!recent.tail || pending.reportedTail)) return
					const size = peer.pictureSize(undefined, pending.capture)
					// The synchronous picture measurement can itself report a gap.
					if (boundary !== pending) return
					if (same && pending.turn > Math.max(retiredTurn, retiredLive)) {
						// The weaker signal can complete only a single, named action.
						// Keep checking for real quiet for a route, without extending its deadline.
						pending.reportedTail = true
						this.api.screenSpeechSettled?.(
							{ speaking: pending.turn, tail: true },
							size,
							pending.peer,
						)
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
									stage === 'noiseAdapted' ||
									stage === 'finishedReplaced' ||
									stage === 'speechRetracted' ||
									stage === 'speechRestored'
								)
									reportTurnHealth(stage)
								else meterStage = stage
							},
						)
					: undefined
				let warned = false
				const screenWarning = () => {
					if (warned || this.current !== run || !run.screenStalled) return
					warned = true
					this.callbacks.onActivity?.('screenStalled')
				}
				run.peer = new PlanVoicePeer({
					...(screen ? { screen } : {}),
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
						const recent = observe?.(track)
						if (run.shareScreen && !recent) noMeter()
						this.syncAccess(this.callbacks.fullAccess)
						if (run.turnAccess !== undefined) microphoneTurn = recent
					},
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
						// Measuring may synchronously report a picture gap. Retire the
						// old utterance before binding a review to this packet.
						const size =
							run.listening && !run.screenStalled && !run.asking && commands
								? run.peer?.pictureSize?.(commands)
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
						const recent = readTurn
							? microphoneTurn?.(labelOnly ? 'observe' : 'command')
							: undefined
						const serial = typeof recent === 'number' ? recent : recent?.speaking
						let turn = !run.screenStalled && serial && serial > retiredTurn ? recent : undefined
						if (labelOnly && typeof turn === 'number') turn = { speaking: turn }
						if (
							typeof turn === 'object' &&
							(turn.live || turn.tail) &&
							(run.turnAccess !== true || !textBatch || reviewOnly || turn.speaking <= retiredLive)
						)
							turn = { speaking: turn.speaking }
						// As in the live session, a command means the session heard the request end. With Full access the
						// utterance it answers counts as finished now, so the command runs without waiting for
						// local quiet. A picture loss or typed question still retires older speech first.
						const spoken = typeof turn === 'object'
						const endsSpeech =
							typeof turn === 'object' &&
							!labelOnly &&
							!run.asking &&
							!reviewOnly &&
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
							this.api.screenVoiceHealth?.(
								run.screenStalled ? 'commandDuringGap' : 'commandAfterGap',
							)
						}
						if (reviewOnly && commands) return screenEvent?.(event, turn, size, true)
						if (size) return screenEvent?.(event, turn, size)
						if (turn) return screenEvent?.(event, turn)
						return screenEvent?.(event)
					},
					failed: (reason) =>
						this.fail(
							run,
							reason === 'no-transcript'
								? 'No transcript arrived. Try again or choose On this device.'
								: reason === 'microphone-muted'
									? 'The microphone stayed muted. Check your input device and start listening again.'
									: 'The voice connection was interrupted. Try again or choose On this device.',
						),
				})
				run.selecting = undefined
				if (screen && run.screenEvents) {
					const video = screen.getVideoTracks()[0]
					if (!video || video.readyState === 'ended') throw new Error(SCREEN_ENDED)
					video.addEventListener('ended', () => this.fail(run, SCREEN_ENDED), {
						once: true,
						signal: run.screenEvents.signal,
					})
					const unsubscribe = this.api.onScreenInspect?.((detailRequest) => {
						if (this.current === run && canShare() && !document.hidden)
							run.peer?.inspect(detailRequest)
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
				if (this.current !== run) return
				run.listening = true
				if (run.screenEvents)
					return await this.startScreenAudio(run, run.peer, run.screenEvents.signal)
				this.callbacks.onPhase('listening')
				return
			}
			run.hostStarted = true
			await this.api.voiceStart(run.continuous)
			if (this.current !== run) return
			run.capture = new VoiceCapture(
				this.environment(),
				(samples) => this.send(run, samples),
				(error) => this.fail(run, failureMessage(error)),
			)
			await run.capture.start()
			if (this.current !== run) return
			run.listening = true
			this.callbacks.onPhase('listening')
		} catch (error) {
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

	toggle = async (plan = false, language?: string, shareScreen = false): Promise<void> => {
		const run = this.current
		if (!run) return this.start(plan, language, shareScreen)
		if (!run.listening || run.continuous) return this.end('endMicToggle')
		run.listening = false
		run.capture?.stop()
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
				get feedbackBlocked() {
					return latest.current.feedbackBlocked
				},
				onActivity: (activity) => latest.current.onActivity?.(activity),
				onLevel: (height) => latest.current.onLevel?.(height),
				onPhase: setPhase,
				onScreenShare: setSharingScreen,
				onTranscript: (text, dictation) => latest.current.onTranscript(text, dictation),
				onRepeat: () => latest.current.onRepeat?.(),
				onError: (message, setup) => latest.current.onError(message, setup),
			}),
		[api],
	)
	useEffect(() => voice.connect(), [voice])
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
	return { phase, sharingScreen, toggle: voice.toggle, cancel: voice.cancel, ask: voice.ask }
}
