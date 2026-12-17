// A complete first response can take over four seconds after the audio ends.
// Count from the audio clock, never from when a renderer callback runs.
const RESPONSE_WINDOW_MS = 6000

/** A short-lived local activity hint, never a transcript or proof of identity.
 * A quiet or unavailable microphone cannot start a task. */
export class MicrophoneTurns {
	private serial = 0
	private frames = 0
	private last = Number.NEGATIVE_INFINITY
	private since = Number.NEGATIVE_INFINITY

	/** Discard both the old turn and any worklet deliveries already in transit. */
	interrupt(now: number) {
		this.since = now
		this.frames = 0
		this.last = Number.NEGATIVE_INFINITY
	}

	sample(rms: number, now: number) {
		if (!Number.isFinite(now) || now <= this.since || now <= this.last) return
		if (rms < 0.004 || !Number.isFinite(rms)) return
		if (now - this.last > 350) this.frames = 0
		this.last = now
		if (++this.frames === 3) this.serial++
	}

	recent(now: number) {
		const elapsed = now - this.last
		return this.frames >= 3 && elapsed >= 0 && elapsed <= RESPONSE_WINDOW_MS
			? this.serial
			: undefined
	}
}

/** Preload the level meter during negotiation, without opening a device.
 * Only the peer can connect the existing microphone after both senders attach. */
export function prepareMicrophoneObserver(lifetime: AbortSignal) {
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
		const live = () =>
			!closed &&
			track?.readyState === 'live' &&
			track.enabled &&
			!track.muted &&
			clock.state === 'running'
		const interrupt = () => turns.interrupt(clock.currentTime * 1000)
		const dispose = () => {
			if (closed) return
			closed = true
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
					if (live()) turns.sample(level, seconds * 1000)
				}
				source?.connect(node)
			})
			.catch(dispose)
		return (mic: MediaStreamTrack) => {
			if (closed || track) return
			try {
				track = mic
				source = clock.createMediaStreamSource(new MediaStream([mic]))
				mic.addEventListener('mute', interrupt, { signal: lifetime })
				mic.addEventListener('unmute', interrupt, { signal: lifetime })
				clock.addEventListener('statechange', interrupt, { signal: lifetime })
				if (node) source.connect(node)
				return () => (live() ? turns.recent(clock.currentTime * 1000) : undefined)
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
