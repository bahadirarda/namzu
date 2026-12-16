import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlanVoicePeer } from './plan-voice-peer.js'
import { CAPTURE_CONSTRAINTS } from './voice-capture.js'

function deferred<T>() {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((done) => {
		resolve = done
	})
	return { promise, resolve }
}

/** No network, audio devices or live WebRTC stack. */
function setup() {
	const channel = {
		readyState: 'connecting',
		binaryType: 'blob',
		onmessage: null as ((e: { data: unknown }) => void) | null,
		onopen: null as (() => void) | null,
		onclose: null as (() => void) | null,
		onerror: null as (() => void) | null,
		send: vi.fn(),
		close: vi.fn(),
	}
	const track = { readyState: 'live', stop: vi.fn(), onended: null as (() => void) | null }
	const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
	const mic = vi.fn(async () => stream)
	const sender = { replaceTrack: vi.fn(async (_track: unknown) => {}) }
	const remote = deferred<void>()
	const pc = {
		connectionState: 'new',
		iceConnectionState: 'connected',
		oniceconnectionstatechange: null as (() => void) | null,
		getStats: vi.fn(async (): Promise<Map<string, Record<string, unknown>>> => new Map()),
		onconnectionstatechange: null as (() => void) | null,
		addTransceiver: vi.fn(() => ({ sender, currentDirection: 'sendrecv' })),
		createDataChannel: vi.fn(() => channel),
		createOffer: vi.fn(async () => ({ type: 'offer', sdp: 'raw' })),
		setLocalDescription: vi.fn(async () => {}),
		localDescription: { type: 'offer', sdp: 'installed-offer' },
		setRemoteDescription: vi.fn(async () => {
			remote.resolve()
			channel.readyState = 'open'
			channel.onopen?.()
		}),
		close: vi.fn(),
	}
	const created = vi.fn()
	vi.stubGlobal('RTCPeerConnection', function FakeConnection(config: unknown) {
		created(config)
		return pc
	})
	vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: mic } })
	const options = {
		signal: vi.fn(async (_sdp: string) => 'answer'),
		event: vi.fn(),
		failed: vi.fn(),
	}
	const peer = new PlanVoicePeer(options)
	return { peer, pc, channel, stream, track, mic, sender, created, options, remote }
}

afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

describe('plan voice WebRTC', () => {
	it('opens only on request and waits for a remote answer and a usable channel before microphone access', async () => {
		const { peer, pc, channel, track, mic, sender, created, options, remote } = setup()
		expect(created).not.toHaveBeenCalled()
		expect(mic).not.toHaveBeenCalled()
		const accepted = deferred<void>()
		pc.setRemoteDescription.mockImplementationOnce(async () => {
			remote.resolve()
			await accepted.promise
		})
		const start = peer.start()
		await remote.promise
		expect(created).toHaveBeenCalledExactlyOnceWith({ iceServers: [] })
		expect(pc.addTransceiver).toHaveBeenCalledExactlyOnceWith('audio', { direction: 'sendrecv' })
		expect(pc.createDataChannel).toHaveBeenCalledExactlyOnceWith('oai-events')
		expect(options.signal).toHaveBeenCalledExactlyOnceWith('installed-offer')
		expect(pc.setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: 'answer' })
		expect(mic).not.toHaveBeenCalled()
		accepted.resolve()
		await accepted.promise
		expect(mic).not.toHaveBeenCalled()
		channel.readyState = 'open'
		channel.onopen?.()
		await start
		expect(mic).toHaveBeenCalledExactlyOnceWith(CAPTURE_CONSTRAINTS)
		expect(sender.replaceTrack).toHaveBeenCalledExactlyOnceWith(track)
		const message = channel.onmessage
		message?.({ data: '{"type":"ready"}' })
		message?.({ data: new TextEncoder().encode('{"text":"Türkçe"}').buffer })
		expect(options.event.mock.calls).toEqual([[{ type: 'ready' }], [{ text: 'Türkçe' }]])
		expect(channel.send).not.toHaveBeenCalled()
		peer.close()
		peer.close()
		message?.({ data: '{"type":"late"}' })
		expect(options.event).toHaveBeenCalledTimes(2)
		expect(track.stop).toHaveBeenCalledOnce()
		expect(channel.close).toHaveBeenCalledOnce()
		expect(pc.close).toHaveBeenCalledOnce()
		expect(options.failed).not.toHaveBeenCalled()
	})

	it('stops pending signaling immediately and ignores a late answer', async () => {
		const { peer, pc, mic, options } = setup()
		const called = deferred<void>()
		const reply = deferred<string>()
		options.signal.mockImplementationOnce(async () => {
			called.resolve()
			return reply.promise
		})
		const start = peer.start()
		await called.promise
		peer.close()
		await expect(start).rejects.toMatchObject({ name: 'AbortError' })
		reply.resolve('late')
		await reply.promise
		expect(pc.setRemoteDescription).not.toHaveBeenCalled()
		expect(mic).not.toHaveBeenCalled()
		expect(options.failed).not.toHaveBeenCalled()
	})

	it('releases tracks delivered after the user closed a pending system permission sheet', async () => {
		const { peer, track, mic, stream, sender } = setup()
		const request = deferred<void>()
		const allowed = deferred<typeof stream>()
		mic.mockImplementationOnce(() => {
			request.resolve()
			return allowed.promise
		})
		const start = peer.start()
		await request.promise
		peer.close()
		await expect(start).rejects.toMatchObject({ name: 'AbortError' })
		allowed.resolve(stream)
		await allowed.promise
		expect(track.stop).toHaveBeenCalledOnce()
		expect(sender.replaceTrack).not.toHaveBeenCalled()
	})

	it('times out a stalled data channel and never opens the microphone', async () => {
		vi.useFakeTimers()
		const { peer, pc, channel, mic } = setup()
		pc.setRemoteDescription.mockResolvedValueOnce(undefined)
		const stopped = expect(peer.start()).rejects.toThrow(/too long/)
		await vi.advanceTimersByTimeAsync(30_000)
		await stopped
		channel.onopen?.()
		expect(pc.close).toHaveBeenCalledOnce()
		expect(mic).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('does not expose SDP details from a failed offer or start a microphone', async () => {
		const { peer, pc, mic, options } = setup()
		pc.setLocalDescription.mockRejectedValueOnce(new Error('private SDP detail'))
		await expect(peer.start()).rejects.toThrow('Could not prepare the voice connection.')
		expect(pc.close).toHaveBeenCalledOnce()
		expect(mic).not.toHaveBeenCalled()
		expect(options.signal).not.toHaveBeenCalled()
	})

	it('preserves setup guidance from the host when signaling fails', async () => {
		const { peer, options, mic, pc } = setup()
		options.signal.mockRejectedValueOnce(new Error('Sign in before starting voice input.'))
		await expect(peer.start()).rejects.toThrow('Sign in before starting voice input.')
		expect(mic).not.toHaveBeenCalled()
		expect(pc.close).toHaveBeenCalledOnce()
	})

	it('releases the peer on a rejected SDP without exposing its contents', async () => {
		const { peer, pc, mic, options } = setup()
		pc.setRemoteDescription.mockRejectedValueOnce(new Error('sensitive SDP line'))
		await expect(peer.start()).rejects.toThrow(/invalid answer/)
		expect(pc.close).toHaveBeenCalledOnce()
		expect(mic).not.toHaveBeenCalled()
		expect(options.failed).not.toHaveBeenCalled()
	})

	it('cleans up after microphone denial and receiver setup failures', async () => {
		const denied = setup()
		denied.mic.mockRejectedValueOnce(new DOMException('private detail', 'NotAllowedError'))
		await expect(denied.peer.start()).rejects.toThrow(/system settings/)
		expect(denied.pc.close).toHaveBeenCalledOnce()
		const failed = setup()
		failed.sender.replaceTrack.mockRejectedValueOnce(new Error('private detail'))
		await expect(failed.peer.start()).rejects.toThrow(/microphone/)
		expect(failed.track.stop).toHaveBeenCalledOnce()
		expect(failed.channel.close).toHaveBeenCalledOnce()
	})

	it.each(['ended', 'closed', 'disconnected', 'invalid', 'oversized', 'binary'])(
		'ends the stream once on %s',
		async (reason) => {
			const { peer, pc, track, channel, options } = setup()
			await peer.start()
			const lost = channel.onerror
			if (reason === 'ended') track.onended?.()
			if (reason === 'closed') channel.onclose?.()
			if (reason === 'disconnected') {
				pc.connectionState = 'disconnected'
				pc.onconnectionstatechange?.()
			}
			if (reason === 'invalid') channel.onmessage?.({ data: '{' })
			if (reason === 'oversized') channel.onmessage?.({ data: JSON.stringify('ğ'.repeat(550_000)) })
			if (reason === 'binary') channel.onmessage?.({ data: new Uint8Array([0xff]).buffer })
			expect(track.stop).toHaveBeenCalledOnce()
			lost?.()
			expect(options.failed).toHaveBeenCalledOnce()
			expect(options.event).not.toHaveBeenCalled()
			expect(pc.close).toHaveBeenCalledOnce()
		},
	)
})

describe('listening after a voice connection opens', () => {
	it('starts one watchdog for V3 input transcript events and ignores late events after a final', async () => {
		vi.useFakeTimers()
		const { peer, channel, options } = setup()
		await peer.start()
		const added = () =>
			channel.onmessage?.({ data: JSON.stringify({ type: 'input_transcript.added' }) })
		added()
		await vi.advanceTimersByTimeAsync(14_000)
		added()
		await vi.advanceTimersByTimeAsync(1_000)
		expect(options.failed).toHaveBeenCalledExactlyOnceWith('no-transcript')
	})

	it('settles a V3 watchdog on a final and ignores a late V3 event', async () => {
		vi.useFakeTimers()
		const { peer, channel, options } = setup()
		await peer.start()
		const added = () =>
			channel.onmessage?.({ data: JSON.stringify({ type: 'input_transcript.added' }) })
		added()
		peer.transcriptProgress(true)
		await vi.advanceTimersByTimeAsync(250)
		added()
		await vi.advanceTimersByTimeAsync(15_000)
		expect(options.failed).not.toHaveBeenCalled()
		peer.close()
	})
	it('keeps a healthy connection open despite sustained background audio without recognized speech', async () => {
		vi.useFakeTimers()
		const { pc, peer, track, channel, options } = setup()
		pc.getStats.mockResolvedValue(
			new Map([['local', { type: 'media-source', kind: 'audio', audioLevel: 0.2 }]]),
		)
		await peer.start()
		await vi.advanceTimersByTimeAsync(60_000)
		expect(options.failed).not.toHaveBeenCalled()
		expect(track.stop).not.toHaveBeenCalled()
		expect(channel.send).not.toHaveBeenCalled()
		pc.connectionState = 'failed'
		pc.onconnectionstatechange?.()
		expect(options.failed).toHaveBeenCalledOnce()
		expect(track.stop).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('extends the deadline on host progress and ignores late speech-start after a final', async () => {
		vi.useFakeTimers()
		const { peer, channel, options } = setup()
		await peer.start()
		const startSpeech = () =>
			channel.onmessage?.({ data: JSON.stringify({ type: 'input_audio_buffer.speech_started' }) })
		startSpeech()
		await vi.advanceTimersByTimeAsync(14_000)
		peer.transcriptProgress(false)
		await vi.advanceTimersByTimeAsync(14_000)
		peer.transcriptProgress(true)
		await vi.advanceTimersByTimeAsync(250)
		startSpeech()
		await vi.advanceTimersByTimeAsync(30_000)
		expect(options.failed).not.toHaveBeenCalled()
		startSpeech()
		await vi.advanceTimersByTimeAsync(15_000)
		expect(options.failed).toHaveBeenCalledExactlyOnceWith('no-transcript')
		expect(vi.getTimerCount()).toBe(0)
	})

	it('also stops if previews stall with no final, even when WebRTC keeps emitting events', async () => {
		vi.useFakeTimers()
		const { peer, options, channel } = setup()
		await peer.start()
		peer.transcriptProgress(false)
		await vi.advanceTimersByTimeAsync(14_000)
		channel.onmessage?.({ data: JSON.stringify({ type: 'input_audio_buffer.speech_started' }) })
		await vi.advanceTimersByTimeAsync(1000)
		expect(options.failed).toHaveBeenCalledExactlyOnceWith('no-transcript')
	})

	it('clears a pending speech deadline when the host reports an empty final', async () => {
		vi.useFakeTimers()
		const { peer, options, channel } = setup()
		await peer.start()
		channel.onmessage?.({ data: JSON.stringify({ type: 'input_audio_buffer.speech_started' }) })
		await vi.advanceTimersByTimeAsync(12_000)
		peer.transcriptProgress(true)
		await vi.advanceTimersByTimeAsync(30_000)
		expect(options.failed).not.toHaveBeenCalled()
		peer.close()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each(['error', 'conversation.item.input_audio_transcription.failed'])(
		'closes without forwarding private details on %s',
		async (type) => {
			const { peer, track, channel, options } = setup()
			await peer.start()
			channel.onmessage?.({ data: JSON.stringify({ type, error: 'private failure detail' }) })
			expect(options.failed).toHaveBeenCalledOnce()
			expect(options.event).not.toHaveBeenCalled()
			expect(track.stop).toHaveBeenCalledOnce()
		},
	)

	it('stops on ICE failure even if the data channel still looks open', async () => {
		const { peer, track, pc, options } = setup()
		await peer.start()
		pc.iceConnectionState = 'failed'
		pc.oniceconnectionstatechange?.()
		expect(options.failed).toHaveBeenCalledOnce()
		expect(track.stop).toHaveBeenCalledOnce()
	})

	it('rejects an answer that cannot carry the microphone before requesting access', async () => {
		const { peer, pc, sender, mic } = setup()
		pc.addTransceiver.mockReturnValue({ sender, currentDirection: 'recvonly' })
		await expect(peer.start()).rejects.toThrow(/audio input/)
		expect(mic).not.toHaveBeenCalled()
	})
})
