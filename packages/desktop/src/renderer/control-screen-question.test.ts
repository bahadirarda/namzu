import { afterEach, expect, it, vi } from 'vitest'
import type { ScreenInspection } from '../shared/control-bar-voice.js'
import {
	type ControlBarVoiceApi,
	BAR_VOICE_MESSAGES as messages,
} from '../shared/control-bar-voice.js'
import { SCREEN_CAPTURE } from './control-bar-voice.js'
import { ScreenQuestionController } from './control-screen-question.js'
import { PlanVoicePeer } from './plan-voice-peer.js'

function setup() {
	vi.useFakeTimers()
	const visible = { hidden: false }
	vi.stubGlobal('document', visible)
	const video = {
		kind: 'video',
		readyState: 'live',
		enabled: true,
		getSettings: () => ({ width: 5440, height: 1532 }),
		applyConstraints: vi.fn(async () => {}),
		stop: vi.fn(),
	}
	const stream = { getTracks: () => [video], getVideoTracks: () => [video] }
	const devices = { getDisplayMedia: vi.fn(async () => stream), getUserMedia: vi.fn() }
	vi.stubGlobal('navigator', { mediaDevices: devices })
	const channel = {
		readyState: 'open',
		onmessage: null as ((event: { data: string }) => void) | null,
		onclose: null as (() => void) | null,
		close: vi.fn(),
	}
	const replaceTrack = vi.fn(async () => {})
	vi.stubGlobal('RTCPeerConnection', function FakePeer() {
		return {
			addTransceiver: () => ({ currentDirection: 'sendrecv', sender: { replaceTrack } }),
			createDataChannel: () => channel,
			createOffer: async () => ({ sdp: 'offer' }),
			localDescription: { sdp: 'offer' },
			setLocalDescription: vi.fn(),
			setRemoteDescription: vi.fn(),
			close: vi.fn(),
		}
	})
	const unsubscribe = vi.fn()
	const api = {
		screenVoicePrepare: vi.fn(async () => {}),
		screenQuestionStart: vi.fn(async () => 'answer'),
		screenQuestionEvent: vi.fn(),
		onScreenInspect: vi.fn((_listener: (request: ScreenInspection) => void) => vi.fn()),
		onScreenQuestionEnded: vi.fn((_cb: (success: boolean) => void) => unsubscribe),
		screenVoiceStart: vi.fn(),
		screenVoiceEvent: vi.fn(),
		voiceAudio: vi.fn(),
		voiceStart: vi.fn(),
		voiceCancel: vi.fn(async () => {}),
		voiceStop: vi.fn(),
		onVoiceFailed: vi.fn(),
	} satisfies ControlBarVoiceApi
	const callbacks = { enabled: true, onPhase: vi.fn(), onAnswer: vi.fn(), onError: vi.fn() }
	const controller = new ScreenQuestionController(api, callbacks)
	return {
		controller,
		callbacks,
		api,
		visible,
		devices,
		stream,
		video,
		replaceTrack,
		channel,
		unsubscribe,
	}
}

afterEach(() => {
	vi.restoreAllMocks()
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

it('forwards inspection only to the active screen question and drops late approvals', async () => {
	const { controller, api, devices } = setup()
	const inspect = vi.spyOn(PlanVoicePeer.prototype, 'inspect')
	await controller.ask('question')
	const notify = api.onScreenInspect.mock.calls[0]?.[0]
	const request = { sessionId: 'peer', commandId: 'inspect-1', captureNtp: 31 }
	notify?.(request)
	api.onScreenQuestionEnded.mock.calls[0]?.[0](true)
	notify?.({ ...request, commandId: 'late' })
	expect(inspect.mock.calls).toEqual([[request]])
	expect(api.onScreenInspect.mock.results[0]?.value).toHaveBeenCalledOnce()
	expect(devices.getDisplayMedia).toHaveBeenCalledOnce()
	expect(devices.getUserMedia).not.toHaveBeenCalled()
})

it('uses a single constrained display and the question bridge only, until the host replies', async () => {
	const { controller, api, devices, callbacks, video, replaceTrack, channel, unsubscribe } = setup()
	const starting = controller.ask('  What is on screen?  ')
	expect(api.screenVoicePrepare).toHaveBeenCalledOnce()
	expect(devices.getDisplayMedia).not.toHaveBeenCalled()
	expect(callbacks.onPhase).toHaveBeenLastCalledWith('starting')
	await starting
	await controller.ask('second click')
	expect(devices.getDisplayMedia).toHaveBeenCalledExactlyOnceWith(SCREEN_CAPTURE)
	expect(video.applyConstraints).toHaveBeenCalledWith({
		width: { ideal: 2720, max: 2720 },
		height: { ideal: 766, max: 766 },
		frameRate: { ideal: 3, max: 5 },
	})
	expect(api.screenQuestionStart).toHaveBeenCalledExactlyOnceWith('offer', 'What is on screen?')
	expect(devices.getUserMedia).not.toHaveBeenCalled()
	expect(replaceTrack).toHaveBeenCalledExactlyOnceWith(video)
	expect(api.screenVoiceStart).not.toHaveBeenCalled()
	expect(callbacks.onPhase).toHaveBeenLastCalledWith('sharing')
	channel.onmessage?.({ data: '{"type":"session.created"}' })
	expect(api.screenQuestionEvent).toHaveBeenCalledExactlyOnceWith({ type: 'session.created' })
	expect(api.screenVoiceEvent).not.toHaveBeenCalled()
	api.onScreenQuestionEnded.mock.calls[0]?.[0](true)
	controller.cancel()
	vi.runAllTimers()
	expect(video.stop).toHaveBeenCalledOnce()
	expect(channel.close).toHaveBeenCalledOnce()
	expect(unsubscribe).toHaveBeenCalledOnce()
	expect(callbacks.onPhase).toHaveBeenLastCalledWith(undefined)
	expect(callbacks.onAnswer).toHaveBeenCalledExactlyOnceWith('What is on screen?')
	expect(callbacks.onError).not.toHaveBeenCalled()
	expect(api.voiceCancel).not.toHaveBeenCalled()
})

it('preserves the draft when the host ends without a reply, without cancelling twice', async () => {
	const { controller, callbacks, api, video } = setup()
	await controller.ask('question')
	api.onScreenQuestionEnded.mock.calls[0]?.[0](false)
	expect(video.stop).toHaveBeenCalledOnce()
	expect(callbacks.onError).toHaveBeenCalledOnce()
	expect(callbacks.onAnswer).not.toHaveBeenCalled()
	expect(api.voiceCancel).not.toHaveBeenCalled()
})

it.each([true, false])(
	'cleans up failed signaling when the host has already settled (%s)',
	async (settled) => {
		const { controller, callbacks, api, video, replaceTrack } = setup()
		api.screenQuestionStart.mockImplementationOnce(async () => {
			if (settled) api.onScreenQuestionEnded.mock.calls[0]?.[0](false)
			throw new Error('private signaling failure')
		})
		await controller.ask('question')
		expect(video.stop).toHaveBeenCalledOnce()
		expect(replaceTrack).not.toHaveBeenCalled()
		expect(callbacks.onError).toHaveBeenCalledOnce()
		expect(callbacks.onAnswer).not.toHaveBeenCalled()
		expect(api.voiceCancel).toHaveBeenCalledTimes(settled ? 0 : 1)
	},
)

it('releases a selected track immediately when cancelled while resizing', async () => {
	const { controller, video, api } = setup()
	let release!: () => void
	const started = new Promise<void>((ready) => {
		video.applyConstraints.mockImplementationOnce(
			() =>
				new Promise<void>((done) => {
					release = done
					ready()
				}),
		)
	})
	const pending = controller.ask('question')
	await started
	controller.cancel()
	expect(video.stop).toHaveBeenCalledOnce()
	release()
	await pending
	expect(video.stop).toHaveBeenCalledOnce()
	expect(api.screenQuestionStart).not.toHaveBeenCalled()
	expect(api.voiceCancel).toHaveBeenCalledOnce()
})

it.each(['cancel', 'timeout', 'peer loss', 'hidden', 'revoked'])(
	'stops the display once on %s and ignores late replies',
	async (reason) => {
		const { controller, callbacks, api, video, channel, visible } = setup()
		await controller.ask('question')
		if (reason === 'cancel') controller.cancel()
		else if (reason === 'timeout') vi.advanceTimersByTime(30_000)
		else if (reason === 'peer loss') channel.onclose?.()
		else {
			visible.hidden = reason === 'hidden'
			callbacks.enabled = reason !== 'revoked'
			channel.onmessage?.({ data: '{"type":"session.created"}' })
		}
		api.onScreenQuestionEnded.mock.calls[0]?.[0](true)
		controller.cancel()
		expect(api.screenQuestionEvent).not.toHaveBeenCalled()
		expect(video.stop).toHaveBeenCalledOnce()
		expect(api.voiceCancel).toHaveBeenCalledOnce()
		expect(callbacks.onPhase).toHaveBeenLastCalledWith(undefined)
		expect(callbacks.onAnswer).not.toHaveBeenCalled()
	},
)

it('stops a late display grant after the hard deadline without signaling', async () => {
	const { controller, devices, video, stream, api } = setup()
	let resolve!: (value: typeof stream) => void
	devices.getDisplayMedia.mockReturnValueOnce(
		new Promise((done) => {
			resolve = done
		}),
	)
	const pending = controller.ask('question')
	await Promise.resolve()
	vi.advanceTimersByTime(30_000)
	resolve(stream)
	await pending
	expect(video.stop).toHaveBeenCalledOnce()
	expect(api.screenQuestionStart).not.toHaveBeenCalled()
	expect(api.voiceCancel).toHaveBeenCalledOnce()
})

it('never prepares a display without an eligible, visible question', async () => {
	const { controller, callbacks, visible, api } = setup()
	await controller.ask(' ')
	await controller.ask('x'.repeat(4001))
	visible.hidden = true
	await controller.ask('question')
	visible.hidden = false
	callbacks.enabled = false
	await controller.ask('question')
	expect(api.screenVoicePrepare).not.toHaveBeenCalled()
	expect(api.voiceCancel).not.toHaveBeenCalled()
})

it('reports permission setup on denial, never opens the microphone or exposes host details', async () => {
	const { controller, callbacks, api, devices } = setup()
	api.screenVoicePrepare.mockRejectedValueOnce(new Error(`private: ${messages.screenAccess}`))
	await controller.ask('question')
	expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith(messages.screenAccess)
	expect(api.voiceCancel).toHaveBeenCalledOnce()
	expect(devices.getDisplayMedia).not.toHaveBeenCalled()
	expect(devices.getUserMedia).not.toHaveBeenCalled()
})
