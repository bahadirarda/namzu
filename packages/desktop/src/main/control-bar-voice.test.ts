import { afterEach, describe, expect, it, vi } from 'vitest'
import { BAR_VOICE_MESSAGES as messages } from '../shared/control-bar-voice.js'
import type { LocalListeningState } from '../shared/local-listening-protocol.js'
import { ControlBarVoice } from './control-bar-voice.js'
import { MAX_SPOKEN_MESSAGE_CHARS } from './voice-endpointing.js'

const audio = () => new Float32Array(1_600)

function setup() {
	const accepted = vi.fn(() => true)
	const failed = vi.fn()
	const closed = vi.fn()
	const service = {
		state: vi.fn(
			async (): Promise<Pick<LocalListeningState, 'installation'>> => ({ installation: 'ready' }),
		),
		openVad: vi.fn(async () => {
			let length = 0
			return {
				async feed(samples: Float32Array) {
					length += samples.length
					return { detected: true, segments: [] }
				},
				// Report speech only at the final flush so a premature stop loses it.
				async flush() {
					return {
						detected: false,
						segments: [
							{ start: 0, length: length / 2 },
							{ start: length / 2, length: length / 2 },
						],
					}
				},
				close: closed,
			}
		}),
		transcribe: vi.fn(async (_samples: Float32Array, _signal: AbortSignal) => 'pencereyi aç'),
	}
	const voice = new ControlBarVoice({ service, accepted, failed })
	return { voice, accepted, failed, closed, service }
}

describe('control bar dictation', () => {
	afterEach(() => vi.useRealTimers())
	it('stays idle until requested and requires consent and installed models', async () => {
		const { voice, service, accepted } = setup()
		expect(voice.active).toBe(false)
		expect(service.state).not.toHaveBeenCalled()
		accepted.mockReturnValueOnce(false)
		await expect(voice.start()).rejects.toThrow(messages.consent)
		expect(service.state).not.toHaveBeenCalled()
		service.state.mockResolvedValueOnce({ installation: 'missing' })
		await expect(voice.start()).rejects.toThrow(messages.setup)
		expect(service.openVad).not.toHaveBeenCalled()
		expect(() => voice.push(audio())).toThrow(messages.ended)
	})

	it('cancels a pending start without activating the mic or affecting a later start', async () => {
		const { voice, service } = setup()
		const first = voice.start()
		expect(voice.active).toBe(false)
		voice.cancel()
		await voice.start()
		await expect(first).rejects.toThrow(messages.ended)
		expect(voice.active).toBe(true)
		expect(service.openVad).toHaveBeenCalledOnce()
		voice.cancel()
	})

	it('disables permission immediately on stop and returns every flushed segment once', async () => {
		const { voice, service, closed } = setup()
		service.transcribe.mockResolvedValueOnce(' lütfen ')
		await voice.start()
		await expect(voice.start()).rejects.toThrow(messages.busy)
		voice.push(audio())
		const transcript = voice.stop()
		expect(voice.active).toBe(false)
		expect(() => voice.push(audio())).toThrow(messages.ended)
		await expect(transcript).resolves.toBe('lütfen pencereyi aç')
		await expect(voice.stop()).rejects.toThrow(messages.ended)
		expect(closed).toHaveBeenCalledOnce()
	})

	it('drops audio when consent is revoked', async () => {
		const { voice, accepted, service } = setup()
		await voice.start()
		voice.push(audio())
		accepted.mockReturnValue(false)
		expect(voice.active).toBe(false)
		await expect(voice.stop()).rejects.toThrow(messages.consent)
		expect(service.transcribe).not.toHaveBeenCalled()
	})

	it('aborts a local decode in progress and discards late output', async () => {
		const { voice, service, failed } = setup()
		let began!: (signal: AbortSignal) => void
		const decoding = new Promise<AbortSignal>((resolve) => {
			began = resolve
		})
		let finish!: (text: string) => void
		service.transcribe.mockImplementationOnce(
			(_samples, signal) =>
				new Promise((resolve) => {
					finish = resolve
					began(signal)
				}),
		)
		await voice.start()
		voice.push(audio())
		const transcript = voice.stop()
		const signal = await decoding
		voice.cancel()
		expect(signal.aborted).toBe(true)
		finish('ignored')
		await expect(transcript).rejects.toThrow(messages.ended)
		expect(service.transcribe).toHaveBeenCalledOnce()
		expect(failed).not.toHaveBeenCalled()
	})

	it('rejects malformed, oversized and rushed audio and closes the session', async () => {
		vi.useFakeTimers()
		const { voice, service } = setup()
		for (const value of ['audio', new Float32Array([Number.NaN]), new Float32Array(8001)]) {
			await voice.start()
			expect(() => voice.push(value)).toThrow(messages.audio)
			expect(voice.active).toBe(false)
		}
		await voice.start()
		for (let i = 0; i < 4; i++) voice.push(new Float32Array(8000))
		expect(() => voice.push(new Float32Array(8000))).toThrow(messages.audio)
		expect(voice.active).toBe(false)
		expect(service.transcribe).not.toHaveBeenCalled()
	})

	it('does not return silence, partial text after a decoder error, or an oversized request', async () => {
		const { voice, service } = setup()
		await voice.start()
		await expect(voice.stop()).rejects.toThrow(messages.silence)
		service.transcribe
			.mockResolvedValueOnce('parça')
			.mockRejectedValueOnce(new Error('private detail'))
		await voice.start()
		voice.push(audio())
		await expect(voice.stop()).rejects.toThrow(messages.offline)
		service.transcribe.mockResolvedValueOnce('a'.repeat(MAX_SPOKEN_MESSAGE_CHARS + 1))
		await voice.start()
		voice.push(audio())
		await expect(voice.stop()).rejects.toThrow(messages.limit)
	})

	it('notifies the renderer once if the listening service disconnects', async () => {
		const { voice, service, failed } = setup()
		service.openVad.mockRejectedValueOnce(new Error('private detail'))
		const notice = new Promise<string>((resolve) => {
			failed.mockImplementation(resolve)
		})
		await voice.start()
		await expect(notice).resolves.toBe(messages.offline)
		expect(failed).toHaveBeenCalledOnce()
		expect(voice.active).toBe(false)
	})
})
