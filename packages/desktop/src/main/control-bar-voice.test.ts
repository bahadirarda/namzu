import { afterEach, describe, expect, it, vi } from 'vitest'
import { BAR_VOICE_MESSAGES as messages } from '../shared/control-bar-voice.js'
import type { LocalListeningState } from '../shared/local-listening-protocol.js'
import { ControlBarVoice, voiceSourceToStart } from './control-bar-voice.js'
import type { ListeningVadStream } from './local-listening-engine.js'
import { MAX_SPOKEN_MESSAGE_CHARS } from './voice-endpointing.js'

const audio = () => new Float32Array(1_600)

function setup() {
	const transcript = vi.fn()
	const failed = vi.fn()
	const closed = vi.fn()
	const service = {
		state: vi.fn(
			async (): Promise<Pick<LocalListeningState, 'installation'>> => ({ installation: 'ready' }),
		),
		warmRecognizer: vi.fn(async (_signal: AbortSignal) => {}),
		openVad: vi.fn(async (): Promise<ListeningVadStream> => {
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
	const stopTask = vi.fn()
	const voice = new ControlBarVoice({ service, failed, transcript, stopTask })
	return { voice, failed, closed, service, transcript, stopTask }
}

describe('control bar dictation', () => {
	afterEach(() => vi.useRealTimers())
	it('stays idle until requested and requires installed models, with no agreement of its own', async () => {
		const { voice, service } = setup()
		expect(voice.active).toBe(false)
		expect(service.state).not.toHaveBeenCalled()
		service.state.mockResolvedValueOnce({ installation: 'missing' })
		await expect(voice.start()).rejects.toThrow(messages.setup)
		expect(service.warmRecognizer).not.toHaveBeenCalled()
		expect(service.openVad).not.toHaveBeenCalled()
		expect(() => voice.push(audio())).toThrow(messages.ended)
	})

	it.each([false, true])(
		'starts voice detection alongside optional warmup (continuous %s)',
		async (continuous) => {
			const { voice, service } = setup()
			service.warmRecognizer.mockReturnValueOnce(new Promise(() => {}))
			await voice.start(continuous)
			expect(voice.active).toBe(true)
			expect(service.warmRecognizer).toHaveBeenCalledOnce()
			expect(service.transcribe).not.toHaveBeenCalled()
			const signal = service.warmRecognizer.mock.calls[0]?.[0]
			expect(signal?.aborted).toBe(false)
			voice.cancel()
			expect(signal?.aborted).toBe(true)
		},
	)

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
		service.warmRecognizer.mockRejectedValueOnce(new Error('cannot preload'))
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

describe('continuous listening in the bar', () => {
	afterEach(() => vi.useRealTimers())

	async function continuous() {
		vi.useFakeTimers()
		const fixture = setup()
		// One VAD segment per test chunk. Only the endpoint timer can finish an utterance.
		fixture.service.openVad.mockImplementation(async () => {
			let position = 0
			return {
				async feed(samples) {
					const start = position
					position += samples.length
					return { detected: false, segments: [{ start, length: samples.length }] }
				},
				async flush() {
					return { detected: false, segments: [] }
				},
				close: fixture.closed,
			}
		})
		await fixture.voice.start(true)
		return fixture
	}

	it('consumes a spoken stop and keeps listening for the next request', async () => {
		const { voice, service, transcript, stopTask } = await continuous()
		voice.noteTask(true)
		service.transcribe.mockResolvedValueOnce('Durdur!')
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(900)
		expect(stopTask).toHaveBeenCalledOnce()
		expect(transcript).not.toHaveBeenCalled()
		expect(voice.continuous).toBe(true)
		voice.noteTask(false)
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(900)
		expect(transcript).toHaveBeenCalledExactlyOnceWith('pencereyi aç', false, false)
		voice.cancel()
	})
	it('does not apply audio captured during a previous task to the next task', async () => {
		const { voice, service, transcript, stopTask } = await continuous()
		voice.noteTask(true)
		service.transcribe.mockResolvedValueOnce('Dur')
		voice.push(audio())
		voice.noteTask(false)
		voice.noteTask(true)
		await vi.advanceTimersByTimeAsync(900)
		expect(stopTask).not.toHaveBeenCalled()
		expect(transcript).not.toHaveBeenCalled()
		voice.cancel()
	})
	it('waits for complete utterances and continues until muted', async () => {
		const { voice, transcript, service, closed } = await continuous()
		expect(voice.continuous).toBe(true)
		service.transcribe.mockResolvedValueOnce('önce').mockResolvedValueOnce('pencereyi aç')
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(450)
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(799)
		expect(transcript).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(transcript).toHaveBeenCalledExactlyOnceWith('önce pencereyi aç', false, false)
		expect(voice.active).toBe(true)
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(300)
		voice.cancel()
		await vi.advanceTimersByTimeAsync(2000)
		expect(voice.continuous).toBe(false)
		expect(transcript).toHaveBeenCalledOnce()
		expect(closed).toHaveBeenCalledTimes(2)
	})

	it('holds speech recorded during a task even if it ends before VAD processes the audio', async () => {
		const { voice, transcript } = await continuous()
		voice.noteTask(true)
		voice.push(audio())
		voice.noteTask(false)
		await vi.advanceTimersByTimeAsync(900)
		expect(transcript).toHaveBeenCalledExactlyOnceWith('pencereyi aç', true, false)
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(900)
		expect(transcript).toHaveBeenLastCalledWith('pencereyi aç', false, false)
		voice.cancel()
	})

	it('holds speech if the task starts and ends during pending recognition', async () => {
		const { voice, transcript, service } = await continuous()
		let finish!: (text: string) => void
		service.transcribe.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve
				}),
		)
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(100)
		voice.noteTask(true)
		voice.noteTask(false)
		await vi.advanceTimersByTimeAsync(1100)
		expect(transcript).not.toHaveBeenCalled()
		finish('incele')
		await vi.advanceTimersByTimeAsync(1000)
		expect(transcript).toHaveBeenCalledExactlyOnceWith('incele', true, false)
		voice.cancel()
	})

	it('requires review when an approval appears between speech and the final callback', async () => {
		const { voice, transcript } = await continuous()
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(400)
		voice.noteTask(true)
		voice.noteTask(false)
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(900)
		expect(transcript).toHaveBeenCalledExactlyOnceWith('pencereyi aç pencereyi aç', true, false)
		voice.cancel()
	})

	it('says when some of it was said while a card waited for an answer', async () => {
		const { voice, transcript } = await continuous()
		voice.noteTask(true, true)
		voice.push(audio())
		voice.noteTask(false)
		await vi.advanceTimersByTimeAsync(900)
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(900)
		expect(transcript.mock.calls.map((call) => call[2])).toEqual([true, false])
		voice.cancel()
	})

	it('does not carry over a task that ended before recognized speech began', async () => {
		const { voice, transcript, service } = await continuous()
		service.transcribe.mockResolvedValueOnce('İzlediğiniz için teşekkürler')
		voice.noteTask(true)
		voice.push(audio())
		voice.noteTask(false)
		await vi.advanceTimersByTimeAsync(1100)
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(900)
		expect(transcript).toHaveBeenCalledExactlyOnceWith('pencereyi aç', false, false)
		voice.cancel()
	})

	it('does not emit hallucinated text or an utterance that was cancelled before it ended', async () => {
		const { voice, service, transcript, failed } = await continuous()
		service.transcribe.mockResolvedValueOnce('İzlediğiniz için teşekkürler')
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(2000)
		expect(transcript).not.toHaveBeenCalled()
		voice.push(audio())
		await vi.advanceTimersByTimeAsync(200)
		voice.cancel()
		await vi.advanceTimersByTimeAsync(2000)
		expect(transcript).not.toHaveBeenCalled()
		expect(failed).not.toHaveBeenCalled()
		expect(voice.active).toBe(false)
	})
})

describe('the voice the next press starts', () => {
	it('is the one that last started', () => {
		expect(voiceSourceToStart('plan', 'missing')).toBe('plan')
		expect(voiceSourceToStart('local', 'ready')).toBe('local')
		expect(voiceSourceToStart('ask', 'ready')).toBeUndefined()
		expect(voiceSourceToStart(undefined, 'ready')).toBeUndefined()
	})

	it('is not "on this device" while its model is not there, as a start that failed saved it', () => {
		for (const installation of ['missing', 'installing', 'failed'] as const)
			expect(voiceSourceToStart('local', installation)).toBeUndefined()
		// Not heard yet: the choice stands as saved.
		expect(voiceSourceToStart('local', undefined)).toBe('local')
	})
})
