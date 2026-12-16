import { BAR_VOICE_MESSAGES as messages } from '../shared/control-bar-voice.js'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import type { LocalListeningState } from '../shared/local-listening-protocol.js'
import { VoiceChunkRateLimit, readVoiceChunk } from '../shared/voice-input-protocol.js'
import { type NarrationService, RecordingNarration } from './recording/narration.js'
import { MAX_SPOKEN_MESSAGE_CHARS } from './voice-endpointing.js'

interface ControlBarVoiceOptions {
	service: NarrationService & { state(): Promise<Pick<LocalListeningState, 'installation'>> }
	accepted(): boolean
	failed(message: string): void
}

interface Dictation {
	narration?: RecordingNarration
	rate: VoiceChunkRateLimit
	abort: AbortController
	finishing: boolean
	text: string
	failure?: string
}

/** One button-delimited dictation, isolated from conversational voice input. */
export class ControlBarVoice {
	private current: Dictation | undefined

	constructor(private readonly options: ControlBarVoiceOptions) {}

	get active(): boolean {
		return !!this.current?.narration?.running && !this.current.finishing && this.options.accepted()
	}

	async start(): Promise<void> {
		if (this.current) throw new ExpectedHostAnswer(messages.busy)
		if (!this.options.accepted()) throw new ExpectedHostAnswer(messages.consent)
		const run: Dictation = {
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
			if (!this.options.accepted()) throw new ExpectedHostAnswer(messages.consent)
			if (state.installation !== 'ready') throw new ExpectedHostAnswer(messages.setup)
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

	push(samples: unknown): void {
		const run = this.current
		if (!run?.narration?.running || run.finishing) throw new ExpectedHostAnswer(messages.ended)
		if (!this.options.accepted()) {
			this.cancel()
			throw new ExpectedHostAnswer(messages.consent)
		}
		try {
			const chunk = readVoiceChunk(samples)
			if (run.rate.take(chunk.length)) {
				run.narration.push(chunk)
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
		if (!run?.narration?.running || run.finishing) throw new ExpectedHostAnswer(messages.ended)
		if (!this.options.accepted()) {
			this.cancel()
			throw new ExpectedHostAnswer(messages.consent)
		}
		run.finishing = true
		try {
			await run.narration.stop()
			if (this.current !== run) throw new ExpectedHostAnswer(run.failure ?? messages.ended)
			if (!this.options.accepted()) throw new ExpectedHostAnswer(messages.consent)
			if (!run.text) throw new ExpectedHostAnswer(messages.silence)
			return run.text
		} finally {
			if (this.current === run) this.current = undefined
		}
	}

	cancel(): void {
		const run = this.current
		if (!run) return
		this.current = undefined
		run.text = ''
		run.abort.abort()
		if (!run.finishing) void run.narration?.stop()
	}

	private fail(run: Dictation, message: string): void {
		if (this.current !== run) return
		run.failure = message
		this.cancel()
		if (!run.finishing) this.options.failed(message)
	}
}
