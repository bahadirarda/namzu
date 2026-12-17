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
const screenTrack = () => ({
	kind: 'video',
	contentHint: '',
	readyState: 'live',
	enabled: true,
	muted: false,
	onmute: null as (() => void) | null,
	stop: vi.fn(),
	onended: null as (() => void) | null,
})

function screenWith(...tracks: ReturnType<typeof screenTrack>[]): MediaStream {
	return { getTracks: () => tracks } as unknown as MediaStream
}

function picture(overrides: Record<string, unknown> = {}) {
	return new Map<string, Record<string, unknown>>([
		[
			'out',
			{
				type: 'outbound-rtp',
				kind: 'video',
				framesSent: 1,
				frameWidth: 1632,
				frameHeight: 458,
				...overrides,
			},
		],
	])
}

function setup(screen?: MediaStream, screenOnly = false) {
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
	const track = {
		readyState: 'live',
		enabled: true,
		muted: false,
		onmute: null as (() => void) | null,
		stop: vi.fn(),
		onended: null as (() => void) | null,
	}
	const stream = { getAudioTracks: () => [track], getTracks: () => [track] }
	const mic = vi.fn(async () => stream)
	const sender = { replaceTrack: vi.fn(async (_track: unknown) => {}) }
	const video = {
		sender: {
			replaceTrack: vi.fn(async (_track: unknown) => {}),
			getStats: vi.fn(async () => picture()),
			getParameters: vi.fn(() => ({ transactionId: 'existing' })),
			setParameters: vi.fn(async (_parameters: unknown) => {}),
		},
		currentDirection: 'sendonly' as RTCRtpTransceiverDirection | null,
	}
	const remote = deferred<void>()
	const pc = {
		connectionState: 'new',
		iceConnectionState: 'connected',
		oniceconnectionstatechange: null as (() => void) | null,
		getStats: vi.fn(async (): Promise<Map<string, Record<string, unknown>>> => new Map()),
		onconnectionstatechange: null as (() => void) | null,
		addTransceiver: vi.fn((kind: string) =>
			kind === 'video' ? video : { sender, currentDirection: 'sendrecv' },
		),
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
		screenOnly,
		signal: vi.fn(async (_sdp: string) => 'answer'),
		event: vi.fn(),
		microphone: vi.fn(),
		failed: vi.fn(),
		...(screen ? { screen } : {}),
	}
	const peer = new PlanVoicePeer(options)
	return { peer, pc, channel, stream, track, mic, sender, video, created, options, remote }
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

describe('typed screen requests', () => {
	it('keeps the negotiated audio section empty and attaches video only once the channel opens', async () => {
		const selected = screenTrack()
		const { peer, pc, mic, sender, video, channel, options, remote } = setup(
			screenWith(selected),
			true,
		)
		pc.setRemoteDescription.mockImplementationOnce(async () => {
			remote.resolve()
		})
		const start = peer.start()
		await remote.promise
		expect(pc.addTransceiver.mock.calls).toEqual([
			['audio', { direction: 'sendrecv' }],
			['video', { direction: 'sendrecv' }],
		])
		expect(channel.readyState).toBe('connecting')
		expect(video.sender.replaceTrack).not.toHaveBeenCalled()
		channel.readyState = 'open'
		channel.onopen?.()
		await start
		expect(video.sender.replaceTrack).toHaveBeenCalledExactlyOnceWith(selected)
		expect(video.sender.getStats).not.toHaveBeenCalled()
		expect(selected.enabled).toBe(true)
		channel.onmessage?.({ data: '{"type":"session.created"}' })
		expect(options.event).toHaveBeenCalledExactlyOnceWith({ type: 'session.created' })
		peer.close()
		peer.close()
		expect(selected.stop).toHaveBeenCalledOnce()
		expect(sender.replaceTrack).not.toHaveBeenCalled()
		expect(options.microphone).not.toHaveBeenCalled()
		expect(mic).not.toHaveBeenCalled()
		expect(pc.close).toHaveBeenCalledOnce()
	})

	it('refuses to fall back to audio when no screen is supplied', async () => {
		const { peer, created, mic, options } = setup(undefined, true)
		await expect(peer.start()).rejects.toThrow(/screen/i)
		expect(created).not.toHaveBeenCalled()
		expect(options.signal).not.toHaveBeenCalled()
		expect(mic).not.toHaveBeenCalled()
	})

	it('stops a pending display grant if the typed request is cancelled', async () => {
		const selected = screenTrack()
		const { peer, pc, remote, channel, video, sender, mic } = setup(screenWith(selected), true)
		pc.setRemoteDescription.mockImplementationOnce(async () => {
			remote.resolve()
		})
		const start = peer.start()
		await remote.promise
		const opened = channel.onopen
		peer.close()
		opened?.()
		await expect(start).rejects.toMatchObject({ name: 'AbortError' })
		expect(selected.stop).toHaveBeenCalledOnce()
		expect(video.sender.replaceTrack).not.toHaveBeenCalled()
		expect(sender.replaceTrack).not.toHaveBeenCalled()
		expect(mic).not.toHaveBeenCalled()
	})

	it('does not request audio on a rejected screen track', async () => {
		const selected = screenTrack()
		const { peer, mic, video, sender } = setup(screenWith(selected), true)
		video.currentDirection = 'inactive'
		await expect(peer.start()).rejects.toThrow('did not accept screen sharing')
		expect(mic).not.toHaveBeenCalled()
		expect(sender.replaceTrack).not.toHaveBeenCalled()
		expect(video.sender.replaceTrack).not.toHaveBeenCalled()
		expect(selected.stop).toHaveBeenCalledOnce()
	})
})

describe('negotiated screen detail', () => {
	it.each([true, false])(
		'sends typed questions only on the same live peer (screen only %s)',
		async (screenOnly) => {
			const selected = screenTrack()
			const { peer, channel, mic, options } = setup(screenWith(selected), screenOnly)
			const request = { sessionId: 'peer', eventId: 'input', text: 'What is visible?' }
			expect(peer.ask(request)).toBe(false)
			await peer.start()
			expect(peer.ask(request)).toBe(false)
			channel.onmessage?.({
				data: JSON.stringify({ type: 'session.created', session: { id: 'peer' } }),
			})
			expect(peer.ask({ ...request, sessionId: 'previous' })).toBe(false)
			expect(peer.ask(request)).toBe(!screenOnly)
			if (!screenOnly)
				expect(JSON.parse(channel.send.mock.calls[0][0])).toEqual({
					type: 'input.text.append',
					event_id: 'input',
					submission_id: 'input',
					source: 'typed',
					text: request.text,
				})
			selected.muted = true
			expect(peer.ask(request)).toBe(false)
			selected.muted = false
			channel.onmessage?.({
				data: JSON.stringify({
					type: 'computer.commands',
					updates: [{ op: 'begin', command_id: 'partial' }],
				}),
			})
			expect(peer.ask(request)).toBe(false)
			peer.close()
			expect(peer.ask(request)).toBe(false)
			expect(channel.send).toHaveBeenCalledTimes(screenOnly ? 0 : 1)
			expect(options.signal).toHaveBeenCalledOnce()
			expect(mic).toHaveBeenCalledTimes(screenOnly ? 0 : 1)
		},
	)
	it.each([true, false])(
		'uses one sender and only host-approved requests (screen only %s)',
		async (screenOnly) => {
			vi.useFakeTimers()
			const selected = Object.assign(screenTrack(), {
				getSettings: () => ({ width: 2720, height: 766 }),
			})
			const { peer, channel, video, mic, track, options } = setup(screenWith(selected), screenOnly)
			Object.assign(video.sender, { track: selected })
			let scale = 1
			video.sender.getParameters.mockImplementation(() => ({
				transactionId: 'test',
				encodings: [{ scaleResolutionDownBy: scale }],
			}))
			video.sender.setParameters.mockImplementation(async (parameters) => {
				scale = (parameters as RTCRtpSendParameters).encodings[0].scaleResolutionDownBy ?? 1
			})
			video.sender.getStats.mockResolvedValue(picture({ frameWidth: 2720, frameHeight: 766 }))
			await peer.start()
			const ntp = () => Date.now() + 2_208_988_800_000
			const message = (event: unknown) => channel.onmessage?.({ data: JSON.stringify(event) })
			const request = (commandId: string) => ({ sessionId: 'peer', commandId, captureNtp: ntp() })
			peer.inspect(request('before-handshake'))
			await vi.advanceTimersByTimeAsync(1)
			expect(scale).toBe(1)
			message({ type: 'session.created', session: { id: 'peer', computer: { inspect: true } } })
			message({ type: 'computer.inspect.started', input_video_capture_ntp_ms: ntp() })
			expect(scale).toBe(1)
			peer.inspect({ ...request('other'), sessionId: 'old-peer' })
			expect(channel.send).not.toHaveBeenCalled()
			const first = request('first')
			peer.inspect(first)
			peer.inspect(first)
			expect(channel.send).toHaveBeenCalledOnce()
			expect(JSON.parse(channel.send.mock.calls[0][0])).toEqual({
				type: 'computer.command.results',
				event_id: expect.stringMatching(/^[a-f0-9-]{36}$/iu),
				results: [{ command_id: 'first', status: 'skipped', code: 'no_more_detail' }],
			})
			await vi.advanceTimersByTimeAsync(1)
			expect(scale).toBe(1)
			expect(video.sender.getStats).toHaveBeenCalledTimes(screenOnly ? 0 : 1)
			// Full detail is retained unless the sender itself negotiates a smaller frame.
			scale = 2
			message({ type: 'computer.inspect.started', input_video_capture_ntp_ms: ntp() })
			expect(scale).toBe(2)
			peer.inspect(request('new'))
			await vi.advanceTimersByTimeAsync(1)
			expect(scale).toBe(1)
			peer.inspect(request('overlap'))
			expect(channel.send).toHaveBeenCalledTimes(2)
			const skipped = JSON.parse(channel.send.mock.calls[1][0])
			expect(skipped.results).toEqual([
				{ command_id: 'overlap', status: 'skipped', code: 'inspection_pending' },
			])
			expect(skipped.event_id).not.toBe(JSON.parse(channel.send.mock.calls[0][0]).event_id)
			message({ type: 'computer.input.nack' })
			await vi.advanceTimersByTimeAsync(1)
			expect(scale).toBe(2)
			peer.inspect(request('second'))
			await vi.advanceTimersByTimeAsync(1)
			expect(scale).toBe(1)
			peer.close()
			expect(vi.getTimerCount()).toBe(0)
			expect(selected.stop).toHaveBeenCalledOnce()
			expect(mic).toHaveBeenCalledTimes(screenOnly ? 0 : 1)
			expect(track.stop).toHaveBeenCalledTimes(screenOnly ? 0 : 1)
			expect(video.sender.replaceTrack).toHaveBeenCalledExactlyOnceWith(selected)
			expect(channel.send).toHaveBeenCalledTimes(2)
			expect(options.failed).not.toHaveBeenCalled()
		},
	)
})

describe('local picture dimensions for live pointer commands', () => {
	function display(screenOnly = false) {
		vi.useFakeTimers()
		const settings = { width: 1632, height: 458 }
		const selected = Object.assign(screenTrack(), { getSettings: () => settings })
		const f = setup(screenWith(selected), screenOnly)
		const pc = Object.assign(f.pc, { connectionState: 'connected', signalingState: 'stable' })
		const sender = Object.assign(f.video.sender, { track: selected })
		const encodings = [{ active: true, scaleResolutionDownBy: 1 }]
		sender.getParameters.mockImplementation(() => ({ transactionId: 'local', encodings }))
		const connect = () =>
			f.channel.onmessage?.({
				data: JSON.stringify({ type: 'session.created', session: { id: 'peer' } }),
			})
		return { ...f, pc, sender, selected, settings, encodings, connect }
	}

	it('binds a single sent frame to the negotiated source without waiting on the event path', async () => {
		const { peer, connect, settings, sender, options, channel, mic } = display()
		expect(peer.pictureSize()).toBeUndefined()
		await peer.start()
		expect(peer.pictureSize()).toBeUndefined()
		connect()
		expect(peer.pictureSize()).toEqual(settings)
		const copy = peer.pictureSize()
		if (copy) copy.width = 10
		expect(peer.pictureSize()).toEqual(settings)
		expect(sender.getStats).toHaveBeenCalledOnce()
		// A static desktop can legitimately have the same frame counter.
		await vi.advanceTimersByTimeAsync(1000)
		expect(peer.pictureSize()).toEqual(settings)
		const refresh = deferred<ReturnType<typeof picture>>()
		sender.getStats.mockReturnValueOnce(refresh.promise)
		await vi.advanceTimersByTimeAsync(250)
		channel.onmessage?.({ data: '{"type":"computer.commands","updates":[]}' })
		expect(options.event).toHaveBeenLastCalledWith({ type: 'computer.commands', updates: [] })
		expect(mic).toHaveBeenCalledOnce()
		expect(sender.replaceTrack).toHaveBeenCalledOnce()
		expect(channel.send).not.toHaveBeenCalled()
		peer.close()
		refresh.resolve(picture())
		await vi.advanceTimersByTimeAsync(1000)
		expect(peer.pictureSize()).toBeUndefined()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('does not use capture settings for a one-shot or microphone-only session', async () => {
		const { peer, connect, sender } = display(true)
		await peer.start()
		connect()
		expect(peer.pictureSize()).toBeUndefined()
		await vi.advanceTimersByTimeAsync(1000)
		expect(sender.getStats).not.toHaveBeenCalled()
		peer.close()
		const audio = setup()
		await audio.peer.start()
		expect(audio.peer.pictureSize()).toBeUndefined()
		audio.peer.close()
	})

	it.each([
		'missing settings',
		'missing encoding',
		'unknown activity',
		'fractional count',
		'downscaled',
		'ambiguous',
	])('keeps listening without coordinates for an initially %s sender', async (reason) => {
		const { peer, connect, sender, encodings, selected, options } = display()
		const report = picture()
		if (reason === 'missing settings') Reflect.deleteProperty(selected, 'getSettings')
		if (reason === 'missing encoding') encodings.length = 0
		if (reason === 'unknown activity') Reflect.deleteProperty(encodings[0], 'active')
		if (reason === 'fractional count') report.get('out')!.framesSent = 0.5
		if (reason === 'downscaled') report.get('out')!.frameHeight = 457
		if (reason === 'ambiguous') report.set('second', { ...report.get('out'), frameWidth: 800 })
		sender.getStats.mockResolvedValueOnce(report)
		await peer.start()
		connect()
		expect(peer.pictureSize()).toBeUndefined()
		expect(options.failed).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
		peer.close()
	})

	it.each([
		'new source',
		'window surface',
		'resized',
		'scale',
		'inactive',
		'simulcast',
		'direction',
		'negotiation',
		'muted video',
		'ended video',
		'muted mic',
		'closed channel',
		'disconnected',
		'changed session',
	])('checks the local binding synchronously after %s', async (reason) => {
		const { peer, connect, sender, settings, video, selected, track, pc, channel, encodings } =
			display()
		await peer.start()
		connect()
		expect(peer.pictureSize()).toEqual(settings)
		if (reason === 'new source') sender.track = { ...selected }
		if (reason === 'window surface') Object.assign(settings, { displaySurface: 'window' })
		if (reason === 'resized') settings.height++
		if (reason === 'scale') encodings[0].scaleResolutionDownBy = 2
		if (reason === 'inactive') encodings[0].active = false
		if (reason === 'simulcast') encodings.push({ ...encodings[0] })
		if (reason === 'direction') video.currentDirection = 'recvonly'
		if (reason === 'negotiation') pc.signalingState = 'have-local-offer'
		if (reason === 'muted video') selected.muted = true
		if (reason === 'ended video') selected.readyState = 'ended'
		if (reason === 'muted mic') track.muted = true
		if (reason === 'closed channel') channel.readyState = 'closing'
		if (reason === 'disconnected') pc.connectionState = 'disconnected'
		if (reason === 'changed session') connect()
		expect(peer.pictureSize()).toBeUndefined()
		expect(sender.getStats).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
		peer.close()
	})

	it('does not revive coordinates when inspect returns a downscaled sender to full size', async () => {
		const { peer, connect, encodings } = display()
		await peer.start()
		connect()
		expect(peer.pictureSize()).toBeDefined()
		encodings[0].scaleResolutionDownBy = 2
		peer.inspect({
			sessionId: 'peer',
			commandId: 'detail',
			captureNtp: Date.now() + 2_208_988_800_000,
		})
		expect(encodings[0].scaleResolutionDownBy).toBe(1)
		expect(peer.pictureSize()).toBeUndefined()
		peer.close()
	})

	it.each([
		'missing',
		'inactive',
		'downscaled',
		'source changed',
		'counter reset',
		'rescaled',
		'failed',
		'stalled',
	])('retires coordinates on a %s sender report, leaving speech alone', async (reason) => {
		const { peer, connect, sender, settings, options } = display()
		await peer.start()
		connect()
		expect(peer.pictureSize()).toEqual(settings)
		if (reason === 'missing') sender.getStats.mockResolvedValueOnce(new Map())
		if (reason === 'inactive') sender.getStats.mockResolvedValueOnce(picture({ active: false }))
		if (reason === 'downscaled')
			sender.getStats.mockResolvedValueOnce(picture({ frameWidth: 1280 }))
		if (reason === 'source changed')
			sender.getStats.mockResolvedValueOnce(picture({ mediaSourceId: 'new' }))
		if (reason === 'counter reset')
			sender.getStats.mockResolvedValueOnce(picture({ framesSent: 0 }))
		if (reason === 'rescaled')
			sender.getStats.mockResolvedValueOnce(picture({ qualityLimitationResolutionChanges: 1 }))
		if (reason === 'failed') sender.getStats.mockRejectedValueOnce(new Error('private details'))
		if (reason === 'stalled')
			sender.getStats.mockReturnValueOnce(deferred<ReturnType<typeof picture>>().promise)
		await vi.advanceTimersByTimeAsync(750)
		expect(peer.pictureSize()).toBeUndefined()
		expect(sender.getStats).toHaveBeenCalledTimes(2)
		expect(options.failed).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
		peer.close()
	})
})

describe('microphone readiness on a shared display', () => {
	it('sends a real display before listening, accepting the first frame on a static desktop', async () => {
		vi.useFakeTimers()
		const selected = screenTrack()
		const { peer, track, video, options } = setup(screenWith(selected))
		let enabledWhenAttached: boolean | undefined
		video.sender.replaceTrack.mockImplementationOnce(async () => {
			enabledWhenAttached = selected.enabled
		})
		video.sender.getStats
			.mockResolvedValueOnce(new Map())
			.mockResolvedValueOnce(picture({ kind: 'audio' }))
			.mockResolvedValueOnce(picture({ type: 'inbound-rtp' }))
			.mockResolvedValueOnce(picture({ framesSent: 0, framesEncoded: 1 }))
			.mockResolvedValueOnce(picture({ frameWidth: 0 }))
			.mockResolvedValueOnce(picture({ frameHeight: undefined }))
			.mockResolvedValueOnce(picture({ active: false }))
		const start = peer.start()
		await vi.advanceTimersByTimeAsync(0)
		expect(enabledWhenAttached).toBe(true)
		for (let probe = 1; probe <= 7; probe++) {
			expect(video.sender.getStats).toHaveBeenCalledTimes(probe)
			expect(track.enabled).toBe(false)
			expect(options.microphone).not.toHaveBeenCalled()
			await vi.advanceTimersByTimeAsync(50)
		}
		await start
		expect(track.enabled).toBe(true)
		expect(options.microphone).toHaveBeenCalledExactlyOnceWith(track)
		expect(vi.getTimerCount()).toBe(0)
		peer.close()
	})

	it.each(['cancel', 'mute display', 'mute microphone', 'end display'])(
		'never opens speech after %s while a frame report is pending',
		async (action) => {
			vi.useFakeTimers()
			const selected = screenTrack()
			const { peer, track, video, options, pc } = setup(screenWith(selected))
			const pending = deferred<ReturnType<typeof picture>>()
			video.sender.getStats.mockReturnValueOnce(pending.promise)
			const stopped = expect(peer.start()).rejects.toThrow()
			await vi.advanceTimersByTimeAsync(0)
			expect(video.sender.getStats).toHaveBeenCalledOnce()
			if (action === 'cancel') peer.close()
			else if (action === 'mute display') selected.onmute?.()
			else if (action === 'mute microphone') track.onmute?.()
			else selected.onended?.()
			await stopped
			expect(vi.getTimerCount()).toBe(0)
			pending.resolve(picture())
			await vi.advanceTimersByTimeAsync(3000)
			expect(options.microphone).not.toHaveBeenCalled()
			expect(track.enabled).toBe(false)
			expect(track.stop).toHaveBeenCalledOnce()
			expect(selected.stop).toHaveBeenCalledOnce()
			expect(pc.close).toHaveBeenCalledOnce()
			expect(selected.onmute).toBeNull()
			expect(track.onmute).toBeNull()
		},
	)

	it.each(['muted', 'disabled', 'ended'])(
		'checks for a %s display on the latest stats even before browser events arrive',
		async (state) => {
			const selected = screenTrack()
			const { peer, track, video, options } = setup(screenWith(selected))
			video.sender.getStats.mockImplementationOnce(async () => {
				if (state === 'muted') selected.muted = true
				else if (state === 'disabled') selected.enabled = false
				else selected.readyState = 'ended'
				return picture()
			})
			await expect(peer.start()).rejects.toThrow()
			expect(track.enabled).toBe(false)
			expect(options.microphone).not.toHaveBeenCalled()
			expect(selected.stop).toHaveBeenCalledOnce()
		},
	)

	it.each(['no frames', 'stuck sender', 'stuck stats', 'rejected stats', 'missing stats'])(
		'fails closed with %s, even if the channel stays open',
		async (failure) => {
			vi.useFakeTimers()
			const selected = screenTrack()
			const { peer, track, video, options } = setup(screenWith(selected))
			if (failure === 'no frames')
				video.sender.getStats.mockResolvedValue(picture({ framesSent: 0 }))
			else if (failure === 'stuck sender')
				video.sender.setParameters.mockReturnValueOnce(deferred<void>().promise)
			else if (failure === 'stuck stats')
				video.sender.getStats.mockReturnValueOnce(deferred<ReturnType<typeof picture>>().promise)
			else if (failure === 'missing stats') Reflect.deleteProperty(video.sender, 'getStats')
			else video.sender.getStats.mockRejectedValueOnce(new Error('private native details'))
			const stopped = expect(peer.start()).rejects.toThrow('Could not verify screen sharing')
			await vi.advanceTimersByTimeAsync(3000)
			await stopped
			expect(track.enabled).toBe(false)
			expect(track.stop).toHaveBeenCalledOnce()
			expect(selected.stop).toHaveBeenCalledOnce()
			expect(options.microphone).not.toHaveBeenCalled()
			expect(vi.getTimerCount()).toBe(0)
		},
	)
})

describe('selected-screen sharing', () => {
	it('prepares a microphone after a negotiated answer while waiting for the channel', async () => {
		const selected = screenTrack()
		const { peer, pc, mic, stream, track, channel, sender, video } = setup(screenWith(selected))
		const opening = deferred<void>()
		pc.setRemoteDescription.mockResolvedValueOnce(undefined)
		mic.mockImplementationOnce(async () => {
			opening.resolve()
			return stream
		})
		const start = peer.start()
		await opening.promise
		expect(pc.setRemoteDescription).toHaveBeenCalledOnce()
		expect(channel.readyState).toBe('connecting')
		expect(sender.replaceTrack).not.toHaveBeenCalled()
		expect(video.sender.replaceTrack).not.toHaveBeenCalled()
		channel.readyState = 'open'
		channel.onopen?.()
		await start
		expect(sender.replaceTrack).toHaveBeenCalledExactlyOnceWith(track)
		expect(video.sender.replaceTrack).toHaveBeenCalledExactlyOnceWith(selected)
		peer.close()
	})

	it('stops prepared tracks if cancelled before the channel opens', async () => {
		const selected = screenTrack()
		const { peer, pc, mic, stream, track, channel, sender, video } = setup(screenWith(selected))
		const opening = deferred<void>()
		pc.setRemoteDescription.mockResolvedValueOnce(undefined)
		mic.mockImplementationOnce(async () => {
			opening.resolve()
			return stream
		})
		const start = peer.start()
		await opening.promise
		const open = channel.onopen
		peer.close()
		open?.()
		await expect(start).rejects.toMatchObject({ name: 'AbortError' })
		expect(sender.replaceTrack).not.toHaveBeenCalled()
		expect(video.sender.replaceTrack).not.toHaveBeenCalled()
		expect(track.stop).toHaveBeenCalledOnce()
		expect(selected.stop).toHaveBeenCalledOnce()
	})

	it('does not share a newly granted microphone when ICE already lost connectivity', async () => {
		const selected = screenTrack()
		const { peer, pc, mic, stream, track, sender, video } = setup(screenWith(selected))
		mic.mockImplementationOnce(async () => {
			pc.iceConnectionState = 'disconnected'
			return stream
		})
		await expect(peer.start()).rejects.toThrow(/interrupted/)
		expect(sender.replaceTrack).not.toHaveBeenCalled()
		expect(video.sender.replaceTrack).not.toHaveBeenCalled()
		expect(track.stop).toHaveBeenCalledOnce()
		expect(selected.stop).toHaveBeenCalledOnce()
	})

	it.each(['cancel', 'continue'])(
		'holds video locally until the silent microphone attaches (%s)',
		async (mode) => {
			const selected = screenTrack()
			const { peer, track, options, sender, video } = setup(screenWith(selected))
			const attaching = deferred<void>()
			const attached = deferred<void>()
			sender.replaceTrack.mockImplementationOnce(async () => {
				attaching.resolve()
				await attached.promise
			})
			const start = peer.start()
			await attaching.promise
			expect(video.sender.replaceTrack).not.toHaveBeenCalled()
			expect(track.enabled).toBe(false)
			expect(selected.enabled).toBe(true)
			expect(options.microphone).not.toHaveBeenCalled()
			if (mode === 'cancel') peer.close()
			attached.resolve()
			if (mode === 'cancel') {
				await expect(start).rejects.toMatchObject({ name: 'AbortError' })
				expect(options.microphone).not.toHaveBeenCalled()
				expect(track.enabled).toBe(false)
				expect(video.sender.replaceTrack).not.toHaveBeenCalled()
			} else {
				await start
				expect(video.sender.replaceTrack).toHaveBeenCalledExactlyOnceWith(selected)
				expect(options.microphone).toHaveBeenCalledExactlyOnceWith(track)
				expect(track.enabled).toBe(true)
				expect(selected.enabled).toBe(true)
				peer.close()
			}
			expect(track.stop).toHaveBeenCalledOnce()
			expect(selected.stop).toHaveBeenCalledOnce()
		},
	)

	it.each(['sendonly', 'sendrecv'] as const)(
		'attaches one video track only after negotiation accepts %s',
		async (direction) => {
			const selected = screenTrack()
			const { peer, pc, channel, options, mic, video, track } = setup(screenWith(selected))
			const offered = deferred<void>()
			const answer = deferred<string>()
			video.currentDirection = direction
			options.signal.mockImplementationOnce(async () => {
				offered.resolve()
				return answer.promise
			})
			const start = peer.start()
			await offered.promise
			expect(pc.addTransceiver.mock.calls).toEqual([
				['audio', { direction: 'sendrecv' }],
				['video', { direction: 'sendrecv' }],
			])
			expect(video.sender.replaceTrack).not.toHaveBeenCalled()
			expect(mic).not.toHaveBeenCalled()
			answer.resolve('answer')
			await start
			expect(video.sender.replaceTrack).toHaveBeenCalledExactlyOnceWith(selected)
			expect(selected.contentHint).toBe('detail')
			expect(video.sender.setParameters).toHaveBeenCalledExactlyOnceWith({
				transactionId: 'existing',
				degradationPreference: 'maintain-resolution',
			})
			expect(pc.createDataChannel).toHaveBeenCalledExactlyOnceWith('', {
				negotiated: true,
				ordered: true,
				id: 0,
			})
			expect(channel.send).not.toHaveBeenCalled()
			selected.onended?.()
			expect(selected.stop).toHaveBeenCalledOnce()
			expect(track.stop).toHaveBeenCalledOnce()
			expect(options.failed).toHaveBeenCalledOnce()
			expect(pc.close).toHaveBeenCalledOnce()
		},
	)

	it.each(['inactive', 'recvonly', null] as const)(
		'cleans up when the negotiated video sender direction is %s',
		async (direction) => {
			const selected = screenTrack()
			const { peer, video, pc, mic, options } = setup(screenWith(selected))
			video.currentDirection = direction
			await expect(peer.start()).rejects.toThrow('did not accept screen sharing')
			expect(video.sender.replaceTrack).not.toHaveBeenCalled()
			expect(mic).not.toHaveBeenCalled()
			expect(selected.stop).toHaveBeenCalledOnce()
			expect(pc.close).toHaveBeenCalledOnce()
			expect(options.failed).not.toHaveBeenCalled()
		},
	)

	it('reports the attached microphone only for a successfully attached screen session', async () => {
		const selected = screenTrack()
		const f = setup(screenWith(selected))
		const attached = deferred<void>()
		const attaching = deferred<void>()
		f.video.sender.replaceTrack.mockImplementationOnce(async () => {
			attaching.resolve()
			await attached.promise
		})
		const start = f.peer.start()
		await attaching.promise
		expect(f.sender.replaceTrack).toHaveBeenCalledExactlyOnceWith(f.track)
		expect(f.options.microphone).not.toHaveBeenCalled()
		attached.resolve()
		await start
		expect(f.options.microphone).toHaveBeenCalledExactlyOnceWith(f.track)
		f.peer.close()

		const audio = setup()
		await audio.peer.start()
		expect(audio.options.microphone).not.toHaveBeenCalled()
		audio.peer.close()
	})

	it('keeps the same tracks and channel when ICE and the peer recover within the grace period', async () => {
		vi.useFakeTimers()
		const selected = screenTrack()
		const { peer, pc, channel, track, options, mic, created, sender, video } = setup(
			screenWith(selected),
		)
		await peer.start()
		pc.connectionState = 'connected'
		channel.onmessage?.({ data: '{"type":"computer.commands","updates":[{"op":"ready"}]}' })
		pc.iceConnectionState = 'disconnected'
		pc.oniceconnectionstatechange?.()
		await vi.advanceTimersByTimeAsync(1000)
		pc.connectionState = 'disconnected'
		pc.onconnectionstatechange?.()
		pc.iceConnectionState = 'completed'
		pc.oniceconnectionstatechange?.()
		expect(vi.getTimerCount()).toBe(1)
		pc.connectionState = 'connected'
		pc.onconnectionstatechange?.()
		expect(vi.getTimerCount()).toBe(0)
		await vi.advanceTimersByTimeAsync(2500)
		channel.onmessage?.({ data: '{"type":"computer.inspect.started"}' })
		expect(options.event).toHaveBeenCalledTimes(2)
		expect(options.failed).not.toHaveBeenCalled()
		expect(options.signal).toHaveBeenCalledOnce()
		expect(created).toHaveBeenCalledOnce()
		expect(mic).toHaveBeenCalledOnce()
		expect(sender.replaceTrack).toHaveBeenCalledExactlyOnceWith(track)
		expect(video.sender.replaceTrack).toHaveBeenCalledExactlyOnceWith(selected)
		expect(track.stop).not.toHaveBeenCalled()
		expect(selected.stop).not.toHaveBeenCalled()
		peer.close()
	})

	it('bounds the grace period from the first disconnect even if another state changes', async () => {
		vi.useFakeTimers()
		const selected = screenTrack()
		const { peer, pc, track, options } = setup(screenWith(selected))
		await peer.start()
		pc.connectionState = 'disconnected'
		pc.onconnectionstatechange?.()
		await vi.advanceTimersByTimeAsync(1500)
		pc.iceConnectionState = 'disconnected'
		pc.oniceconnectionstatechange?.()
		await vi.advanceTimersByTimeAsync(499)
		expect(options.failed).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(options.failed).toHaveBeenCalledOnce()
		expect(track.stop).toHaveBeenCalledOnce()
		expect(selected.stop).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each(['failed', 'closed'] as const)(
		'fails immediately on terminal ICE state %s during grace',
		async (state) => {
			vi.useFakeTimers()
			const { peer, pc, options } = setup(screenWith(screenTrack()))
			await peer.start()
			pc.connectionState = 'disconnected'
			pc.onconnectionstatechange?.()
			pc.iceConnectionState = state
			pc.oniceconnectionstatechange?.()
			expect(options.failed).toHaveBeenCalledOnce()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it.each(['during grace', 'before the ICE callback'])(
		'fails closed on data arriving %s',
		async (when) => {
			vi.useFakeTimers()
			const { peer, pc, channel, options } = setup(screenWith(screenTrack()))
			await peer.start()
			const receive = channel.onmessage
			pc.iceConnectionState = 'disconnected'
			if (when === 'during grace') pc.oniceconnectionstatechange?.()
			receive?.({ data: '{"type":"computer.commands","updates":[{"op":"ready"}]}' })
			pc.iceConnectionState = 'connected'
			receive?.({ data: '{"type":"computer.commands","updates":[{"op":"begin"}]}' })
			expect(options.event).not.toHaveBeenCalled()
			expect(options.failed).toHaveBeenCalledOnce()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it('does not carry a partially delivered screen command across a disconnect', async () => {
		vi.useFakeTimers()
		const { peer, pc, channel, options } = setup(screenWith(screenTrack()))
		await peer.start()
		const receive = channel.onmessage
		receive?.({ data: '{"type":"computer.commands","updates":[{"op":"begin"}]}' })
		pc.connectionState = 'disconnected'
		pc.onconnectionstatechange?.()
		pc.connectionState = 'connected'
		receive?.({ data: '{"type":"computer.commands","updates":[{"op":"ready"}]}' })
		expect(options.event).toHaveBeenCalledTimes(1)
		expect(options.failed).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each([
		{ type: 'computer.command.cancelled', command_id: 'a' },
		{ type: 'computer.commands', updates: [{ command_id: 'a', op: 'cancelled' }] },
	])(
		'keeps listening across a transient disconnect after a terminal cancellation (%#)',
		async (event) => {
			vi.useFakeTimers()
			const { peer, pc, channel, track, options } = setup(screenWith(screenTrack()))
			await peer.start()
			channel.onmessage?.({
				data: '{"type":"computer.commands","updates":[{"command_id":"a","op":"begin"}]}',
			})
			channel.onmessage?.({ data: JSON.stringify(event) })
			pc.connectionState = 'disconnected'
			pc.onconnectionstatechange?.()
			pc.connectionState = 'connected'
			pc.onconnectionstatechange?.()
			expect(options.event).toHaveBeenLastCalledWith(event)
			expect(track.stop).not.toHaveBeenCalled()
			expect(options.failed).not.toHaveBeenCalled()
			peer.close()
		},
	)

	it.each(['old', undefined, true])(
		'never relaxes the partial disconnect guard for an unrelated or ambiguous cancellation (%#)',
		async (command_id) => {
			const { peer, pc, channel, options } = setup(screenWith(screenTrack()))
			await peer.start()
			const send = (event: unknown) => channel.onmessage?.({ data: JSON.stringify(event) })
			send({ type: 'computer.commands', updates: [{ op: 'ready', command_id: 'old' }] })
			send({ type: 'computer.commands', updates: [{ op: 'begin', command_id: 'current' }] })
			send({ type: 'computer.commands', updates: [{ op: 'delta', command_id: 'current' }] })
			send({ type: 'computer.command.cancelled', command_id })
			expect(options.failed).not.toHaveBeenCalled()
			pc.connectionState = 'disconnected'
			pc.onconnectionstatechange?.()
			expect(options.failed).toHaveBeenCalledOnce()
		},
	)

	it('never resumes a NACKed partial command across an outage', async () => {
		const { peer, pc, channel, options } = setup(screenWith(screenTrack()))
		await peer.start()
		channel.onmessage?.({ data: '{"type":"computer.commands","updates":[{"op":"begin"}]}' })
		channel.onmessage?.({ data: '{"type":"computer.input.nack"}' })
		pc.connectionState = 'disconnected'
		pc.onconnectionstatechange?.()
		expect(options.failed).toHaveBeenCalledOnce()
	})

	it('clears a pending grace period when the user closes sharing', async () => {
		vi.useFakeTimers()
		const { peer, pc, options } = setup(screenWith(screenTrack()))
		await peer.start()
		pc.connectionState = 'disconnected'
		pc.onconnectionstatechange?.()
		expect(vi.getTimerCount()).toBe(1)
		peer.close()
		expect(vi.getTimerCount()).toBe(0)
		await vi.advanceTimersByTimeAsync(2500)
		expect(options.failed).not.toHaveBeenCalled()
	})

	it('forwards typed screen events without starting a transcript deadline', async () => {
		vi.useFakeTimers()
		const { peer, channel, options } = setup(screenWith(screenTrack()))
		await peer.start()
		channel.onmessage?.({ data: '{"type":"computer.commands","updates":[]}' })
		channel.onmessage?.({ data: '{"type":"input_audio_buffer.speech_started"}' })
		peer.transcriptProgress(false)
		await vi.advanceTimersByTimeAsync(20_000)
		expect(options.event.mock.calls).toEqual([
			[{ type: 'computer.commands', updates: [] }],
			[{ type: 'input_audio_buffer.speech_started' }],
		])
		expect(options.failed).not.toHaveBeenCalled()
		peer.close()
	})

	it.each([
		'{',
		'null',
		'[]',
		'{}',
		'{"type":""}',
		'{"type":"space event"}',
		'x'.repeat(1_048_577),
	])('stops when the screen event is invalid (%#)', async (data) => {
		const { peer, channel, options } = setup(screenWith(screenTrack()))
		await peer.start()
		channel.onmessage?.({ data })
		expect(options.event).not.toHaveBeenCalled()
		expect(options.failed).toHaveBeenCalledOnce()
	})

	it('never attaches a stream that also contains audio', async () => {
		const selected = screenTrack()
		const systemAudio = { ...screenTrack(), kind: 'audio' }
		const { peer, mic, created, options } = setup(screenWith(selected, systemAudio))
		await expect(peer.start()).rejects.toThrow('without system audio')
		expect(options.signal).not.toHaveBeenCalled()
		expect(created).not.toHaveBeenCalled()
		expect(mic).not.toHaveBeenCalled()
		expect(selected.stop).toHaveBeenCalledOnce()
		expect(systemAudio.stop).toHaveBeenCalledOnce()
	})

	it('releases a screen selected before the voice connection starts', () => {
		const selected = screenTrack()
		const { peer, created } = setup(screenWith(selected))
		peer.close()
		peer.close()
		expect(selected.stop).toHaveBeenCalledOnce()
		expect(created).not.toHaveBeenCalled()
	})

	it('stops pending signaling if the screen ends and ignores the late answer', async () => {
		const selected = screenTrack()
		const { peer, pc, mic, options } = setup(screenWith(selected))
		const called = deferred<void>()
		const answer = deferred<string>()
		options.signal.mockImplementationOnce(async () => {
			called.resolve()
			return answer.promise
		})
		const start = peer.start()
		await called.promise
		selected.onended?.()
		await expect(start).rejects.toThrow('Screen sharing ended')
		answer.resolve('late')
		await answer.promise
		expect(pc.setRemoteDescription).not.toHaveBeenCalled()
		expect(mic).not.toHaveBeenCalled()
		expect(selected.stop).toHaveBeenCalledOnce()
	})

	it('never attaches a microphone granted after the screen share ends', async () => {
		const selected = screenTrack()
		const { peer, mic, stream, track, sender, video, pc } = setup(screenWith(selected))
		const pending = deferred<void>()
		const allowed = deferred<typeof stream>()
		mic.mockImplementationOnce(() => {
			pending.resolve()
			return allowed.promise
		})
		const start = peer.start()
		await pending.promise
		selected.onended?.()
		await expect(start).rejects.toThrow('Screen sharing ended')
		allowed.resolve(stream)
		await allowed.promise
		expect(selected.stop).toHaveBeenCalledOnce()
		expect(track.stop).toHaveBeenCalledOnce()
		expect(sender.replaceTrack).not.toHaveBeenCalled()
		expect(video.sender.replaceTrack).not.toHaveBeenCalled()
		expect(pc.close).toHaveBeenCalledOnce()
	})

	it('stops both tracks without disclosing details if video attachment fails', async () => {
		const selected = screenTrack()
		const { peer, track, video, pc, options } = setup(screenWith(selected))
		video.sender.replaceTrack.mockRejectedValueOnce(new Error('private media details'))
		await expect(peer.start()).rejects.toThrow('Could not share the selected screen')
		expect(track.enabled).toBe(false)
		expect(video.sender.getStats).not.toHaveBeenCalled()
		expect(selected.stop).toHaveBeenCalledOnce()
		expect(track.stop).toHaveBeenCalledOnce()
		expect(pc.close).toHaveBeenCalledOnce()
		expect(options.failed).not.toHaveBeenCalled()
	})

	it('releases the selected screen on signaling failure', async () => {
		const selected = screenTrack()
		const { peer, options, mic } = setup(screenWith(selected))
		options.signal.mockRejectedValueOnce(new Error('Could not connect'))
		await expect(peer.start()).rejects.toThrow('Could not connect')
		expect(selected.stop).toHaveBeenCalledOnce()
		expect(mic).not.toHaveBeenCalled()
	})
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
