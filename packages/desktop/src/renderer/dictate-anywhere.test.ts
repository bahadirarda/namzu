import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordTake } from './dictate-anywhere.js'
import type { CaptureEnvironment, CaptureNode } from './voice-capture.js'
import { VOICE_CUE_MS } from './voice-cue.js'

/** A microphone at 16 kHz whose sound the test hands over block by block. */
function microphone() {
	const node = (): CaptureNode => ({
		port: { onmessage: null, close: vi.fn() },
		connect: vi.fn(),
		disconnect: vi.fn(),
	})
	const worklet = node()
	const environment: CaptureEnvironment = {
		getUserMedia: async () => ({ getTracks: () => [] }),
		createContext: () => ({
			sampleRate: 16_000,
			destination: {},
			audioWorklet: { addModule: async () => {} },
			createMediaStreamSource: node,
			createGain: () => Object.assign(node(), { gain: { value: 1 } }),
			resume: async () => {},
			close: async () => {},
		}),
		createWorkletNode: () => worklet,
		workletUrl: 'file:///voice-capture-worklet.js',
	}
	const hear = (samples: number, level = 0) =>
		worklet.port.onmessage?.({ data: new Float32Array(samples).fill(level) })
	return { environment, hear }
}

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
})

describe("the pill page's take", () => {
	it('sends the end of the sound, and only then says that the take is over', async () => {
		const said: string[] = []
		const { environment, hear } = microphone()
		const end = recordTake(
			{
				audio: (take) => said.push(`audio ${take}`),
				failed: (take) => said.push(`failed ${take}`),
				ended: (take) => said.push(`ended ${take}`),
				listening: (take) => said.push(`listening ${take}`),
			},
			4,
			environment,
			() => {},
		)
		await vi.advanceTimersByTimeAsync(0)
		hear(640)
		expect(said).toEqual(['listening 4'])
		end()
		expect(said).toEqual(['listening 4', 'audio 4', 'ended 4'])
	})

	it.each([
		['with the start sound, holds back what the microphone hears until it is over', true],
		['without sounds, plays none and sends everything', false],
	])('%s', async (_name, sounds) => {
		const sent: number[] = []
		const played: string[] = []
		const { environment, hear } = microphone()
		const end = recordTake(
			{
				audio: (_take, samples) => sent.push(...samples),
				failed: () => {},
				ended: () => {},
				listening: () => played.push('open'),
			},
			1,
			environment,
			() => {},
			sounds,
			(kind) => {
				played.push(kind)
				return true
			},
		)
		await vi.advanceTimersByTimeAsync(0)
		expect(played).toEqual(sounds ? ['start', 'open'] : ['open'])
		hear(1600, 0.5)
		await vi.advanceTimersByTimeAsync(VOICE_CUE_MS)
		// The first piece after the sound was filled while it still played.
		hear(1600, 0.5)
		hear(1600, 0.5)
		end()
		// The resampler settles over the first and last few samples of a take.
		const heardAt = (from: number, to: number) => sent.slice(from, to)
		const spoken = (sample: number) => Math.abs(sample - 0.5) < 0.01
		expect(sent.length).toBeGreaterThan(4700)
		expect(heardAt(100, 3100).every((sample) => (sounds ? sample === 0 : spoken(sample)))).toBe(
			true,
		)
		expect(heardAt(3300, 4700).every(spoken)).toBe(true)
	})
})
