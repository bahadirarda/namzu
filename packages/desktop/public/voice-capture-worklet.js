// Runs on the audio thread. Hands the microphone's samples to the window in blocks of about
// 20 ms; the window does the rest. Loaded as a module file, never from a string or a blob.
class NamzuVoiceCapture extends AudioWorkletProcessor {
	constructor() {
		super()
		this.block = new Float32Array(Math.max(128, Math.round(sampleRate / 50)))
		this.filled = 0
	}
	process(inputs) {
		const channel = inputs[0] && inputs[0][0]
		if (!channel) return true
		let at = 0
		while (at < channel.length) {
			const take = Math.min(this.block.length - this.filled, channel.length - at)
			this.block.set(channel.subarray(at, at + take), this.filled)
			this.filled += take
			at += take
			if (this.filled === this.block.length) {
				const out = this.block
				this.block = new Float32Array(out.length)
				this.filled = 0
				this.port.postMessage(out, [out.buffer])
			}
		}
		return true
	}
}
registerProcessor('namzu-voice-capture', NamzuVoiceCapture)

// The computer bar only needs to know whether the existing microphone was
// active. Send a level and audio-clock time every 32 ms, never the samples.
class NamzuMicrophoneLevel extends AudioWorkletProcessor {
	constructor() {
		super()
		this.energy = 0
		this.count = 0
	}
	process(inputs) {
		const channel = inputs[0]?.[0]
		if (!channel) return true
		for (const value of channel) this.energy += value * value
		this.count += channel.length
		if (this.count >= sampleRate * 0.032) {
			this.port.postMessage([Math.sqrt(this.energy / this.count), currentTime])
			this.energy = 0
			this.count = 0
		}
		return true
	}
}
registerProcessor('namzu-microphone-level', NamzuMicrophoneLevel)
