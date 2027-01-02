import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { ThreadState } from '../shared/projection.js'
import type { DesktopEvent } from '../shared/protocol.js'
import type { DesktopSettings } from '../shared/settings-protocol.js'
import {
	VOICE_BARGE_IN_MS,
	type VoiceInputEvent,
	type VoiceInputPhase,
	type VoiceInputWay,
} from '../shared/voice-input-protocol.js'
import { plainErrorText } from './plain-error.js'
import type { LocalSpeechControls, LocalSpeechSnapshot } from './use-local-speech.js'
import {
	type CaptureEnvironment,
	CaptureError,
	VoiceCapture,
	browserEnvironment,
} from './voice-capture.js'

export interface VoiceInputRendererApi {
	voiceInputStart?(sessionId: string, way?: VoiceInputWay, take?: number): Promise<void>
	voiceInputAudio?(sessionId: string, samples: Float32Array): Promise<void>
	voiceInputFinish?(): Promise<void>
	voiceInputStop?(): Promise<void>
	onVoiceInputEvent?(listener: (event: VoiceInputEvent) => void): () => void
	settings?(): Promise<DesktopSettings>
	setSettings?(patch: Partial<DesktopSettings>): Promise<unknown>
	openMicrophoneSettings?(): Promise<void>
	onEvent?(listener: (event: DesktopEvent) => void): () => void
}

/** What the mic button shows: off, starting the microphone, or one of the listening phases. */
export type VoiceMicPhase = 'off' | 'starting' | VoiceInputPhase

export interface VoiceNotice {
	kind: 'info' | 'error'
	text: string
	/** What was heard, for a message that was not sent. */
	heard?: string
	/** The system refused the microphone: the notice leads to the page where access is given. */
	settings?: true
	/** It is about words a dictation wrote into the box, and goes away when the box is emptied. */
	kept?: true
}
export interface VoiceInputSnapshot {
	supported: boolean
	phase: VoiceMicPhase
	/** What the microphone does, as last chosen; absent until that is read. */
	way?: VoiceInputWay
	/** What the take under way does, which another choice made meanwhile does not change. */
	taking?: VoiceInputWay
	notice?: VoiceNotice
}

export const HELD_NOTICE =
	'A question is waiting on the screen. Answer it there; voice can’t approve actions. What you said wasn’t sent.'
export const NOT_SENT_NOTICE = 'Namzu couldn’t send what you said. Try again, or type it.'
export const STOPPED_NOTICE = 'Stopped. What you said was not sent.'
export const ENDED_NOTICES = {
	error: 'Voice input stopped because something went wrong. Turn it on to try again.',
	uninstalled: 'Voice input was removed, so listening stopped.',
	sleep: 'Listening stopped because the computer slept or was locked.',
} as const

/** A dictation cut off because the microphone stopped; `kept`: what it wrote is in the box. */
export function lostMicrophoneNotice(kept: boolean): string {
	return `The microphone stopped working. ${kept ? 'What you said up to then is in the message box. ' : ''}Check that it is connected and that Namzu may use it.`
}
/** A dictation cut off because voice input failed or fell behind; `wrote`: words reached the box. */
export function failedDictationNotice(wrote: boolean): string {
	return `Voice input stopped because something went wrong. ${wrote ? 'The end of what you said may be missing.' : 'Nothing was added to the message box.'}`
}

const HEARD_MAX = 200
function heardText(text: string): string {
	return text.length > HEARD_MAX ? `${text.slice(0, HEARD_MAX).trimEnd()}…` : text
}

export interface VoiceInputCallbacks {
	/** A spoken message went out; its reply may be read aloud. */
	sent?(sessionId: string): void
	/** A stop word ended the reply, so it must not be read aloud. */
	replyStopped?(sessionId: string): void
	/** A dictation began in the box of this place; answers the name to listen under, where another. */
	dictating?(owner: string): string | undefined
	/** Whether the take listening under `owner` now writes into the box of `place`. */
	goesOn?(owner: string, place: string): boolean
	/** One finished piece of it, to be written into that box. */
	words?(owner: string, text: string): void
	/** The whole of it, tidied, to take the place of what was written. */
	cleaned?(owner: string, text: string): void
	/** It was cancelled: what it wrote is taken out again. */
	cancelled?(owner: string): void
	/** Whether the box of this place has words in it. */
	holds?(owner: string): boolean
}

/** One opening of the microphone, for one place. */
interface Take {
	/** Tells this opening's events from those of an earlier one that arrive late. */
	id: number
	sessionId: string
	way: VoiceInputWay
	capture?: VoiceCapture
	/** A dictation has been announced to its box, so cancelling it has something to undo. */
	dictating?: boolean
	/** The microphone is closed and the last words are still on their way. */
	finishing?: boolean
	/** What it wrote is being tidied; all of it has arrived. */
	tidying?: boolean
	/** A piece of it has reached the box. */
	wrote?: boolean
	/** The box has not been emptied since a piece last reached it. */
	inBox?: boolean
	/** The microphone stopped by itself. */
	lost?: boolean
}

/** One per window. Owns the microphone while listening and mirrors what main reports. */
export class VoiceInputController {
	private snapshot: VoiceInputSnapshot
	private listeners = new Set<() => void>()
	private unsubscribe: (() => void)[] = []
	private connected = false
	private lifetime = 0
	private sessionId: string | undefined
	/** Whether that place is a conversation, so a message can be sent to it. */
	private conversation = false
	private active: Take | undefined
	private reported: VoiceInputPhase = 'listening'
	/** The name of the chosen microphone; empty or absent is the system default. */
	private microphone: string | undefined
	private settingsRead: Promise<void> = Promise.resolve()
	private generation = 0
	private starting = false

	constructor(
		private readonly api: VoiceInputRendererApi,
		private readonly callbacks: VoiceInputCallbacks = {},
		private readonly environment: (
			deviceId?: string,
			name?: string,
		) => CaptureEnvironment = browserEnvironment,
	) {
		this.snapshot = {
			supported: !!(
				api.voiceInputStart &&
				api.voiceInputAudio &&
				api.voiceInputStop &&
				api.onVoiceInputEvent
			),
			phase: 'off',
		}
	}

	getSnapshot = (): VoiceInputSnapshot => this.snapshot
	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	connect(): () => void {
		this.connected = true
		this.lifetime += 1
		const lifetime = this.lifetime
		const live = () => this.connected && this.lifetime === lifetime
		const stops: (() => void)[] = []
		const events = this.api.onVoiceInputEvent?.((event) => live() && this.event(event))
		if (events) stops.push(events)
		const settings = this.api.onEvent?.((event) => {
			if (live() && event.kind === 'settings') this.saved(event.settings)
		})
		if (settings) stops.push(settings)
		this.settingsRead = Promise.resolve(this.api.settings?.()).then(
			(value) => {
				if (live()) this.saved(value)
			},
			() => {
				if (live()) this.saved(undefined)
			},
		)
		this.unsubscribe = stops
		return () => {
			if (this.lifetime !== lifetime) return
			this.connected = false
			this.lifetime += 1
			for (const stop of stops) stop()
			this.teardown(true)
		}
	}

	private saved(settings: DesktopSettings | undefined): void {
		this.microphone = settings?.microphone
		this.update({ way: settings?.voiceInputWay ?? 'dictate' })
	}

	/**
	 * The place this window's box belongs to, and whether it is a conversation yet. Listening belongs
	 * to one place and stops when it changes.
	 */
	setOwner(sessionId: string | undefined, conversation = Boolean(sessionId)): void {
		this.conversation = conversation
		if (sessionId === this.sessionId) return
		this.sessionId = sessionId
		// The box a dictation writes in has come on screen under its name, as a project's chat does when
		// it opens. Hands-free sends to one conversation and stays with it.
		const { active } = this
		if (active?.dictating && sessionId && this.callbacks.goesOn?.(active.sessionId, sessionId))
			return
		if (this.snapshot.phase !== 'off' || this.snapshot.notice) {
			this.teardown(true)
			this.update({ phase: 'off', notice: undefined })
		}
	}

	toggle = (): void => {
		if (!this.snapshot.supported) return
		if (this.snapshot.phase !== 'off') {
			const active = this.active
			// The last words are on their way; only a cancel drops them now.
			if (active?.finishing) return
			if (active?.way === 'dictate' && this.snapshot.phase !== 'starting') this.finish(active)
			else this.turnOff()
			return
		}
		if (!this.sessionId) return
		void this.start()
	}

	/**
	 * Ends a dictation and takes out what it wrote. While it is only being tidied, the words are
	 * all there: they stay as they are, and the tidying is given up.
	 */
	cancel = (): void => {
		const active = this.active
		if (!active || active.way !== 'dictate') return
		this.turnOff()
		if (active.dictating && !active.tidying) this.callbacks.cancelled?.(active.sessionId)
	}

	/** The other way was picked beside the microphone; it is remembered. */
	choose = (way: VoiceInputWay): void => {
		if (way === this.snapshot.way) return
		// A take under the other way ends first; what a dictation wrote stays.
		if (this.snapshot.phase !== 'off') this.toggle()
		this.update({ way, notice: undefined })
		void this.api.setSettings?.({ voiceInputWay: way }).catch(() => undefined)
	}

	openMicrophoneSettings = (): void => {
		void this.api.openMicrophoneSettings?.().catch(() => undefined)
	}
	dismissNotice = (): void => this.update({ notice: undefined })

	/** The box was sent or cleared: what comes into it later is not what was said up to now. */
	boxEmptied = (): void => {
		if (this.active) this.active.inBox = false
		if (this.snapshot.notice?.kept) this.dismissNotice()
	}

	private async start(): Promise<void> {
		const sessionId = this.sessionId
		if (!sessionId || this.starting || this.snapshot.phase !== 'off') return
		this.starting = true
		const generation = ++this.generation
		const stale = () => this.generation !== generation || !this.connected
		this.reported = 'listening'
		this.update({ phase: 'starting', notice: undefined, taking: this.snapshot.way })
		const active: Take = { id: generation, sessionId, way: 'dictate' }
		this.active = active
		try {
			// The saved choice decides what this press does.
			await this.settingsRead
			if (stale()) return
			active.way = this.snapshot.way ?? 'dictate'
			this.update({ taking: active.way })
			// Hands-free sends into a conversation, and before the first message there is none.
			if (active.way === 'hands-free' && !this.conversation) return this.teardown(false)
			if (active.way === 'dictate') {
				active.dictating = true
				active.sessionId = this.callbacks.dictating?.(sessionId) || sessionId
			}
			await this.api.voiceInputStart?.(active.sessionId, active.way, active.id)
			if (stale()) {
				// Main opened its side after the person already turned this off.
				void this.api.voiceInputStop?.().catch(() => undefined)
				return
			}
			const capture = new VoiceCapture(
				this.environment(undefined, this.microphone),
				(samples) => {
					if (this.active !== active) return
					// Main rejects once it has stopped; its own `ended` event says why.
					void this.api.voiceInputAudio?.(active.sessionId, samples).catch(() => {
						if (this.active === active && !active.finishing) this.teardown(false)
					})
				},
				(error) => {
					if (this.active !== active || active.finishing) return
					if (active.way === 'dictate' && this.snapshot.phase !== 'starting') this.lose(active)
					else this.fail(error)
				},
			)
			active.capture = capture
			await capture.start()
			if (stale()) {
				capture.stop()
				return
			}
			this.update({ phase: this.reported })
		} catch (error) {
			if (stale()) return
			this.fail(error)
		} finally {
			this.starting = false
		}
	}

	private fail(error: unknown): void {
		const text =
			error instanceof CaptureError ? error.message : plainErrorText(error, 'turn on voice input')
		const refused =
			error instanceof CaptureError && error.kind === 'denied' && !!this.api.openMicrophoneSettings
		this.teardown(true)
		this.update({
			phase: 'off',
			notice: { kind: 'error', text, ...(refused ? { settings: true as const } : {}) },
		})
	}

	/** The microphone stopped under a dictation: what it had heard is still written. */
	private lose(active: Take): void {
		active.lost = true
		this.finish(active)
		this.sayLost(active)
	}

	/** `complete`: no words of it went missing, so what it wrote may be spoken for. */
	private sayLost(take: Take, complete = true): void {
		const kept = complete && this.kept(take)
		this.update({
			notice: {
				kind: 'error',
				text: lostMicrophoneNotice(kept),
				...(kept ? { kept: true as const } : {}),
			},
		})
	}

	private kept(take: Take): boolean {
		return !!take.inBox && (this.callbacks.holds?.(take.sessionId) ?? true)
	}

	/** The microphone closes; what was said is still written, then main says the take ended. */
	private finish(active: Take): void {
		if (!this.api.voiceInputFinish) {
			this.turnOff()
			return
		}
		active.finishing = true
		active.capture?.finish()
		this.update({ phase: 'transcribing', notice: undefined })
		void this.api.voiceInputFinish().catch(() => {
			if (this.active !== active) return
			this.turnOff()
			if (active.lost) this.sayLost(active)
		})
	}

	private turnOff(): void {
		this.teardown(true)
		this.update({ phase: 'off', notice: undefined })
	}

	/** Closes the microphone; `tellMain` also ends the listening session there. */
	private teardown(tellMain: boolean): void {
		this.generation += 1
		const active = this.active
		this.active = undefined
		active?.capture?.stop()
		if (tellMain && active) void this.api.voiceInputStop?.().catch(() => undefined)
		if (!tellMain && active && this.snapshot.phase !== 'off') this.update({ phase: 'off' })
	}

	private event(event: VoiceInputEvent): void {
		// A reply belongs to its conversation whether or not the microphone is still open for it.
		if (event.type === 'sent') {
			this.callbacks.sent?.(event.sessionId)
			return
		}
		if (event.type === 'reply-stopped') {
			this.callbacks.replyStopped?.(event.sessionId)
			return
		}
		if (event.sessionId !== this.active?.sessionId) return
		// Stopping takes main a moment: what it still says of an earlier take is not about this one.
		if ('take' in event && event.take !== undefined && event.take !== this.active.id) return
		switch (event.type) {
			case 'words':
				this.active.wrote = true
				this.active.inBox = true
				this.callbacks.words?.(event.sessionId, event.text)
				return
			case 'tidying':
				this.active.tidying = true
				return
			case 'cleaned':
				this.callbacks.cleaned?.(event.sessionId, event.text)
				return
			case 'phase':
				if (this.active.finishing) return
				this.reported = event.phase
				if (this.snapshot.phase !== 'off' && this.snapshot.phase !== 'starting')
					this.update({
						phase: event.phase,
						notice: event.phase === 'hearing' ? undefined : this.snapshot.notice,
					})
				return
			case 'held':
				this.update({ notice: { kind: 'info', text: HELD_NOTICE, heard: heardText(event.text) } })
				return
			case 'not-sent':
				this.update({
					notice: event.stopped
						? { kind: 'info', text: STOPPED_NOTICE, heard: heardText(event.text) }
						: { kind: 'error', text: NOT_SENT_NOTICE, heard: heardText(event.text) },
				})
				return
			case 'ended': {
				const take = this.active
				this.teardown(false)
				const reason = event.reason
				if (take.way === 'dictate' && reason === 'error') {
					// The microphone is what went wrong first, and what the person can see to.
					if (take.lost && this.snapshot.notice) {
						this.update({ phase: 'off' })
						this.sayLost(take, false)
						return
					}
					const kept = this.kept(take)
					this.update({
						phase: 'off',
						notice: {
							kind: 'info',
							text: failedDictationNotice(!!take.wrote),
							...(kept ? { kept: true as const } : {}),
						},
					})
					return
				}
				const text =
					reason === 'error' || reason === 'uninstalled' || reason === 'sleep'
						? ENDED_NOTICES[reason]
						: undefined
				this.update({
					phase: 'off',
					...(text ? { notice: { kind: 'info' as const, text } } : {}),
				})
				// The last words have arrived: what the notice says of the box is said of them too.
				if (!text && take.lost && this.snapshot.notice) this.sayLost(take)
				return
			}
		}
	}

	private update(patch: Partial<VoiceInputSnapshot>): void {
		this.snapshot = { ...this.snapshot, ...patch }
		if (patch.phase === 'off') this.snapshot.taking = undefined
		for (const listener of this.listeners) listener()
	}
}

export interface VoiceInputControls extends VoiceInputSnapshot {
	toggle(): void
	cancel(): void
	choose(way: VoiceInputWay): void
	openMicrophoneSettings(): void
	dismissNotice(): void
	boxEmptied(): void
}

export function useVoiceInput(
	api: VoiceInputRendererApi,
	owner: string | undefined,
	conversation: boolean,
	callbacks: VoiceInputCallbacks,
): VoiceInputControls {
	const latest = useRef(callbacks)
	latest.current = callbacks
	const controller = useMemo(
		() =>
			new VoiceInputController(api, {
				sent: (id) => latest.current.sent?.(id),
				replyStopped: (id) => latest.current.replyStopped?.(id),
				dictating: (place) => latest.current.dictating?.(place),
				goesOn: (owner, place) => latest.current.goesOn?.(owner, place) ?? false,
				words: (place, text) => latest.current.words?.(place, text),
				cleaned: (place, text) => latest.current.cleaned?.(place, text),
				cancelled: (place) => latest.current.cancelled?.(place),
				holds: (place) => latest.current.holds?.(place) ?? true,
			}),
		[api],
	)
	const snapshot = useSyncExternalStore(
		controller.subscribe,
		controller.getSnapshot,
		controller.getSnapshot,
	)
	useEffect(() => controller.connect(), [controller])
	useEffect(() => controller.setOwner(owner, conversation), [controller, owner, conversation])
	return {
		...snapshot,
		toggle: controller.toggle,
		cancel: controller.cancel,
		choose: controller.choose,
		openMicrophoneSettings: controller.openMicrophoneSettings,
		dismissNotice: controller.dismissNotice,
		boxEmptied: controller.boxEmptied,
	}
}

/**
 * Barge-in: speaking over a reply that is being read aloud stops the reading, but only once the
 * speech has lasted a moment, so a cough or a click does not cut it off. It never stops the
 * agent's work; only a stop word does that.
 */
export class BargeIn {
	private phase: VoiceMicPhase = 'off'
	private playing = false
	private timer: ReturnType<typeof setTimeout> | undefined
	constructor(
		private readonly stopPlayback: () => void,
		private readonly delayMs = VOICE_BARGE_IN_MS,
	) {}
	update(phase: VoiceMicPhase, playing: boolean): void {
		this.phase = phase
		this.playing = playing
		const armed = phase === 'hearing' && playing
		if (!armed) {
			this.clear()
			return
		}
		if (this.timer !== undefined) return
		this.timer = setTimeout(() => {
			this.timer = undefined
			if (this.phase === 'hearing' && this.playing) this.stopPlayback()
		}, this.delayMs)
	}
	dispose(): void {
		this.clear()
	}
	private clear(): void {
		if (this.timer !== undefined) clearTimeout(this.timer)
		this.timer = undefined
	}
}

export function useBargeIn(phase: VoiceMicPhase, playing: boolean, stopPlayback: () => void): void {
	const stop = useRef(stopPlayback)
	stop.current = stopPlayback
	const gate = useMemo(() => new BargeIn(() => stop.current()), [])
	useEffect(() => {
		gate.update(phase, playing)
	}, [gate, phase, playing])
	useEffect(() => () => gate.dispose(), [gate])
}

export const SPEAKABLE_MAX_CHARS = 8_000

/** The reply to read aloud once a turn is over: the last answer after the newest message of the person. */
export function spokenReplyTarget(thread: ThreadState): { key: string; text: string } | undefined {
	if (thread.error || thread.retry || thread.retryNotice) return undefined
	for (let index = thread.messages.length - 1; index >= 0; index--) {
		const message = thread.messages[index]
		if (!message) continue
		if (message.role === 'user') return undefined
		if (message.phase === 'commentary' || message.status === 'pending') continue
		const text = message.text.trim()
		if (!text || text.length > SPEAKABLE_MAX_CHARS) return undefined
		return { key: `message-${index}`, text }
	}
	return undefined
}

/** A reply in this conversation has just ended and nothing is waiting behind it. */
export function replyJustFinished(
	before: { sessionId: string; running: boolean },
	after: { sessionId: string; running: boolean; queued: number },
): boolean {
	return (
		before.sessionId === after.sessionId && before.running && !after.running && after.queued === 0
	)
}

/** The local voice is installed and switched on, so a reply can be read aloud. */
export function canReadAloud(
	speech: Pick<LocalSpeechSnapshot, 'supported' | 'state' | 'busy'>,
): boolean {
	return (
		speech.supported &&
		!speech.busy &&
		speech.state?.installation === 'ready' &&
		speech.state.settings.enabled
	)
}

/**
 * Reads a voice-started reply aloud when it finishes, through the same read-aloud the message
 * button uses, and only when the local voice is installed and switched on. Otherwise nothing
 * extra happens.
 */
export function useSpokenReplies(options: {
	sessionId: string
	thread: ThreadState
	speech: Pick<LocalSpeechControls, 'supported' | 'state' | 'busy' | 'readAloud'>
	/** Conversations whose current reply was started by voice. */
	started: { current: Set<string> }
}): void {
	const latest = useRef(options)
	latest.current = options
	const before = useRef({ sessionId: options.sessionId, running: options.thread.running })
	const { sessionId, thread } = options
	useEffect(() => {
		const after = { sessionId, running: thread.running, queued: thread.queued.length }
		const previous = before.current
		before.current = { sessionId, running: thread.running }
		if (!replyJustFinished(previous, after)) return
		const { started, speech } = latest.current
		if (!started.current.delete(sessionId) || !canReadAloud(speech)) return
		const target = spokenReplyTarget(latest.current.thread)
		if (target) void speech.readAloud(target.key, target.text)
	}, [sessionId, thread.running, thread.queued.length])
}
