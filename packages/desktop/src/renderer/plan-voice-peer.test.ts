import { afterEach, describe, expect, it, vi } from 'vitest'
import { SCREEN_ASK_MARK } from '../shared/control-bar-voice.js'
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
		onunmute: null as (() => void) | null,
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
		pictureGap: vi.fn(),
		failed: vi.fn(),
		...(screen ? { screen } : {}),
	}
	const peer = new PlanVoicePeer(options)
	return {
		peer,
		pc,
		channel,
		stream,
		track,
		mic,
		sender,
		video,
		created,
		options,
		remote,
	}
}

type Sent = Record<string, unknown> & {
	type: string
	event_id: string
	results: {
		command_id: string
		status: string
		code?: string
		timestamp?: number
	}[]
}

/** What the peer sent on its channel, of one type, in order. */
function sentOf(channel: ReturnType<typeof setup>['channel'], type: string): Sent[] {
	return channel.send.mock.calls
		.map(([sent]) => JSON.parse(sent as string) as Sent)
		.filter((message) => message.type === type)
}
const results = (channel: ReturnType<typeof setup>['channel']) =>
	sentOf(channel, 'computer.command.results')
const errors = (channel: ReturnType<typeof setup>['channel']) => sentOf(channel, 'client.error')
const UNCONFIRMED = 'The command could not be confirmed. Check the next picture.'

afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

describe('plan voice WebRTC', () => {
	it('reads only the attached audio sender and discards stale reports after teardown', async () => {
		const f = setup(screenWith(screenTrack()))
		Object.assign(f.pc, {
			connectionState: 'connected',
			signalingState: 'stable',
		})
		const report = new Map<string, unknown>([
			['video', { type: 'outbound-rtp', kind: 'video', id: 'video' }],
			[
				'audio',
				{
					type: 'outbound-rtp',
					kind: 'audio',
					id: 'a',
					timestamp: 101,
					packetsSent: 50,
					bytesSent: 800,
					mediaSourceId: 'source',
				},
			],
			[
				'source',
				{
					type: 'media-source',
					kind: 'audio',
					totalAudioEnergy: 0.2,
					trackIdentifier: 'not returned',
				},
			],
		])
		const getStats = vi.fn(async () => report)
		Object.assign(f.sender, { track: f.track, getStats })
		expect(await f.peer.microphoneCounters()).toBeUndefined()
		await f.peer.start()
		expect(await f.peer.microphoneCounters()).toEqual({
			id: 'a',
			at: 101,
			packets: 50,
			bytes: 800,
			energy: 0.2,
		})
		f.track.muted = true
		expect(await f.peer.microphoneCounters()).toBeUndefined()
		expect(getStats).toHaveBeenCalledOnce()
		f.track.muted = false
		getStats.mockRejectedValueOnce(new Error('unavailable'))
		expect(await f.peer.microphoneCounters()).toBeUndefined()
		const late = f.peer.microphoneCounters()
		f.peer.close()
		expect(await late).toBeUndefined()
		expect(f.options.failed).not.toHaveBeenCalled()
		expect(f.channel.send).not.toHaveBeenCalled()
	})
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
		expect(pc.addTransceiver).toHaveBeenCalledExactlyOnceWith('audio', {
			direction: 'sendrecv',
		})
		expect(pc.createDataChannel).toHaveBeenCalledExactlyOnceWith('oai-events')
		expect(options.signal).toHaveBeenCalledExactlyOnceWith('installed-offer')
		expect(pc.setRemoteDescription).toHaveBeenCalledWith({
			type: 'answer',
			sdp: 'answer',
		})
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
		const released = deferred<void>()
		track.stop.mockImplementationOnce(() => released.resolve())
		const start = peer.start()
		await request.promise
		peer.close()
		await expect(start).rejects.toMatchObject({ name: 'AbortError' })
		allowed.resolve(stream)
		await released.promise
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

	it.each(['closed', 'disconnected', 'invalid', 'oversized', 'binary'])(
		'ends the stream once on %s',
		async (reason) => {
			const { peer, pc, track, channel, options } = setup()
			await peer.start()
			const lost = channel.onerror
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
		expect(options.event).toHaveBeenCalledExactlyOnceWith({
			type: 'session.created',
		})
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
			const request = {
				sessionId: 'peer',
				eventId: 'input',
				text: 'What is visible?',
			}
			expect(peer.ask(request)).toBe(false)
			await peer.start()
			expect(peer.ask(request)).toBe(false)
			channel.onmessage?.({
				data: JSON.stringify({
					type: 'session.created',
					session: { id: 'peer' },
				}),
			})
			expect(peer.ask({ ...request, sessionId: 'previous' })).toBe(false)
			expect(peer.ask(request)).toBe(!screenOnly)
			if (!screenOnly)
				expect(JSON.parse(channel.send.mock.calls[0][0])).toEqual({
					type: 'input.text.append',
					event_id: 'input',
					submission_id: 'input',
					source: 'typed',
					text: `${SCREEN_ASK_MARK}${request.text}`,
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
			const request = (commandId: string) => ({
				sessionId: 'peer',
				commandId,
				captureNtp: ntp(),
			})
			peer.inspect(request('before-handshake'))
			await vi.advanceTimersByTimeAsync(1)
			expect(scale).toBe(1)
			message({
				type: 'session.created',
				session: { id: 'peer', computer: { inspect: true } },
			})
			message({
				type: 'computer.inspect.started',
				input_video_capture_ntp_ms: ntp(),
			})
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
			message({
				type: 'computer.inspect.started',
				input_video_capture_ntp_ms: ntp(),
			})
			expect(scale).toBe(2)
			peer.inspect(request('new'))
			await vi.advanceTimersByTimeAsync(1)
			expect(scale).toBe(1)
			peer.inspect(request('overlap'))
			expect(channel.send).toHaveBeenCalledTimes(2)
			const skipped = JSON.parse(channel.send.mock.calls[1][0])
			expect(skipped.results).toEqual([
				{
					command_id: 'overlap',
					status: 'skipped',
					code: 'inspection_pending',
				},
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
			// The one that was waiting when the person used the computer is answered too.
			expect(results(channel).map((sent) => sent.results)).toEqual([
				[{ command_id: 'first', status: 'skipped', code: 'no_more_detail' }],
				[
					{
						command_id: 'overlap',
						status: 'skipped',
						code: 'inspection_pending',
					},
				],
				[{ command_id: 'new', status: 'skipped', code: 'stale_context' }],
			])
			expect(channel.send).toHaveBeenCalledTimes(3)
			expect(options.failed).not.toHaveBeenCalled()
		},
	)
})

describe('live click results', () => {
	const result = {
		sessionId: 'peer',
		commandId: 'c:2._-',
		status: 'succeeded',
	} as const
	function click(command_id: string = result.commandId) {
		return {
			op: 'ready',
			command_id,
			input_video_capture_ntp_ms: 123,
			command: { type: 'computer.click', button: 'left' },
		}
	}
	async function connected(mode: 'live' | 'voice' | 'question' = 'live') {
		const selected = screenTrack()
		const f = setup(mode === 'voice' ? undefined : screenWith(selected), mode === 'question')
		const pc = Object.assign(f.pc, {
			connectionState: 'connected',
			signalingState: 'stable',
		})
		await f.peer.start()
		const receive = (event: unknown) => f.channel.onmessage?.({ data: JSON.stringify(event) })
		let seq = 1
		const commands = (...updates: unknown[]) =>
			receive({ type: 'computer.commands', batch_seq: seq++, updates })
		receive({ type: 'session.created', session: { id: result.sessionId } })
		return { ...f, selected, pc, receive, commands }
	}

	it('sends the answer to a task command also before the peer is ready', async () => {
		const { peer, commands, channel } = await connected()
		Object.assign(peer, { ready: false })
		commands({
			op: 'ready',
			command_id: 'task-1',
			command: { type: 'computer.task.activate', task_id: 1 },
		})
		peer.clickResult({ ...result, commandId: 'task-1', status: 'succeeded', held: [] })
		expect(results(channel)).toHaveLength(1)
		expect(results(channel)[0].results[0]).toMatchObject({
			command_id: 'task-1',
			status: 'succeeded',
		})
	})

	it('sends the answer to a memory update on its own session, also before it is ready', async () => {
		const answer = {
			type: 'memory.updated' as const,
			event_id: 'e-1',
			update_id: 'u-1',
			outcome: 'committed' as const,
			revision: 1,
		}
		const selected = screenTrack()
		const early = setup(screenWith(selected))
		Object.assign(early.pc, {
			connectionState: 'connected',
			signalingState: 'stable',
		})
		await early.peer.start()
		early.peer.memoryReply({ sessionId: result.sessionId, answer })
		expect(sentOf(early.channel, 'memory.updated')).toEqual([answer])
		const { peer, channel } = await connected()
		peer.memoryReply({ sessionId: 'another', answer })
		expect(sentOf(channel, 'memory.updated')).toEqual([])
	})

	it.each([
		['succeeded', {}],
		['failed', { code: 'execution_failed' }],
		['skipped', { code: 'stale_context' }],
	] as const)(
		'sends exactly one minimal %s result on the originating peer',
		async (status, expectedFields) => {
			const { peer, commands, channel } = await connected()
			// A click's receipt never carries the host's own code or detail.
			const host = {
				...result,
				status,
				detail: 'private',
				start: -1,
				code: 'untrusted' as never,
			}
			peer.clickResult(host)
			commands(
				{
					...click('move'),
					command: {
						type: 'computer.move',
						x: { absolute: 12 },
						y: { absolute: 24 },
					},
				},
				click(),
			)
			// Where native commands run, the move is answered on its own, with a code of the service's set.
			peer.clickResult({ ...host, commandId: 'move' })
			expect(results(channel)).toHaveLength(1)
			expect(results(channel)[0].results[0]).toMatchObject({
				command_id: 'move',
				status,
			})
			peer.clickResult({ ...host, sessionId: 'other' })
			expect(results(channel)).toHaveLength(1)
			peer.clickResult(host)
			peer.clickResult(host)
			commands(click())
			peer.clickResult(host)
			expect(results(channel)).toHaveLength(2)
			expect(results(channel)[1]).toEqual({
				type: 'computer.command.results',
				event_id: expect.stringMatching(/^[a-f0-9-]{36}$/iu),
				results: [{ command_id: result.commandId, status, ...expectedFields }],
			})
			// Why a command failed goes in an error of its own, in this app's words for a click.
			expect(errors(channel).map((sent) => [sent.command_id, sent.message])).toEqual(
				status === 'failed'
					? [
							['move', UNCONFIRMED],
							[result.commandId, UNCONFIRMED],
						]
					: [],
			)
			expect(channel.send).toHaveBeenCalledTimes(status === 'failed' ? 4 : 2)
			const wire = JSON.stringify(channel.send.mock.calls)
			expect(wire).not.toContain('untrusted')
			expect(wire).not.toContain('private')
			peer.close()
		},
	)

	it('answers a command the host never runs once, as failed with invalid_command, and nothing it does run', async () => {
		const { peer, commands, channel } = await connected()
		const ready = (command_id: string, command: object) => ({
			op: 'ready',
			command_id,
			command,
		})
		commands(
			ready('key', { type: 'computer.draw' }),
			ready('text', {
				type: 'computer.text',
				text: '{"kind":"reply","text":"Hi"}',
			}),
			ready('look', { type: 'computer.inspect' }),
			ready('press', { type: 'computer.press', key: 'return' }),
			// A drag runs here, recorded until its release, so it is never refused as unsupported.
			ready('drag', { type: 'computer.drag', button: 'left' }),
			ready('stop', { type: 'computer.hangup' }),
			{ op: 'begin', command_id: 'later', command_type: 'computer.draw' },
		)
		commands(ready('key', { type: 'computer.draw' }), click())
		expect(results(channel)).toEqual([
			{
				type: 'computer.command.results',
				event_id: expect.stringMatching(/^[a-f0-9-]{36}$/iu),
				results: [{ command_id: 'key', status: 'failed', code: 'invalid_command' }],
			},
		])
		commands(ready('later', { type: 'computer.draw' }))
		expect(results(channel)).toHaveLength(2)
		expect(results(channel)[1].results).toEqual([
			{ command_id: 'later', status: 'failed', code: 'invalid_command' },
		])
		expect(errors(channel).map((sent) => [sent.command_id, sent.message])).toEqual([
			['key', 'Namzu does not run this command.'],
			['later', 'Namzu does not run this command.'],
		])
		peer.close()
		commands(ready('after', { type: 'computer.draw' }))
		expect(channel.send).toHaveBeenCalledTimes(4)
	})

	it("sends a native command's result in the service's shape, once, with its code and held keys, and why it failed on its own", async () => {
		const { peer, commands, channel } = await connected()
		const ready = (command_id: string, command: object) => ({
			op: 'ready',
			command_id,
			command,
		})
		commands(
			ready('hold', { type: 'computer.hold', key: 'cmd' }),
			ready('key', { type: 'computer.press', key: 'warp' }),
		)
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'hold',
			status: 'succeeded',
			held: ['cmd'],
			timestamp: 12.5,
		})
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'key',
			status: 'failed',
			code: 'invalid_command',
			held: ['cmd'],
			// Only a command that succeeded has a clock.
			timestamp: 12.75,
			reason: 'There is no key of that name.',
			output: 'kept in the app',
		})
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'key',
			status: 'succeeded',
		})
		expect(results(channel)).toHaveLength(2)
		expect(errors(channel)).toEqual([
			{
				type: 'client.error',
				event_id: expect.stringMatching(/^[a-f0-9-]{36}$/iu),
				observed_at_ntp_ms: expect.any(Number),
				code: 'command_failed',
				command_id: 'key',
				message: 'There is no key of that name.',
			},
		])
		expect(JSON.stringify(channel.send.mock.calls)).not.toContain('kept in the app')
		expect(results(channel)[0]).toEqual({
			type: 'computer.command.results',
			event_id: expect.stringMatching(/^[a-f0-9-]{36}$/iu),
			results: [{ command_id: 'hold', status: 'succeeded', timestamp: 12.5 }],
			held_modifiers: ['cmd'],
		})
		expect(results(channel)[1]).toEqual({
			type: 'computer.command.results',
			event_id: expect.stringMatching(/^[a-f0-9-]{36}$/iu),
			results: [
				{
					command_id: 'key',
					status: 'failed',
					code: 'invalid_command',
				},
			],
			held_modifiers: ['cmd'],
		})
		peer.close()
	})

	it('answers a click the host ran natively after a move with its code', async () => {
		const { peer, commands, channel } = await connected()
		commands(click())
		peer.clickResult({
			...result,
			status: 'failed',
			code: 'invalid_command',
			held: [],
		})
		expect(results(channel)[0]).toMatchObject({
			results: [
				{
					command_id: result.commandId,
					status: 'failed',
					code: 'invalid_command',
				},
			],
			held_modifiers: [],
		})
		peer.close()
	})

	it('answers an interrupted native command, never an interrupted click', async () => {
		const { peer, commands, channel } = await connected()
		commands(click(), {
			op: 'ready',
			command_id: 'key',
			command: { type: 'computer.press', key: 'a' },
		})
		peer.clickResult({ ...result, status: 'interrupted' as never })
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'key',
			status: 'interrupted',
			code: 'user_input',
		})
		expect(channel.send).toHaveBeenCalledOnce()
		expect(JSON.parse(channel.send.mock.calls[0][0]).results).toEqual([
			{ command_id: 'key', status: 'interrupted', code: 'user_input' },
		])
		peer.close()
	})

	it('answers a text command once: done, certainly not run, or skipped as stale context', async () => {
		const { peer, commands, channel } = await connected()
		const text = (command_id: string) => [
			{ op: 'begin', command_id, command_type: 'computer.text' },
			{
				op: 'ready',
				command_id,
				command: {
					type: 'computer.text',
					text: '{"kind":"task","text":"Open Notes."}',
				},
			},
		]
		commands(...text('ran'), ...text('dropped'), ...text('refused'), ...text('unknown'))
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'ran',
			status: 'succeeded',
			timestamp: 3,
		})
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'ran',
			status: 'failed',
			timestamp: 3.5,
		})
		peer.clickResult({
			sessionId: 'other',
			commandId: 'dropped',
			status: 'skipped',
			timestamp: 4,
		})
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'dropped',
			status: 'skipped',
			code: 'invalid_command',
			timestamp: 4.5,
		})
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'dropped',
			status: 'skipped',
			timestamp: 5,
		})
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'unseen',
			status: 'skipped',
			timestamp: 6,
		})
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'refused',
			status: 'failed',
			code: 'execution_failed',
		})
		// An effect nobody can confirm gets no answer, so that it never invites a retry.
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'unknown',
			status: 'interrupted',
			timestamp: 8,
		})
		peer.clickResult({
			sessionId: 'peer',
			commandId: 'unknown',
			status: 'succeeded',
			timestamp: 9,
		})
		expect(results(channel).map((sent) => sent.results)).toEqual([
			[{ command_id: 'ran', status: 'succeeded', timestamp: 3 }],
			// Skipped is always stale_context, and only what succeeded has a clock.
			[{ command_id: 'dropped', status: 'skipped', code: 'stale_context' }],
			[{ command_id: 'refused', status: 'failed', code: 'execution_failed' }],
		])
		expect(results(channel)[0]).toEqual({
			type: 'computer.command.results',
			event_id: expect.stringMatching(/^[a-f0-9-]{36}$/iu),
			results: [{ command_id: 'ran', status: 'succeeded', timestamp: 3 }],
		})
		expect(errors(channel).map((sent) => [sent.command_id, sent.message])).toEqual([
			['refused', UNCONFIRMED],
		])
		peer.close()
	})

	it('answers nothing on a typed question peer', async () => {
		const { commands, channel } = await connected('question')
		commands({
			op: 'ready',
			command_id: 'key',
			command: { type: 'computer.hotkey', keys: ['cmd', 't'] },
		})
		expect(channel.send).not.toHaveBeenCalled()
	})

	const reply = (command_id: string) => [
		{ op: 'begin', command_id, command_type: 'computer.text' },
		{
			op: 'ready',
			command_id,
			command: { type: 'computer.text', text: '{"kind":"reply","text":"Hi"}' },
		},
	]

	it.each(['late', 'not late', 'undecided'])(
		'drops only the command a cancellation names, without waiting for the host (%s)',
		async (decision) => {
			const { peer, receive, commands, channel, options } = await connected()
			commands(...reply('answer'), click('named'), click())
			// A sharper inspect picture ends only where the host does not call the cancellation late.
			const interrupt = vi.spyOn(peer['detail'] as { interrupt(): void }, 'interrupt')
			const verified = deferred<boolean>()
			options.event.mockReturnValueOnce(verified.promise).mockReturnValueOnce(verified.promise)
			receive({ type: 'computer.command.cancelled', command_id: 'answer' })
			receive({ type: 'computer.command.cancelled', command_id: 'named' })
			if (decision !== 'undecided') verified.resolve(decision === 'late')
			// The click already ran: its result goes at once, so the model never asks for it again.
			peer.clickResult(result)
			peer.clickResult(result)
			peer.clickResult({ ...result, commandId: 'named' })
			peer.clickResult({ ...result, commandId: 'answer', status: 'failed' })
			expect(results(channel).map((sent) => sent.results[0].command_id)).toEqual([result.commandId])
			expect(errors(channel)).toEqual([])
			if (decision !== 'undecided') await verified.promise
			expect(interrupt).toHaveBeenCalledTimes(decision === 'not late' ? 2 : 0)
			// What the host decides adds no answer.
			expect(results(channel)).toHaveLength(1)
			peer.close()
		},
	)

	it('ends the session where the host cannot decide on a cancellation', async () => {
		const { receive, commands, options } = await connected()
		commands(...reply('answer'))
		options.event.mockReturnValueOnce(Promise.reject(new Error('host gone')))
		const ended = deferred<void>()
		options.failed.mockImplementationOnce(() => ended.resolve())
		receive({ type: 'computer.command.cancelled', command_id: 'answer' })
		await ended.promise
	})

	it.each([
		['replay', 1],
		['closed', 0],
		['new session', 0],
	] as const)('answers a click at most once, on its own session (%s)', async (mode, sent) => {
		const { peer, receive, commands, channel } = await connected()
		commands(click())
		if (mode === 'replay') commands(click())
		if (mode === 'closed') peer.close()
		if (mode === 'new session') receive({ type: 'session.created', session: { id: 'another' } })
		peer.clickResult(result)
		peer.clickResult(result)
		expect(results(channel)).toHaveLength(sent)
		peer.close()
	})

	it('rejects a malformed ID, a partial command and an invalid status', async () => {
		const { peer, commands, channel } = await connected()
		const bad = ['', '-id', 'with space', 'a'.repeat(129)]
		commands(...bad.map(click), { ...click('partial'), op: 'begin' }, click())
		for (const commandId of [...bad, 'partial']) peer.clickResult({ ...result, commandId })
		peer.clickResult({ ...result, status: 'raw' as 'failed' })
		expect(channel.send).not.toHaveBeenCalled()
		peer.close()
	})

	it('answers a click with no button, another button or more fields, so the model hears why it did not run', async () => {
		const { peer, commands, channel } = await connected()
		commands(
			{ ...click('unnamed'), command: { type: 'computer.click' } },
			{
				...click('right'),
				command: { type: 'computer.click', button: 'right' },
			},
			{ ...click('extra'), command: { ...click().command, count: 2 } },
			// Named twice, answered once.
			click('reused'),
			click('reused'),
		)
		const ids = ['unnamed', 'right', 'extra', 'reused']
		for (const commandId of [...ids, ...ids])
			peer.clickResult({ ...result, commandId, status: 'failed' })
		expect(results(channel).map((sent) => sent.results)).toEqual(
			ids.map((command_id) => [{ command_id, status: 'failed', code: 'execution_failed' }]),
		)
		peer.close()
	})

	it.each(['voice', 'question'] as const)(
		'never reports results on a %s-only peer',
		async (mode) => {
			const { peer, commands, channel } = await connected(mode)
			commands(click())
			peer.clickResult(result)
			expect(channel.send).not.toHaveBeenCalled()
			peer.close()
		},
	)

	const lose = async (reason: string) => {
		const f = await connected()
		const { peer, receive, commands, channel, pc, selected, track } = f
		commands(click())
		if (reason === 'cancelled update') commands({ op: 'cancelled', command_id: result.commandId })
		else if (reason === 'session replay')
			receive({ type: 'session.created', session: { id: 'peer' } })
		else if (reason === 'disconnect') {
			pc.iceConnectionState = 'disconnected'
			pc.oniceconnectionstatechange?.()
		} else if (reason === 'closed channel') {
			channel.readyState = 'closed'
			peer.clickResult(result)
			channel.readyState = 'open'
		} else if (reason === 'closed peer') peer.close()
		else if (reason === 'muted mic') track.muted = true
		else if (reason === 'ended screen') selected.readyState = 'ended'
		else receive({ type: reason, command_id: result.commandId })
		peer.clickResult(result)
		track.muted = false
		selected.readyState = 'live'
		commands(click())
		peer.clickResult(result)
		return f
	}

	it.each([
		'computer.command.cancelled',
		'session.closed',
		'ended screen',
		'cancelled update',
		'session replay',
		'closed channel',
		'closed peer',
	])('permanently drops the pending receipt on %s', async (reason) => {
		const { peer, channel } = await lose(reason)
		expect(channel.send).not.toHaveBeenCalled()
		peer.close()
	})

	it.each(['computer.input.nack', 'computer.safety.started', 'muted mic', 'disconnect'])(
		'still tells once of a click that ran, around %s',
		async (reason) => {
			const { peer, channel } = await lose(reason)
			expect(results(channel).map((sent) => sent.results[0])).toEqual([
				{ command_id: result.commandId, status: 'succeeded' },
			])
			peer.close()
		},
	)

	it.each([
		'error',
		'hangup',
		'session.error',
		'session.cancelled',
		'session.hangup',
		'computer.error',
		'computer.hangup',
	])('keeps the pending receipt on %s, which only the host decides on', async (type) => {
		const { peer, receive, commands, channel, options } = await connected()
		commands(click())
		receive({
			type,
			error: { type: 'server_error', code: 'model_busy', message: 'busy' },
		})
		peer.clickResult(result)
		expect(channel.send).toHaveBeenCalledOnce()
		expect(options.event).toHaveBeenCalledWith(expect.objectContaining({ type }))
		peer.close()
	})

	it('forwards an error as its own object: the error field, and what it knows of the input named', async () => {
		vi.useFakeTimers()
		const { peer, receive, commands, channel, options } = await connected()
		commands(click(), click('ran'))
		peer.clickResult({ ...result, status: 'failed' })
		peer.clickResult({ ...result, commandId: 'ran' })
		const [failed, ran] = results(channel).map((sent) => sent.event_id)
		const why = errors(channel)[0].event_id
		expect(peer.ask({ sessionId: 'peer', eventId: 'typed', text: 'What is this?' })).toBe(true)
		const error = (client_event_id?: string, extra: object = {}) => ({
			type: 'error',
			event_id: 'server-event',
			private: 'screen text',
			error: {
				type: 'invalid_request_error',
				code: 'some_code',
				message: 'private message',
				...(client_event_id ? { client_event_id } : {}),
			},
			...extra,
		})
		options.event.mockClear()
		receive(
			error(failed, {
				namzuInput: { kind: 'resultSucceeded', pending: false },
			}),
		)
		await vi.advanceTimersByTimeAsync(500)
		receive(error(ran))
		receive(error('typed'))
		receive({ type: 'input.accepted', client_event_id: failed })
		receive({ type: 'input.accepted', client_event_id: 'typed' })
		await vi.advanceTimersByTimeAsync(1000)
		receive(error(failed))
		receive(error('typed'))
		receive(error('unknown'))
		receive(error())
		// The error that says why is not waited for: one that names it is read as naming nothing.
		receive(error(why))
		const forwarded = options.event.mock.calls
			.map(([event]) => event)
			.filter((event) => event.type === 'error')
		// The service's own fields beside the error never cross, and its own note is replaced.
		expect(forwarded[0]).toEqual({
			type: 'error',
			error: {
				type: 'invalid_request_error',
				code: 'some_code',
				message: 'private message',
				client_event_id: failed,
			},
			namzuInput: { kind: 'resultFailed', pending: true, age: 'lt100ms' },
		})
		expect(forwarded.slice(1).map((event) => event.namzuInput)).toEqual([
			{ kind: 'resultSucceeded', pending: false, age: 'lt1s' },
			{ kind: 'typedAsk', pending: true, age: 'lt1s' },
			{ kind: 'resultFailed', pending: false, age: 'ge1s' },
			{ kind: 'typedAsk', pending: false, age: 'ge1s' },
			{ kind: 'none', pending: false },
			undefined,
			{ kind: 'none', pending: false },
		])
		// An error ends nothing here, and clears no receipt: the host decides.
		commands(click('later'))
		peer.clickResult({ ...result, commandId: 'later' })
		expect(results(channel)).toHaveLength(3)
		expect(options.failed).not.toHaveBeenCalled()
		peer.close()
	})

	it('forgets the oldest input it sent, which then counts as not pending', async () => {
		const { peer, receive, commands, channel, options } = await connected()
		const ids = Array.from({ length: 65 }, (_, i) => `c${i}`)
		commands(...ids.slice(0, 32).map((id) => click(id)))
		commands(...ids.slice(32).map((id) => click(id)))
		for (const id of ids) peer.clickResult({ ...result, commandId: id, status: 'failed' })
		const [first, second] = results(channel).map((sent) => sent.event_id)
		options.event.mockClear()
		receive({
			type: 'error',
			error: { code: 'x', message: 'y', client_event_id: first },
		})
		receive({
			type: 'error',
			error: { code: 'x', message: 'y', client_event_id: second },
		})
		expect(options.event.mock.calls.map(([event]) => event.namzuInput)).toEqual([
			{ kind: 'none', pending: false },
			expect.objectContaining({ kind: 'resultFailed', pending: true }),
		])
		peer.close()
	})

	it('answers each command once, however many came before it', async () => {
		const { peer, commands, channel } = await connected()
		for (let batch = 0; batch < 16; batch++)
			commands(...Array.from({ length: 64 }, (_, i) => click(`c${batch * 64 + i}`)))
		peer.clickResult({ ...result, commandId: 'c0' })
		commands(click(), click('c0'))
		peer.clickResult({ ...result, commandId: 'c0' })
		peer.clickResult(result)
		expect(results(channel).map((sent) => sent.results[0].command_id)).toEqual([
			'c0',
			result.commandId,
		])
		peer.close()
	})

	it('never retries a failed transmission', async () => {
		const { peer, commands, channel, options } = await connected()
		commands(click())
		channel.send.mockImplementationOnce(() => {
			throw new Error('private transport error')
		})
		peer.clickResult(result)
		peer.clickResult(result)
		expect(channel.send).toHaveBeenCalledOnce()
		expect(options.failed).toHaveBeenCalledOnce()
	})
})

describe('local picture dimensions for live pointer commands', () => {
	function display(screenOnly = false) {
		vi.useFakeTimers()
		const settings = { width: 1632, height: 458 }
		const selected = Object.assign(screenTrack(), {
			getSettings: () => settings,
		})
		const f = setup(screenWith(selected), screenOnly)
		const pc = Object.assign(f.pc, {
			connectionState: 'connected',
			signalingState: 'stable',
		})
		const sender = Object.assign(f.video.sender, { track: selected })
		const encodings = [{ active: true, scaleResolutionDownBy: 1 }]
		sender.getParameters.mockImplementation(() => ({
			transactionId: 'local',
			encodings,
		}))
		const connect = () =>
			f.channel.onmessage?.({
				data: JSON.stringify({
					type: 'session.created',
					session: { id: 'peer' },
				}),
			})
		return { ...f, pc, sender, selected, settings, encodings, connect }
	}

	it.each([true, false])(
		'ends sharing on a persistent microphone mute with pointer dimensions %s',
		async (bound) => {
			const { peer, track, selected, settings, connect, options, channel } = display()
			if (!bound) settings.width++
			await peer.start()
			connect()
			expect(peer.pictureSize()).toEqual(bound ? settings : undefined)
			track.muted = true
			track.onmute?.()
			expect(peer.pictureSize()).toBeUndefined()
			expect(options.pictureGap).toHaveBeenCalledTimes(bound ? 1 : 0)
			await vi.advanceTimersByTimeAsync(2999)
			expect(options.failed).not.toHaveBeenCalled()
			track.onmute?.()
			await vi.advanceTimersByTimeAsync(1)
			expect(options.failed).toHaveBeenCalledExactlyOnceWith('microphone-muted')
			expect(track.stop).toHaveBeenCalledOnce()
			expect(selected.stop).toHaveBeenCalledOnce()
			expect(channel.close).toHaveBeenCalledOnce()
			expect(track.onmute).toBeNull()
			expect(track.onunmute).toBeNull()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	function packet(captured = Date.now()) {
		return {
			type: 'computer.commands',
			updates: [
				{
					op: 'ready',
					command_id: 'click',
					command: { type: 'computer.click', button: 'left' },
					input_video_capture_ntp_ms: captured + 2_208_988_800_000,
				},
			],
		}
	}

	it('recovers an initially reduced raster only after two full frames from the same source', async () => {
		const { peer, connect, sender, settings, options } = display()
		const identity = {
			mediaSourceId: 'screen-source',
			ssrc: 7,
			qualityLimitationResolutionChanges: 1,
		}
		sender.getStats.mockResolvedValueOnce(
			picture({ ...identity, frameWidth: 816, frameHeight: 229 }),
		)
		await peer.start()
		connect()
		const old = packet()
		expect(peer.pictureSize(old)).toBeUndefined()
		sender.getStats.mockResolvedValueOnce(
			picture({
				...identity,
				qualityLimitationResolutionChanges: 2,
				framesSent: 2,
			}),
		)
		await vi.advanceTimersByTimeAsync(250)
		expect(peer.pictureSize(packet())).toBeUndefined()
		sender.getStats.mockResolvedValueOnce(
			picture({
				...identity,
				qualityLimitationResolutionChanges: 2,
				framesSent: 3,
			}),
		)
		await vi.advanceTimersByTimeAsync(250)
		expect(peer.pictureSize(old)).toBeUndefined()
		await vi.advanceTimersByTimeAsync(1)
		expect(peer.pictureSize(packet())).toEqual(settings)
		expect(options.failed).not.toHaveBeenCalled()
		peer.close()
	})

	it.each(['source', 'ssrc', 'counter', 'settings', 'scale', 'aspect', 'missing identity'])(
		'does not recover reduced frames when %s is unverified',
		async (reason) => {
			const { peer, connect, sender, settings, encodings } = display()
			const identity = { mediaSourceId: 'screen-source', ssrc: 7 }
			sender.getStats.mockResolvedValueOnce(
				picture({
					...identity,
					frameWidth: 816,
					frameHeight: reason === 'aspect' ? 228 : 229,
					...(reason === 'missing identity' ? { mediaSourceId: undefined } : {}),
				}),
			)
			await peer.start()
			connect()
			if (reason === 'settings') settings.width++
			if (reason === 'scale') encodings[0].scaleResolutionDownBy = 2
			sender.getStats.mockResolvedValue(
				picture({
					...identity,
					framesSent: reason === 'counter' ? 1 : 2,
					...(reason === 'source' ? { mediaSourceId: 'other' } : {}),
					...(reason === 'ssrc' ? { ssrc: 8 } : {}),
				}),
			)
			await vi.advanceTimersByTimeAsync(750)
			expect(peer.pictureSize(packet())).toBeUndefined()
			peer.close()
		},
	)

	it.each([
		[true, 'noiseSuppressionOn'],
		[false, 'noiseSuppressionOff'],
		[undefined, 'noiseSuppressionUnknown'],
		['true', 'noiseSuppressionUnknown'],
	] as const)(
		'reports only the active microphone suppression stage for %s',
		async (value, stage) => {
			const { peer, options, sender, track, mic } = display()
			const screenHealth = vi.fn()
			const getSettings = vi.fn(() => ({
				deviceId: 'private device',
				groupId: 'private group',
				noiseSuppression: value,
			}))
			Object.assign(track, { getSettings })
			Object.assign(options, { screenFlow: vi.fn(), screenHealth })
			sender.getStats.mockResolvedValue(picture({ framesSent: 2 }))
			await peer.start()
			expect(CAPTURE_CONSTRAINTS.audio.noiseSuppression).toBe(true)
			expect(mic).toHaveBeenCalledExactlyOnceWith(CAPTURE_CONSTRAINTS)
			expect(getSettings).toHaveBeenCalledOnce()
			expect(screenHealth.mock.calls).toEqual([['firstPicture'], ['pictureFlow'], [stage]])
			expect(track.enabled).toBe(true)
			expect(options.failed).not.toHaveBeenCalled()
			peer.close()
		},
	)

	it('keeps listening if reading or reporting the microphone setting fails', async () => {
		const { peer, options, sender, track } = display()
		const screenHealth = vi.fn((stage: string) => {
			if (stage === 'noiseSuppressionUnknown') throw new Error('diagnostics unavailable')
		})
		Object.assign(track, {
			getSettings: () => {
				throw new Error('private device error')
			},
		})
		Object.assign(options, { screenFlow: vi.fn(), screenHealth })
		sender.getStats.mockResolvedValue(picture({ framesSent: 2 }))
		await peer.start()
		expect(screenHealth.mock.calls).toEqual([
			['firstPicture'],
			['pictureFlow'],
			['noiseSuppressionUnknown'],
		])
		expect(track.enabled).toBe(true)
		expect(options.failed).not.toHaveBeenCalled()
		peer.close()
	})

	it('keeps live voice muted across a slow first frame and a further delay before the second', async () => {
		const { peer, options, sender, track } = display()
		const screenHealth = vi.fn()
		Object.assign(options, { screenFlow: vi.fn(), screenHealth })
		sender.getStats.mockResolvedValue(new Map())
		const start = peer.start()
		await vi.advanceTimersByTimeAsync(2850)
		expect(screenHealth).not.toHaveBeenCalled()
		sender.getStats.mockResolvedValue(picture())
		await vi.advanceTimersByTimeAsync(3500)
		expect(track.enabled).toBe(false)
		expect(options.microphone).not.toHaveBeenCalled()
		expect(screenHealth.mock.calls).toEqual([['firstPicture']])
		sender.getStats.mockResolvedValue(picture({ framesSent: 2 }))
		await vi.advanceTimersByTimeAsync(50)
		await start
		expect(screenHealth.mock.calls).toEqual([
			['firstPicture'],
			['pictureFlow'],
			['noiseSuppressionUnknown'],
		])
		expect(options.microphone).toHaveBeenCalledOnce()
		expect(track.enabled).toBe(true)
		peer.close()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each(['ssrc', 'source', 'track', 'cancel'])(
		'discards the first live frame on a change of %s before progress',
		async (mode) => {
			const { peer, options, sender, track } = display()
			const screenHealth = vi.fn()
			Object.assign(options, { screenFlow: vi.fn(), screenHealth })
			sender.getStats
				.mockResolvedValueOnce(picture({ mediaSourceId: 'a', ssrc: 7 }))
				.mockResolvedValue(
					picture({
						framesSent: 2,
						mediaSourceId: mode === 'source' ? 'b' : 'a',
						ssrc: mode === 'ssrc' ? 8 : 7,
					}),
				)
			const stopped = expect(peer.start()).rejects.toThrow()
			await vi.advanceTimersByTimeAsync(0)
			if (mode === 'track') Object.assign(sender, { track: screenTrack() })
			if (mode === 'cancel') peer.close()
			await vi.advanceTimersByTimeAsync(50)
			await stopped
			expect(track.enabled).toBe(false)
			expect(options.microphone).not.toHaveBeenCalled()
			expect(screenHealth.mock.calls).toEqual([['firstPicture']])
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it.each(['none', 'single', 'pending', 'ambiguous', 'fractional'])(
		'never starts voice on inadequate live screen evidence (%s)',
		async (mode) => {
			const { peer, options, sender, track, selected } = display()
			const screenHealth = vi.fn()
			Object.assign(options, { screenFlow: vi.fn(), screenHealth })
			const report = picture({ framesSent: mode === 'fractional' ? 2.5 : 2 })
			if (mode === 'none') report.clear()
			if (mode === 'ambiguous') report.set('other', { ...report.get('out') })
			const lone = mode === 'single' || mode === 'pending'
			if (mode === 'pending')
				sender.getStats
					.mockResolvedValueOnce(picture())
					.mockReturnValue(deferred<typeof report>().promise)
			else sender.getStats.mockResolvedValue(lone ? picture() : report)
			const stopped = expect(peer.start()).rejects.toThrow('Could not verify screen sharing')
			await vi.advanceTimersByTimeAsync(lone ? 4499 : 2999)
			expect(track.stop).not.toHaveBeenCalled()
			await vi.advanceTimersByTimeAsync(1)
			await stopped
			expect(options.microphone).not.toHaveBeenCalled()
			expect(track.enabled).toBe(false)
			expect(selected.stop).toHaveBeenCalledOnce()
			expect(screenHealth.mock.calls).toEqual(lone ? [['firstPicture'], ['videoStatsUnknown']] : [])
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it.each([
		[10, 2, 'videoSourceIdle'],
		[12, 2, 'videoEncodeIdle'],
		[12, 4, 'videoSendIdle'],
		[9, 2, 'videoStatsUnknown'],
		[undefined, 2, 'videoStatsUnknown'],
	] as const)(
		'reports only one coarse stall reason for %s captured and %s encoded',
		async (frames, encoded, reason) => {
			const { peer, options, sender, connect } = display()
			const screenHealth = vi.fn()
			const screenFlow = vi.fn()
			Object.assign(options, { screenFlow, screenHealth })
			const stats = (frames: number | undefined, framesEncoded: number) =>
				picture({
					mediaSourceId: 'video',
					ssrc: 5,
					framesSent: 2,
					framesEncoded,
				}).set('video', {
					type: 'media-source',
					kind: 'video',
					frames,
				})
			sender.getStats.mockResolvedValueOnce(stats(10, 2)).mockResolvedValue(stats(frames, encoded))
			await peer.start()
			connect()
			await vi.advanceTimersByTimeAsync(4000)
			expect(screenHealth.mock.calls).toEqual([
				['firstPicture'],
				['pictureFlow'],
				['noiseSuppressionUnknown'],
				[reason],
			])
			expect(screenFlow).toHaveBeenCalledExactlyOnceWith(true)
			peer.close()
		},
	)

	// 1632 by 458 sent with a long edge of 1024.
	const liveEncoding = {
		active: true,
		scaleResolutionDownBy: 1.59375,
		maxFramerate: 60,
		maxBitrate: 1_177_078,
	}

	it.each([
		['no limit', {}, {}],
		['higher limits', { maxFramerate: 120, maxBitrate: 9_000_000 }, {}],
		[
			'lower limits',
			{ maxFramerate: 2, maxBitrate: 600_000 },
			{ maxFramerate: 2, maxBitrate: 600_000 },
		],
	])(
		'sends the live display near 1024 up to 60 a second, never loosening %s',
		async (_name, negotiated, kept) => {
			const { peer, connect, options, sender, encodings } = display()
			Object.assign(options, { screenFlow: vi.fn() })
			sender.getStats.mockResolvedValue(
				picture({ framesSent: 2, frameWidth: 1024, frameHeight: 287 }),
			)
			Object.assign(encodings[0], negotiated)
			await peer.start()
			connect()
			expect(sender.setParameters).toHaveBeenCalledExactlyOnceWith({
				transactionId: 'local',
				degradationPreference: 'maintain-resolution',
				encodings: [{ ...liveEncoding, ...kept }],
			})
			// The host measures on the size that is sent.
			expect(peer.pictureSize()).toEqual({ width: 1024, height: 287 })
			peer.close()
		},
	)

	it('does not set a live encoder budget for a typed screen question', async () => {
		const { peer, sender, options } = display(true)
		const screenHealth = vi.fn()
		Object.assign(options, { screenFlow: vi.fn(), screenHealth })
		await peer.start()
		expect(screenHealth).not.toHaveBeenCalled()
		expect(sender.setParameters).toHaveBeenCalledExactlyOnceWith({
			transactionId: 'local',
			degradationPreference: 'maintain-resolution',
			encodings: [{ active: true, scaleResolutionDownBy: 1 }],
		})
		peer.close()
	})

	function stillScreen() {
		const f = display()
		const screenFlow = vi.fn()
		const screenWarning = vi.fn()
		Object.assign(f.options, { screenFlow, screenWarning })
		const counts = { sent: 2, encoded: 2, source: true }
		f.sender.getStats.mockImplementation(async () =>
			picture({
				mediaSourceId: 'video',
				ssrc: 5,
				framesSent: counts.sent,
				framesEncoded: counts.encoded,
			}).set('video', {
				type: 'media-source',
				kind: 'video',
				frames: 10 + (counts.source ? Math.floor(performance.now() / 250) : 0),
			}),
		)
		return { ...f, counts, screenFlow, screenWarning }
	}

	it('asks the existing encoder for a key frame before a gap without changing its settings', async () => {
		const { peer, sender, connect, counts, screenFlow, screenWarning, options } = stillScreen()
		await peer.start()
		connect()
		sender.setParameters.mockClear()
		await vi.advanceTimersByTimeAsync(999)
		expect(sender.setParameters).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(sender.setParameters).toHaveBeenCalledExactlyOnceWith(
			{ transactionId: 'local', encodings: [liveEncoding] },
			{ encodingOptions: [{ keyFrame: true }] },
		)
		counts.sent++
		counts.encoded++
		await vi.advanceTimersByTimeAsync(1000)
		expect(options.pictureGap).not.toHaveBeenCalled()
		expect(screenFlow).not.toHaveBeenCalled()
		expect(screenWarning).not.toHaveBeenCalled()
		peer.close()
	})

	it('retires positions on time but skips the warning for brief encoder-only stalls', async () => {
		const { peer, connect, counts, screenFlow, screenWarning, options, settings } = stillScreen()
		await peer.start()
		connect()
		const stale = packet()
		await vi.advanceTimersByTimeAsync(2500)
		expect(options.pictureGap).toHaveBeenCalledExactlyOnceWith('peer')
		expect(screenFlow).toHaveBeenCalledExactlyOnceWith(true)
		expect(peer.pictureSize(packet())).toBeUndefined()
		counts.sent++
		counts.encoded++
		await vi.advanceTimersByTimeAsync(1000)
		expect(screenFlow.mock.calls).toEqual([[true], [false]])
		expect(screenWarning).not.toHaveBeenCalled()
		expect(peer.pictureSize(stale)).toBeUndefined()
		expect(peer.pictureSize(packet())).toEqual(settings)
		peer.close()
	})

	it('requires another fresh frame after the post-mute baseline to resume', async () => {
		const { peer, connect, selected, counts, screenFlow, screenWarning } = stillScreen()
		await peer.start()
		connect()
		await vi.advanceTimersByTimeAsync(2000)
		selected.muted = true
		selected.onmute?.()
		await vi.advanceTimersByTimeAsync(500)
		expect(screenWarning).toHaveBeenCalledOnce()
		selected.muted = false
		counts.sent++
		counts.encoded++
		await vi.advanceTimersByTimeAsync(500)
		expect(screenFlow).toHaveBeenCalledExactlyOnceWith(true)
		expect(peer.pictureSize(packet())).toBeUndefined()
		counts.sent++
		counts.encoded++
		await vi.advanceTimersByTimeAsync(500)
		expect(screenFlow.mock.calls).toEqual([[true], [false]])
		peer.close()
	})

	it('can refresh an unbound sender without granting coordinates or trusting a replacement', async () => {
		const { peer, connect, settings, sender, counts, screenFlow } = stillScreen()
		settings.width++
		await peer.start()
		connect()
		sender.setParameters.mockClear()
		await vi.advanceTimersByTimeAsync(2100)
		expect(sender.setParameters).toHaveBeenCalledOnce()
		expect(screenFlow).toHaveBeenCalledExactlyOnceWith(true)
		sender.track = Object.assign(screenTrack(), {
			getSettings: () => settings,
		})
		counts.sent++
		counts.encoded++
		await vi.advanceTimersByTimeAsync(5000)
		expect(sender.setParameters).toHaveBeenCalledOnce()
		expect(screenFlow).toHaveBeenCalledExactlyOnceWith(true)
		expect(peer.pictureSize(packet())).toBeUndefined()
		peer.close()
	})

	it.each(['ignored', 'pending', 'rejected'] as const)(
		'keeps stalled commands blocked and bounds %s key-frame requests',
		async (outcome) => {
			const { peer, connect, sender, screenFlow, screenWarning, options } = stillScreen()
			await peer.start()
			connect()
			sender.setParameters.mockClear()
			const pending = deferred<void>()
			if (outcome === 'pending') sender.setParameters.mockReturnValue(pending.promise)
			if (outcome === 'rejected') sender.setParameters.mockRejectedValue(new Error('unsupported'))
			await vi.advanceTimersByTimeAsync(3499)
			expect(screenFlow).toHaveBeenCalledExactlyOnceWith(true)
			expect(screenWarning).not.toHaveBeenCalled()
			await vi.advanceTimersByTimeAsync(1)
			expect(screenWarning).toHaveBeenCalledOnce()
			await vi.advanceTimersByTimeAsync(10000)
			expect(screenWarning).toHaveBeenCalledOnce()
			expect(options.pictureGap).toHaveBeenCalledOnce()
			expect(sender.setParameters).toHaveBeenCalledTimes(outcome === 'pending' ? 1 : 2)
			expect(peer.pictureSize(packet())).toBeUndefined()
			peer.close()
			pending.resolve()
			await vi.advanceTimersByTimeAsync(1500)
			expect(screenFlow).toHaveBeenCalledExactlyOnceWith(true)
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it.each(['source stopped', 'sender blocked', 'muted'] as const)(
		'does not defer warnings or request key frames when %s',
		async (cause) => {
			const { peer, connect, sender, counts, selected, screenWarning } = stillScreen()
			if (cause === 'source stopped') counts.source = false
			await peer.start()
			connect()
			sender.setParameters.mockClear()
			if (cause === 'muted') {
				selected.muted = true
				selected.onmute?.()
			}
			for (let i = 0; i < 4; i++) {
				if (cause === 'sender blocked') counts.encoded++
				await vi.advanceTimersByTimeAsync(500)
			}
			expect(sender.setParameters).not.toHaveBeenCalled()
			expect(screenWarning).toHaveBeenCalledOnce()
			peer.close()
		},
	)

	it('reuses the bound sender checks and suspends coordinates until the frozen picture recovers', async () => {
		const { peer, connect, options, sender, settings } = display()
		const screenFlow = vi.fn()
		Object.assign(options, { screenFlow })
		sender.getStats.mockResolvedValue(picture({ framesSent: 2 }))
		await peer.start()
		connect()
		await vi.advanceTimersByTimeAsync(2250)
		expect(sender.getStats).toHaveBeenCalledTimes(10)
		expect(screenFlow).toHaveBeenCalledExactlyOnceWith(true)
		expect(options.pictureGap).toHaveBeenCalledExactlyOnceWith('peer')
		expect(peer.pictureSize(packet())).toBeUndefined()
		sender.getStats.mockResolvedValue(picture({ framesSent: 3 }))
		await vi.advanceTimersByTimeAsync(750)
		expect(screenFlow.mock.calls).toEqual([[true], [false]])
		expect(peer.pictureSize(packet())).toEqual(settings)
		peer.close()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('does not pile up unbound stats or resume from a late sample after closing', async () => {
		const { peer, connect, options, sender, settings } = display()
		const screenFlow = vi.fn()
		Object.assign(options, { screenFlow })
		sender.getStats.mockResolvedValue(picture({ framesSent: 2 }))
		settings.width++
		await peer.start()
		connect()
		const pending = deferred<ReturnType<typeof picture>>()
		sender.getStats.mockReturnValueOnce(pending.promise)
		await vi.advanceTimersByTimeAsync(8000)
		expect(sender.getStats).toHaveBeenCalledTimes(2)
		expect(screenFlow).toHaveBeenCalledExactlyOnceWith(true)
		expect(options.pictureGap).toHaveBeenCalledExactlyOnceWith('peer')
		peer.close()
		pending.resolve(picture({ framesSent: 3 }))
		await vi.advanceTimersByTimeAsync(1000)
		expect(screenFlow).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('invalidates once per interruption, including a permanent discard after recovery', async () => {
		const { peer, connect, selected, options, sender, settings, channel } = display()
		await peer.start()
		connect()
		expect(peer.pictureSize()).toEqual(settings)
		expect(options.pictureGap).not.toHaveBeenCalled()
		selected.muted = true
		selected.onmute?.()
		selected.onmute?.()
		await vi.advanceTimersByTimeAsync(750)
		expect(options.pictureGap).toHaveBeenCalledExactlyOnceWith('peer')
		selected.muted = false
		sender.getStats
			.mockResolvedValueOnce(picture({ framesSent: 3 }))
			.mockResolvedValue(picture({ framesSent: 4 }))
		await vi.advanceTimersByTimeAsync(500)
		expect(peer.pictureSize(packet())).toEqual(settings)
		settings.width++
		expect(peer.pictureSize(packet())).toBeUndefined()
		expect(peer.pictureSize(packet())).toBeUndefined()
		peer.close()
		expect(options.pictureGap.mock.calls).toEqual([['peer'], ['peer']])
		expect(channel.send).not.toHaveBeenCalled()
	})

	it('notifies the host on stalled stats without waiting for another command or polling twice', async () => {
		const { peer, connect, sender, options } = display()
		await peer.start()
		connect()
		const stalled = deferred<ReturnType<typeof picture>>()
		sender.getStats.mockReturnValueOnce(stalled.promise)
		await vi.advanceTimersByTimeAsync(500)
		expect(options.pictureGap).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(options.pictureGap).toHaveBeenCalledExactlyOnceWith('peer')
		stalled.resolve(picture({ frameWidth: 1024 }))
		await vi.advanceTimersByTimeAsync(1000)
		expect(options.pictureGap).toHaveBeenCalledOnce()
		expect(sender.getStats).toHaveBeenCalledTimes(2)
		peer.close()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each([
		'close',
		'session.closed',
		'transport failure',
		'ended track',
		'outage during partial',
		'no handshake',
		'no binding',
		'question',
	])('does not emit a separate invalidation on %s', async (reason) => {
		const { peer, connect, selected, options, pc, channel, sender } = display(reason === 'question')
		if (reason === 'no binding') sender.getStats.mockResolvedValue(picture({ frameWidth: 1200 }))
		await peer.start()
		if (reason !== 'no handshake') connect()
		if (reason === 'close') peer.close()
		else if (reason === 'transport failure') {
			pc.connectionState = 'failed'
			pc.onconnectionstatechange?.()
		} else if (reason === 'ended track') selected.onended?.()
		else if (reason === 'outage during partial') {
			channel.onmessage?.({
				data: JSON.stringify({
					type: 'computer.commands',
					updates: [{ op: 'begin', command_id: 'partial' }],
				}),
			})
			pc.connectionState = 'disconnected'
			pc.onconnectionstatechange?.()
		} else if (reason === 'session.closed') {
			channel.onmessage?.({ data: JSON.stringify({ type: reason }) })
		}
		selected.onmute?.()
		peer.close()
		expect(options.pictureGap).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each(['disconnect', 'video mute', 'microphone mute', 'late stats'])(
		'requires a new baseline, a later sent frame and a fresh command after %s',
		async (reason) => {
			const { peer, connect, pc, sender, selected, track, settings, mic, options } = display()
			await peer.start()
			connect()
			const before = packet()
			expect(peer.pictureSize(before)).toEqual(settings)
			if (reason === 'disconnect') {
				pc.iceConnectionState = 'disconnected'
				pc.oniceconnectionstatechange?.()
			} else if (reason === 'video mute') {
				selected.muted = true
				selected.onmute?.()
			} else if (reason === 'microphone mute') {
				track.muted = true
				track.onmute?.()
			} else {
				const report = deferred<ReturnType<typeof picture>>()
				sender.getStats.mockReturnValueOnce(report.promise)
				await vi.advanceTimersByTimeAsync(750)
				expect(peer.pictureSize(packet())).toBeUndefined()
				report.resolve(picture({ framesSent: 2 }))
				await vi.advanceTimersByTimeAsync(0)
			}
			expect(peer.pictureSize(packet())).toBeUndefined()
			if (reason !== 'late stats') await vi.advanceTimersByTimeAsync(750)
			pc.iceConnectionState = 'completed'
			pc.oniceconnectionstatechange?.()
			selected.muted = false
			track.muted = false
			sender.getStats.mockResolvedValue(picture({ framesSent: 3 }))
			await vi.advanceTimersByTimeAsync(250)
			const baseline = packet()
			expect(peer.pictureSize(baseline)).toBeUndefined()
			await vi.advanceTimersByTimeAsync(250)
			expect(peer.pictureSize(packet())).toBeUndefined()
			sender.getStats.mockResolvedValue(picture({ framesSent: 4 }))
			await vi.advanceTimersByTimeAsync(250)
			expect(peer.pictureSize()).toBeUndefined()
			expect(peer.pictureSize(before)).toBeUndefined()
			expect(peer.pictureSize(baseline)).toBeUndefined()
			expect(peer.pictureSize(packet(Date.now() + 1))).toBeUndefined()
			// One that names no picture is left to the host, which is told since when the picture
			// counts again.
			expect(
				peer.pictureSize({
					type: 'computer.commands',
					updates: [{ op: 'ready' }],
				}),
			).toEqual(settings)
			expect(peer.pictureSince).toBeGreaterThan(Date.parse('2000-01-01'))
			expect(
				peer.pictureSize({
					type: 'computer.commands',
					updates: [...packet().updates, ...before.updates],
				}),
			).toBeUndefined()
			expect(peer.pictureSize(packet())).toEqual(settings)
			expect(
				peer.pictureSize({
					type: 'computer.commands',
					updates: [{ op: 'delta', field: 'text', append: 'a' }],
				}),
			).toEqual(settings)
			// A command keeps its picture however long it takes, and one from before the gap never
			// gets one back.
			const recovered = packet()
			await vi.advanceTimersByTimeAsync(5000)
			expect(peer.pictureSize(recovered)).toEqual(settings)
			expect(peer.pictureSize(before)).toBeUndefined()
			expect(peer.pictureSize(packet())).toEqual(settings)
			expect(mic).toHaveBeenCalledOnce()
			expect(sender.replaceTrack).toHaveBeenCalledOnce()
			expect(options.pictureGap).toHaveBeenCalledExactlyOnceWith('peer')
			expect(options.failed).not.toHaveBeenCalled()
			peer.close()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it('recovers after a transient stats failure only on a later verified frame', async () => {
		const { peer, connect, sender, settings, options } = display()
		await peer.start()
		connect()
		const before = packet()
		sender.getStats.mockRejectedValueOnce(new Error('temporary'))
		await vi.advanceTimersByTimeAsync(250)
		expect(peer.pictureSize(before)).toBeUndefined()
		expect(options.pictureGap).toHaveBeenCalledOnce()
		sender.getStats.mockResolvedValueOnce(picture({ framesSent: 2 }))
		await vi.advanceTimersByTimeAsync(250)
		expect(peer.pictureSize(packet())).toBeUndefined()
		sender.getStats.mockResolvedValueOnce(picture({ framesSent: 3 }))
		await vi.advanceTimersByTimeAsync(250)
		expect(peer.pictureSize(before)).toBeUndefined()
		await vi.advanceTimersByTimeAsync(1)
		expect(peer.pictureSize(packet())).toEqual(settings)
		peer.close()
	})

	it('never adopts an in-flight pre-mute report as the post-recovery baseline', async () => {
		const { peer, connect, selected, sender, settings } = display()
		await peer.start()
		connect()
		const report = deferred<ReturnType<typeof picture>>()
		sender.getStats.mockReturnValueOnce(report.promise)
		await vi.advanceTimersByTimeAsync(250)
		selected.onmute?.()
		report.resolve(picture({ framesSent: 2 }))
		sender.getStats.mockResolvedValueOnce(picture({ framesSent: 3 }))
		await vi.advanceTimersByTimeAsync(250)
		expect(peer.pictureSize(packet())).toBeUndefined()
		sender.getStats.mockResolvedValueOnce(picture({ framesSent: 4 }))
		await vi.advanceTimersByTimeAsync(250)
		expect(peer.pictureSize(packet())).toEqual(settings)
		peer.close()
	})

	it.each(['new sender track', 'resize', 'scale', 'source', 'counter regression'])(
		'never recovers after %s even when valid reports resume',
		async (reason) => {
			const { peer, connect, selected, sender, settings, encodings } = display()
			await peer.start()
			connect()
			selected.onmute?.()
			sender.getStats.mockResolvedValueOnce(picture({ framesSent: 3 }))
			await vi.advanceTimersByTimeAsync(250)
			if (reason === 'new sender track') sender.track = { ...selected }
			if (reason === 'resize') settings.width++
			if (reason === 'scale') encodings[0].scaleResolutionDownBy = 2
			if (reason === 'source')
				sender.getStats.mockResolvedValueOnce(picture({ framesSent: 4, ssrc: 1 }))
			if (reason === 'counter regression')
				sender.getStats.mockResolvedValueOnce(picture({ framesSent: 2 }))
			await vi.advanceTimersByTimeAsync(250)
			expect(peer.pictureSize(packet())).toBeUndefined()
			sender.track = selected
			settings.width = 1632
			encodings[0].scaleResolutionDownBy = 1
			sender.getStats
				.mockResolvedValueOnce(picture({ framesSent: 5 }))
				.mockResolvedValue(picture({ framesSent: 6 }))
			await vi.advanceTimersByTimeAsync(750)
			expect(peer.pictureSize(packet())).toBeUndefined()
			expect(vi.getTimerCount()).toBe(0)
			peer.close()
		},
	)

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
		expect(options.event).toHaveBeenLastCalledWith({
			type: 'computer.commands',
			updates: [],
		})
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
		const temporary = ['muted video', 'muted mic', 'disconnected'].includes(reason)
		expect(vi.getTimerCount()).toBe(temporary ? 1 : 0)
		peer.close()
		expect(vi.getTimerCount()).toBe(0)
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

	it.each(['missing', 'inactive', 'counter reset'])(
		'holds coordinates back on a %s sender report until a later frame shows the picture again',
		async (reason) => {
			const { peer, connect, sender, settings, options } = display()
			await peer.start()
			connect()
			sender.getStats.mockResolvedValueOnce(
				reason === 'missing'
					? new Map()
					: picture(reason === 'inactive' ? { active: false } : { framesSent: 0 }),
			)
			await vi.advanceTimersByTimeAsync(250)
			expect(peer.pictureSize()).toBeUndefined()
			expect(options.pictureGap).toHaveBeenCalledExactlyOnceWith('peer')
			await vi.advanceTimersByTimeAsync(1000)
			expect(peer.pictureSize(packet())).toBeUndefined()
			sender.getStats.mockResolvedValue(picture({ framesSent: 2 }))
			await vi.advanceTimersByTimeAsync(250)
			expect(peer.pictureSize(packet())).toEqual(settings)
			expect(options.failed).not.toHaveBeenCalled()
			peer.close()
			expect(vi.getTimerCount()).toBe(0)
		},
	)

	it.each(['downscaled', 'source changed', 'rescaled', 'stalled'])(
		'retires coordinates on a %s sender report, leaving speech alone',
		async (reason) => {
			const { peer, connect, sender, settings, options } = display()
			await peer.start()
			connect()
			expect(peer.pictureSize()).toEqual(settings)
			if (reason === 'downscaled')
				sender.getStats.mockResolvedValueOnce(picture({ frameWidth: 1280 }))
			if (reason === 'source changed')
				sender.getStats.mockResolvedValueOnce(picture({ mediaSourceId: 'new' }))
			if (reason === 'rescaled')
				sender.getStats.mockResolvedValueOnce(picture({ qualityLimitationResolutionChanges: 1 }))
			if (reason === 'stalled')
				sender.getStats.mockReturnValueOnce(deferred<ReturnType<typeof picture>>().promise)
			await vi.advanceTimersByTimeAsync(750)
			expect(peer.pictureSize()).toBeUndefined()
			expect(sender.getStats).toHaveBeenCalledTimes(2)
			expect(options.failed).not.toHaveBeenCalled()
			expect(vi.getTimerCount()).toBe(0)
			peer.close()
		},
	)
})

describe('microphone readiness on a shared display', () => {
	it('does not watch a screen-only peer for mute', async () => {
		vi.useFakeTimers()
		const { peer, track, options } = setup(screenWith(screenTrack()), true)
		await peer.start()
		expect(track.onmute).toBeNull()
		expect(track.onunmute).toBeNull()
		expect(vi.getTimerCount()).toBe(0)
		expect(options.failed).not.toHaveBeenCalled()
		peer.close()
	})

	it('allows transient mute and checks the live track again if unmute delivery is late', async () => {
		vi.useFakeTimers()
		const { peer, track, options } = setup(screenWith(screenTrack()))
		await peer.start()
		track.muted = true
		track.onmute?.()
		await vi.advanceTimersByTimeAsync(2500)
		track.muted = false
		track.onunmute?.()
		expect(vi.getTimerCount()).toBe(0)
		track.muted = true
		track.onmute?.()
		await vi.advanceTimersByTimeAsync(2500)
		track.muted = false
		await vi.advanceTimersByTimeAsync(1000)
		expect(options.failed).not.toHaveBeenCalled()
		expect(track.stop).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
		peer.close()
	})

	it.each(['cancel', 'display ended', 'channel closed'])(
		'does not report a stale microphone mute after %s',
		async (reason) => {
			vi.useFakeTimers()
			const selected = screenTrack()
			const { peer, track, channel, options } = setup(screenWith(selected))
			await peer.start()
			const mute = track.onmute
			track.muted = true
			mute?.()
			expect(vi.getTimerCount()).toBe(1)
			if (reason === 'cancel') peer.close()
			if (reason === 'display ended') selected.onended?.()
			if (reason === 'channel closed') channel.onclose?.()
			mute?.()
			expect(vi.getTimerCount()).toBe(0)
			await vi.advanceTimersByTimeAsync(5000)
			expect(options.failed).toHaveBeenCalledTimes(reason === 'cancel' ? 0 : 1)
			expect(options.failed).not.toHaveBeenCalledWith('microphone-muted')
			expect(track.onmute).toBeNull()
			expect(track.onunmute).toBeNull()
		},
	)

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

		// Voice without a screen reports its microphone too, for the level on the button.
		const audio = setup()
		await audio.peer.start()
		expect(audio.options.microphone).toHaveBeenCalledExactlyOnceWith(audio.track)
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
		channel.onmessage?.({
			data: '{"type":"computer.commands","updates":[{"op":"ready"}]}',
		})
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
			receive?.({
				data: '{"type":"computer.commands","updates":[{"op":"ready"}]}',
			})
			pc.iceConnectionState = 'connected'
			receive?.({
				data: '{"type":"computer.commands","updates":[{"op":"begin"}]}',
			})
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
		receive?.({
			data: '{"type":"computer.commands","updates":[{"op":"begin"}]}',
		})
		pc.connectionState = 'disconnected'
		pc.onconnectionstatechange?.()
		pc.connectionState = 'connected'
		receive?.({
			data: '{"type":"computer.commands","updates":[{"op":"ready"}]}',
		})
		expect(options.event).toHaveBeenCalledTimes(1)
		expect(options.failed).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
	})

	it.each([
		{ type: 'computer.command.cancelled', command_id: 'a' },
		{
			type: 'computer.commands',
			updates: [{ command_id: 'a', op: 'cancelled' }],
		},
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
			send({
				type: 'computer.commands',
				updates: [{ op: 'ready', command_id: 'old' }],
			})
			send({
				type: 'computer.commands',
				updates: [{ op: 'begin', command_id: 'current' }],
			})
			send({
				type: 'computer.commands',
				updates: [{ op: 'delta', command_id: 'current' }],
			})
			send({ type: 'computer.command.cancelled', command_id })
			expect(options.failed).not.toHaveBeenCalled()
			pc.connectionState = 'disconnected'
			pc.onconnectionstatechange?.()
			expect(options.failed).toHaveBeenCalledOnce()
		},
	)

	it('keeps the new command pending when an older cancellation is last in the batch', async () => {
		const { peer, pc, channel, options } = setup(screenWith(screenTrack()))
		await peer.start()
		channel.onmessage?.({
			data: JSON.stringify({
				type: 'computer.commands',
				updates: [
					{ op: 'begin', command_id: 'current' },
					{ op: 'cancelled', command_id: 'old' },
				],
			}),
		})
		pc.connectionState = 'disconnected'
		pc.onconnectionstatechange?.()
		expect(options.failed).toHaveBeenCalledOnce()
		peer.close()
	})

	it.each([
		'ready',
		'delta and ready',
		'delta and cancellation',
		'matching ready',
		'delta after ready',
	])(
		'keeps the current partial separate from delayed expired command fragments (%s)',
		async (scenario) => {
			vi.useFakeTimers()
			const { peer, pc, channel, options } = setup(screenWith(screenTrack()))
			await peer.start()
			const send = (event: unknown) => channel.onmessage?.({ data: JSON.stringify(event) })
			send({ type: 'session.created', session: { id: 'peer' } })
			let seq = 0
			const update = (item: unknown) =>
				send({ type: 'computer.commands', batch_seq: ++seq, updates: [item] })
			const begin = (command_id: string) =>
				update({ op: 'begin', command_id, command_type: 'computer.text' })
			const ready = (command_id: string) =>
				update({
					op: 'ready',
					command_id,
					command: { type: 'computer.text', text: 'text' },
				})
			begin('expired')
			// Main retires the older partial before admitting the next begin.
			begin('current')
			if (scenario === 'delta after ready') ready('current')
			if (scenario !== 'ready')
				update({
					op: 'delta',
					command_id: 'expired',
					field: 'text',
					append: 'text',
				})
			if (scenario === 'delta and cancellation')
				send({ type: 'computer.command.cancelled', command_id: 'expired' })
			else if (scenario !== 'delta after ready') ready('expired')
			if (scenario === 'matching ready') ready('current')
			const complete = scenario === 'matching ready' || scenario === 'delta after ready'
			expect(peer.ask({ sessionId: 'peer', eventId: 'q', text: 'Visible?' })).toBe(complete)
			expect(options.failed).not.toHaveBeenCalled()
			pc.connectionState = 'disconnected'
			pc.onconnectionstatechange?.()
			expect(options.failed).toHaveBeenCalledTimes(complete ? 0 : 1)
			peer.close()
		},
	)

	it('never resumes a NACKed partial command across an outage', async () => {
		const { peer, pc, channel, options } = setup(screenWith(screenTrack()))
		await peer.start()
		channel.onmessage?.({
			data: '{"type":"computer.commands","updates":[{"op":"begin"}]}',
		})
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
		channel.onmessage?.({
			data: '{"type":"input_audio_buffer.speech_started"}',
		})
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
		const released = deferred<void>()
		track.stop.mockImplementationOnce(() => released.resolve())
		const start = peer.start()
		await pending.promise
		selected.onended?.()
		await expect(start).rejects.toThrow('Screen sharing ended')
		allowed.resolve(stream)
		await released.promise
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
	it('says the system refused where the microphone in use ends and cannot be opened', async () => {
		vi.useFakeTimers()
		const { peer, track, mic, options } = setup()
		await peer.start()
		mic.mockRejectedValue(
			Object.assign(new Error('Permission denied'), {
				name: 'NotAllowedError',
			}),
		)
		track.readyState = 'ended'
		track.onended?.()
		await vi.advanceTimersByTimeAsync(2_000)
		expect(options.failed).toHaveBeenCalledExactlyOnceWith('microphone-denied')
	})

	it('stops if the microphone starts and remains muted without sharing a screen', async () => {
		vi.useFakeTimers()
		const { peer, track, channel, options } = setup()
		track.muted = true
		await peer.start()
		await vi.advanceTimersByTimeAsync(2_999)
		expect(options.failed).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(options.failed).toHaveBeenCalledExactlyOnceWith('microphone-muted')
		expect(options.pictureGap).not.toHaveBeenCalled()
		expect(track.stop).toHaveBeenCalledOnce()
		expect(channel.close).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('keeps listening after a brief microphone mute and times out a later persistent mute', async () => {
		vi.useFakeTimers()
		const { peer, track, options } = setup()
		await peer.start()
		track.muted = true
		track.onmute?.()
		await vi.advanceTimersByTimeAsync(2_999)
		track.muted = false
		track.onunmute?.()
		expect(vi.getTimerCount()).toBe(0)

		track.muted = true
		track.onmute?.()
		await vi.advanceTimersByTimeAsync(2_999)
		expect(options.failed).not.toHaveBeenCalled()
		expect(track.stop).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(options.failed).toHaveBeenCalledExactlyOnceWith('microphone-muted')
		expect(track.onmute).toBeNull()
		expect(track.onunmute).toBeNull()
	})

	it('starts one watchdog for V3 input transcript events and ignores late events after a final', async () => {
		vi.useFakeTimers()
		const { peer, channel, options } = setup()
		await peer.start()
		const added = () =>
			channel.onmessage?.({
				data: JSON.stringify({ type: 'input_transcript.added' }),
			})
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
			channel.onmessage?.({
				data: JSON.stringify({ type: 'input_transcript.added' }),
			})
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
			channel.onmessage?.({
				data: JSON.stringify({ type: 'input_audio_buffer.speech_started' }),
			})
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
		channel.onmessage?.({
			data: JSON.stringify({ type: 'input_audio_buffer.speech_started' }),
		})
		await vi.advanceTimersByTimeAsync(1000)
		expect(options.failed).toHaveBeenCalledExactlyOnceWith('no-transcript')
	})

	it('clears a pending speech deadline when the host reports an empty final', async () => {
		vi.useFakeTimers()
		const { peer, options, channel } = setup()
		await peer.start()
		channel.onmessage?.({
			data: JSON.stringify({ type: 'input_audio_buffer.speech_started' }),
		})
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
			channel.onmessage?.({
				data: JSON.stringify({ type, error: 'private failure detail' }),
			})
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

describe('a microphone that goes away', () => {
	const replacementTrack = (f: ReturnType<typeof setup>) => {
		const track = {
			...f.track,
			muted: false,
			readyState: 'live',
			stop: vi.fn(),
		}
		return {
			track,
			stream: { getAudioTracks: () => [track], getTracks: () => [track] },
		}
	}

	it('is opened again on the same sender, and voice goes on', async () => {
		vi.useFakeTimers()
		const f = setup()
		const microphoneAway = vi.fn()
		Object.assign(f.options, { microphoneAway })
		await f.peer.start()
		const next = replacementTrack(f)
		f.mic.mockResolvedValueOnce(next.stream)
		f.track.readyState = 'ended'
		f.track.onended?.()
		await vi.advanceTimersByTimeAsync(0)
		expect(f.sender.replaceTrack).toHaveBeenLastCalledWith(next.track)
		expect(f.track.stop).toHaveBeenCalledOnce()
		expect(f.options.microphone).toHaveBeenLastCalledWith(next.track)
		expect(microphoneAway.mock.calls).toEqual([[true], [false]])
		expect(f.pc.close).not.toHaveBeenCalled()
		expect(f.options.failed).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
		f.peer.close()
		expect(next.track.stop).toHaveBeenCalledOnce()
	})

	it('ends voice after two seconds where none can be opened, also from a mute', async () => {
		vi.useFakeTimers()
		const f = setup(screenWith(screenTrack()))
		await f.peer.start()
		f.mic.mockRejectedValue(new Error('gone'))
		f.track.muted = true
		f.track.onmute?.()
		f.track.readyState = 'ended'
		f.track.onended?.()
		await vi.advanceTimersByTimeAsync(1999)
		expect(f.options.failed).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(f.options.failed).toHaveBeenCalledExactlyOnceWith('microphone-lost')
		expect(f.pc.close).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
	})
})

describe('a live screen session', () => {
	async function live() {
		const f = setup(screenWith(screenTrack()))
		Object.assign(f.pc, {
			connectionState: 'connected',
			signalingState: 'stable',
		})
		await f.peer.start()
		const receive = (event: unknown) => f.channel.onmessage?.({ data: JSON.stringify(event) })
		receive({ type: 'session.created', session: { id: 'peer' } })
		return { ...f, receive }
	}

	it('sends nothing of a held microphone, then drops what the service has not used', async () => {
		const f = await live()
		const detached = deferred<void>()
		f.sender.replaceTrack.mockReturnValueOnce(detached.promise)
		const cleared = deferred<void>()
		f.channel.send.mockImplementationOnce(() => cleared.resolve())
		f.peer.hold(true, true)
		expect(f.sender.replaceTrack).toHaveBeenLastCalledWith(null)
		// Silent from now, before the sender has let go of it.
		expect(f.track.enabled).toBe(false)
		expect(f.channel.send).not.toHaveBeenCalled()
		detached.resolve()
		await cleared.promise
		expect(f.track.enabled).toBe(true)
		expect(sentOf(f.channel, 'audio_clear')).toHaveLength(1)
		f.peer.hold(false)
		expect(f.sender.replaceTrack).toHaveBeenLastCalledWith(f.track)
		expect(f.options.failed).not.toHaveBeenCalled()
		f.peer.close()
	})

	it('sends typed words as they are, and hands back only those the service never took', async () => {
		const f = await live()
		f.receive({
			type: 'computer.commands',
			updates: [{ op: 'begin', command_id: 'under-way' }],
		})
		const words = (eventId: string, text: string) => ({
			sessionId: 'peer',
			eventId,
			text,
		})
		expect(f.peer.type({ ...words('old', 'x'), sessionId: 'previous' })).toBe(false)
		expect(f.peer.type(words('a', 'open notes'))).toBe(true)
		expect(f.peer.type(words('b', 'then the calendar'))).toBe(true)
		expect(sentOf(f.channel, 'input.text.append')[0]).toEqual({
			type: 'input.text.append',
			event_id: 'a',
			source: 'typed',
			text: 'open notes',
		})
		f.receive({ type: 'input.accepted', client_event_id: 'a' })
		expect(f.peer.unconfirmed()).toBe('then the calendar')
		expect(f.peer.unconfirmed()).toBe('')
		f.peer.close()
	})

	it('answers a tool call of the service as not run', async () => {
		const f = await live()
		f.options.event.mockClear()
		f.receive({ type: 'tool.call', call_id: 'call_1' })
		expect(sentOf(f.channel, 'tool.result.submit')).toEqual([
			expect.objectContaining({ call_id: 'call_1', status: 'failed' }),
		])
		expect(f.options.event).not.toHaveBeenCalled()
		f.peer.close()
	})

	it('says a closer look succeeded only once the service has the sharper picture', async () => {
		vi.useFakeTimers()
		const selected = Object.assign(screenTrack(), {
			getSettings: () => ({ width: 2720, height: 766 }),
		})
		const f = setup(screenWith(selected))
		Object.assign(f.video.sender, { track: selected })
		let scale = 2
		f.video.sender.getParameters.mockImplementation(() => ({
			transactionId: 'detail',
			encodings: [{ scaleResolutionDownBy: scale }],
		}))
		f.video.sender.setParameters.mockImplementation(async (parameters) => {
			scale = (parameters as RTCRtpSendParameters).encodings[0].scaleResolutionDownBy ?? 1
		})
		f.video.sender.getStats.mockResolvedValue(picture({ frameWidth: 2720, frameHeight: 766 }))
		await f.peer.start()
		const receive = (event: unknown) => f.channel.onmessage?.({ data: JSON.stringify(event) })
		const ntp = () => Date.now() + 2_208_988_800_000
		receive({ type: 'session.created', session: { id: 'peer' } })
		f.peer.inspect({ sessionId: 'peer', commandId: 'look', captureNtp: ntp() })
		await vi.advanceTimersByTimeAsync(100)
		expect(scale).toBe(1)
		expect(f.channel.send).not.toHaveBeenCalled()
		receive({ type: 'telemetry.frame', input_video_capture_ntp_ms: ntp() })
		expect(results(f.channel).map((sent) => sent.results)).toEqual([
			[{ command_id: 'look', status: 'succeeded' }],
		])
		f.peer.close()
	})

	it.each([
		['the channel closing', undefined, true],
		['a session that expired', 'expired', true],
		['a session the service closed for its own reason', 'policy', false],
	] as const)('tells whether a new session may follow %s', async (_name, reason, recoverable) => {
		const f = await live()
		if (reason) f.receive({ type: 'session.closed', reason })
		f.channel.onclose?.()
		expect(f.options.failed).toHaveBeenCalledOnce()
		expect(f.peer.recoverable).toBe(recoverable)
	})
})

describe('a refusal of subscription voice without a screen', () => {
	it.each([
		['forbidden', false],
		['rate_limit_exceeded', true],
	] as const)('is no lost connection: %s', async (code, allowance) => {
		const f = setup()
		await f.peer.start()
		f.channel.onmessage?.({
			data: JSON.stringify({ type: 'error', error: { code } }),
		})
		expect(f.options.failed).toHaveBeenCalledOnce()
		expect(f.peer.recoverable).toBe(false)
		expect(f.peer.allowance !== undefined).toBe(allowance)
		expect(f.pc.close).toHaveBeenCalledOnce()
	})
})
