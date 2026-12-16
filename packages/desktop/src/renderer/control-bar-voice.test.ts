import { describe, expect, it, vi } from 'vitest'
import {
	type ControlBarVoiceApi,
	BAR_VOICE_MESSAGES as messages,
} from '../shared/control-bar-voice.js'
import { ControlBarVoiceController } from './control-bar-voice.js'
import { PlanVoicePeer } from './plan-voice-peer.js'
import type { CaptureEnvironment, CaptureNode, CaptureTrack } from './voice-capture.js'

function deferred<T>() {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((done) => {
		resolve = done
	})
	return { promise, resolve }
}

function setup(continuous = false) {
	const node = (): CaptureNode => ({
		port: { onmessage: null, close: vi.fn() },
		connect: vi.fn(),
		disconnect: vi.fn(),
	})
	const track: CaptureTrack = { stop: vi.fn(), onended: null }
	const worklet = node()
	const stream = { getTracks: () => [track] }
	const environment = {
		getUserMedia: vi.fn(async () => stream),
		createContext: () => ({
			sampleRate: 16_000,
			destination: {},
			audioWorklet: { addModule: vi.fn(async () => {}) },
			createMediaStreamSource: node,
			createGain: () => ({ ...node(), gain: { value: 1 } }),
			resume: vi.fn(async () => {}),
			close: vi.fn(async () => {}),
		}),
		createWorkletNode: () => worklet,
		workletUrl: 'file:///voice-capture-worklet.js',
	} satisfies CaptureEnvironment
	const unsubscribe = vi.fn()
	const api = {
		planVoiceStart: vi.fn(async () => 'answer'),
		onPlanProgress: vi.fn((_listener: (final?: boolean | 'handled') => void) => vi.fn()),
		voiceStart: vi.fn(async () => {}),
		voiceAudio: vi.fn(async (_samples: Float32Array) => {}),
		voiceStop: vi.fn(async () => ' pencereyi aç '),
		voiceCancel: vi.fn(async () => {}),
		onVoiceTranscript: vi.fn((_listener: (text: string, dictation?: number) => void) => vi.fn()),
		onVoiceFailed: vi.fn((_listener: (message: string) => void) => unsubscribe),
	} satisfies ControlBarVoiceApi
	const callbacks = {
		continuous,
		onTranscript: vi.fn(),
		onRepeat: vi.fn(),
		onError: vi.fn(),
		onPhase: vi.fn(),
	}
	const voice = new ControlBarVoiceController(api, callbacks, () => environment)
	const disconnect = voice.connect()
	const chunk = () => worklet.port.onmessage?.({ data: new Float32Array(2_000) })
	return { voice, disconnect, track, stream, chunk, api, callbacks, unsubscribe, environment }
}

describe('control bar microphone button', () => {
	it('does not request a microphone until the person clicks and the host allows it', async () => {
		const { voice, environment, api, callbacks, track, chunk } = setup()
		expect(api.voiceStart).not.toHaveBeenCalled()
		expect(environment.getUserMedia).not.toHaveBeenCalled()
		const ready = deferred<void>()
		api.voiceStart.mockReturnValueOnce(ready.promise)
		const starting = voice.toggle()
		expect(environment.getUserMedia).not.toHaveBeenCalled()
		ready.resolve()
		await starting
		expect(environment.getUserMedia).toHaveBeenCalledOnce()
		const receipt = deferred<void>()
		api.voiceAudio.mockReturnValueOnce(receipt.promise)
		chunk()
		expect(api.voiceAudio).toHaveBeenCalledOnce()
		expect(api.voiceAudio.mock.calls[0]?.[0]).toHaveLength(1_600)
		const finishing = voice.toggle()
		expect(track.stop).toHaveBeenCalledOnce()
		expect(api.voiceStop).not.toHaveBeenCalled()
		receipt.resolve()
		await finishing
		expect(callbacks.onPhase.mock.calls.flat()).toEqual([
			'starting',
			'listening',
			'transcribing',
			'off',
		])
		expect(callbacks.onTranscript).toHaveBeenCalledExactlyOnceWith('pencereyi aç')
		expect(api.voiceCancel).not.toHaveBeenCalled()
	})

	it.each([messages.consent, messages.setup])(
		'offers setup without requesting a mic for %s',
		async (message) => {
			const { voice, environment, api, callbacks } = setup()
			api.voiceStart.mockRejectedValueOnce(new Error(message))
			await voice.toggle()
			expect(callbacks.onError).toHaveBeenCalledWith(message, true)
			expect(environment.getUserMedia).not.toHaveBeenCalled()
			expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
		},
	)

	it('reads a known failure across the isolated preload bridge', async () => {
		const { voice, api, callbacks } = setup()
		api.voiceStart.mockRejectedValueOnce({ message: messages.focus })
		await voice.toggle()
		expect(callbacks.onError).toHaveBeenCalledWith(messages.focus, false)
	})

	it('handles system permission denial without sending anything', async () => {
		const { voice, environment, api, callbacks } = setup()
		environment.getUserMedia.mockRejectedValueOnce({ name: 'NotAllowedError' })
		await voice.toggle()
		expect(api.voiceCancel).toHaveBeenCalledOnce()
		expect(callbacks.onError).toHaveBeenCalledWith(
			expect.stringContaining('system settings'),
			false,
		)
		expect(callbacks.onTranscript).not.toHaveBeenCalled()
	})

	it('releases tracks if permission arrives after the bar closed', async () => {
		const { voice, environment, stream, disconnect, track, unsubscribe, callbacks } = setup()
		const access = deferred<typeof stream>()
		const asked = deferred<void>()
		environment.getUserMedia.mockImplementationOnce(() => {
			asked.resolve()
			return access.promise
		})
		const starting = voice.toggle()
		await asked.promise
		disconnect()
		access.resolve(stream)
		await starting
		expect(unsubscribe).toHaveBeenCalledOnce()
		expect(track.stop).toHaveBeenCalledOnce()
		expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting', 'off'])
	})

	it('stops the tracks when the host disconnects and ignores any further audio', async () => {
		const { voice, track, api, callbacks, chunk } = setup()
		await voice.toggle()
		api.onVoiceFailed.mock.calls[0]?.[0](messages.offline)
		chunk()
		expect(track.stop).toHaveBeenCalledOnce()
		expect(api.voiceAudio).not.toHaveBeenCalled()
		expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith(messages.offline, false)
	})

	it('does not deliver a transcript when audio was rejected', async () => {
		const { voice, api, chunk, callbacks } = setup()
		await voice.toggle()
		api.voiceAudio.mockRejectedValueOnce(new Error(messages.audio))
		chunk()
		await voice.toggle()
		expect(api.voiceStop).not.toHaveBeenCalled()
		expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith(messages.audio, false)
		expect(callbacks.onTranscript).not.toHaveBeenCalled()
	})

	it('suppresses late transcripts on close', async () => {
		const { voice, disconnect, api, callbacks } = setup()
		const stopping = deferred<void>()
		const reply = deferred<string>()
		api.voiceStop.mockImplementationOnce(() => {
			stopping.resolve()
			return reply.promise
		})
		await voice.toggle()
		const finishing = voice.toggle()
		await stopping.promise
		disconnect()
		reply.resolve('ignored')
		await finishing
		expect(callbacks.onTranscript).not.toHaveBeenCalled()
		expect(callbacks.onError).not.toHaveBeenCalled()
	})
})

describe('optional hands-free mode', () => {
	it('starts on click and delivers finalized speech only while actively listening', async () => {
		const { api, voice, track, callbacks, environment } = setup(true)
		const receive = api.onVoiceTranscript.mock.calls[0]?.[0]
		receive?.('ignored')
		expect(environment.getUserMedia).not.toHaveBeenCalled()
		await voice.toggle()
		expect(api.voiceStart).toHaveBeenCalledWith(true)
		receive?.('  ')
		receive?.(' pencereyi aç ', 41)
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('listening')
		await voice.toggle()
		expect(api.voiceCancel).toHaveBeenCalledOnce()
		expect(api.voiceStop).not.toHaveBeenCalled()
		expect(track.stop).toHaveBeenCalledOnce()
		receive?.('ignored')
		expect(callbacks.onTranscript).toHaveBeenCalledExactlyOnceWith('pencereyi aç', 41)
	})

	it('immediately releases tracks on host mute and never auto-restarts', async () => {
		const { api, voice, track, callbacks, environment } = setup(true)
		await voice.toggle()
		api.onVoiceFailed.mock.calls[0]?.[0]('Voice input stopped.')
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
		expect(track.stop).toHaveBeenCalledOnce()
		expect(callbacks.onError).not.toHaveBeenCalled()
		expect(environment.getUserMedia).toHaveBeenCalledOnce()
	})

	it('ignores continuous messages during single-request dictation', async () => {
		const { api, voice, callbacks } = setup()
		await voice.toggle()
		api.onVoiceTranscript.mock.calls[0]?.[0]('ignored')
		expect(callbacks.onTranscript).not.toHaveBeenCalled()
		await voice.toggle()
		expect(callbacks.onTranscript).toHaveBeenCalledExactlyOnceWith('pencereyi aç')
	})
})

it('uses host transcript progress only for the active remote peer and drops late results', async () => {
	const started = vi.spyOn(PlanVoicePeer.prototype, 'start').mockResolvedValue(undefined)
	const progress = vi
		.spyOn(PlanVoicePeer.prototype, 'transcriptProgress')
		.mockImplementation(() => {})
	try {
		const { voice, api, callbacks, disconnect } = setup(true)
		const preview = api.onPlanProgress.mock.calls[0]?.[0]
		const final = api.onVoiceTranscript.mock.calls[0]?.[0]
		await voice.toggle(true)
		preview?.()
		expect(progress).toHaveBeenCalledExactlyOnceWith(false)
		preview?.(true)
		expect(progress).toHaveBeenLastCalledWith(true)
		preview?.('handled')
		expect(progress).toHaveBeenLastCalledWith(true)
		expect(callbacks.onRepeat).toHaveBeenCalledOnce()
		expect(callbacks.onError).not.toHaveBeenCalled()
		expect(api.voiceCancel).not.toHaveBeenCalled()
		expect(callbacks.onTranscript).not.toHaveBeenCalled()
		final?.('merhaba', 7)
		expect(progress).toHaveBeenLastCalledWith(true)
		expect(callbacks.onTranscript).toHaveBeenCalledExactlyOnceWith('merhaba', 7)
		voice.cancel()
		preview?.(true)
		final?.('late', 8)
		expect(progress).toHaveBeenCalledTimes(4)
		expect(callbacks.onTranscript).toHaveBeenCalledOnce()
		expect(callbacks.onRepeat).toHaveBeenCalledOnce()
		disconnect()
	} finally {
		started.mockRestore()
		progress.mockRestore()
	}
})
