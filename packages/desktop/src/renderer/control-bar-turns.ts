import { type MicrophoneTurn, VOICE_RESPONSE_WINDOW_MS } from '../shared/control-bar-voice.js'
const QUIET_MS = 500
const WAIT_FOR_REPLY_MS = 6_000
const CHECK_TRANSPORT_MS = 1_000
const NOTICE_MS = 3_500
const INPUT_LEVEL = 0.004
const CLEAR_LEVEL = 0.008
const STRONG_INPUT_WINDOW_MS = 1500
// Require at least a fourfold amplitude drop for six 32 ms blocks. These
// are local heuristics, not speaker identification or a new silence floor.
const FOREGROUND_LEVEL = 0.04
const MAX_RESIDUAL_LEVEL = 0.024

type TurnHealth =
	// A new turn was counted, whatever the bar shows meanwhile.
	| 'turnBegan'
	| 'meterStale'
	| 'speechActive'
	| 'quietPending'
	| 'speechExpired'
	| 'speechBrief'
	| 'quietReady'
	| 'noiseAdapted'
	// A soft run, counted before the background was known, took the place of a finished request.
	| 'finishedReplaced'
	// Learning the background withdrew a counted run, and no finished request came back.
	| 'speechRetracted'
	// Learning the background withdrew a counted run that no read had seen, and the finished request before it is current again.
	| 'speechRestored'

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
 * After a reply, sustained input can move the meter before the next real
 * pause, but cannot start a second wait or report another missing reply. */
export class ScreenVoiceFeedback {
	private state?: ScreenVoiceActivity
	private timer?: ReturnType<typeof setTimeout>
	private last = Number.NEGATIVE_INFINITY
	private quietAt = 0
	private frames = 0
	private clearFrames = 0
	private height = 0
	private suppressReply = false
	/** When the person was last heard to begin, on the machine's clock. */
	private heardAt = 0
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
		if (level < INPUT_LEVEL) {
			if (this.suppressReply) this.frames = 0
			return
		}
		const gap = at - this.last
		this.last = at
		if (this.suppressReply && gap >= QUIET_MS) {
			// The quiet timer may not have run yet in a background renderer.
			if (this.state === 'audio') this.reset()
			this.frames = 0
			this.suppressReply = false
		}
		if (!this.available()) return this.reset()
		if (this.suppressReply && level < CLEAR_LEVEL) {
			this.frames = 0
			return
		}
		// Require eight clear 32 ms blocks for meter-only recovery, so a
		// short tail or steady low background cannot reopen the indicator.
		if (gap > 100) this.frames = 0
		if (this.state !== 'audio' && !this.frames) this.clearFrames = 0
		if (level >= CLEAR_LEVEL) this.clearFrames++
		this.quietAt = performance.now() + QUIET_MS
		if (this.state === 'audio' || ++this.frames < (this.suppressReply ? 8 : 4)) return
		clearTimeout(this.timer)
		clearTimeout(this.check)
		this.baseline = this.suppressReply ? undefined : this.counters?.()
		this.heardAt = Date.now()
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
		if (this.suppressReply) return this.reset()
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

	/** Something was heard that no reply has come to yet. */
	get awaiting() {
		return this.state === 'audio' || this.state === 'waiting' || this.state === 'sent'
	}

	/** A command came back: what was heard has its reply, though no words came. One planned before it
	 * was heard is the reply to something else. */
	answered(plannedAt?: number) {
		if (plannedAt !== undefined && plannedAt < this.heardAt) return
		// Still being said: no wait starts once it falls quiet. What is said after a pause waits anew.
		if (this.state === 'audio') this.suppressReply = true
		else if (this.state) this.reset()
	}

	/** What was heard has been written down. Speech still going on is not. */
	written() {
		if (this.state !== 'audio') this.reset()
	}

	reset() {
		this.meter(0)
		clearTimeout(this.timer)
		clearTimeout(this.check)
		this.baseline = undefined
		this.timer = undefined
		this.suppressReply = true
		this.frames = 0
		if (this.state) this.set(undefined)
	}

	private set(state: ScreenVoiceActivity | undefined) {
		this.state = state
		this.show(state)
	}
}

/** Local contrast hint. Measure a sustained peak rather than a single
 * loud transient. A drop can delimit speech, but never grants a settled
 * microphone turn, identifies a person or changes the silence threshold. */
class ForegroundDrop {
	private readonly levels: number[] = []
	private limit = 0
	private peakAt = Number.NEGATIVE_INFINITY
	private belowSince = 0
	private below = 0
	private separated = false

	reset() {
		this.levels.length = 0
		this.limit = this.below = 0
		this.peakAt = Number.NEGATIVE_INFINITY
		this.separated = false
	}

	sample(rms: number, now: number) {
		if (this.limit && rms <= this.limit) {
			if (!this.below) this.belowSince = now
			this.below++
			if (now - this.belowSince >= 350) this.separated = true
		} else this.below = 0

		this.levels.push(rms)
		if (this.levels.length > 3) this.levels.shift()
		if (this.levels.length < 3) return false
		const sustained = Math.min(...this.levels)
		if (sustained < FOREGROUND_LEVEL) return false
		const restarted = this.separated
		this.separated = false
		this.peakAt = now
		this.limit = Math.min(MAX_RESIDUAL_LEVEL, sustained / 4)
		return restarted
	}

	recent(now: number) {
		// Inference can finish after the strong-input window. Only a drop
		// that began inside it and stayed low can use the normal reply window.
		return (
			this.below >= 6 &&
			this.belowSince - this.peakAt <= STRONG_INPUT_WINDOW_MS &&
			now - this.peakAt <= VOICE_RESPONSE_WINDOW_MS
		)
	}

	get resumptionLevel() {
		return Math.max(CLEAR_LEVEL, this.limit)
	}

	resume(now: number) {
		// One loud block at the end of a softer rise isn't a sustained peak.
		// Keep the three new levels, but never carry an older drop across turns.
		if (this.peakAt === now) return
		this.limit = this.below = 0
		this.peakAt = Number.NEGATIVE_INFINITY
		this.separated = false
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
	private readonly foreground = new ForegroundDrop()
	// Only the audio-clock times of the latest three strong blocks are needed.
	private readonly strongTimes: number[] = []
	// Count a resumption only after a command has seen this turn as settled.
	private resumedFrames?: number
	// When the last finished turn ended. A newer sound suspends it at once, as it may be the
	// next request. A click or a cough ends too soon to be one, and the turn then counts again.
	private finished?: number
	// What a soft run counted before the background was known replaced: the serial before it and
	// the finished request it suspended. That run may be the background itself. Kept only while
	// no read has returned the run's serial, so taking the run back never shows a smaller one.
	private unread?: { serial: number; finished: number | undefined }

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
				const counted = this.frames >= 3
				this.frames = 0
				this.last = Number.NEGATIVE_INFINITY
				// Nothing outside has seen the run's serial, so withdrawing it is not visible.
				// The request it suspended is the latest one again, within its own window.
				const unread = this.unread
				if (unread) {
					this.serial = unread.serial
					this.finished = unread.finished
				}
				if (counted)
					this.health?.(unread?.finished !== undefined ? 'speechRestored' : 'speechRetracted')
			}
			this.unread = undefined
			this.quietFrames = 0
			this.health?.('noiseAdapted')
		}
		this.quietLimit = limit
	}

	/** Discard both the old turn and any worklet deliveries already in transit. */
	interrupt(now: number) {
		this.foreground.reset()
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
		this.finished = undefined
		this.unread = undefined
	}

	sample(rms: number, now: number) {
		if (!Number.isFinite(now) || now <= this.since || now <= this.sampled) return
		if (!Number.isFinite(rms) || rms < 0) return
		this.observeFloor(rms, now)
		if (now - this.sampled > 100) {
			this.foreground.reset()
			this.quietFrames = 0
			this.strongTimes.length = 0
		}
		if (now - this.last > 350 && rms >= this.quietLimit) this.foreground.reset()
		const restarted = this.foreground.sample(rms, now)
		this.sampled = now
		if (rms < this.quietLimit) {
			this.quietFrames++
			if (this.quietFrames === 3) this.strongTimes.length = 0
			return false
		}
		if (now - this.last > 350) {
			if (this.frames >= 3) this.finished = this.last
			this.frames = 0
			this.strongFrames = 0
			this.strongTimes.length = 0
			this.resumedFrames = undefined
			this.unread = undefined
		} else if (this.resumedFrames !== undefined) {
			// A brief pause can split a streamed command. Require consecutive
			// clear samples to distinguish continued speech from a noisy tail.
			if (this.quietFrames || now - this.last > 100) this.resumedFrames = 0
			const threshold = this.foreground.resumptionLevel
			this.resumedFrames = rms >= threshold ? this.resumedFrames + 1 : 0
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
			// Clear speech is never taken back as background.
			if (this.strongFrames >= 3) this.unread = undefined
		}
		const third = ++this.frames === 3
		if (third || this.resumedFrames === 3 || restarted) {
			// A quieter new speaker can meet the resumption threshold first.
			// Never inherit a previous peak or count the later rise twice.
			if (this.resumedFrames === 3) this.foreground.resume(now)
			// Before the background is known, a soft run may be that background.
			// Keep what it replaces until a read returns its serial.
			this.unread =
				third && this.quietLimit === INPUT_LEVEL && this.strongFrames < 3
					? { serial: this.serial, finished: this.finished }
					: undefined
			if (this.unread?.finished !== undefined) this.health?.('finishedReplaced')
			this.serial++
			this.health?.('turnBegan')
			this.resumedFrames = undefined
			this.finished = undefined
		}
		return true
	}

	recent(now: number, purpose: 'observe' | 'command' = 'observe') {
		const last = this.frames >= 3 ? this.last : this.quietFrames >= 3 ? this.finished : undefined
		const elapsed = last === undefined ? Number.NaN : now - last
		const command = purpose === 'command'
		if (!(elapsed >= 0 && elapsed <= VOICE_RESPONSE_WINDOW_MS)) {
			if (command) this.health?.(last === undefined ? 'speechBrief' : 'speechExpired')
			return
		}
		// A command may arrive while the speaker is still naming the app.
		// Require three quiet worklet blocks (~96 ms) for automatic input.
		// A timer or missing buffer cannot count as silence.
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
		// Whatever the purpose, a serial once returned is never taken back. Every
		// read of commandTurn() and retire() returns through here.
		this.unread = undefined
		return this.serial
	}

	/** Read the turn that a missing picture or a typed question ends. A suspended one cannot return. */
	retire(now: number) {
		const serial = this.recent(now)
		this.finished = undefined
		this.unread = undefined
		return serial
	}

	/** Words the person typed and sent: a newer turn than anything heard before, finished as it is
	 * sent. It then counts as a spoken one does, for as long, and newer speech takes its place. */
	typed(now: number) {
		this.foreground.reset()
		this.frames = 0
		this.last = Number.NEGATIVE_INFINITY
		this.strongTimes.length = 0
		this.resumedFrames = undefined
		this.unread = undefined
		this.finished = now
		return ++this.serial
	}

	/** Only the existing quiet check can return a settled numeric turn.
	 * A fresh run of strong input can also identify speech still in progress. */
	commandTurn(now: number): MicrophoneTurn | undefined {
		const settled = this.recent(now, 'command')
		if (settled) return settled
		const speaking = this.recent(now)
		if (!speaking) return
		if (now < this.sampled || now - this.sampled > 100) return { speaking }
		const tail = this.foreground.recent(now)
		if (
			this.strongTimes.length === 3 &&
			now - this.strongTimes[0] <= STRONG_INPUT_WINDOW_MS &&
			this.quietFrames < 3
		)
			return tail ? { speaking, live: true, tail: true } : { speaking, live: true }
		if (tail) return { speaking, tail: true }
		return { speaking }
	}
}

/** Preload the level meter during negotiation, without opening a device.
 * Only the peer can connect the existing microphone after both senders attach. It connects again
 * when another microphone takes its place. While `held`, what the microphone hears is not sent, so
 * it counts as quiet: speech from before can settle and nothing new is heard. */
export function prepareMicrophoneObserver(
	lifetime: AbortSignal,
	feedback?: Pick<ScreenVoiceFeedback, 'sample' | 'reset'>,
	unavailable?: () => void,
	onBuffer?: (quiet: boolean) => void,
	onSilentInput?: () => void,
	onTurnHealth?: (stage: TurnHealth) => void,
	held?: () => boolean,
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
					const paused = held?.() === true
					const active = turns.sample(paused ? 0 : level, at)
					if (at > interruptedAt && age < QUIET_MS && Number.isFinite(level) && level >= 0) {
						// A live frame may be silent. It never grants a turn.
						onBuffer?.(paused || level < INPUT_LEVEL)
						if (paused) {
							zeroSince = undefined
							return
						}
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
			if (closed || track === mic) return
			try {
				if (track) {
					// The turn heard on the old microphone ends with it.
					track.removeEventListener?.('mute', interrupt)
					track.removeEventListener?.('unmute', interrupt)
					source?.disconnect()
					interrupt()
				} else clock.addEventListener('statechange', interrupt, { signal: lifetime })
				track = mic
				source = clock.createMediaStreamSource(new MediaStream([mic]))
				mic.addEventListener('mute', interrupt, { signal: lifetime })
				mic.addEventListener('unmute', interrupt, { signal: lifetime })
				if (node) source.connect(node)
				return (purpose?: 'observe' | 'command' | 'retire' | 'typed') => {
					if (!live()) return
					const at = clock.currentTime * 1000
					if (purpose === 'retire') return turns.retire(at)
					if (purpose === 'typed') return turns.typed(at)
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
