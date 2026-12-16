import { useEffect, useMemo, useRef, useState } from 'react'
import {
	type ControlBarVoiceApi,
	BAR_VOICE_MESSAGES as messages,
} from '../shared/control-bar-voice.js'
import { PlanVoicePeer } from './plan-voice-peer.js'
import {
	type CaptureEnvironment,
	CaptureError,
	VoiceCapture,
	browserEnvironment,
} from './voice-capture.js'

export type ControlBarVoicePhase = 'off' | 'starting' | 'listening' | 'transcribing'

interface VoiceCallbacks {
	continuous?: boolean
	onTranscript(text: string, dictation?: number): void
	onRepeat?(): void
	onError(message: string, needsSetup: boolean): void
}

interface CaptureRun {
	continuous: boolean
	capture?: VoiceCapture
	peer?: PlanVoicePeer
	pending: Set<Promise<void>>
	listening: boolean
}

function failureMessage(error: unknown, fallback: string = messages.ended): string {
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
		private readonly callbacks: VoiceCallbacks & { onPhase(phase: ControlBarVoicePhase): void },
		private readonly environment: () => CaptureEnvironment = browserEnvironment,
	) {}

	connect(): () => void {
		const unsubscribe = this.api.onVoiceFailed((message) => {
			if (!message || message === 'Voice input stopped.') this.cancel()
			else if (this.current) this.fail(this.current, message)
		})
		const unsubscribeProgress = this.api.onPlanProgress?.((final = false) => {
			const run = this.current
			if (!run?.peer || !run.listening) return
			run.peer.transcriptProgress(final === true || final === 'handled')
			if (final === true) this.callbacks.onRepeat?.()
		})
		const unsubscribeText = this.api.onVoiceTranscript?.((text, dictation) => {
			if (!this.current?.continuous || !this.current.listening || !text.trim()) return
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

	cancel = (): void => {
		const run = this.current
		if (!run) return
		this.current = undefined
		run.peer?.close()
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

	private async start(plan = false, language?: string): Promise<void> {
		const run: CaptureRun = {
			pending: new Set(),
			listening: false,
			continuous: this.callbacks.continuous === true,
		}
		this.current = run
		this.callbacks.onPhase('starting')
		try {
			if (plan) {
				const signal = this.api.planVoiceStart
				if (!signal || !run.continuous) throw new Error(messages.plan)
				// Only the authenticated host's user transcript events reach the task dispatcher.
				run.peer = new PlanVoicePeer({
					signal: (offer) => signal(offer, true, language),
					event: () => {},
					failed: (reason) =>
						this.fail(
							run,
							reason === 'no-transcript'
								? 'No transcript arrived. Try again or choose On this device.'
								: 'The voice connection was interrupted. Try again or choose On this device.',
						),
				})
				await run.peer.start()
				if (this.current !== run) return
				run.listening = true
				this.callbacks.onPhase('listening')
				return
			}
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
					? error instanceof Error && error.message.includes('microphone')
						? error.message
						: failureMessage(error, messages.plan)
					: failureMessage(error),
			)
		}
	}

	toggle = async (plan = false, language?: string): Promise<void> => {
		const run = this.current
		if (!run) return this.start(plan, language)
		if (!run.listening || run.continuous) return this.cancel()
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
				get continuous() {
					return latest.current.continuous
				},
				onPhase: setPhase,
				onTranscript: (text, dictation) => latest.current.onTranscript(text, dictation),
				onRepeat: () => latest.current.onRepeat?.(),
				onError: (message, setup) => latest.current.onError(message, setup),
			}),
		[api],
	)
	useEffect(() => voice.connect(), [voice])
	useEffect(() => {
		if (!callbacks.continuous) voice.disableContinuous()
	}, [voice, callbacks.continuous])
	return { phase, toggle: voice.toggle, cancel: voice.cancel }
}
