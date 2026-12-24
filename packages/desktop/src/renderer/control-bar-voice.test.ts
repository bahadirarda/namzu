import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
	MicrophoneTurn,
	ScreenClickResult,
	ScreenInput,
	ScreenInspection,
} from '../shared/control-bar-voice.js'
import {
	type ControlBarVoiceApi,
	BAR_VOICE_MESSAGES as messages,
} from '../shared/control-bar-voice.js'
import * as turns from './control-bar-turns.js'
import {
	ControlBarVoiceController,
	constrainScreenCapture,
	screenCaptureSize,
} from './control-bar-voice.js'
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
		screenAccess: vi.fn(async () => ({ appName: 'Namzu', granted: false })),
		screenVoicePrepare: vi.fn(async () => {}),
		screenVoiceReady: vi.fn(async () => true),
		screenVoiceStart: vi.fn(async (_offer: string) => 'screen answer'),
		screenVoiceAsk: vi.fn(async (text: string) => ({
			sessionId: 'peer',
			eventId: 'typed',
			text,
		})),
		onScreenVoiceAnswer: vi.fn(
			(_listener: (result: { eventId: string; answered: boolean }) => void) => vi.fn(),
		),
		screenVoiceEvent: vi.fn(),
		screenSpeechSettled: vi.fn(),
		screenVoiceHealth: vi.fn(),
		screenPictureGap: vi.fn(),
		onScreenInspect: vi.fn((_listener: (request: ScreenInspection) => void) => vi.fn()),
		onScreenClickResult: vi.fn((_listener: (result: ScreenClickResult) => void) => vi.fn()),
		onScreenVoiceLost: vi.fn((_listener: (startOver?: boolean) => void) => vi.fn()),
		screenVoiceLost: vi.fn(async () => true),
		voiceAtRest: vi.fn(async () => true),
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
		fullAccess: false,
		feedbackBlocked: false,
		onActivity: vi.fn(),
		screenShareAvailable: true,
		onTranscript: vi.fn(),
		onRepeat: vi.fn(),
		onMuted: vi.fn(),
		onReconnect: vi.fn(),
		onScreenShare: vi.fn(),
		onError: vi.fn(),
		onPhase: vi.fn(),
	}
	const voice = new ControlBarVoiceController(api, callbacks, () => environment)
	const disconnect = voice.connect()
	const chunk = (level = 0) =>
		worklet.port.onmessage?.({ data: new Float32Array(2_000).fill(level) })
	return {
		voice,
		disconnect,
		track,
		stream,
		chunk,
		api,
		callbacks,
		unsubscribe,
		environment,
	}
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

	it('offers setup without requesting a mic while the model is not downloaded', async () => {
		const { voice, environment, api, callbacks } = setup()
		api.voiceStart.mockRejectedValueOnce(new Error(messages.setup))
		await voice.toggle()
		expect(callbacks.onError).toHaveBeenCalledWith(messages.setup, true)
		expect(environment.getUserMedia).not.toHaveBeenCalled()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
	})

	it('tells the host that it listens once the microphone is open, and not when refused', async () => {
		const { voice, environment, api } = setup()
		const voiceListening = vi.fn()
		Object.assign(api, { voiceListening })
		environment.getUserMedia.mockRejectedValueOnce({ name: 'NotAllowedError' })
		await voice.toggle()
		expect(voiceListening).not.toHaveBeenCalled()
		await voice.toggle()
		expect(voiceListening).toHaveBeenCalledOnce()
		voice.cancel()
	})

	it('does not try a lost session again once the system refuses the microphone', async () => {
		vi.useFakeTimers()
		const start = vi
			.spyOn(PlanVoicePeer.prototype, 'start')
			.mockResolvedValueOnce(undefined)
			.mockRejectedValue(new Error(messages.microphone))
		const { api, voice, callbacks } = setup(true)
		await voice.toggle(true)
		api.onScreenVoiceLost.mock.calls[0]?.[0]()
		await vi.advanceTimersByTimeAsync(60_000)
		expect(start).toHaveBeenCalledTimes(2)
		expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith(messages.microphone, false)
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
	})

	it('says that the system refused the microphone, and keeps a retry', async () => {
		const { voice, environment, callbacks } = setup()
		vi.mocked(environment.getUserMedia).mockRejectedValueOnce(
			Object.assign(new Error('Permission denied'), {
				name: 'NotAllowedError',
			}),
		)
		await voice.toggle()
		expect(callbacks.onError).toHaveBeenCalledWith(messages.microphone, false)
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
	})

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
	it('mutes on a second click and still delivers what was said before it, until it ends', async () => {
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
		expect(callbacks.onMuted).toHaveBeenLastCalledWith(true)
		// The sentence said just before the press can be written down after it.
		receive?.('sonra kapat', 42)
		expect(api.voiceCancel).not.toHaveBeenCalled()
		expect(api.voiceStop).not.toHaveBeenCalled()
		expect(track.stop).not.toHaveBeenCalled()
		voice.cancel()
		expect(api.voiceCancel).toHaveBeenCalledOnce()
		expect(track.stop).toHaveBeenCalledOnce()
		receive?.('ignored')
		expect(callbacks.onTranscript.mock.calls).toEqual([
			['pencereyi aç', 41],
			['sonra kapat', 42],
		])
	})

	it.each(['muted', 'typing'])('sends only silence of the microphone while %s', async (why) => {
		const { api, voice, chunk } = setup(true)
		await voice.toggle()
		const sent = () => api.voiceAudio.mock.calls.splice(0).flatMap(([samples]) => [...samples])
		const hold = async (held: boolean) => {
			if (why === 'muted') await voice.toggle()
			else voice.hold(held)
		}
		await hold(true)
		chunk(0.5)
		const silent = sent()
		expect(silent).not.toHaveLength(0)
		expect(silent.every((sample) => sample === 0)).toBe(true)
		await hold(false)
		chunk(0.5)
		chunk(0.5)
		expect(sent().some((sample) => sample !== 0)).toBe(true)
		voice.cancel()
	})

	it('ends a muted voice by itself once nothing is under way', async () => {
		vi.useFakeTimers()
		const { api, voice, track, callbacks } = setup(true)
		await voice.toggle()
		// A task runs: muting leaves the voice where it is, however long it takes.
		await voice.toggle()
		await vi.advanceTimersByTimeAsync(60_000)
		expect(api.voiceCancel).not.toHaveBeenCalled()
		// The bar has nothing left, but the host still has input going out once.
		api.voiceAtRest.mockResolvedValueOnce(false)
		voice.atRest(true)
		await vi.advanceTimersByTimeAsync(1_500)
		expect(api.voiceAtRest).toHaveBeenCalledOnce()
		expect(api.voiceCancel).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1_499)
		expect(api.voiceCancel).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(api.voiceCancel).toHaveBeenCalledExactlyOnceWith(true)
		expect(track.stop).toHaveBeenCalledOnce()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
		expect(callbacks.onError).not.toHaveBeenCalled()
	})

	it('keeps a voice that was unmuted before it could end', async () => {
		vi.useFakeTimers()
		const { api, voice } = setup(true)
		await voice.toggle()
		voice.atRest(true)
		await voice.toggle()
		await vi.advanceTimersByTimeAsync(1_000)
		await voice.toggle()
		await vi.advanceTimersByTimeAsync(60_000)
		expect(api.voiceCancel).not.toHaveBeenCalled()
		voice.cancel()
	})

	it('opens a lost subscription voice again after a wait, without the host ending it', async () => {
		vi.useFakeTimers()
		const start = vi.spyOn(PlanVoicePeer.prototype, 'start').mockResolvedValue(undefined)
		const { api, voice, callbacks } = setup(true)
		await voice.toggle(true)
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('listening')
		api.onScreenVoiceLost.mock.calls[0]?.[0]()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('starting')
		await vi.advanceTimersByTimeAsync(999)
		expect(start).toHaveBeenCalledOnce()
		await vi.advanceTimersByTimeAsync(1)
		expect(start).toHaveBeenCalledTimes(2)
		expect(api.screenVoiceLost).toHaveBeenCalledOnce()
		expect(api.voiceCancel).not.toHaveBeenCalled()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('listening')
		expect(callbacks.onReconnect).toHaveBeenLastCalledWith(undefined)
		expect(callbacks.onError).not.toHaveBeenCalled()
		voice.cancel()
	})

	it('goes on with the successor when the first connection fails as it is given up', async () => {
		vi.useFakeTimers()
		let drop!: (error: Error) => void
		const first = new Promise<void>((_, reject) => {
			drop = reject
		})
		const start = vi
			.spyOn(PlanVoicePeer.prototype, 'start')
			.mockReturnValueOnce(first)
			.mockResolvedValue(undefined)
		const { api, voice, callbacks } = setup(true)
		const starting = voice.toggle(true)
		await vi.advanceTimersByTimeAsync(0)
		api.onScreenVoiceLost.mock.calls[0]?.[0](true)
		drop(new Error('Voice input stopped.'))
		await starting
		await vi.advanceTimersByTimeAsync(1_000)
		expect(start).toHaveBeenCalledTimes(2)
		expect(callbacks.onError).not.toHaveBeenCalled()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('listening')
		voice.cancel()
	})

	it('starts over a session that ended for its history before it had listened', async () => {
		vi.useFakeTimers()
		const start = vi.spyOn(PlanVoicePeer.prototype, 'start').mockResolvedValue(undefined)
		const { api, voice, callbacks } = setup(true)
		await voice.toggle(true)
		api.onScreenVoiceLost.mock.calls[0]?.[0](true)
		await vi.advanceTimersByTimeAsync(1_000)
		expect(start).toHaveBeenCalledTimes(2)
		expect(callbacks.onError).not.toHaveBeenCalled()
		voice.cancel()
	})

	it('immediately releases tracks on host mute and never auto-restarts', async () => {
		const { api, voice, track, callbacks, environment } = setup(true)
		await voice.toggle()
		api.onVoiceFailed.mock.calls[0]?.[0]('Voice input stopped.')
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
		expect(api.screenVoiceHealth).not.toHaveBeenCalled()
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

function buffer(quiet = false) {
	vi.mocked(turns.prepareMicrophoneObserver).mock.calls.at(-1)?.[3]?.(quiet)
}

function displayCapture() {
	vi.spyOn(turns, 'prepareMicrophoneObserver').mockReturnValue(() => () => undefined)
	const track = Object.assign(new EventTarget(), {
		kind: 'video',
		readyState: 'live',
		enabled: true,
		stop: vi.fn(),
	})
	const stream = {
		getTracks: () => [track],
		getVideoTracks: () => [track],
	} as unknown as MediaStream
	const getDisplayMedia = vi.fn(async (_options: DisplayMediaStreamOptions) => stream)
	vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia } })
	return { track, stream, getDisplayMedia }
}

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

describe('typed questions in a live share', () => {
	function session() {
		vi.stubGlobal('document', { hidden: false })
		const { getDisplayMedia, track } = displayCapture()
		const start = vi.spyOn(PlanVoicePeer.prototype, 'start').mockResolvedValue(undefined)
		const sent = deferred<void>()
		const ask = vi.spyOn(PlanVoicePeer.prototype, 'ask').mockImplementation(() => {
			sent.resolve()
			return true
		})
		return {
			...setup(true),
			start,
			ask,
			sent: sent.promise,
			getDisplayMedia,
			track,
		}
	}

	it('uses one existing peer, sends only the admitted draft and blocks concurrent asks', async () => {
		const { voice, api, getDisplayMedia, start, ask, track, callbacks, sent } = session()
		await voice.toggle(true, 'auto', true)
		buffer()
		const input = deferred<ScreenInput>()
		api.screenVoiceAsk.mockReturnValueOnce(input.promise)
		const pending = voice.ask('  Ekranda ne var?  ')
		expect(await voice.ask('second')).toBe(false)
		expect(api.screenVoiceAsk).toHaveBeenCalledExactlyOnceWith('Ekranda ne var?')
		expect(ask).not.toHaveBeenCalled()
		const request = {
			sessionId: 'peer',
			eventId: 'typed',
			text: 'Ekranda ne var?',
		}
		input.resolve(request)
		await sent
		const answer = api.onScreenVoiceAnswer.mock.calls[0]?.[0]
		const unsubscribe = api.onScreenVoiceAnswer.mock.results[0]?.value
		expect(api.onScreenVoiceAnswer).toHaveBeenCalledBefore(ask)
		answer?.({ eventId: 'unrelated', answered: true })
		expect(await voice.ask('still waiting')).toBe(false)
		expect(unsubscribe).not.toHaveBeenCalled()
		answer?.({ eventId: 'typed', answered: true })
		expect(await pending).toBe(true)
		expect(unsubscribe).toHaveBeenCalledOnce()
		expect(ask).toHaveBeenCalledExactlyOnceWith(request)
		expect(ask.mock.contexts[0]).toBe(start.mock.contexts[0])
		expect(start).toHaveBeenCalledOnce()
		expect(getDisplayMedia).toHaveBeenCalledOnce()
		expect(api.screenVoicePrepare).toHaveBeenCalledOnce()
		expect(api.voiceStart).not.toHaveBeenCalled()
		expect(api.voiceCancel).not.toHaveBeenCalled()
		expect(track.stop).not.toHaveBeenCalled()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('listening')
		voice.cancel()
		expect(unsubscribe).toHaveBeenCalledOnce()
	})

	it('retains the draft when the host reports no displayed reply, even on a synchronous result', async () => {
		const { voice, api, ask } = session()
		await voice.toggle(true, 'auto', true)
		buffer()
		ask.mockImplementationOnce((request) => {
			api.onScreenVoiceAnswer.mock.calls[0]?.[0]({
				eventId: request.eventId,
				answered: false,
			})
			return true
		})
		expect(await voice.ask('question')).toBe(false)
		expect(api.onScreenVoiceAnswer.mock.results[0]?.value).toHaveBeenCalledOnce()
		expect(api.voiceCancel).not.toHaveBeenCalled()
		voice.cancel()
	})

	it('gives a click outcome to the session while a typed question waits, without answering it', async () => {
		const { voice, api, sent } = session()
		const result = vi.spyOn(PlanVoicePeer.prototype, 'clickResult')
		await voice.toggle(true, 'auto', true)
		buffer()
		const pending = voice.ask('Ekranda ne var?')
		await sent
		api.onScreenClickResult.mock.calls[0]?.[0]({
			sessionId: 'peer',
			commandId: 'click',
			status: 'succeeded',
		})
		// The peer takes it only for a command it was asked to run.
		expect(result).toHaveBeenCalledOnce()
		voice.cancel()
		expect(await pending).toBe(false)
	})

	it('releases the question on cancel even if the host has not admitted it yet', async () => {
		const { voice, api, ask } = session()
		await voice.toggle(true, 'auto', true)
		buffer()
		const input = deferred<ScreenInput>()
		api.screenVoiceAsk.mockReturnValueOnce(input.promise)
		const pending = voice.ask('draft')
		voice.cancel()
		expect(await pending).toBe(false)
		input.resolve({ sessionId: 'peer', eventId: 'typed', text: 'draft' })
		expect(ask).not.toHaveBeenCalled()
		expect(api.onScreenVoiceAnswer).not.toHaveBeenCalled()
	})

	it.each(['cancel', 'timeout', 'display ended'])('drops late replies after %s', async (reason) => {
		const { voice, api, sent, track } = session()
		await voice.toggle(true, 'auto', true)
		buffer()
		const pending = voice.ask('draft')
		await sent
		const answer = api.onScreenVoiceAnswer.mock.calls[0]?.[0]
		if (reason === 'cancel') voice.cancel()
		else if (reason === 'timeout') api.onVoiceFailed.mock.calls[0]?.[0](messages.ended)
		else track.dispatchEvent(new Event('ended'))
		expect(await pending).toBe(false)
		expect(api.onScreenVoiceAnswer.mock.results[0]?.value).toHaveBeenCalledOnce()
		answer?.({ eventId: 'typed', answered: true })
		expect(api.voiceCancel).toHaveBeenCalledOnce()
	})

	it('requires a visible, listening, shared session and a valid question before admission', async () => {
		const { voice, api, start, ask } = session()
		expect(await voice.ask('idle')).toBe(false)
		await voice.toggle(true, 'auto', false)
		expect(await voice.ask('voice only')).toBe(false)
		voice.cancel()
		const connecting = deferred<void>()
		const ready = deferred<void>()
		start.mockImplementationOnce(() => {
			connecting.resolve()
			return ready.promise
		})
		const starting = voice.toggle(true, 'auto', true)
		await connecting.promise
		expect(await voice.ask('still starting')).toBe(false)
		ready.resolve()
		await starting
		buffer()
		for (const draft of ['  ', 'bad\0draft', 'x'.repeat(4001)])
			expect(await voice.ask(draft)).toBe(false)
		vi.stubGlobal('document', { hidden: true })
		expect(await voice.ask('hidden')).toBe(false)
		expect(api.screenVoiceAsk).not.toHaveBeenCalled()
		expect(ask).not.toHaveBeenCalled()
		voice.cancel()
	})

	it.each(['replaced', 'hidden', 'disabled'])(
		'drops a late admission if the share is %s and never cancels a new session',
		async (reason) => {
			const { voice, api, callbacks, ask } = session()
			await voice.toggle(true, 'auto', true)
			buffer()
			const input = deferred<ScreenInput>()
			api.screenVoiceAsk.mockReturnValueOnce(input.promise)
			const pending = voice.ask('old')
			if (reason === 'replaced') {
				voice.cancel()
				await voice.toggle(true, 'auto', true)
				buffer()
			} else if (reason === 'hidden') vi.stubGlobal('document', { hidden: true })
			else callbacks.screenShareAvailable = false
			input.resolve({ sessionId: 'peer', eventId: 'typed', text: 'old' })
			expect(await pending).toBe(false)
			expect(ask).not.toHaveBeenCalled()
			expect(api.voiceCancel).toHaveBeenCalledOnce()
			expect(callbacks.onError).not.toHaveBeenCalled()
			expect(callbacks.onPhase).toHaveBeenLastCalledWith(
				reason === 'replaced' ? 'listening' : 'off',
			)
			voice.cancel()
		},
	)

	it('keeps listening after a host refusal and does not send until another explicit ask', async () => {
		const { voice, api, callbacks, ask, sent } = session()
		await voice.toggle(true, 'auto', true)
		buffer()
		api.screenVoiceAsk.mockRejectedValueOnce(new Error(messages.busy))
		expect(await voice.ask('first')).toBe(false)
		expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith(messages.busy, false)
		expect(api.voiceCancel).not.toHaveBeenCalled()
		expect(ask).not.toHaveBeenCalled()
		const pending = voice.ask('second')
		await sent
		api.onScreenVoiceAnswer.mock.calls[0]?.[0]({
			eventId: 'typed',
			answered: true,
		})
		expect(await pending).toBe(true)
		expect(ask).toHaveBeenCalledOnce()
		voice.cancel()
	})

	it.each(['closed', 'throw', 'mismatch'])(
		'releases a waiting host on a failed transmission (%s) without a second attempt',
		async (reason) => {
			const { voice, api, callbacks, ask } = session()
			await voice.toggle(true, 'auto', true)
			buffer()
			if (reason === 'mismatch')
				api.screenVoiceAsk.mockResolvedValueOnce({
					sessionId: 'peer',
					eventId: 'typed',
					text: 'other',
				})
			else if (reason === 'throw')
				ask.mockImplementationOnce(() => {
					throw new Error('private error')
				})
			else ask.mockReturnValueOnce(false)
			expect(await voice.ask('typed')).toBe(false)
			expect(api.voiceCancel).toHaveBeenCalledOnce()
			expect(api.onScreenVoiceAnswer.mock.results[0]?.value).toHaveBeenCalledOnce()
			expect(api.screenVoiceAsk).toHaveBeenCalledOnce()
			expect(ask).toHaveBeenCalledTimes(reason === 'mismatch' ? 0 : 1)
			expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith(messages.planTransport, false)
			expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
		},
	)
})

describe('automatic display sharing', () => {
	it('routes click outcomes only to the sharing peer that asked, whatever is on hold', async () => {
		const page = { hidden: false }
		vi.stubGlobal('document', page)
		const { track, getDisplayMedia } = displayCapture()
		const ready = deferred<void>()
		const start = vi.spyOn(PlanVoicePeer.prototype, 'start').mockResolvedValue(undefined)
		const deliver = vi.spyOn(PlanVoicePeer.prototype, 'clickResult')
		const { voice, api, callbacks } = setup(true)
		await voice.toggle(true, 'auto', false)
		expect(api.onScreenClickResult).not.toHaveBeenCalled()
		voice.cancel()
		const armed = deferred<void>()
		start.mockImplementationOnce(() => {
			armed.resolve()
			return ready.promise
		})
		const starting = voice.toggle(true, 'auto', true)
		await armed.promise
		const notify = api.onScreenClickResult.mock.calls[0][0]
		const result: ScreenClickResult = {
			sessionId: 'peer',
			commandId: 'click',
			status: 'succeeded',
		}
		notify(result)
		ready.resolve()
		await starting
		buffer()
		page.hidden = true
		notify(result)
		page.hidden = false
		callbacks.screenShareAvailable = false
		notify(result)
		callbacks.screenShareAvailable = true
		callbacks.continuous = false
		notify(result)
		callbacks.continuous = true
		track.enabled = false
		notify(result)
		track.enabled = true
		await voice.toggle()
		notify(result)
		// It tells of something that already happened: nothing of the page holds it back.
		expect(deliver).toHaveBeenCalledTimes(6)
		expect(new Set(deliver.mock.contexts)).toEqual(new Set([start.mock.contexts[1]]))
		deliver.mockClear()
		expect(getDisplayMedia).toHaveBeenCalledOnce()
		voice.cancel()
		expect(api.onScreenClickResult.mock.results[0]?.value).toHaveBeenCalledOnce()
		notify(result)
		await voice.toggle(true, 'auto', true)
		buffer()
		notify(result)
		expect(deliver).not.toHaveBeenCalled()
		api.onScreenClickResult.mock.calls[1]?.[0](result)
		expect(deliver).toHaveBeenCalledExactlyOnceWith(result)
		expect(deliver.mock.contexts[0]).toBe(start.mock.contexts[2])
		voice.cancel()
		expect(api.onScreenClickResult.mock.results[1]?.value).toHaveBeenCalledOnce()
	})
	it('routes approved inspections only to the active shared peer and unsubscribes on cancel', async () => {
		vi.stubGlobal('document', { hidden: false })
		displayCapture()
		vi.spyOn(PlanVoicePeer.prototype, 'start').mockResolvedValue(undefined)
		const inspect = vi.spyOn(PlanVoicePeer.prototype, 'inspect')
		const { voice, api } = setup(true)
		await voice.toggle(true, 'auto', false)
		expect(api.onScreenInspect).not.toHaveBeenCalled()
		voice.cancel()
		await voice.toggle(true, 'auto', true)
		buffer()
		const notify = api.onScreenInspect.mock.calls[0]?.[0]
		const request = {
			sessionId: 'peer',
			commandId: 'inspect-1',
			captureNtp: 21,
		}
		notify?.(request)
		voice.cancel()
		notify?.({ ...request, commandId: 'late' })
		expect(inspect.mock.calls).toEqual([[request]])
		expect(api.onScreenInspect.mock.results[0]?.value).toHaveBeenCalledOnce()
	})
	it('requests an audio-free display at the live rate after arming access, before voice starts', async () => {
		const { track, stream, getDisplayMedia } = displayCapture()
		const selected = deferred<MediaStream>()
		getDisplayMedia.mockReturnValueOnce(selected.promise)
		const peerReady = deferred<void>()
		const peer = vi.spyOn(PlanVoicePeer.prototype, 'start').mockReturnValue(peerReady.promise)
		const { voice, api, callbacks } = setup(true)
		const starting = voice.toggle(true, 'tr', true)
		expect(api.screenVoicePrepare).toHaveBeenCalledOnce()
		expect(getDisplayMedia).not.toHaveBeenCalled()
		await Promise.resolve()
		expect(getDisplayMedia).toHaveBeenCalledExactlyOnceWith({
			audio: false,
			video: {
				width: { ideal: 2720 },
				height: { ideal: 2720 },
				frameRate: { ideal: 60, max: 60 },
			},
		})
		expect(peer).not.toHaveBeenCalled()
		selected.resolve(stream)
		await Promise.resolve()
		expect(peer).toHaveBeenCalledOnce()
		expect(callbacks.onScreenShare).toHaveBeenCalledExactlyOnceWith(true)
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('starting')
		peerReady.resolve()
		await starting
		buffer()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('listening')
		voice.cancel()
		expect(track.stop).toHaveBeenCalledOnce()
	})

	function screenBridge(
		sentFrames = () => 2 + Math.floor(performance.now() / 500),
		withSource = false,
	) {
		const { getDisplayMedia, track } = displayCapture()
		const microphone = {
			readyState: 'live',
			enabled: true,
			muted: false,
			onmute: null as (() => void) | null,
			onended: null,
			stop: vi.fn(),
		}
		const getUserMedia = vi.fn(async () => ({
			getAudioTracks: () => [microphone],
			getTracks: () => [microphone],
		}))
		vi.stubGlobal('navigator', {
			mediaDevices: { getDisplayMedia, getUserMedia },
		})
		const channel = {
			readyState: 'open',
			onmessage: null as ((event: { data: unknown }) => void) | null,
			send: vi.fn(),
			close: vi.fn(),
		}
		const pc = {
			connectionState: 'connected',
			iceConnectionState: 'connected',
			signalingState: 'stable',
			createDataChannel: vi.fn(() => channel),
			addTransceiver: vi.fn(() => ({
				currentDirection: 'sendrecv',
				sender: {
					track,
					replaceTrack: vi.fn(async () => {}),
					getStats: async () =>
						new Map<string, Record<string, unknown>>([
							[
								'out',
								{
									type: 'outbound-rtp',
									kind: 'video',
									framesSent: sentFrames(),
									...(withSource ? { mediaSourceId: 'video', ssrc: 7, framesEncoded: 2 } : {}),
									frameWidth: 1632,
									frameHeight: 458,
								},
							],
							[
								'video',
								{
									type: 'media-source',
									kind: 'video',
									frames: Math.floor(performance.now() / 250),
								},
							],
						]),
				},
			})),
			createOffer: vi.fn(async () => ({ sdp: 'offer' })),
			setLocalDescription: vi.fn(async () => {}),
			localDescription: { sdp: 'screen offer' },
			setRemoteDescription: vi.fn(async () => {}),
			close: vi.fn(),
		}
		vi.stubGlobal('RTCPeerConnection', function FakeConnection() {
			return pc
		})
		const receive = (data: unknown) => channel.onmessage?.({ data: JSON.stringify(data) })
		return {
			getDisplayMedia,
			getUserMedia,
			microphone,
			track,
			channel,
			pc,
			receive,
		}
	}

	it.each([
		['muted and done', 'endDone'],
		['cancel', 'endCancel'],
		['track', 'endFailure'],
		['host stop', 'endHostStop'],
		['host failure', 'endHostFailure'],
	] as const)('reports a single local end stage for a live share on %s', async (cause, stage) => {
		vi.useFakeTimers()
		const { track, microphone } = screenBridge(() => 2)
		const { api, callbacks, voice } = setup(true)
		await voice.toggle(true, 'auto', true)
		buffer(true)
		await vi.advanceTimersByTimeAsync(2500)
		expect(callbacks.onActivity).toHaveBeenLastCalledWith('screenStalled')
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('listening')
		expect(api.screenVoiceHealth.mock.calls.flat().some((v) => v.startsWith('end'))).toBe(false)
		api.screenVoiceHealth.mockClear()
		if (cause === 'muted and done') {
			await voice.toggle()
			expect(microphone.stop).not.toHaveBeenCalled()
			expect(api.voiceCancel).not.toHaveBeenCalled()
			voice.atRest(true)
			await vi.advanceTimersByTimeAsync(1_500)
		} else if (cause === 'cancel') voice.cancel()
		else if (cause === 'track') track.dispatchEvent(new Event('ended'))
		else
			api.onVoiceFailed.mock.calls[0][0](cause === 'host stop' ? 'Voice input stopped.' : 'private')
		voice.cancel()
		track.dispatchEvent(new Event('ended'))
		expect(api.screenVoiceHealth).toHaveBeenCalledExactlyOnceWith(stage)
		expect(microphone.stop).toHaveBeenCalledBefore(api.screenVoiceHealth)
		expect(api.screenVoiceHealth).toHaveBeenCalledBefore(api.voiceCancel)
		expect(api.voiceCancel).toHaveBeenCalledOnce()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
		expect(callbacks.onError).toHaveBeenCalledTimes(
			cause === 'track' || cause === 'host failure' ? 1 : 0,
		)
		expect(vi.getTimerCount()).toBe(0)
	})

	it('still stops the peer and host if the final diagnostic throws', async () => {
		vi.useFakeTimers()
		const { track, microphone } = screenBridge()
		const { api, callbacks, voice } = setup(true)
		await voice.toggle(true, 'auto', true)
		buffer(true)
		api.screenVoiceHealth.mockImplementationOnce(() => {
			throw new Error('diagnostics unavailable')
		})
		voice.cancel()
		expect(track.stop).toHaveBeenCalledOnce()
		expect(microphone.stop).toHaveBeenCalledOnce()
		expect(api.voiceCancel).toHaveBeenCalledOnce()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
		expect(callbacks.onError).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('reports local meter and batch stages without reading the turn twice or logging event data', async () => {
		vi.useFakeTimers()
		const { receive } = screenBridge()
		const { voice, api, callbacks } = setup(true)
		callbacks.fullAccess = true
		const observer = vi.mocked(turns.prepareMicrophoneObserver)
		const read = vi.fn<() => number | { speaking: number } | undefined>()
		observer.mockReturnValue(() => read)
		await voice.toggle(true, 'auto', true)
		buffer(true)
		api.screenVoiceHealth.mockClear()
		const health = observer.mock.calls[0][5]!
		health('noiseAdapted')
		read.mockImplementationOnce(() => {
			health('meterStale')
			return { speaking: 7 }
		})
		receive({ type: 'input_audio_buffer.speech_started' })
		const packet = (ops: string[]) => ({
			type: 'computer.commands',
			updates: ops.map((op) => ({
				op,
				command_id: 'private',
				text: 'private',
			})),
			microphoneTurn: 99,
		})
		receive(packet(['begin']))
		read.mockImplementationOnce(() => {
			health('speechActive')
			return { speaking: 7 }
		})
		receive(packet(['delta']))
		read.mockImplementationOnce(() => {
			health('quietPending')
			return { speaking: 7 }
		})
		receive(packet(['ready']))
		read.mockImplementationOnce(() => {
			health('quietReady')
			return 7
		})
		receive(packet(['begin', 'ready']))
		expect(read).toHaveBeenCalledTimes(5)
		expect(api.screenVoiceHealth.mock.calls).toEqual([
			['noiseAdapted'],
			['commandBeginMissing'],
			['quietPending'],
			['commandEndsSpeech'],
			['commandReadySpeaking'],
			['quietReady'],
			['commandBothSettled'],
		])
		// A delta only streams. A ready from the session ends the utterance it answers.
		expect(api.screenVoiceEvent.mock.calls.slice(1)).toEqual([
			[packet(['begin'])],
			[packet(['delta']), { speaking: 7 }],
			[packet(['ready']), 7],
			[packet(['begin', 'ready']), 7],
		])
		api.screenVoiceHealth.mockImplementationOnce(() => {
			throw new Error('diagnostics unavailable')
		})
		receive(packet(['begin']))
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(packet(['begin']))
		expect(api.screenVoiceHealth).toHaveBeenCalledTimes(8)
		api.screenVoiceHealth.mockClear()
		voice.cancel()
		health('noiseAdapted')
		expect(api.screenVoiceHealth).toHaveBeenCalledExactlyOnceWith('endCancel')
	})

	it('takes a command that arrives while the meter still hears speech as the end of it, once', async () => {
		vi.useFakeTimers()
		const { receive } = screenBridge(() => 2)
		const { api, callbacks, voice } = setup(true)
		callbacks.fullAccess = true
		let speaking = true
		vi.mocked(turns.prepareMicrophoneObserver).mockReturnValue(
			() => (purpose) => (purpose === 'command' && speaking ? { speaking: 1 } : 1),
		)
		await voice.toggle(true, 'auto', true)
		buffer()
		receive({ type: 'session.created', session: { id: 'peer' } })
		const early = {
			type: 'computer.commands',
			batch_seq: 1,
			updates: [{ op: 'ready' }],
		}
		receive(early)
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(early, 1)
		speaking = false
		const next = { ...early, batch_seq: 2 }
		receive(next)
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(next, 1)
		expect(
			api.screenVoiceEvent.mock.calls.filter(([event]) => event?.batch_seq === 1),
		).toHaveLength(1)
		voice.cancel()
	})

	it('shows a deferred pause immediately if a command arrives in the encoder gap', async () => {
		vi.useFakeTimers()
		let sent = 2
		const { receive } = screenBridge(() => sent, true)
		const { api, callbacks, voice } = setup(true)
		callbacks.fullAccess = true
		api.screenVoiceHealth.mockImplementation((stage) => {
			if (stage === 'screenStalled') throw new Error('diagnostics unavailable')
		})
		vi.mocked(turns.prepareMicrophoneObserver).mockReturnValue(() => () => 1)
		await voice.toggle(true, 'auto', true)
		buffer()
		receive({ type: 'session.created', session: { id: 'peer' } })
		await vi.advanceTimersByTimeAsync(2100)
		expect(api.screenVoiceHealth).toHaveBeenCalledWith('screenStalled')
		expect(api.screenPictureGap).toHaveBeenCalledExactlyOnceWith('peer')
		expect(callbacks.onActivity).not.toHaveBeenCalledWith('screenStalled')
		const packet = { type: 'computer.commands', updates: [{ op: 'ready' }] }
		receive(packet)
		expect(callbacks.onActivity).toHaveBeenLastCalledWith('screenStalled')
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(packet)
		await vi.advanceTimersByTimeAsync(2000)
		expect(
			callbacks.onActivity.mock.calls.flat().filter((v) => v === 'screenStalled'),
		).toHaveLength(1)
		sent++
		await vi.advanceTimersByTimeAsync(500)
		expect(callbacks.onActivity).toHaveBeenLastCalledWith(undefined)
		receive(packet)
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(packet)
		voice.cancel()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each([true, false])(
		'retires speech across a frozen screen (Full Access %s)',
		async (fullAccess) => {
			vi.useFakeTimers()
			let frames = 2
			const { receive } = screenBridge(() => frames)
			const { api, callbacks, voice } = setup(true)
			callbacks.fullAccess = fullAccess
			let serial = 1
			vi.mocked(turns.prepareMicrophoneObserver).mockReturnValue(() => () => serial)
			await voice.toggle(true, 'auto', true)
			buffer()
			receive({ type: 'session.created', session: { id: 'peer' } })
			const packet = {
				type: 'computer.commands',
				updates: [
					{
						op: 'ready',
						command: {
							type: 'computer.text',
							text: '{"kind":"reply","text":"Yes."}',
						},
					},
				],
			}
			receive(packet)
			expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(packet, 1)
			await vi.advanceTimersByTimeAsync(2500)
			expect(callbacks.onActivity).toHaveBeenLastCalledWith('screenStalled')
			serial = 2
			receive(packet)
			expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(packet)
			frames++
			await vi.advanceTimersByTimeAsync(600)
			expect(callbacks.onActivity).toHaveBeenLastCalledWith(undefined)
			receive(packet)
			expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(packet)
			serial++
			receive(packet)
			expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(packet, 3)
			expect(api.screenVoiceHealth.mock.calls.flat()).toContain('screenStalled')
			expect(api.screenVoiceHealth.mock.calls.flat()).toContain('screenResumed')
			expect(api.screenVoiceHealth.mock.calls.flat()).toContain('commandDuringGap')
			expect(api.screenVoiceHealth.mock.calls.flat()).toContain('commandAfterGap')
			expect(
				api.screenVoiceHealth.mock.calls.flat().filter((v) => v.startsWith('commandReady')),
			).toEqual(['commandReadySettled', 'commandReadySettled'])
			voice.cancel()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it('keeps tracking the first turn but waits for verified identity and fresh audio to show listening', async () => {
		vi.useFakeTimers()
		const { receive } = screenBridge()
		const { api, callbacks, voice } = setup(true)
		callbacks.fullAccess = true
		vi.mocked(turns.prepareMicrophoneObserver).mockReturnValue(() => () => 4)
		const pending = deferred<boolean>()
		const verifying = deferred<void>()
		api.screenVoiceReady.mockImplementationOnce(() => {
			verifying.resolve()
			return pending.promise
		})
		const start = voice.toggle(true, 'auto', true)
		await verifying.promise
		buffer()
		expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting'])
		expect(await voice.ask('early')).toBe(false)
		receive({ type: 'session.created', session: { id: 'peer' } })
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(
			expect.objectContaining({ type: 'session.created' }),
			4,
		)
		pending.resolve(true)
		await start
		expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting'])
		buffer()
		buffer()
		expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting', 'listening'])
		expect(api.screenVoiceHealth.mock.calls.flat()).toEqual([
			'firstPicture',
			'pictureFlow',
			'noiseSuppressionUnknown',
			'firstBuffer',
			'inputBeforeReady',
			'listening',
		])
		voice.cancel()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each([
		['stalled', 3],
		['sent', 2],
		['silent', 1],
	] as const)(
		'checks early activity across host verification but still requires a fresh buffer (%s)',
		async (mode, reads) => {
			vi.useFakeTimers()
			screenBridge()
			const { api, callbacks, voice } = setup(true)
			const verifying = deferred<void>()
			const verified = deferred<boolean>()
			api.screenVoiceReady.mockImplementationOnce(() => {
				verifying.resolve()
				return verified.promise
			})
			const baseline = { id: 'mic', at: 1, bytes: 80, packets: 4, energy: 0 }
			const sent = { ...baseline, at: 2, bytes: 100, packets: 5 }
			let counters = baseline
			const stats = vi
				.spyOn(PlanVoicePeer.prototype, 'microphoneCounters')
				.mockImplementation(async () => counters)
			const start = voice.toggle(true, 'auto', true)
			await verifying.promise
			buffer(mode === 'silent')
			if (mode === 'sent') counters = sent
			verified.resolve(true)
			await start
			expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting'])
			buffer(true)
			await Promise.resolve()
			if (mode === 'stalled') {
				expect(callbacks.onPhase).toHaveBeenLastCalledWith('starting')
				counters = sent
				buffer(true)
				await Promise.resolve()
			}
			expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting', 'listening'])
			expect(stats).toHaveBeenCalledTimes(reads)
			voice.cancel()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it('does not require speech to start when WebRTC suppresses silence', async () => {
		vi.useFakeTimers()
		screenBridge()
		const { api, callbacks, voice } = setup(true)
		vi.spyOn(PlanVoicePeer.prototype, 'microphoneCounters').mockResolvedValue({
			id: 'audio',
			at: 0,
			packets: 0,
			bytes: 0,
			energy: 0,
		})
		await voice.toggle(true, 'auto', true)
		buffer(true)
		await vi.advanceTimersByTimeAsync(3000)
		expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting', 'listening'])
		expect(api.screenVoiceHealth.mock.calls.flat()).toEqual([
			'firstPicture',
			'pictureFlow',
			'noiseSuppressionUnknown',
			'firstBuffer',
			'listening',
		])
		expect(callbacks.onActivity).not.toHaveBeenCalled()
		voice.cancel()
	})

	async function buffers(count: number, quiet = false) {
		for (let i = 0; i < count; i++) {
			buffer(quiet)
			await vi.advanceTimersByTimeAsync(32)
		}
	}

	const audio = { id: 'mic', at: 100, packets: 5, bytes: 240, energy: 1 }
	const nextAudio = { ...audio, at: 3108, energy: 2 }
	it.each([
		[{ ...nextAudio, packets: 6, bytes: 280 }, 'outbound'],
		[nextAudio, 'stalled'],
		[{ ...nextAudio, energy: 1 }, undefined],
		[{ ...nextAudio, packets: 6 }, undefined],
		[{ ...nextAudio, bytes: 280 }, undefined],
		[{ ...nextAudio, id: 'other' }, undefined],
		[{ ...nextAudio, at: 200 }, undefined],
		[undefined, undefined],
	] as const)(
		'checks continuous input separately from visible activity (%#)',
		async (after, stage) => {
			vi.useFakeTimers()
			screenBridge()
			const { api, callbacks, voice } = setup(true)
			callbacks.feedbackBlocked = true
			const stats = vi
				.spyOn(PlanVoicePeer.prototype, 'microphoneCounters')
				.mockResolvedValueOnce(audio)
				.mockResolvedValueOnce(audio)
				.mockResolvedValue(after)
			await voice.toggle(true, 'auto', true)
			buffer(true)
			api.screenVoiceHealth.mockClear()
			await buffers(100, true)
			await buffers(3)
			await buffers(12, true)
			expect(stats).toHaveBeenCalledOnce()
			await buffers(100)
			expect(stats).toHaveBeenCalledTimes(3)
			expect(api.screenVoiceHealth.mock.calls).toEqual(stage ? [[stage]] : [])
			expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting', 'listening'])
			expect(callbacks.onActivity).not.toHaveBeenCalled()
			expect(api.screenVoiceEvent).not.toHaveBeenCalled()
			expect(api.voiceCancel).not.toHaveBeenCalled()
			voice.cancel()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it.each(['mute', 'delayed', 'screen gap'] as const)(
		'drops a pending continuous input check after %s without queuing polls',
		async (cause) => {
			vi.useFakeTimers()
			screenBridge(
				cause === 'screen gap'
					? () => 2 + Math.floor(Math.min(performance.now(), 1500) / 500)
					: undefined,
			)
			const { api, voice } = setup(true)
			const pending = deferred<typeof audio>()
			const stats = vi
				.spyOn(PlanVoicePeer.prototype, 'microphoneCounters')
				.mockResolvedValueOnce(audio)
				.mockResolvedValueOnce(audio)
				.mockReturnValue(pending.promise)
			await voice.toggle(true, 'auto', true)
			buffer(true)
			await buffers(100)
			expect(stats).toHaveBeenCalledTimes(3)
			if (cause === 'mute') voice.cancel()
			else if (cause === 'delayed') await buffers(100)
			else await buffers(10)
			if (cause === 'screen gap')
				expect(api.screenVoiceHealth).toHaveBeenCalledWith('screenStalled')
			api.screenVoiceHealth.mockClear()
			pending.resolve(nextAudio)
			await buffers(100, cause === 'delayed')
			expect(stats).toHaveBeenCalledTimes(3)
			expect(api.screenVoiceHealth).not.toHaveBeenCalled()
			voice.cancel()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it('does not count silent packets sent with a disabled microphone as progress', async () => {
		vi.useFakeTimers()
		screenBridge()
		const { callbacks, voice } = setup(true)
		const initial = { id: 'audio', at: 0, packets: 4, bytes: 80, energy: 0 }
		const stats = vi
			.spyOn(PlanVoicePeer.prototype, 'microphoneCounters')
			.mockResolvedValueOnce(initial)
			.mockResolvedValueOnce({ ...initial, at: 10 })
			.mockResolvedValue({ ...initial, at: 20, packets: 5, bytes: 100 })
		await voice.toggle(true, 'auto', true)
		buffer()
		await Promise.resolve()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('starting')
		buffer()
		await Promise.resolve()
		buffer()
		expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting', 'listening'])
		expect(stats).toHaveBeenCalledTimes(3)
		voice.cancel()
	})

	it.each(['no frames', 'no packets', 'meter failure', 'denied handshake'])(
		'stops sharing instead of announcing readiness on %s',
		async (reason) => {
			vi.useFakeTimers()
			const { track, microphone } = screenBridge()
			const { api, callbacks, voice } = setup(true)
			if (reason === 'denied handshake') api.screenVoiceReady.mockResolvedValue(false)
			if (reason === 'no packets')
				vi.spyOn(PlanVoicePeer.prototype, 'microphoneCounters').mockResolvedValue({
					id: 'audio',
					at: 0,
					packets: 0,
					bytes: 0,
					energy: 0,
				})
			await voice.toggle(true, 'auto', true)
			if (reason === 'meter failure')
				vi.mocked(turns.prepareMicrophoneObserver).mock.calls[0][2]?.()
			if (reason === 'no packets') buffer()
			await vi.advanceTimersByTimeAsync(3000)
			buffer()
			expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting', 'off'])
			expect(callbacks.onError).toHaveBeenCalledOnce()
			expect(track.stop).toHaveBeenCalledOnce()
			expect(microphone.stop).toHaveBeenCalledOnce()
			expect(api.voiceCancel).toHaveBeenCalledOnce()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it('drops a late host acknowledgement and audio from a cancelled share', async () => {
		vi.useFakeTimers()
		screenBridge()
		const { api, callbacks, voice } = setup(true)
		const pending = deferred<boolean>()
		const verifying = deferred<void>()
		api.screenVoiceReady.mockImplementationOnce(() => {
			verifying.resolve()
			return pending.promise
		})
		const start = voice.toggle(true, 'auto', true)
		await verifying.promise
		voice.cancel()
		pending.resolve(true)
		await start
		buffer()
		expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting', 'off'])
		expect(api.screenVoiceHealth.mock.calls.flat()).toEqual([
			'firstPicture',
			'pictureFlow',
			'noiseSuppressionUnknown',
		])
		expect(callbacks.onError).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	async function withFeedback(fullAccess = false) {
		vi.useFakeTimers()
		const peer = screenBridge()
		const readTurn = vi.fn<() => MicrophoneTurn>(() => 7)
		const attach = vi.fn(() => readTurn)
		const meter = vi.spyOn(turns, 'prepareMicrophoneObserver').mockReturnValue(attach)
		const panel = setup(true)
		panel.callbacks.fullAccess = fullAccess
		await panel.voice.toggle(true, 'auto', true)
		buffer(true)
		expect(attach).toHaveBeenCalledExactlyOnceWith(peer.microphone)
		const activity = meter.mock.calls[0][1]
		if (!activity) throw new Error('Missing microphone feedback')
		const speak = () => {
			for (let i = 0; i < 6; i++) {
				vi.advanceTimersByTime(32)
				activity.sample(0.04, performance.now())
			}
		}
		return { ...peer, ...panel, speak, readTurn }
	}

	const draft = JSON.stringify({
		kind: 'clearDraft',
		app: 'Notes',
		at: '200,300',
	})
	const draftPackets = [
		{ op: 'begin', command_type: 'computer.text' },
		{ op: 'delta', field: 'text', append: draft },
		{ op: 'ready', command: { type: 'computer.text', text: draft } },
	].map((update, index) => ({
		type: 'computer.commands',
		batch_seq: index + 1,
		updates: [{ ...update, command_id: 'preview' }],
		microphoneTurn: 99,
	}))

	it.each([true, false])(
		'forwards live evidence only for visible, ready direct text commands (Full Access %s)',
		async (fullAccess) => {
			vi.useFakeTimers()
			const page = { hidden: false }
			vi.stubGlobal('document', page)
			const { receive } = screenBridge()
			const { api, callbacks, voice } = setup(true)
			callbacks.fullAccess = fullAccess
			const live = { speaking: 4, live: true } as const
			const bare = { speaking: 4 }
			vi.mocked(turns.prepareMicrophoneObserver).mockReturnValue(() => () => live)
			await voice.toggle(true, 'auto', true)
			const session = { type: 'session.created', session: { id: 'peer' } }
			receive(session)
			expect(api.screenVoiceEvent.mock.calls[0]).toEqual(fullAccess ? [session, bare] : [session])
			buffer(true)
			for (const packet of draftPackets) receive(packet)
			// With Full Access a begin or ready ends the utterance; a delta keeps the live reading.
			expect(api.screenVoiceEvent.mock.calls.slice(1)).toEqual(
				draftPackets.map((packet) => [
					packet,
					!fullAccess ? bare : packet.updates[0].op === 'delta' ? live : 4,
				]),
			)
			const label = { type: 'computer.label.updated', microphoneTurn: live }
			receive(label)
			page.hidden = true
			receive(draftPackets[0])
			expect(api.screenVoiceEvent.mock.calls.slice(-2)).toEqual(
				[label, draftPackets[0]].map((packet) => (fullAccess ? [packet, bare] : [packet])),
			)
			voice.cancel()
		},
	)

	it('runs a command that arrives during live speech at once, without waiting for local quiet', async () => {
		const { api, voice, receive, readTurn } = await withFeedback(true)
		const size = { width: 1632, height: 458 }
		vi.spyOn(PlanVoicePeer.prototype, 'pictureSize').mockReturnValue(size)
		receive({ type: 'session.created', session: { id: 'current' } })
		readTurn.mockReturnValue({ speaking: 8, live: true })
		for (const packet of draftPackets) receive(packet)
		expect(api.screenVoiceEvent.mock.calls.slice(1).map(([, turn]) => turn)).toEqual([
			8,
			{ speaking: 8, live: true },
			8,
		])
		readTurn.mockReturnValue(8)
		buffer(true)
		buffer(true)
		expect(api.screenSpeechSettled).not.toHaveBeenCalled()
		expect(api.screenVoiceEvent).toHaveBeenCalledTimes(4)
		voice.cancel()
	})

	it('reports a background drop once without treating it as a quiet reading', async () => {
		const { api, voice, receive, readTurn } = await withFeedback(true)
		receive({ type: 'session.created', session: { id: 'current' } })
		readTurn.mockReturnValue({ speaking: 8, live: true })
		for (const packet of draftPackets) receive(packet)
		readTurn.mockReturnValue({ speaking: 8, tail: true, live: true })
		buffer()
		buffer()
		readTurn.mockReturnValue(8)
		buffer(true)
		// The ready already ended the utterance, so neither the drop nor the quiet is reported again.
		expect(api.screenSpeechSettled).not.toHaveBeenCalled()
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(draftPackets[2], 8)
		voice.cancel()
	})

	it.each(['expired', 'cancel', 'other turn', 'new command', 'lost access', 'muted', 'gap'])(
		'does not settle a stale local reading after %s',
		async (reason) => {
			const { api, callbacks, voice, receive, readTurn } = await withFeedback(true)
			receive({ type: 'session.created', session: { id: 'current' } })
			readTurn.mockReturnValue({ speaking: 8, live: true })
			for (const packet of draftPackets) receive(packet)
			if (reason === 'expired') await vi.advanceTimersByTimeAsync(751)
			if (reason === 'cancel')
				receive({ type: 'computer.command.cancelled', command_id: 'preview' })
			if (reason === 'new command') receive(draftPackets[0])
			if (reason === 'lost access') callbacks.fullAccess = false
			if (reason === 'muted') voice.cancel()
			if (reason === 'gap') receive({ type: 'computer.input.nack' })
			readTurn.mockReturnValue(reason === 'other turn' ? 9 : 8)
			buffer(true)
			expect(api.screenSpeechSettled).not.toHaveBeenCalled()
			voice.cancel()
		},
	)

	it('tells the host of a request that got no reply and of the next one being spoken', async () => {
		const { api, voice, receive, speak, readTurn } = await withFeedback(true)
		speak()
		await vi.advanceTimersByTimeAsync(6500)
		expect(api.screenVoiceHealth).toHaveBeenCalledWith('unanswered')
		api.screenVoiceHealth.mockClear()
		// The meter counted a new turn.
		vi.mocked(turns.prepareMicrophoneObserver).mock.calls[0]?.[5]?.('turnBegan')
		expect(api.screenVoiceHealth).toHaveBeenCalledExactlyOnceWith('turnBegan')
		readTurn.mockReturnValue({ speaking: 8, live: true })
		receive(draftPackets[0])
		// The host retires what was planned before; the command goes to it as any other.
		expect(api.screenVoiceEvent).toHaveBeenCalledExactlyOnceWith(draftPackets[0], 8)
		voice.cancel()
	})

	it('waits for the answer to what was said just before a mute before it ends', async () => {
		const { api, voice, speak } = await withFeedback()
		speak()
		await voice.toggle()
		voice.atRest(true)
		await vi.advanceTimersByTimeAsync(5_999)
		expect(api.voiceCancel).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(api.voiceCancel).toHaveBeenCalledExactlyOnceWith(true)
	})

	it('retires the live serial across a picture gap until fresh speech arrives', async () => {
		vi.useFakeTimers()
		let frames = 2
		const { receive } = screenBridge(() => frames)
		const { api, callbacks, voice } = setup(true)
		callbacks.fullAccess = true
		let speaking = 3
		vi.mocked(turns.prepareMicrophoneObserver).mockReturnValue(
			() => (purpose) => (purpose === 'command' ? { speaking, live: true } : speaking),
		)
		await voice.toggle(true, 'auto', true)
		buffer(true)
		receive({ type: 'session.created', session: { id: 'peer' } })
		await vi.advanceTimersByTimeAsync(2500)
		speaking++
		receive(draftPackets[0])
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(draftPackets[0])
		frames++
		await vi.advanceTimersByTimeAsync(600)
		receive(draftPackets[1])
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(draftPackets[1])
		speaking++
		const fresh = { ...draftPackets[0], batch_seq: 3 }
		receive(fresh)
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(fresh, speaking)
		voice.cancel()
	})

	it('cannot carry live speech from a typed question into a direct command', async () => {
		vi.stubGlobal('document', { hidden: false })
		const { api, channel, voice, receive, readTurn } = await withFeedback(true)
		receive({ type: 'session.created', session: { id: 'peer' } })
		const sent = deferred<void>()
		channel.send.mockImplementationOnce(() => sent.resolve())
		const pending = voice.ask('Visible?')
		await sent.promise
		readTurn.mockReturnValue({ speaking: 8, live: true })
		receive(textReply)
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(textReply, {
			speaking: 8,
		})
		api.onScreenVoiceAnswer.mock.calls[0][0]({
			eventId: 'typed',
			answered: true,
		})
		expect(await pending).toBe(true)
		receive(draftPackets[0])
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(draftPackets[0], {
			speaking: 8,
		})
		readTurn.mockReturnValue({ speaking: 9, live: true })
		receive(draftPackets[1])
		expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(draftPackets[1], {
			speaking: 9,
			live: true,
		})
		voice.cancel()
	})

	it('binds a reviewed draft to local speech on begin, delta and ready only after listening', async () => {
		vi.useFakeTimers()
		const { receive, channel } = screenBridge()
		const size = { width: 1632, height: 458 }
		vi.spyOn(PlanVoicePeer.prototype, 'pictureSize').mockReturnValue(size)
		const readTurn = vi.fn(() => 7)
		vi.mocked(turns.prepareMicrophoneObserver).mockReturnValue(() => readTurn)
		const { voice, api, callbacks } = setup(true)
		await voice.toggle(true, 'auto', true)
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('starting')
		const early = {
			type: 'computer.commands',
			updates: [
				{ op: 'begin', command_id: 'early', command_type: 'computer.text' },
				{
					op: 'ready',
					command_id: 'early',
					command: { type: 'computer.text', text: draft },
				},
			],
		}
		receive(early)
		expect(api.screenVoiceEvent).toHaveBeenCalledExactlyOnceWith(early, undefined, size)
		expect(readTurn).not.toHaveBeenCalled()
		buffer(true)
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('listening')
		api.screenVoiceEvent.mockClear()
		for (const packet of draftPackets) receive(packet)
		expect(api.screenVoiceEvent.mock.calls).toEqual(draftPackets.map((p) => [p, 7, size]))
		expect(readTurn.mock.calls).toEqual([['command'], ['command'], ['command']])
		expect(channel.send).not.toHaveBeenCalled()
		expect(callbacks.onTranscript).not.toHaveBeenCalled()
		voice.cancel()
	})

	it.each([false, true])(
		'retires speech for the whole run when Full Access changes from %s',
		async (fullAccess) => {
			const { callbacks, voice, receive, api, readTurn } = await withFeedback(fullAccess)
			receive(draftPackets[0])
			expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(draftPackets[0], 7)
			callbacks.fullAccess = !fullAccess
			receive(draftPackets[1])
			callbacks.fullAccess = fullAccess
			receive(draftPackets[2])
			expect(api.screenVoiceEvent.mock.calls.slice(1)).toEqual([
				[draftPackets[1]],
				[draftPackets[2]],
			])
			expect(readTurn).toHaveBeenCalledOnce()
			voice.cancel()
		},
	)

	it('cannot upgrade a review session during screen selection', async () => {
		vi.useFakeTimers()
		const { receive } = screenBridge()
		const { voice, callbacks, api } = setup(true)
		vi.mocked(turns.prepareMicrophoneObserver).mockReturnValue(() => () => 7)
		const prepared = deferred<void>()
		api.screenVoicePrepare.mockReturnValueOnce(prepared.promise)
		const start = voice.toggle(true, 'auto', true)
		callbacks.fullAccess = true
		prepared.resolve()
		await start
		buffer(true)
		receive(draftPackets[0])
		expect(api.screenVoiceEvent).toHaveBeenCalledExactlyOnceWith(draftPackets[0])
		voice.cancel()
	})

	it('withholds review speech while hidden and after access switches between packets', async () => {
		const { callbacks, voice, api, receive, readTurn } = await withFeedback()
		const page = { hidden: true }
		vi.stubGlobal('document', page)
		receive(draftPackets[0])
		page.hidden = false
		callbacks.fullAccess = true
		voice.syncAccess(callbacks.fullAccess)
		callbacks.fullAccess = false
		voice.syncAccess(callbacks.fullAccess)
		receive(draftPackets[1])
		receive(draftPackets[2])
		expect(api.screenVoiceEvent.mock.calls).toEqual(draftPackets.map((packet) => [packet]))
		expect(readTurn).not.toHaveBeenCalled()
		voice.cancel()
	})

	it.each([false, true])(
		'keeps a silent service listening with local feedback and no extra permissions (Full access %s)',
		async (fullAccess) => {
			const { callbacks, receive, speak, api, voice, channel, readTurn } =
				await withFeedback(fullAccess)
			speak()
			const label = { type: 'computer.label.updated' }
			receive(label)
			receive({
				type: 'computer.commands',
				updates: [{ op: 'ready', command: { type: 'computer.inspect' } }],
			})
			await vi.advanceTimersByTimeAsync(8500)
			expect(callbacks.onActivity.mock.calls).toEqual([['audio'], ['waiting'], ['unanswered']])
			expect(api.screenVoiceHealth.mock.calls).toEqual([
				['firstPicture'],
				['pictureFlow'],
				['noiseSuppressionUnknown'],
				['firstBuffer'],
				['listening'],
				['input'],
				...(fullAccess ? [['commandReadySettled']] : []),
				['waiting'],
				['unanswered'],
			])
			expect(api.screenVoiceEvent.mock.calls[0]).toEqual(
				fullAccess ? [label, { speaking: 7 }] : [label],
			)
			if (fullAccess) expect(readTurn.mock.calls).toEqual([['observe'], ['command']])
			expect(readTurn).toHaveBeenCalledTimes(fullAccess ? 2 : 0)
			callbacks.fullAccess = !fullAccess
			receive(label)
			expect(api.screenVoiceEvent).toHaveBeenLastCalledWith(label)
			await vi.advanceTimersByTimeAsync(5000)
			expect(callbacks.onActivity).toHaveBeenLastCalledWith(undefined)
			expect(callbacks.onPhase).toHaveBeenLastCalledWith('listening')
			expect(callbacks.onTranscript).not.toHaveBeenCalled()
			expect(callbacks.onError).not.toHaveBeenCalled()
			expect(api.voiceCancel).not.toHaveBeenCalled()
			expect(channel.send).not.toHaveBeenCalled()
			expect(vi.getTimerCount()).toBe(1) // live frame monitor
			voice.cancel()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	const textReply = {
		type: 'computer.commands',
		batch_seq: 5,
		updates: [
			{
				op: 'ready',
				command_id: 'reply',
				command: {
					type: 'computer.text',
					text: '{"kind":"reply","text":"Yes."}',
				},
			},
		],
	}
	it('leaves a late command to the host even when the next utterance is settled', async () => {
		const { api, voice, receive, speak, readTurn } = await withFeedback(true)
		speak()
		await vi.advanceTimersByTimeAsync(6500)
		speak()
		readTurn.mockReturnValue(8)
		await vi.advanceTimersByTimeAsync(500)
		for (const packet of draftPackets) receive(packet)
		voice.resetFeedback()
		receive(textReply)
		expect(api.screenVoiceHealth).toHaveBeenCalledWith('unanswered')
		expect(api.screenVoiceEvent.mock.calls).toEqual(
			[...draftPackets, textReply].map((packet) => [packet, 8]),
		)
		expect(api.voiceCancel).not.toHaveBeenCalled()
		voice.cancel()
	})
	it('preserves direct actions when the previous request was answered', async () => {
		const { api, voice, receive, speak, readTurn } = await withFeedback(true)
		speak()
		await vi.advanceTimersByTimeAsync(1200)
		voice.resetFeedback()
		await vi.advanceTimersByTimeAsync(8500)
		speak()
		readTurn.mockReturnValue(8)
		receive(textReply)
		expect(api.screenVoiceEvent).toHaveBeenCalledExactlyOnceWith(textReply, 8)
		voice.cancel()
	})
	it.each([
		{ type: 'computer.input.nack' },
		{ type: 'computer.command.cancelled' },
		{ type: 'computer.safety.started' },
		{ type: 'computer.commands', updates: [{ op: 'cancelled' }] },
		{
			type: 'computer.commands',
			updates: [...textReply.updates, { op: 'cancelled' }],
		},
		textReply,
		{
			type: 'computer.commands',
			updates: [
				{
					op: 'ready',
					command: { type: 'computer.label', text: 'reply', at: [1, 2] },
				},
			],
		},
	])('keeps a pending voice wait when the host has not settled $type %#', async (event) => {
		const { callbacks, receive, speak, api, voice } = await withFeedback()
		speak()
		vi.advanceTimersByTime(500)
		receive(event)
		expect(api.screenVoiceEvent.mock.calls).toEqual([event === textReply ? [event, 7] : [event]])
		await vi.advanceTimersByTimeAsync(5999)
		expect(callbacks.onActivity.mock.calls).toEqual([['audio'], ['waiting']])
		vi.advanceTimersByTime(1)
		expect(callbacks.onActivity).toHaveBeenLastCalledWith('unanswered')
		await vi.advanceTimersByTimeAsync(3500)
		expect(callbacks.onActivity).toHaveBeenLastCalledWith(undefined)
		expect(vi.getTimerCount()).toBe(1) // live frame monitor
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('listening')
		voice.cancel()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('starts a new wait for new microphone activity without leaving an old deadline behind', async () => {
		const { callbacks, speak, voice } = await withFeedback()
		speak()
		await vi.advanceTimersByTimeAsync(6000)
		speak()
		await vi.advanceTimersByTimeAsync(500)
		expect(callbacks.onActivity.mock.calls).toEqual([
			['audio'],
			['waiting'],
			['audio'],
			['waiting'],
		])
		await vi.advanceTimersByTimeAsync(6000)
		expect(callbacks.onActivity).toHaveBeenLastCalledWith('unanswered')
		voice.cancel()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('drops local feedback on a host result, a typed question, or cancellation', async () => {
		vi.stubGlobal('document', { hidden: false })
		const { callbacks, speak, voice, api } = await withFeedback()
		speak()
		voice.resetFeedback()
		expect(vi.getTimerCount()).toBe(1) // live frame monitor
		vi.advanceTimersByTime(700)
		speak()
		const host = deferred<ScreenInput>()
		api.screenVoiceAsk.mockReturnValueOnce(host.promise)
		const asking = voice.ask('typed')
		expect(callbacks.onActivity).toHaveBeenLastCalledWith(undefined)
		vi.advanceTimersByTime(700)
		speak()
		expect(vi.getTimerCount()).toBe(1)
		voice.cancel()
		expect(await asking).toBe(false)
		vi.advanceTimersByTime(700)
		speak()
		expect(vi.getTimerCount()).toBe(0)
		expect(callbacks.onActivity.mock.calls).toEqual([
			['audio'],
			[undefined],
			['audio'],
			[undefined],
		])
	})

	it('distinguishes a persistently muted input from a lost network connection', async () => {
		const { microphone, callbacks, api, speak } = await withFeedback()
		speak()
		microphone.muted = true
		microphone.onmute?.()
		await vi.advanceTimersByTimeAsync(3000)
		expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith(
			expect.stringContaining('microphone stayed muted'),
			false,
		)
		expect(api.voiceCancel).toHaveBeenCalledOnce()
		expect(callbacks.onActivity).toHaveBeenLastCalledWith(undefined)
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
		expect(vi.getTimerCount()).toBe(0)
	})

	it('uses the dedicated screen bridge and drops voice transcripts', async () => {
		const { channel, track, microphone } = screenBridge()
		const { voice, callbacks, api } = setup(true)
		await voice.toggle(true, 'tr', true)
		buffer()
		expect(api.screenVoiceStart).toHaveBeenCalledExactlyOnceWith('screen offer')
		expect(api.planVoiceStart).not.toHaveBeenCalled()
		channel.onmessage?.({ data: '{"type":"computer.commands","updates":[]}' })
		expect(api.screenVoiceEvent).toHaveBeenCalledExactlyOnceWith({
			type: 'computer.commands',
			updates: [],
		})
		api.onVoiceTranscript.mock.calls[0]?.[0]('private transcript', 4)
		expect(callbacks.onTranscript).not.toHaveBeenCalled()
		track.dispatchEvent(new Event('ended'))
		expect(api.voiceCancel).toHaveBeenCalledOnce()
		expect(microphone.stop).toHaveBeenCalledOnce()
	})

	it.each([false, true])(
		'attaches only the local picture to live commands in order (microphone turn %s)',
		async (fullAccess) => {
			const { getDisplayMedia, getUserMedia, channel, receive, pc } = screenBridge()
			const local = { width: 1632, height: 458 }
			const size = vi
				.spyOn(PlanVoicePeer.prototype, 'pictureSize')
				.mockReturnValueOnce(local)
				.mockReturnValue(undefined)
			vi.spyOn(turns, 'prepareMicrophoneObserver').mockReturnValue(() => () => 7)
			const { voice, callbacks, api } = setup(true)
			Object.assign(callbacks, { fullAccess })
			const command = {
				type: 'computer.commands',
				updates: [{ op: 'ready' }],
				size: { width: 1, height: 2 },
			}
			const label = { type: 'computer.label.updated', label: 'test' }
			pc.setRemoteDescription.mockImplementationOnce(async () => {
				receive(command)
			})
			await voice.toggle(true, 'auto', true)
			buffer()
			expect(size).not.toHaveBeenCalled()
			receive(label)
			receive(command)
			receive(command)
			const late = channel.onmessage
			voice.cancel()
			late?.({ data: JSON.stringify(command) })
			expect(size).toHaveBeenCalledTimes(2)
			expect(api.screenVoiceEvent.mock.calls).toEqual([
				[command],
				fullAccess ? [label, { speaking: 7 }] : [label],
				[command, fullAccess ? 7 : undefined, local],
				fullAccess ? [command, 7] : [command],
			])
			expect(getDisplayMedia).toHaveBeenCalledOnce()
			expect(getUserMedia).toHaveBeenCalledOnce()
			expect(channel.send).not.toHaveBeenCalled()
		},
	)

	it('omits picture and review turns during a typed ask and retires overlapping speech', async () => {
		vi.stubGlobal('document', { hidden: false })
		const { getDisplayMedia, getUserMedia, channel, receive } = screenBridge()
		const local = { width: 1632, height: 458 }
		const size = vi.spyOn(PlanVoicePeer.prototype, 'pictureSize').mockReturnValue(local)
		const { voice, api } = setup(true)
		let turn = 7
		vi.mocked(turns.prepareMicrophoneObserver).mockReturnValue(() => () => turn)
		await voice.toggle(true, 'auto', true)
		buffer()
		const session = { type: 'session.created', session: { id: 'peer' } }
		const command = textReply
		receive(session)
		const sent = deferred<void>()
		channel.send.mockImplementationOnce(() => sent.resolve())
		api.screenVoiceHealth.mockClear()
		const pending = voice.ask('Ekranda ne var?')
		vi.mocked(turns.prepareMicrophoneObserver).mock.calls[0][5]?.('noiseAdapted')
		receive(command)
		await sent.promise
		receive(command)
		expect(size).not.toHaveBeenCalled()
		api.onScreenVoiceAnswer.mock.calls[0]?.[0]({
			eventId: 'typed',
			answered: true,
		})
		expect(await pending).toBe(true)
		receive(command)
		expect(size).toHaveBeenCalledExactlyOnceWith(command)
		expect(api.screenVoiceHealth).not.toHaveBeenCalled()
		turn++
		receive(command)
		expect(api.screenVoiceHealth).toHaveBeenCalledExactlyOnceWith('commandReadySettled')
		expect(api.screenVoiceEvent.mock.calls).toEqual([
			[session],
			[command],
			[command],
			[command, undefined, local],
			[command, 8, local],
		])
		expect(api.screenVoiceHealth.mock.calls.flat()).not.toContain('commandAfterGap')
		expect(channel.send).toHaveBeenCalledOnce()
		expect(getDisplayMedia).toHaveBeenCalledOnce()
		expect(getUserMedia).toHaveBeenCalledOnce()
		voice.cancel()
	})

	it('never requests a display during local dictation or ordinary subscription voice', async () => {
		const { getDisplayMedia } = displayCapture()
		vi.spyOn(PlanVoicePeer.prototype, 'start').mockResolvedValue(undefined)
		const local = setup(true)
		await local.voice.toggle(false, 'tr', true)
		const plan = setup(true)
		await plan.voice.toggle(true, 'tr')
		const nonContinuous = setup()
		await nonContinuous.voice.toggle(true, 'tr', true)
		expect(getDisplayMedia).not.toHaveBeenCalled()
		expect(nonContinuous.callbacks.onPhase).toHaveBeenLastCalledWith('off')
		local.voice.cancel()
		plan.voice.cancel()
	})

	it.each(['NotAllowedError', 'AbortError'])(
		'does not start voice when macOS denies display capture (%s)',
		async (name) => {
			const { getDisplayMedia } = displayCapture()
			getDisplayMedia.mockRejectedValueOnce(new DOMException('private native detail', name))
			const peer = vi.spyOn(PlanVoicePeer.prototype, 'start')
			const { voice, callbacks, api } = setup(true)
			await voice.toggle(true, 'tr', true)
			expect(peer).not.toHaveBeenCalled()
			expect(api.planVoiceStart).not.toHaveBeenCalled()
			expect(api.voiceCancel).toHaveBeenCalledOnce()
			expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith(messages.screenAccess, false)
			expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
		},
	)

	it('offers screen access setup before requesting media when the app is blocked', async () => {
		const { getDisplayMedia } = displayCapture()
		const { voice, callbacks, api } = setup(true)
		api.screenVoicePrepare.mockRejectedValueOnce({
			message: messages.screenAccess,
		})
		await voice.toggle(true, 'auto', true)
		expect(getDisplayMedia).not.toHaveBeenCalled()
		expect(api.screenVoiceStart).not.toHaveBeenCalled()
		expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith(messages.screenAccess, false)
	})

	it('does not blame permissions for a failed display request if macOS allows recording', async () => {
		const { getDisplayMedia } = displayCapture()
		getDisplayMedia.mockRejectedValueOnce(new DOMException('private native detail', 'AbortError'))
		const { voice, callbacks, api } = setup(true)
		api.screenAccess.mockResolvedValueOnce({ appName: 'Namzu', granted: true })
		await voice.toggle(true, 'auto', true)
		expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith(messages.screenUnavailable, false)
		expect(api.screenVoiceStart).not.toHaveBeenCalled()
	})

	it.each(['accepted', 'rejected', 'ended'] as const)(
		'falls back on the same voice track when the minimum frame rate fails (%s)',
		async (fallback) => {
			const { stream, track, getDisplayMedia } = displayCapture()
			const applyConstraints = vi.fn(async (_constraints: MediaTrackConstraints) => {})
			applyConstraints.mockImplementationOnce(async () => {
				if (fallback === 'ended') track.readyState = 'ended'
				throw new DOMException('Frame rate unavailable', 'OverconstrainedError')
			})
			if (fallback === 'rejected') applyConstraints.mockRejectedValueOnce(new Error('Unsupported'))
			Object.assign(track, {
				getSettings: () => ({ width: 5440, height: 1532 }),
				applyConstraints,
			})
			await constrainScreenCapture(stream, 'voice')
			const bounds = {
				width: { ideal: 2720, max: 2720 },
				height: { ideal: 766, max: 766 },
			}
			expect(applyConstraints).toHaveBeenNthCalledWith(1, {
				...bounds,
				frameRate: { min: 2, ideal: 60, max: 60 },
			})
			expect(applyConstraints).toHaveBeenCalledTimes(fallback === 'ended' ? 1 : 2)
			if (fallback !== 'ended')
				expect(applyConstraints).toHaveBeenNthCalledWith(2, {
					...bounds,
					frameRate: { ideal: 60, max: 60 },
				})
			expect(getDisplayMedia).not.toHaveBeenCalled()
		},
	)

	it('stops the display immediately if cancelled while sizing a Retina source', async () => {
		const { track } = displayCapture()
		const sizing = deferred<void>()
		const applying = deferred<void>()
		const applyConstraints = vi.fn((_: MediaTrackConstraints) => {
			applying.resolve()
			return sizing.promise
		})
		Object.assign(track, {
			getSettings: () => ({ width: 5440, height: 1532 }),
			applyConstraints,
		})
		const peer = vi.spyOn(PlanVoicePeer.prototype, 'start')
		const { voice, disconnect } = setup(true)
		const starting = voice.toggle(true, 'auto', true)
		await applying.promise
		expect(applyConstraints).toHaveBeenCalledExactlyOnceWith({
			width: { ideal: 2720, max: 2720 },
			height: { ideal: 766, max: 766 },
			frameRate: { min: 2, ideal: 60, max: 60 },
		})
		disconnect()
		expect(track.stop).toHaveBeenCalledOnce()
		sizing.resolve()
		await starting
		expect(peer).not.toHaveBeenCalled()
		expect(track.stop).toHaveBeenCalledOnce()
	})

	it('stops a display capture that arrives after cancellation', async () => {
		const { track, stream, getDisplayMedia } = displayCapture()
		const selected = deferred<MediaStream>()
		getDisplayMedia.mockReturnValueOnce(selected.promise)
		const peer = vi.spyOn(PlanVoicePeer.prototype, 'start')
		const { voice, callbacks, disconnect } = setup(true)
		const starting = voice.toggle(true, 'tr', true)
		await Promise.resolve()
		expect(getDisplayMedia).toHaveBeenCalledOnce()
		disconnect()
		selected.resolve(stream)
		await starting
		expect(track.stop).toHaveBeenCalledOnce()
		expect(peer).not.toHaveBeenCalled()
		expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting', 'off'])
		expect(callbacks.onError).not.toHaveBeenCalled()
	})

	it('revokes access on cancellation during the grant without requesting a display', async () => {
		const { getDisplayMedia } = displayCapture()
		const prepared = deferred<void>()
		const { voice, api, callbacks } = setup(true)
		api.screenVoicePrepare.mockReturnValueOnce(prepared.promise)
		const starting = voice.toggle(true, 'tr', true)
		voice.disableScreenShare()
		prepared.resolve()
		await starting
		expect(api.voiceCancel).toHaveBeenCalledOnce()
		expect(getDisplayMedia).not.toHaveBeenCalled()
		expect(api.screenVoiceStart).not.toHaveBeenCalled()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('off')
	})

	it('leaves listening when the screen stops and reports the reason once', async () => {
		const { track } = displayCapture()
		vi.spyOn(PlanVoicePeer.prototype, 'start').mockResolvedValue(undefined)
		const { voice, callbacks, api } = setup(true)
		await voice.toggle(true, 'tr', true)
		buffer()
		track.dispatchEvent(new Event('ended'))
		track.dispatchEvent(new Event('ended'))
		api.onVoiceTranscript.mock.calls[0]?.[0]('late')
		expect(track.stop).toHaveBeenCalledOnce()
		expect(callbacks.onPhase.mock.calls.flat()).toEqual(['starting', 'listening', 'off'])
		expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith(
			'Screen sharing ended. Start voice input again.',
			false,
		)
		expect(callbacks.onTranscript).not.toHaveBeenCalled()
	})
})

describe('screen capture dimensions', () => {
	it('bounds landscape, ultrawide and portrait sources without changing their aspect ratio', () => {
		for (const [width, height] of [
			[5120, 2880],
			[5120, 1440],
			[1440, 2560],
			[800, 600],
		]) {
			const size = screenCaptureSize(width, height)
			if (!size) throw new Error('Expected valid capture dimensions')
			expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(2720)
			expect(size.width * size.height).toBeLessThanOrEqual(2_500_000)
			expect(size.width / size.height).toBeCloseTo(width / height, 2)
		}
		expect(screenCaptureSize(0, 100)).toBeUndefined()
	})
})

it('uses the selected ultra-wide display when Chromium echoes the pre-frame square ideals', async () => {
	vi.stubGlobal('window', {
		screen: { width: 5120, height: 1440 },
		devicePixelRatio: 1,
	})
	try {
		const applyConstraints = vi.fn(async () => {})
		const video = {
			applyConstraints,
			getSettings: () => ({ width: 2720, height: 2720 }),
		}
		await constrainScreenCapture({
			getVideoTracks: () => [video],
		} as unknown as MediaStream)
		expect(applyConstraints).toHaveBeenCalledWith(
			expect.objectContaining({
				width: { ideal: 2720, max: 2720 },
				height: { ideal: 765, max: 765 },
				frameRate: { ideal: 3, max: 5 },
			}),
		)
	} finally {
		vi.unstubAllGlobals()
	}
})
