import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import {
	LOCAL_LISTENING_SAMPLE_RATE,
	type LocalListeningState,
} from '../shared/local-listening-protocol.js'
import {
	VOICE_INPUT_SAMPLE_RATE,
	VoiceChunkRateLimit,
	type VoiceInputEndReason,
	type VoiceInputEvent,
	type VoiceInputPhase,
	type VoiceInputWay,
	readVoiceChunk,
} from '../shared/voice-input-protocol.js'
import { dictatedText } from './dictate-anywhere.js'
import type { DictationTidy } from './dictation-cleanup.js'
import { AsyncChannel, type ListeningFrame } from './local-listening-stream.js'
import { StoppedBeforeSend } from './send-preparation.js'
import {
	type EndpointOptions,
	UtteranceEndpointer,
	isInventedTranscript,
	isStopCommand,
} from './voice-endpointing.js'

/** Frames waiting for the models beyond this many (about thirty seconds) mean they cannot keep up. */
const MAX_BACKLOG_FRAMES = 300

export interface VoiceDetectorLike {
	detect(
		frames: AsyncIterable<ListeningFrame>,
		context: { readonly signal: AbortSignal },
	): AsyncIterable<{ type: 'speech_start' | 'speech_end'; timestampMs: number }>
}
export interface VoiceRecognizerLike {
	transcribe(
		frames: AsyncIterable<ListeningFrame>,
		context: { readonly signal: AbortSignal },
	): AsyncIterable<{ type: 'final_transcript'; text: string; timestampMs: number }>
}

export interface VoiceSessionOptions extends EndpointOptions {
	detector: VoiceDetectorLike
	recognizer: VoiceRecognizerLike
	onPhase(phase: VoiceInputPhase): void
	onUtterance(text: string): void
	/**
	 * Given, the session is a dictation: each finished piece is reported at once, whole, and no
	 * message is ever put together.
	 */
	onWords?(text: string): void
	/** The models stopped answering; the session is already closed. */
	onFailure(error: unknown): void
}

/**
 * One open microphone for one conversation. Frames are fed to the speech-activity detector and the
 * recognizer side by side, and what they report is turned into whole spoken messages.
 */
export class VoiceSession {
	private readonly abort = new AbortController()
	private readonly activity = new AsyncChannel<ListeningFrame>()
	private readonly speech = new AsyncChannel<ListeningFrame>()
	private readonly endpointer: UtteranceEndpointer
	private pushed = 0
	private consumedActivity = 0
	private consumedSpeech = 0
	private samples = 0
	private phase: VoiceInputPhase = 'listening'
	private speechStartedAt = 0
	private loops: Promise<void>[] = []
	private closed = false
	private finishing = false
	constructor(private readonly options: VoiceSessionOptions) {
		this.endpointer = new UtteranceEndpointer({
			...options,
			onUtterance: (text) => options.onUtterance(text),
			onChange: () => this.announce(),
		})
	}

	get open(): boolean {
		return !this.closed
	}

	start(): void {
		const context = { signal: this.abort.signal }
		this.loops = [
			this.consume(async () => {
				for await (const event of this.options.detector.detect(
					this.counted(this.activity, 'activity'),
					context,
				)) {
					if (event.type === 'speech_start') {
						this.speechStartedAt = event.timestampMs
						this.endpointer.speechStart()
					} else this.endpointer.speechEnd(this.speechStartedAt, event.timestampMs)
				}
			}),
			this.consume(async () => {
				for await (const event of this.options.recognizer.transcribe(
					this.counted(this.speech, 'speech'),
					context,
				)) {
					const { onWords } = this.options
					if (onWords) {
						// Dictated words are written as heard: nothing is dropped from what goes into a box
						// the person reads before sending.
						const text = event.text.trim()
						if (text) onWords(text)
						// The segment is answered, so the phase moves on; nothing is kept for a message.
						this.endpointer.transcript('', event.timestampMs)
					} else if (!isInventedTranscript(event.text))
						// An invented line is dropped like a silent segment: it never becomes a message.
						this.endpointer.transcript(event.text, event.timestampMs)
				}
			}),
		]
	}

	/** Takes ownership of `samples` (already checked and copied). */
	push(samples: Float32Array): void {
		if (this.closed || this.finishing) return
		if (this.pushed - Math.min(this.consumedActivity, this.consumedSpeech) > MAX_BACKLOG_FRAMES) {
			this.fail(new Error('Voice input fell behind.'))
			return
		}
		const frame: ListeningFrame = {
			channels: 1,
			format: 'pcm_f32le',
			sampleRateHz: LOCAL_LISTENING_SAMPLE_RATE,
			samplesPerChannel: samples.length,
			// Little-endian on every platform Desktop runs on.
			data: new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength),
			timestampMs: (this.samples * 1000) / VOICE_INPUT_SAMPLE_RATE,
		}
		this.samples += samples.length
		this.pushed++
		this.activity.push(frame)
		this.speech.push(frame)
	}

	/** Something was heard that is not a reported message yet. */
	get unfinished(): boolean {
		return this.endpointer.unfinished
	}

	/** The shared recognizer is working or idle. */
	recognition(active: boolean): void {
		this.endpointer.recognition(active)
	}

	/** No more audio: what was already heard is still worked out, then the session closes. */
	async finish(): Promise<void> {
		if (this.closed) return
		this.finishing = true
		this.activity.close()
		this.speech.close()
		await Promise.allSettled(this.loops)
		await this.stop()
	}

	async stop(): Promise<void> {
		if (this.closed) return
		this.closed = true
		this.abort.abort()
		this.endpointer.dispose()
		this.activity.close()
		this.speech.close()
		await Promise.allSettled(this.loops)
	}

	private async *counted(
		channel: AsyncChannel<ListeningFrame>,
		which: 'activity' | 'speech',
	): AsyncGenerator<ListeningFrame> {
		for await (const frame of channel) {
			if (which === 'activity') this.consumedActivity++
			else this.consumedSpeech++
			yield frame
		}
	}
	private consume(work: () => Promise<void>): Promise<void> {
		return work().catch((error) => {
			if (!this.closed) this.fail(error)
		})
	}
	private fail(error: unknown): void {
		if (this.closed) return
		void this.stop()
		this.options.onFailure(error)
	}
	private announce(): void {
		if (this.closed) return
		const next: VoiceInputPhase = this.endpointer.hearing
			? 'hearing'
			: this.endpointer.busy
				? 'transcribing'
				: 'listening'
		if (next === this.phase) return
		this.phase = next
		this.options.onPhase(next)
	}
}

export interface VoiceActivity {
	running: boolean
	/** A permission or decision prompt waits for the person. */
	waitingOnPerson: boolean
}
/** What the conversation can do for a spoken message. Main wires it to the same operator the composer uses. */
export interface VoiceConversation {
	activity(sessionId: string): VoiceActivity
	cancel(sessionId: string): Promise<void>
	/** A message still on its way to a conversation that shows no reply yet is not sent. */
	dropSpoken?(sessionId: string): void
	/** Sends the way the composer sends typed text: a new turn when idle, current-turn input when running. */
	sendSpoken(sessionId: string, text: string): Promise<void>
}

export interface VoiceInputManagerOptions extends EndpointOptions {
	conversation: VoiceConversation
	createAdapters(): { detector: VoiceDetectorLike; recognizer: VoiceRecognizerLike }
	/** Throws unless the window still owns the conversation, or for a dictation its box. */
	assertOwner(windowId: string, sessionId: string, way: VoiceInputWay): void
	deliver(windowId: string, event: VoiceInputEvent): void
	engineState(): Promise<LocalListeningState>
	/** Tidies a finished dictation; undefined while the clean-up is off. */
	cleanup?(): DictationTidy | undefined
	record?(operation: string, error: unknown): void
}

interface Open {
	windowId: string
	sessionId: string
	/** The window's name for this opening, if it gave one; its events carry it. */
	named: { take?: number }
	way: VoiceInputWay
	/** Set while a dictation that was ended is still working out its last words. */
	finishing?: Promise<void>
	/** A dictation's pieces, for the clean-up. */
	words: string[]
	/** The microphone is closed and only the clean-up is left. */
	tidying?: boolean
	/** Gives up a clean-up whose take ended meanwhile. */
	abort: AbortController
	session: VoiceSession
	limit: VoiceChunkRateLimit
	/** Commits run one after another so two spoken messages never overtake each other. */
	chain: Promise<void>
	/** Stops said so far. A message said before one and still waiting its turn is not sent. */
	stops: number
}

const NOT_READY = 'Voice input isn’t downloaded yet. Download it in Settings first.'

/** Spoken input for every window: ownership, limits, lifecycle, and what a finished message does. */
export class VoiceInputManager {
	private readonly open = new Map<string, Open>()
	private recognizing = false
	constructor(private readonly options: VoiceInputManagerOptions) {}

	has(windowId: string): boolean {
		return this.open.has(windowId)
	}

	/** A message box of some window is listening. */
	get holdsMicrophone(): boolean {
		return [...this.open.values()].some((entry) => !entry.tidying)
	}

	async start(
		windowId: string,
		sessionId: unknown,
		asked?: unknown,
		take?: unknown,
	): Promise<void> {
		if (typeof sessionId !== 'string' || !sessionId) throw new Error('Invalid voice conversation.')
		const way: VoiceInputWay = asked === 'dictate' ? 'dictate' : 'hands-free'
		this.options.assertOwner(windowId, sessionId, way)
		const state = await this.options.engineState()
		if (state.installation !== 'ready') throw new ExpectedHostAnswer(NOT_READY)
		// Another box's last words are written before its take is closed.
		await this.open.get(windowId)?.finishing
		// The waits above are the only gap in which the window could have moved on.
		this.options.assertOwner(windowId, sessionId, way)
		await this.end(windowId, 'conversation')
		const { detector, recognizer } = this.options.createAdapters()
		const named = typeof take === 'number' && Number.isSafeInteger(take) ? { take } : {}
		const entry: Open = {
			windowId,
			sessionId,
			named,
			way,
			words: [],
			abort: new AbortController(),
			limit: new VoiceChunkRateLimit(this.options.now),
			chain: Promise.resolve(),
			stops: 0,
			session: new VoiceSession({
				...this.options,
				detector,
				recognizer,
				onPhase: (phase) => this.send(windowId, { type: 'phase', sessionId, phase, ...named }),
				...(way === 'dictate'
					? {
							onWords: (text: string) => {
								entry.words.push(text)
								this.send(windowId, { type: 'words', sessionId, text, ...named })
							},
						}
					: {}),
				onUtterance: (text) => {
					// A stop does not wait in line: the message it is for may still be on its way.
					if (isStopCommand(text)) {
						entry.stops += 1
						void this.halt(entry, text)
						return
					}
					const { stops } = entry
					entry.chain = entry.chain.then(() => this.commit(entry, text, stops))
				},
				onFailure: (error) => {
					this.options.record?.('voiceInput', error)
					if (this.open.get(windowId) === entry) this.open.delete(windowId)
					this.send(windowId, { type: 'ended', sessionId, reason: 'error', ...named })
				},
			}),
		}
		this.open.set(windowId, entry)
		entry.session.recognition(this.recognizing)
		entry.session.start()
		this.send(windowId, { type: 'phase', sessionId, phase: 'listening', ...named })
	}

	/** One chunk from a window. Throws (so the window stops sending) on anything wrong. */
	audio(windowId: string, sessionId: unknown, value: unknown): void {
		const entry = this.open.get(windowId)
		if (!entry || typeof sessionId !== 'string' || entry.sessionId !== sessionId)
			throw new ExpectedHostAnswer('Voice input isn’t listening.')
		try {
			this.options.assertOwner(windowId, entry.sessionId, entry.way)
		} catch (error) {
			void this.end(windowId, 'conversation')
			throw error
		}
		const samples = readVoiceChunk(value)
		if (!entry.limit.take(samples.length)) {
			void this.end(windowId, 'error')
			throw new Error('Voice input received audio too fast.')
		}
		entry.session.push(samples)
	}

	async stop(windowId: string): Promise<void> {
		await this.end(windowId, 'stopped')
	}
	/** The person is done dictating: the microphone closes and what was said is still written. */
	finish(windowId: string): Promise<void> {
		const entry = this.open.get(windowId)
		if (!entry) return Promise.resolve()
		if (entry.way !== 'dictate') return this.end(windowId, 'stopped')
		entry.finishing ??= entry.session.finish().then(async () => {
			// Cancelled, or gone with its window, while the last words were worked out.
			if (this.open.get(windowId) !== entry) return
			await this.tidy(entry)
			if (this.open.get(windowId) !== entry) return
			this.open.delete(windowId)
			const { sessionId, named } = entry
			this.send(windowId, { type: 'ended', sessionId, reason: 'stopped', ...named })
		})
		return entry.finishing
	}
	stopWindow(windowId: string, reason: VoiceInputEndReason = 'window'): void {
		void this.end(windowId, reason)
	}
	stopAll(reason: VoiceInputEndReason): Promise<void> {
		return Promise.all([...this.open.keys()].map((id) => this.end(id, reason))).then(
			() => undefined,
		)
	}

	/** Keeps listening in step with the engine: removed means every microphone closes. */
	noteEngine(state: LocalListeningState): void {
		if (state.installation !== 'ready' && this.open.size > 0) void this.stopAll('uninstalled')
		const working = state.engine === 'working'
		if (working === this.recognizing) return
		this.recognizing = working
		for (const entry of this.open.values()) entry.session.recognition(working)
	}

	private async end(windowId: string, reason: VoiceInputEndReason): Promise<void> {
		const entry = this.open.get(windowId)
		if (!entry) return
		this.open.delete(windowId)
		entry.abort.abort()
		await entry.session.stop()
		this.send(windowId, { type: 'ended', sessionId: entry.sessionId, reason, ...entry.named })
	}

	/** Asks for a finished dictation tidied, and says so to its box while it waits. */
	private async tidy(entry: Open): Promise<void> {
		const said = dictatedText(entry.words)
		const tidy = said ? this.options.cleanup?.() : undefined
		if (!tidy) return
		const { windowId, sessionId, named } = entry
		entry.tidying = true
		this.send(windowId, { type: 'tidying', sessionId, ...named })
		const text = await tidy(said, entry.abort.signal)
		if (this.open.get(windowId) === entry && text !== said)
			this.send(windowId, { type: 'cleaned', sessionId, text, ...named })
	}

	private send(windowId: string, event: VoiceInputEvent): void {
		try {
			this.options.deliver(windowId, event)
		} catch (error) {
			this.options.record?.('voiceInputEvent', error)
		}
	}

	/** Whether this listening session is still the window's, and the window still the conversation's. */
	private async holds(entry: Open): Promise<boolean> {
		const { windowId, sessionId } = entry
		if (this.open.get(windowId) !== entry) return false
		try {
			this.options.assertOwner(windowId, sessionId, entry.way)
			return true
		} catch {
			await this.end(windowId, 'conversation')
			return false
		}
	}

	/** A spoken stop: the running reply is stopped, or else the message still on its way is. */
	private async halt(entry: Open, text: string): Promise<void> {
		if (!(await this.holds(entry))) return
		const { windowId, sessionId } = entry
		const { conversation } = this.options
		try {
			if (conversation.activity(sessionId).running) {
				await conversation.cancel(sessionId)
				this.send(windowId, { type: 'reply-stopped', sessionId })
			} else conversation.dropSpoken?.(sessionId)
		} catch (error) {
			this.options.record?.('voiceInputSend', error)
			this.send(windowId, { type: 'not-sent', sessionId, text })
		}
	}

	/** What a finished spoken message does. Voice never answers a permission or decision prompt. */
	private async commit(entry: Open, text: string, stops: number): Promise<void> {
		if (!(await this.holds(entry))) return
		const { windowId, sessionId } = entry
		if (entry.stops !== stops) {
			this.send(windowId, { type: 'not-sent', sessionId, text, stopped: true })
			return
		}
		const { conversation } = this.options
		try {
			if (conversation.activity(sessionId).waitingOnPerson) {
				this.send(windowId, { type: 'held', sessionId, text })
				return
			}
			await conversation.sendSpoken(sessionId, text)
			this.send(windowId, { type: 'sent', sessionId })
		} catch (error) {
			this.options.record?.('voiceInputSend', error)
			const stopped = error instanceof StoppedBeforeSend ? { stopped: true as const } : {}
			this.send(windowId, { type: 'not-sent', sessionId, text, ...stopped })
		}
	}
}
