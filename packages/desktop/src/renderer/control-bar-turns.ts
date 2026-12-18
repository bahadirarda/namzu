import { VOICE_RESPONSE_WINDOW_MS } from '../shared/control-bar-voice.js'
const QUIET_MS = 500
const WAIT_FOR_REPLY_MS = 6_000
const CHECK_TRANSPORT_MS = 1_000
const NOTICE_MS = 3_500
const INPUT_LEVEL = 0.004
const CLEAR_LEVEL = 0.008

export type ScreenVoiceActivity =
	| 'audio'
	| 'waiting'
	| 'sent'
	| 'stalled'
	| 'unanswered'
	| 'low'
	| 'screenStalled'

interface AudioCounters {
	id: string
	at: number
	packets: number
	bytes: number
	energy?: number
}

/** Display only. Levels cannot establish speech, delivery or permission to act.
 * Suppress the tail of a settled utterance until there is a real pause. */
export class ScreenVoiceFeedback {
	private state?: ScreenVoiceActivity
	private timer?: ReturnType<typeof setTimeout>
	private last = Number.NEGATIVE_INFINITY
	private quietAt = 0
	private frames = 0
	private clearFrames = 0
	private height = 0
	private suppressed = false
	private baseline?: Promise<AudioCounters | undefined>
	private check?: ReturnType<typeof setTimeout>

	constructor(
		private readonly available: () => boolean,
		private readonly show: (state?: ScreenVoiceActivity) => void,
		private readonly counters?: () => Promise<AudioCounters | undefined> | undefined,
		private readonly draw?: (height: number) => void,
	) {}

	// Local display only. Compress quiet speech into visible steps and let CSS
	// smooth the bars. Never send samples or meter heights through IPC.
	private meter(rms: number) {
		if (!this.draw) return
		const height = Math.round(Math.min(1, Math.sqrt(rms * 12)) * 16) / 16
		if (height === this.height) return
		this.height = height
		this.draw(height)
	}

	sample(level: number, at: number) {
		if (!Number.isFinite(at) || at <= this.last || !Number.isFinite(level) || level < 0) return
		if (this.state === 'audio') this.meter(level)
		if (level < INPUT_LEVEL) return
		const gap = at - this.last
		this.last = at
		if (gap >= QUIET_MS) this.suppressed = false
		if (!this.available()) return this.reset()
		if (this.suppressed) return
		// Four nearby 32 ms readings filter out brief clicks and isolated noise.
		if (gap > 100) this.frames = 0
		if (this.state !== 'audio' && !this.frames) this.clearFrames = 0
		if (level >= CLEAR_LEVEL) this.clearFrames++
		this.quietAt = performance.now() + QUIET_MS
		if (this.state === 'audio' || ++this.frames < 4) return
		clearTimeout(this.timer)
		clearTimeout(this.check)
		this.baseline = this.counters?.()
		this.meter(level)
		this.set('audio')
		this.timer = setTimeout(() => this.checkQuiet(), QUIET_MS)
	}

	private checkQuiet() {
		if (!this.available()) return this.reset()
		const remaining = this.quietAt - performance.now()
		if (remaining > 0) {
			this.timer = setTimeout(() => this.checkQuiet(), Math.ceil(remaining))
			return
		}
		this.frames = 0
		// A delayed renderer callback must not start a whole new wait window.
		const left = Math.max(0, this.quietAt + WAIT_FOR_REPLY_MS - performance.now())
		this.set('waiting')
		const baseline = this.baseline
		if (baseline && left > CHECK_TRANSPORT_MS)
			this.check = setTimeout(() => void this.progress(baseline), CHECK_TRANSPORT_MS)
		this.timer = setTimeout(() => {
			if (!this.available()) return this.reset()
			this.baseline = undefined
			if (this.state !== 'stalled') this.set(this.clearFrames < 4 ? 'low' : 'unanswered')
			this.timer = setTimeout(() => this.reset(), NOTICE_MS)
		}, left)
	}

	// No timer, dispatch, turn eligibility or retry ever waits on a stats read.
	private async progress(baseline: Promise<AudioCounters | undefined>) {
		const [a, b] = await Promise.all([baseline, this.counters?.()])
		if (
			this.baseline !== baseline ||
			this.state !== 'waiting' ||
			!this.available() ||
			!a ||
			!b ||
			a.id !== b.id ||
			b.at - a.at < CHECK_TRANSPORT_MS
		)
			return
		if (b.packets > a.packets && b.bytes > a.bytes) this.set('sent')
		// Unchanged RTP counters alone can mean silence suppression.
		else if (
			b.packets === a.packets &&
			b.bytes === a.bytes &&
			a.energy !== undefined &&
			b.energy !== undefined &&
			b.energy > a.energy
		)
			this.set('stalled')
	}

	reset() {
		this.meter(0)
		clearTimeout(this.timer)
		clearTimeout(this.check)
		this.baseline = undefined
		this.timer = undefined
		this.suppressed = true
		this.frames = 0
		if (this.state) this.set(undefined)
	}

	private set(state: ScreenVoiceActivity | undefined) {
		this.state = state
		this.show(state)
	}
}

/** A short-lived local activity hint, never a transcript or proof of identity.
 * A quiet or unavailable microphone cannot start a task. */
export class MicrophoneTurns {
	private serial = 0
	private frames = 0
	private last = Number.NEGATIVE_INFINITY
	private since = Number.NEGATIVE_INFINITY
	private sampled = Number.NEGATIVE_INFINITY
	private quietFrames = 0

	/** Discard both the old turn and any worklet deliveries already in transit. */
	interrupt(now: number) {
		this.since = now
		this.sampled = now
		this.quietFrames = 0
		this.frames = 0
		this.last = Number.NEGATIVE_INFINITY
	}

	sample(rms: number, now: number) {
		if (!Number.isFinite(now) || now <= this.since || now <= this.sampled) return
		if (!Number.isFinite(rms) || rms < 0) return
		if (now - this.sampled > 100) this.quietFrames = 0
		this.sampled = now
		if (rms < INPUT_LEVEL) {
			this.quietFrames++
			return
		}
		this.quietFrames = 0
		if (now - this.last > 350) this.frames = 0
		this.last = now
		if (++this.frames === 3) this.serial++
	}

	recent(now: number, purpose: 'observe' | 'command' = 'observe') {
		// A command may arrive while the speaker is still naming the app.
		// Require three quiet worklet blocks (~96 ms) for automatic input.
		// No timer or deferred command: a missing buffer cannot count as silence.
		if (
			purpose === 'command' &&
			(this.quietFrames < 3 || now - this.sampled > 100 || now < this.sampled)
		)
			return
		const elapsed = now - this.last
		return this.frames >= 3 && elapsed >= 0 && elapsed <= VOICE_RESPONSE_WINDOW_MS
			? this.serial
			: undefined
	}
}

/** Preload the level meter during negotiation, without opening a device.
 * Only the peer can connect the existing microphone after both senders attach. */
export function prepareMicrophoneObserver(
	lifetime: AbortSignal,
	feedback?: ScreenVoiceFeedback,
	unavailable?: () => void,
	onBuffer?: (quiet: boolean) => void,
	onSilentInput?: () => void,
) {
	if (lifetime.aborted || typeof AudioContext === 'undefined') return
	let context: AudioContext | undefined
	try {
		context = new AudioContext()
		const clock = context
		const turns = new MicrophoneTurns()
		let track: MediaStreamTrack | undefined
		let source: MediaStreamAudioSourceNode | undefined
		let node: AudioWorkletNode | undefined
		let closed = false
		let interruptedAt = Number.NEGATIVE_INFINITY
		let reportSilence = onSilentInput
		let zeroSince: number | undefined
		let previous = Number.NEGATIVE_INFINITY
		const live = () =>
			!closed &&
			track?.readyState === 'live' &&
			track.enabled &&
			!track.muted &&
			clock.state === 'running'
		const interrupt = () => {
			zeroSince = undefined
			interruptedAt = clock.currentTime * 1000
			turns.interrupt(interruptedAt)
			feedback?.reset()
		}
		const dispose = () => {
			if (closed) return
			closed = true
			feedback?.reset()
			node?.port.close()
			node?.disconnect()
			source?.disconnect()
			void clock.close().catch(() => {})
		}
		lifetime.addEventListener('abort', dispose, { once: true })
		// Browser timers can be throttled while the user works in another app.
		// Measure on the audio clock so a delayed callback cannot freshen old input.
		void Promise.all([
			clock.resume(),
			clock.audioWorklet.addModule(new URL('./voice-capture-worklet.js', document.baseURI).href),
		])
			.then(() => {
				if (closed) return
				node = new AudioWorkletNode(clock, 'namzu-microphone-level', { numberOfOutputs: 0 })
				node.port.onmessage = ({ data: [level, seconds] }) => {
					if (!live()) return
					const at = seconds * 1000
					const age = clock.currentTime * 1000 - at
					if (age < 0) return
					turns.sample(level, at)
					if (at > interruptedAt && age < QUIET_MS && Number.isFinite(level) && level >= 0) {
						// A live frame may be silent. It never grants a turn.
						onBuffer?.(level < INPUT_LEVEL)
						// Detect digital silence separately from quiet speech. A zero
						// stream alone does not identify a device or permission error.
						if (reportSilence) {
							if (level > 0 || at - previous > 100) zeroSince = undefined
							previous = at
							if (level === 0) zeroSince ??= at
							if (zeroSince !== undefined && at - zeroSince >= 4000) {
								reportSilence()
								reportSilence = undefined
							}
						}
						feedback?.sample(level, at)
					}
				}
				source?.connect(node)
			})
			.catch(() => {
				if (closed) return
				dispose()
				unavailable?.()
			})
		return (mic: MediaStreamTrack) => {
			if (closed || track) return
			try {
				track = mic
				source = clock.createMediaStreamSource(new MediaStream([mic]))
				mic.addEventListener('mute', interrupt, { signal: lifetime })
				mic.addEventListener('unmute', interrupt, { signal: lifetime })
				clock.addEventListener('statechange', interrupt, { signal: lifetime })
				if (node) source.connect(node)
				return (purpose?: 'observe' | 'command') => {
					if (!live()) return
					const at = clock.currentTime * 1000
					const turn = turns.recent(at)
					if (!turn || purpose !== 'command') return turn
					return turns.recent(at, 'command') ?? { speaking: turn }
				}
			} catch {
				dispose()
				return
			}
		}
	} catch {
		void context?.close().catch(() => {})
		return
	}
}
