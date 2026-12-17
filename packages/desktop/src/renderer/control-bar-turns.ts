// A complete first response can take over four seconds after the audio ends.
// Count from the audio clock, never from when a renderer callback runs.
const RESPONSE_WINDOW_MS = 6000

/** A short-lived local activity hint, never a transcript or proof of identity.
 * A quiet or unavailable microphone cannot start a task. */
export class MicrophoneTurns {
	private serial = 0
	private frames = 0
	private last = Number.NEGATIVE_INFINITY

	sample(rms: number, now: number) {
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

/** Sample the existing mic track only. No second device request, storage or playback. */
export function observeMicrophone(track: MediaStreamTrack, lifetime: AbortSignal) {
	if (lifetime.aborted || typeof AudioContext === 'undefined') return
	let context: AudioContext | undefined
	try {
		context = new AudioContext()
		const source = context.createMediaStreamSource(new MediaStream([track]))
		const clock = context
		const turns = new MicrophoneTurns()
		const live = () =>
			!lifetime.aborted &&
			track.readyState === 'live' &&
			track.enabled &&
			!track.muted &&
			clock.state === 'running'
		let node: AudioWorkletNode | undefined
		lifetime.addEventListener(
			'abort',
			() => {
				node?.port.close()
				node?.disconnect()
				source.disconnect()
				void clock.close().catch(() => {})
			},
			{ once: true },
		)
		// Browser timers can be throttled while the user works in another app.
		// Measure on the audio clock so a delayed callback cannot freshen old input.
		void Promise.all([
			clock.resume(),
			clock.audioWorklet.addModule(new URL('./voice-capture-worklet.js', document.baseURI).href),
		])
			.then(() => {
				if (lifetime.aborted) return
				node = new AudioWorkletNode(clock, 'namzu-microphone-level', { numberOfOutputs: 0 })
				node.port.onmessage = ({ data: [level, seconds] }) => {
					if (live()) turns.sample(level, seconds * 1000)
				}
				source.connect(node)
			})
			.catch(() => {
				void clock.close().catch(() => {})
			})
		return () => (live() ? turns.recent(clock.currentTime * 1000) : undefined)
	} catch {
		void context?.close().catch(() => {})
		return
	}
}
