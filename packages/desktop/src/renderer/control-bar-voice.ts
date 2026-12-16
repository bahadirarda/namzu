import { useEffect, useMemo, useRef, useState } from 'react'
import {
	type ControlBarVoiceApi,
	BAR_VOICE_MESSAGES as messages,
} from '../shared/control-bar-voice.js'
import {
	type CaptureEnvironment,
	CaptureError,
	VoiceCapture,
	browserEnvironment,
} from './voice-capture.js'

export type ControlBarVoicePhase = 'off' | 'starting' | 'listening' | 'transcribing'

interface VoiceCallbacks {
	onTranscript(text: string): void
	onError(message: string, needsSetup: boolean): void
}

interface CaptureRun {
	capture?: VoiceCapture
	pending: Set<Promise<void>>
	listening: boolean
}

function failureMessage(error: unknown): string {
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
	return Object.values(messages).find((message) => detail.endsWith(message)) ?? messages.ended
}

/** Mounting the bar only subscribes to failures. A button press starts one capture. */
export class ControlBarVoiceController {
	private current: CaptureRun | undefined

	constructor(
		private readonly api: ControlBarVoiceApi,
		private readonly callbacks: VoiceCallbacks & { onPhase(phase: ControlBarVoicePhase): void },
		private readonly environment: () => CaptureEnvironment = browserEnvironment,
	) {}

	connect(): () => void {
		const unsubscribe = this.api.onVoiceFailed((message) => {
			if (this.current) this.fail(this.current, message)
		})
		return () => {
			unsubscribe()
			this.cancel()
		}
	}

	cancel = (): void => {
		const run = this.current
		if (!run) return
		this.current = undefined
		run.capture?.stop()
		void this.api.voiceCancel().catch(() => {})
		this.callbacks.onPhase('off')
	}

	private fail(run: CaptureRun, message: string): void {
		if (run !== this.current) return
		this.cancel()
		this.callbacks.onError(message, message === messages.consent || message === messages.setup)
	}

	private send(run: CaptureRun, samples: Float32Array): void {
		if (this.current !== run) return
		const sent = this.api
			.voiceAudio(samples)
			.catch((error) => this.fail(run, failureMessage(error)))
		run.pending.add(sent)
		void sent.then(() => run.pending.delete(sent))
	}

	private async start(): Promise<void> {
		const run: CaptureRun = { pending: new Set(), listening: false }
		this.current = run
		this.callbacks.onPhase('starting')
		try {
			await this.api.voiceStart()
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
			this.fail(run, failureMessage(error))
		}
	}

	toggle = async (): Promise<void> => {
		const run = this.current
		if (!run) return this.start()
		if (!run.listening) return this.cancel()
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
	const latest = useRef(callbacks)
	latest.current = callbacks
	const voice = useMemo(
		() =>
			new ControlBarVoiceController(api, {
				onPhase: setPhase,
				onTranscript: (text) => latest.current.onTranscript(text),
				onError: (message, setup) => latest.current.onError(message, setup),
			}),
		[api],
	)
	useEffect(() => voice.connect(), [voice])
	return { phase, toggle: voice.toggle, cancel: voice.cancel }
}
