import { type MicrophoneTurn, VOICE_RESPONSE_WINDOW_MS } from '../shared/control-bar-voice.js'
const QUIET_MS = 500
const WAIT_FOR_REPLY_MS = 6_000
const CHECK_TRANSPORT_MS = 1_000
const NOTICE_MS = 3_500
const INPUT_LEVEL = 0.004
const CLEAR_LEVEL = 0.008
const STRONG_INPUT_WINDOW_MS = 1500

type TurnHealth =
	| 'meterStale'
	| 'speechActive'
	| 'quietPending'
	| 'speechExpired'
	| 'speechBrief'
	| 'quietReady'
	| 'noiseAdapted'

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
	private quietLimit = INPUT_LEVEL
	private floorSamples: number[] = []
	private strongFrames = 0
	// Only the audio-clock times of the latest three strong blocks are needed.
	private readonly strongTimes: number[] = []
	// Count a resumption only after a command has seen this turn as settled.
	private resumedFrames?: number

	constructor(private readonly health?: (stage: TurnHealth) => void) {}

	// Only learn a stable, low background. Never raise the threshold during
	// a loud passage or use it to create a turn. Values stay on this stream.
	private observeFloor(rms: number, at: number) {
		if (at - this.sampled > 100) {
			this.quietLimit = INPUT_LEVEL
			this.floorSamples.length = 0
			this.strongFrames = 0
		}
		if (rms >= CLEAR_LEVEL) {
			this.floorSamples.length = 0
			return
		}
		const levels = this.floorSamples
		levels.push(rms)
		if (levels.length < 12) return
		// Ignore at most two downward dips. Retain every peak so a louder
		// or fluctuating passage cannot be averaged into the background.
		const sorted = [...levels].sort((a, b) => a - b)
		const low = sorted[2]
		const high = sorted[sorted.length - 1]
		levels.shift()
		if (high < INPUT_LEVEL) {
			// Ease a learned threshold down with the measured floor. A small
			// dip below INPUT_LEVEL must not make the same background a new turn.
			this.quietLimit = Math.min(this.quietLimit, Math.max(INPUT_LEVEL, low * 1.4))
			return
		}
		if (high > low * 1.35) return
		const limit = Math.min(CLEAR_LEVEL, low * 1.4)
		if (this.quietLimit === INPUT_LEVEL && limit > INPUT_LEVEL) {
			// A steady fan may have crossed the fixed threshold first. It
			// must not become a completed request just because we learnt it.
			if (this.strongFrames < 3) {
				this.frames = 0
				this.last = Number.NEGATIVE_INFINITY
			}
			this.quietFrames = 0
			this.health?.('noiseAdapted')
		}
		this.quietLimit = limit
	}

	/** Discard both the old turn and any worklet deliveries already in transit. */
	interrupt(now: number) {
		this.since = now
		this.sampled = now
		this.quietFrames = 0
		this.frames = 0
		this.last = Number.NEGATIVE_INFINITY
		this.floorSamples.length = 0
		this.quietLimit = INPUT_LEVEL
		this.strongFrames = 0
		this.strongTimes.length = 0
		this.resumedFrames = undefined
	}

	sample(rms: number, now: number) {
		if (!Number.isFinite(now) || now <= this.since || now <= this.sampled) return
		if (!Number.isFinite(rms) || rms < 0) return
		this.observeFloor(rms, now)
		if (now - this.sampled > 100) {
			this.quietFrames = 0
			this.strongTimes.length = 0
		}
		this.sampled = now
		if (rms < this.quietLimit) {
			this.quietFrames++
			if (this.quietFrames === 3) this.strongTimes.length = 0
			return false
		}
		if (now - this.last > 350) {
			this.frames = 0
			this.strongFrames = 0
			this.strongTimes.length = 0
			this.resumedFrames = undefined
		} else if (this.resumedFrames !== undefined) {
			// A brief pause can split a streamed command. Require consecutive
			// clear samples to distinguish continued speech from a noisy tail.
			if (this.quietFrames || now - this.last > 100) this.resumedFrames = 0
			this.resumedFrames = rms >= CLEAR_LEVEL ? this.resumedFrames + 1 : 0
			if (this.resumedFrames <= 1) this.strongTimes.length = 0
		}
		this.quietFrames = 0
		// Once calibrated, use a higher threshold to start than to settle.
		// A small rise above the floor is neither silence nor a new request.
		if (this.quietLimit > INPUT_LEVEL && this.frames < 3 && rms < CLEAR_LEVEL) {
			this.frames = 0
			this.strongFrames = 0
			this.strongTimes.length = 0
			return false
		}
		this.last = now
		if (rms >= CLEAR_LEVEL * 2) {
			this.strongFrames++
			this.strongTimes.push(now)
			if (this.strongTimes.length > 3) this.strongTimes.shift()
		}
		if (++this.frames === 3 || this.resumedFrames === 3) {
			this.serial++
			this.resumedFrames = undefined
		}
		return true
	}

	recent(now: number, purpose: 'observe' | 'command' = 'observe') {
		const elapsed = now - this.last
		const command = purpose === 'command'
		if (this.frames < 3 || elapsed < 0 || elapsed > VOICE_RESPONSE_WINDOW_MS) {
			if (command) this.health?.(this.frames < 3 ? 'speechBrief' : 'speechExpired')
			return
		}
		// A command may arrive while the speaker is still naming the app.
		// Require three quiet worklet blocks (~96 ms) for automatic input.
		// No timer or deferred command: a missing buffer cannot count as silence.
		if (command) {
			if (now - this.sampled > 100 || now < this.sampled) {
				this.health?.('meterStale')
				return
			}
			if (this.quietFrames < 3) {
				this.health?.(this.quietFrames ? 'quietPending' : 'speechActive')
				return
			}
			this.resumedFrames = 0
			this.health?.('quietReady')
		}
		return this.serial
	}

	/** Only the existing quiet check can return a settled numeric turn.
	 * A fresh run of strong input can also identify speech still in progress. */
	commandTurn(now: number): MicrophoneTurn | undefined {
		const settled = this.recent(now, 'command')
		if (settled) return settled
		const speaking = this.recent(now)
		if (!speaking) return
		if (
			this.strongTimes.length === 3 &&
			now - this.strongTimes[0] <= STRONG_INPUT_WINDOW_MS &&
			this.quietFrames < 3 &&
			now >= this.sampled &&
			now - this.sampled <= 100
		)
			return { speaking, live: true }
		return { speaking }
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
	onTurnHealth?: (stage: TurnHealth) => void,
) {
	if (lifetime.aborted || typeof AudioContext === 'undefined') return
	let context: AudioContext | undefined
	try {
		context = new AudioContext()
		const clock = context
		const turns = new MicrophoneTurns(onTurnHealth)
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
					const active = turns.sample(level, at)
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
						feedback?.sample(active === false ? 0 : level, at)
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
					return purpose === 'command' ? turns.commandTurn(at) : turns.recent(at)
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
