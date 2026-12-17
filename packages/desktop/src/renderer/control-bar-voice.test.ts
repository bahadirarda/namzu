import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ScreenInspection } from '../shared/control-bar-voice.js'
import {
	type ControlBarVoiceApi,
	BAR_VOICE_MESSAGES as messages,
} from '../shared/control-bar-voice.js'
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
		screenVoiceStart: vi.fn(async (_offer: string) => 'screen answer'),
		screenVoiceEvent: vi.fn(),
		onScreenInspect: vi.fn((_listener: (request: ScreenInspection) => void) => vi.fn()),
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
		onScreenShare: vi.fn(),
		onError: vi.fn(),
		onPhase: vi.fn(),
	}
	const voice = new ControlBarVoiceController(api, callbacks, () => environment)
	const disconnect = voice.connect()
	const chunk = () => worklet.port.onmessage?.({ data: new Float32Array(2_000) })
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

function displayCapture() {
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
})

describe('automatic display sharing', () => {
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
		const notify = api.onScreenInspect.mock.calls[0]?.[0]
		const request = { sessionId: 'peer', commandId: 'inspect-1', captureNtp: 21 }
		notify?.(request)
		voice.cancel()
		notify?.({ ...request, commandId: 'late' })
		expect(inspect.mock.calls).toEqual([[request]])
		expect(api.onScreenInspect.mock.results[0]?.value).toHaveBeenCalledOnce()
	})
	it('requests a low-rate, audio-free display after arming access and waits before starting voice', async () => {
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
				frameRate: { ideal: 3, max: 5 },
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
		expect(callbacks.onPhase).toHaveBeenLastCalledWith('listening')
		voice.cancel()
		expect(track.stop).toHaveBeenCalledOnce()
	})

	it('uses the dedicated screen bridge and drops voice transcripts', async () => {
		const { getDisplayMedia, track } = displayCapture()
		const microphone = { readyState: 'live', enabled: true, onended: null, stop: vi.fn() }
		vi.stubGlobal('navigator', {
			mediaDevices: {
				getDisplayMedia,
				getUserMedia: async () => ({
					getAudioTracks: () => [microphone],
					getTracks: () => [microphone],
				}),
			},
		})
		const channel = {
			readyState: 'open',
			onmessage: null as ((event: { data: unknown }) => void) | null,
			close: vi.fn(),
		}
		const pc = {
			createDataChannel: vi.fn(() => channel),
			addTransceiver: vi.fn(() => ({
				currentDirection: 'sendrecv',
				sender: {
					replaceTrack: vi.fn(async () => {}),
					getStats: async () =>
						new Map([
							[
								'out',
								{
									type: 'outbound-rtp',
									kind: 'video',
									framesSent: 1,
									frameWidth: 1632,
									frameHeight: 458,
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
		const { voice, callbacks, api } = setup(true)
		await voice.toggle(true, 'tr', true)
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

	it('stops the display immediately if cancelled while sizing a Retina source', async () => {
		const { track } = displayCapture()
		const sizing = deferred<void>()
		const applying = deferred<void>()
		const applyConstraints = vi.fn((_: MediaTrackConstraints) => {
			applying.resolve()
			return sizing.promise
		})
		Object.assign(track, { getSettings: () => ({ width: 5440, height: 1532 }), applyConstraints })
		const peer = vi.spyOn(PlanVoicePeer.prototype, 'start')
		const { voice, disconnect } = setup(true)
		const starting = voice.toggle(true, 'auto', true)
		await applying.promise
		expect(applyConstraints).toHaveBeenCalledExactlyOnceWith({
			width: { ideal: 2720, max: 2720 },
			height: { ideal: 766, max: 766 },
			frameRate: { ideal: 3, max: 5 },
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
	vi.stubGlobal('window', { screen: { width: 5120, height: 1440 }, devicePixelRatio: 1 })
	try {
		const applyConstraints = vi.fn(async () => {})
		const video = { applyConstraints, getSettings: () => ({ width: 2720, height: 2720 }) }
		await constrainScreenCapture({ getVideoTracks: () => [video] } as unknown as MediaStream)
		expect(applyConstraints).toHaveBeenCalledWith(
			expect.objectContaining({
				width: { ideal: 2720, max: 2720 },
				height: { ideal: 765, max: 765 },
			}),
		)
	} finally {
		vi.unstubAllGlobals()
	}
})
