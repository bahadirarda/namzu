import { expect, it } from 'vitest'
import { LocalSpeechRecognizer } from './local-listening.js'

it('says a failed recognition while the microphone is still open', async () => {
	const recognizer = new LocalSpeechRecognizer({
		openVad: async () => ({
			// The first piece completes a stretch of speech.
			feed: async () => ({ detected: false, segments: [{ start: 0, length: 160 }] }),
			flush: async () => ({ detected: false, segments: [] }),
			close: () => undefined,
		}),
		transcribe: async () => {
			throw new Error('the recognizer failed')
		},
	})
	const stop = new AbortController()
	async function* microphone() {
		yield {
			channels: 1 as const,
			format: 'pcm_f32le' as const,
			sampleRateHz: 16_000,
			samplesPerChannel: 160,
			data: new Uint8Array(640),
			timestampMs: 0,
		}
		// Never ends by itself, as a microphone that is open.
		await new Promise<void>((resolve) => stop.signal.addEventListener('abort', () => resolve()))
	}
	const heard = async () => {
		for await (const event of recognizer.transcribe(microphone(), { signal: stop.signal }))
			void event
	}
	await expect(heard()).rejects.toThrow('the recognizer failed')
	stop.abort()
})
