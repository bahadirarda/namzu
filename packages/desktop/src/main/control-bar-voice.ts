import { BAR_VOICE_MESSAGES as messages } from '../shared/control-bar-voice.js'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { LocalListeningState } from '../shared/local-listening-protocol.js'
import { VoiceChunkRateLimit, readVoiceChunk } from '../shared/voice-input-protocol.js'
import { LocalSpeechRecognizer, LocalVoiceActivityDetector } from './local-listening.js'
import { type NarrationService, RecordingNarration } from './recording/narration.js'
import {
	MAX_SPOKEN_MESSAGE_CHARS,
	isControlStop,
	isInventedTranscript,
} from './voice-endpointing.js'
import { VoiceSession } from './voice-input.js'

interface ControlBarVoiceOptions {
	service: NarrationService & {
		state(): Promise<Pick<LocalListeningState, 'installation'>>
		warmRecognizer?(signal: AbortSignal): Promise<void>
	}
	failed(message: string): void
	stopTask?(): void
	/** `overCard`: some of it was said while a card waited, so it may be an answer to that card. */
	transcript?(text: string, review: boolean, overCard: boolean): void
}

interface Dictation {
	narration?: RecordingNarration
	session?: VoiceSession
	samples: number
	busyThrough: number
	/** How far into the audio a card was waiting for the person's answer. */
	cardThrough: number
	taskStart: number
	/** Where the sentence collected and not yet reported began. Goes with its words. */
	firstSample: number
	rate: VoiceChunkRateLimit
	abort: AbortController
	finishing: boolean
	text: string
	failure?: string
}

/**
 * The voice the next press of the microphone starts again. "On this device" without its downloaded
 * model cannot start, so it does not stand as the choice: the bar asks which voice, as before one
 * was made. Unknown yet is left as saved.
 */
export function voiceSourceToStart(
	saved: 'ask' | 'plan' | 'local' | undefined,
	listening: LocalListeningState['installation'] | undefined,
): 'plan' | 'local' | undefined {
	if (saved === 'local') return listening && listening !== 'ready' ? undefined : 'local'
	return saved === 'plan' ? 'plan' : undefined
}

/** Dictation for just the bar. Neither mode can choose or send to a chat. */
export class ControlBarVoice {
	private current: Dictation | undefined
	private taskRunning = false
	private cardOpen = false

	constructor(private readonly options: ControlBarVoiceOptions) {}

	get active(): boolean {
		const run = this.current
		return !!(run?.narration?.running || run?.session?.open) && !run.finishing
	}

	get continuous(): boolean {
		return !!this.current?.session?.open && this.active
	}

	/** A sentence was heard and has not been handed on yet. A muted voice waits for it. */
	get unfinished(): boolean {
		return this.current?.session?.unfinished === true
	}

	// Both a running task and an open approval block automatic dispatch. Record the
	// edge on the audio timeline, even when VAD or decoding is still catching up.
	noteTask(running: boolean, card = false): void {
		if (running && !this.taskRunning && this.current) this.current.taskStart = this.current.samples
		this.taskRunning = running
		if (running && this.current) this.current.busyThrough = this.current.samples
		this.cardOpen = card
		if (card && this.current) this.current.cardThrough = this.current.samples
	}

	async start(continuous = false): Promise<void> {
		if (this.current) throw new ExpectedHostAnswer(messages.busy)
		const run: Dictation = {
			samples: 0,
			busyThrough: 0,
			cardThrough: 0,
			taskStart: 0,
			firstSample: Number.POSITIVE_INFINITY,
			rate: new VoiceChunkRateLimit(),
			abort: new AbortController(),
			finishing: false,
			text: '',
		}
		this.current = run
		const { service } = this.options
		try {
			const state = await service.state()
			if (this.current !== run) throw new ExpectedHostAnswer(messages.ended)
			if (state.installation !== 'ready') throw new ExpectedHostAnswer(messages.setup)
			if (continuous === true && !this.options.transcript)
				throw new ExpectedHostAnswer(messages.ended)
			void service.warmRecognizer?.(run.abort.signal).catch(() => undefined)
			if (continuous === true) {
				run.session = this.continuousSession(run)
				run.session.start()
				return
			}
			run.narration = new RecordingNarration({
				service: {
					openVad: () => service.openVad(),
					transcribe: (samples, signal) => {
						// Normal stop flushes the final utterance. Cancellation must discard it.
						run.abort.signal.throwIfAborted()
						return service.transcribe(samples, AbortSignal.any([run.abort.signal, signal]))
					},
				},
				say: (text) => {
					if (this.current !== run) return
					const next = run.text ? `${run.text} ${text}` : text
					if (next.length > MAX_SPOKEN_MESSAGE_CHARS) this.fail(run, messages.limit)
					else run.text = next
				},
				onDisconnect: () => this.fail(run, messages.offline),
			})
			run.narration.start()
		} catch (error) {
			if (this.current === run) this.cancel()
			if (error instanceof ExpectedHostAnswer) throw error
			throw new ExpectedHostAnswer(messages.offline)
		}
	}

	// The shared endpointer waits for the end of speech and all pending recognition.
	// Only completed utterances reach the bar. No hypotheses are applied as commands.
	private continuousSession(run: Dictation): VoiceSession {
		const { service } = this.options
		// Each completed VAD segment is decoded once, in order. Keep only its source
		// offset, so silent or filtered segments don't taint the next utterance.
		const starts: number[] = []
		return new VoiceSession({
			detector: new LocalVoiceActivityDetector(service),
			recognizer: new LocalSpeechRecognizer({
				openVad: async () => {
					const vad = await service.openVad()
					return {
						feed: async (samples) => {
							const result = await vad.feed(samples)
							for (const segment of result.segments) starts.push(segment.start)
							return result
						},
						close: () => vad.close(),
						flush: () => vad.flush(),
					}
				},
				transcribe: async (samples, signal) => {
					const start = starts.shift() ?? 0
					run.session?.recognition(true)
					try {
						const text = await service.transcribe(samples, signal)
						if (text.trim() && !isInventedTranscript(text))
							run.firstSample = Math.min(run.firstSample, start)
						return text
					} finally {
						run.session?.recognition(false)
					}
				},
			}),
			onPhase: () => {},
			onFailure: () => this.fail(run, messages.offline),
			onUtterance: (text) => {
				if (this.current !== run) return
				if (text.length > MAX_SPOKEN_MESSAGE_CHARS) return this.fail(run, messages.limit)
				const first = run.firstSample
				const review = this.taskRunning || first < run.busyThrough
				const overCard = first < run.cardThrough
				const duringThisTask = this.taskRunning && Number.isFinite(first) && first >= run.taskStart
				run.firstSample = Number.POSITIVE_INFINITY
				if (this.options.stopTask && isControlStop(text)) {
					if (duringThisTask) this.options.stopTask()
					return
				}
				this.options.transcript?.(text, review, overCard)
			},
		})
	}

	push(samples: unknown): void {
		const run = this.current
		const receiver = run?.session ?? run?.narration
		if (!run || !receiver || run.finishing) throw new ExpectedHostAnswer(messages.ended)
		try {
			const chunk = readVoiceChunk(samples)
			if (run.rate.take(chunk.length)) {
				run.samples += chunk.length
				if (this.taskRunning) run.busyThrough = run.samples
				if (this.cardOpen) run.cardThrough = run.samples
				receiver.push(chunk)
				return
			}
		} catch {
			// Treat malformed audio and a stream faster than real time the same way.
		}
		this.cancel()
		throw new ExpectedHostAnswer(messages.audio)
	}

	async stop(): Promise<string> {
		const run = this.current
		if (run?.session) {
			this.cancel()
			return ''
		}
		if (!run?.narration?.running || run.finishing) throw new ExpectedHostAnswer(messages.ended)
		run.finishing = true
		try {
			await run.narration.stop()
			if (this.current !== run) throw new ExpectedHostAnswer(run.failure ?? messages.ended)
			if (!run.text) throw new ExpectedHostAnswer(messages.silence)
			return run.text
		} finally {
			run.abort.abort()
			if (this.current === run) this.current = undefined
		}
	}

	cancel(): void {
		const run = this.current
		if (!run) return
		this.current = undefined
		run.text = ''
		run.abort.abort()
		void run.session?.stop()
		if (!run.finishing) void run.narration?.stop()
	}

	private fail(run: Dictation, message: string): void {
		if (this.current !== run) return
		run.failure = message
		this.cancel()
		if (!run.finishing) this.options.failed(message)
	}
}
