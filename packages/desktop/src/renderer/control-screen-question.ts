import { useEffect, useMemo, useRef, useState } from 'react'
import {
	type ControlBarVoiceApi,
	isPlanAllowance,
	BAR_VOICE_MESSAGES as messages,
} from '../shared/control-bar-voice.js'
import { SCREEN_CAPTURE, constrainScreenCapture, failureMessage } from './control-bar-voice.js'
import { REQUEST_LIMIT } from './control-task-queue.js'
import { PlanVoicePeer } from './plan-voice-peer.js'
import { type ScreenHidden, gateScreen, holdPicture } from './screen-denied-gate.js'

type QuestionPhase = 'starting' | 'sharing' | undefined
interface Callbacks {
	enabled: boolean
	/** Why nothing of the shared screen goes out, or that it does again. */
	onHidden?(hidden: ScreenHidden): void
	onPhase(phase: QuestionPhase): void
	onAnswer(question: string): void
	onError(message: string): void
}

interface Question {
	timer: ReturnType<typeof setTimeout>
	selecting?: MediaStream
	peer?: PlanVoicePeer
	unsubscribe?: () => void
	unsubscribeInspect?: () => void
	unwatch?: () => void
}

const retry = 'Couldn’t answer from your screen. Try again.'

/** One explicit question owns a display for at most one reply. It cannot start dictation or tasks. */
export class ScreenQuestionController {
	private current?: Question

	constructor(
		private readonly api: ControlBarVoiceApi,
		private readonly callbacks: Callbacks,
	) {}

	cancel = () => {
		if (this.current) this.finish(this.current, true)
	}

	private finish(run: Question, cancelHost: boolean, error?: string) {
		if (this.current !== run) return
		this.current = undefined
		clearTimeout(run.timer)
		run.unsubscribe?.()
		run.unsubscribeInspect?.()
		run.unwatch?.()
		this.callbacks.onHidden?.(undefined)
		run.peer?.close()
		for (const track of run.selecting?.getTracks() ?? []) track.stop()
		if (cancelHost) void this.api.voiceCancel().catch(() => {})
		this.callbacks.onPhase(undefined)
		if (error) this.callbacks.onError(error)
	}

	private active(run: Question) {
		if (this.current !== run) return false
		if (this.callbacks.enabled && !document.hidden) return true
		this.cancel()
		return false
	}

	ask = async (text: string) => {
		const question = text.trim()
		const { screenVoicePrepare, screenQuestionStart, screenQuestionEvent, onScreenQuestionEnded } =
			this.api
		if (
			this.current ||
			!this.callbacks.enabled ||
			document.hidden ||
			!question ||
			question.length > REQUEST_LIMIT ||
			question.includes('\0') ||
			!screenVoicePrepare ||
			!screenQuestionStart ||
			!screenQuestionEvent ||
			!onScreenQuestionEnded
		)
			return
		const run: Question = {
			timer: setTimeout(
				() => this.finish(run, true, 'Screen question timed out. Try again.'),
				30_000,
			),
		}
		this.current = run
		this.callbacks.onPhase('starting')
		try {
			await screenVoicePrepare()
			if (!this.active(run)) return
			const screen = await navigator.mediaDevices
				.getDisplayMedia(SCREEN_CAPTURE)
				.catch(async () => {
					if (!this.active(run)) return
					const access = await this.api.screenAccess?.().catch(() => undefined)
					this.finish(
						run,
						true,
						access?.granted === false ? messages.screenAccess : messages.screenUnavailable,
					)
				})
			if (!screen) return
			if (!this.active(run)) {
				for (const track of screen.getTracks()) track.stop()
				return
			}
			run.selecting = screen
			await constrainScreenCapture(screen)
			if (!this.active(run)) return
			let shared = screen
			const check = this.api.screenDenied
			if (check) {
				// A list made while the question is answered ends it: the screen went out without one.
				run.unwatch = this.api.onScreenDeniedChanged?.(() => {
					holdPicture(screen, true)
					void check()
						.catch(() => ({ listed: true }))
						.then(({ listed }) => {
							if (!this.active(run)) return
							if (listed) return this.finish(run, true, messages.deniedChanged)
							holdPicture(screen, false)
						})
				})
				const { listed } = await check().catch(() => ({ listed: true }))
				if (!this.active(run)) return
				if (listed) {
					run.unwatch?.()
					shared = gateScreen(screen, check, (hidden) => this.callbacks.onHidden?.(hidden))
					run.selecting = shared
				}
			}
			run.peer = new PlanVoicePeer({
				screen: shared,
				screenOnly: true,
				signal: (sdp) => {
					if (!this.active(run)) throw new DOMException('Cancelled', 'AbortError')
					run.unsubscribe = onScreenQuestionEnded((result) => {
						if (this.current !== run) return
						// The host has already settled. Cancelling here would clear the reply.
						const problem = typeof result === 'string' ? result : result ? undefined : retry
						this.finish(run, false, problem)
						if (!problem) this.callbacks.onAnswer(question)
					})
					return screenQuestionStart(sdp, question)
				},
				event: (event) => {
					if (this.active(run)) screenQuestionEvent(event)
					return undefined
				},
				failed: () => this.finish(run, true, retry),
			})
			run.selecting = undefined
			run.unsubscribeInspect = this.api.onScreenInspect?.((detailRequest) => {
				if (this.active(run)) run.peer?.inspect(detailRequest)
			})
			await run.peer.start()
			if (this.active(run)) this.callbacks.onPhase('sharing')
		} catch (error) {
			const known = failureMessage(error, '')
			this.finish(
				run,
				true,
				known === messages.screenAccess || isPlanAllowance(known) ? known : retry,
			)
		}
	}
}

export function useScreenQuestion(
	api: ControlBarVoiceApi,
	callbacks: Omit<Callbacks, 'onPhase' | 'onHidden'>,
) {
	const [phase, setPhase] = useState<QuestionPhase>()
	const [hidden, setHidden] = useState<ScreenHidden>()
	const latest = useRef(callbacks)
	latest.current = callbacks
	const controller = useMemo(
		() =>
			new ScreenQuestionController(api, {
				get enabled() {
					return latest.current.enabled
				},
				onPhase: setPhase,
				onHidden: setHidden,
				onAnswer: (question) => latest.current.onAnswer(question),
				onError: (message) => latest.current.onError(message),
			}),
		[api],
	)
	useEffect(() => {
		if (!callbacks.enabled) controller.cancel()
		return controller.cancel
	}, [controller, callbacks.enabled])
	return { ...(hidden ? { hidden } : {}), phase, ask: controller.ask, cancel: controller.cancel }
}
