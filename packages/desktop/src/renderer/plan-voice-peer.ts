import type { ScreenInput, ScreenInspection } from '../shared/control-bar-voice.js'
import { ScreenVideoDetail, sentVideoEdge } from './screen-video-detail.js'
import { CAPTURE_CONSTRAINTS, captureMessage } from './voice-capture.js'

interface PlanVoiceOptions {
	/** The display the person selected. The peer owns its tracks, even before it starts. */
	screen?: MediaStream
	/** A typed request can share the selected display without opening a microphone. */
	screenOnly?: boolean
	signal(offer: string): Promise<string>
	event(event: unknown): void
	microphone?(track: MediaStreamTrack): void
	failed(reason?: 'no-transcript'): void
}

const OPEN_TIMEOUT_MS = 30_000
const FIRST_PICTURE_TIMEOUT_MS = 3_000
const PICTURE_STATS_INTERVAL_MS = 50
const TRANSCRIPT_TIMEOUT_MS = 15_000
const SCREEN_DISCONNECT_GRACE_MS = 2_000
const LATE_VAD_GRACE_MS = 1000
const MAX_EVENT_BYTES = 1024 * 1024

function microphoneError(error: unknown): Error {
	const name = error instanceof Error ? error.name : ''
	if (name === 'NotAllowedError' || name === 'SecurityError')
		return new Error('Allow microphone access in your system settings, then try again.')
	if (name === 'NotFoundError' || name === 'OverconstrainedError')
		return new Error(captureMessage('missing'))
	return new Error(captureMessage(name === 'NotReadableError' ? 'busy' : 'unavailable'))
}

function release(stream: MediaStream) {
	for (const track of stream.getTracks()) {
		track.onended = null
		track.onmute = null
		track.stop()
	}
}

function requireVideoSender(video: RTCRtpTransceiver): void {
	if (video.currentDirection !== 'sendonly' && video.currentDirection !== 'sendrecv')
		throw new Error('The voice service did not accept screen sharing.')
}

function screenEnded(): Error {
	return new Error('Screen sharing ended. Start voice input again.')
}

function pictureUnavailable(): Error {
	return new Error('Could not verify screen sharing. Try again.')
}

/** One voice session with optional selected-display video. Only signaling crosses the host bridge. */
export class PlanVoicePeer {
	private connection?: RTCPeerConnection
	private channel?: RTCDataChannel
	private capture?: MediaStream
	private screen: MediaStream | undefined
	private readonly screenOnly: boolean
	private detail?: ScreenVideoDetail
	private screenSession?: string
	private closed = false
	private ready = false
	private responseTimer?: ReturnType<typeof setTimeout>
	private screenDisconnectTimer?: ReturnType<typeof setTimeout>
	/** A missing id on a partial stays pending across ambiguous cancellations. */
	private screenCommandPending: string | boolean = false
	private ignoreVadUntil = 0
	private interrupt?: (reason: Error) => void
	private pictureDeadline?: ReturnType<typeof setTimeout>
	private cancelPictureWait?: () => void

	constructor(private readonly options: PlanVoiceOptions) {
		this.screen = options.screen
		this.screenOnly = options.screenOnly === true
	}

	async start(): Promise<void> {
		if (this.closed) throw new DOMException('Voice input stopped.', 'AbortError')
		if (this.connection) throw new Error('Voice input is already starting or listening.')
		const interrupted = new Promise<never>((_, reject) => {
			this.interrupt = reject
		})
		const timer = setTimeout(
			() => this.stop(new Error('Voice input took too long to start. Try again.')),
			OPEN_TIMEOUT_MS,
		)
		try {
			const videoTrack = await Promise.race([this.connect(), interrupted])
			if (this.closed) throw new DOMException('Voice input stopped.', 'AbortError')
			if (videoTrack) this.requireScreenReady(videoTrack, this.capture?.getAudioTracks()[0])
			this.ready = true
			if (videoTrack) {
				videoTrack.onmute = () => this.detail?.interrupt()
				this.detail?.start()
			}
		} catch (error) {
			this.close()
			throw error
		} finally {
			this.interrupt = undefined
			clearTimeout(timer)
		}
	}

	private takeScreenTrack(): MediaStreamTrack | undefined {
		if (!this.screen) return undefined
		const tracks = this.screen.getTracks()
		const video = tracks[0]
		if (tracks.length !== 1 || video?.kind !== 'video' || video.readyState !== 'live')
			throw new Error('Select one screen without system audio and try again.')
		video.contentHint = 'detail'
		video.onended = () => this.stop(screenEnded())
		return video
	}

	private async prepare(withScreen: boolean) {
		const pc = new RTCPeerConnection({ iceServers: [] })
		this.connection = pc
		if (withScreen) {
			pc.onconnectionstatechange = pc.oniceconnectionstatechange = () =>
				this.screenConnectionChanged(pc)
		} else {
			pc.onconnectionstatechange = () => {
				if (['closed', 'failed', 'disconnected'].includes(pc.connectionState)) this.lost()
			}
			pc.oniceconnectionstatechange = () => {
				if (['closed', 'failed', 'disconnected'].includes(pc.iceConnectionState)) this.lost()
			}
		}
		// The service negotiates bidirectional audio. Never attach remote tracks to a player.
		const audio = pc.addTransceiver('audio', { direction: 'sendrecv' })
		// Negotiate an empty sender. The selected display stays local until the peer is ready.
		const video = withScreen ? pc.addTransceiver('video', { direction: 'sendrecv' }) : undefined
		const channel = withScreen
			? pc.createDataChannel('', { negotiated: true, ordered: true, id: 0 })
			: pc.createDataChannel('oai-events')
		this.channel = channel
		channel.binaryType = 'arraybuffer'
		channel.onerror = channel.onclose = () => this.lost()
		channel.onmessage = ({ data }) => this.receive(data)
		const opened = new Promise<void>((resolve) => {
			channel.onopen = () => resolve()
		})

		const offer = await pc.createOffer()
		if (this.closed) return
		await pc.setLocalDescription(offer)
		if (this.closed) return
		const sdp = pc.localDescription?.sdp
		if (!sdp) throw new Error('Could not prepare the voice connection.')
		return { pc, audio, video, channel, opened, sdp }
	}

	private async connect(): Promise<MediaStreamTrack | undefined> {
		const videoTrack = this.takeScreenTrack()
		if (this.screenOnly && !videoTrack) throw screenEnded()
		const local = await this.prepare(videoTrack !== undefined).catch(() => {
			throw new Error('Could not prepare the voice connection.')
		})
		if (this.closed || !local) return
		const { pc, audio, video, channel, opened, sdp } = local
		if (video && videoTrack) {
			this.detail = new ScreenVideoDetail(
				video.sender,
				videoTrack,
				() => !this.closed && channel.readyState === 'open' && !this.screenUnavailable(pc),
			)
		}
		const answer = await this.options.signal(sdp)
		if (this.closed) return
		try {
			await pc.setRemoteDescription({ type: 'answer', sdp: answer })
		} catch {
			// The native parser's exception may quote private lines from the answer.
			throw new Error('The voice service returned an invalid answer. Try again.')
		}
		if (this.closed) return
		if (this.screenOnly) {
			// The negotiated audio section stays empty for the entire session.
			if (!video || !videoTrack) throw screenEnded()
			requireVideoSender(video)
			if (channel.readyState !== 'open') await opened
			if (this.closed) return
			await this.attachScreen(video, videoTrack)
			return videoTrack
		}
		if (video && videoTrack) {
			// A screen-and-mic request already has the user's display grant and the
			// host's answer. Open the local device while ICE and SCTP finish. Neither
			// sender has a track until the negotiated channel itself is usable.
			requireVideoSender(video)
			if (videoTrack.readyState !== 'live') throw screenEnded()
			if (audio.currentDirection !== 'sendonly' && audio.currentDirection !== 'sendrecv')
				throw new Error('The voice service did not accept audio input.')
			const [track] = await Promise.all([
				this.openMicrophone(),
				channel.readyState === 'open' ? undefined : opened,
			])
			if (this.closed || !track) return
			await this.attachScreen(video, videoTrack, { audio, track })
			return videoTrack
		}
		if (channel.readyState !== 'open') await opened
		if (this.closed) return
		if (audio.currentDirection === 'recvonly' || audio.currentDirection === 'inactive')
			throw new Error('The voice service did not accept audio input.')
		const track = await this.openMicrophone()
		if (this.closed || !track) return
		await this.attachMicrophone(audio, track)
	}

	private async openMicrophone() {
		let stream: MediaStream
		try {
			stream = await navigator.mediaDevices.getUserMedia(CAPTURE_CONSTRAINTS)
		} catch (error) {
			throw microphoneError(error)
		}
		// The system permission sheet can outlive a hidden or closed panel.
		if (this.closed) {
			release(stream)
			return
		}
		this.capture = stream
		const track = stream.getAudioTracks()[0]
		if (!track || track.readyState === 'ended') throw new Error(captureMessage('missing'))
		track.onended = () => this.lost()
		return track
	}

	private async attachMicrophone(audio: RTCRtpTransceiver, track: MediaStreamTrack) {
		try {
			await audio.sender.replaceTrack(track)
		} catch {
			throw new Error(captureMessage('unavailable'))
		}
	}

	private requireScreenReady(videoTrack: MediaStreamTrack, track?: MediaStreamTrack) {
		const pc = this.connection
		if (!pc || this.channel?.readyState !== 'open' || this.screenUnavailable(pc))
			throw new Error('The voice connection was interrupted. Try again.')
		if (videoTrack.readyState !== 'live' || videoTrack.muted || !videoTrack.enabled)
			throw screenEnded()
		if (track && (track.readyState !== 'live' || track.muted))
			throw new Error(captureMessage('missing'))
	}

	private async attachScreen(
		video: RTCRtpTransceiver,
		videoTrack: MediaStreamTrack,
		mic?: { audio: RTCRtpTransceiver; track: MediaStreamTrack },
	) {
		this.requireScreenReady(videoTrack, mic?.track)
		// A disabled video track produces black frames. Keep its sender empty until
		// we can attach the enabled display, with any microphone already silent.
		if (mic) {
			if (!mic.track.enabled) throw new Error(captureMessage('unavailable'))
			mic.track.enabled = false
			mic.track.onmute = () => this.stop(new Error(captureMessage('missing')))
			videoTrack.onmute = () => this.stop(screenEnded())
			await this.attachMicrophone(mic.audio, mic.track)
			if (this.closed) return
			this.requireScreenReady(videoTrack, mic.track)
			// Bound the time the screen can be live before listening, including a
			// sender that stalls while attaching the track or configuring its codec.
			this.pictureDeadline = setTimeout(
				() => this.stop(pictureUnavailable()),
				FIRST_PICTURE_TIMEOUT_MS,
			)
		}
		await this.attachVideo(video, videoTrack)
		if (this.closed) return
		this.requireScreenReady(videoTrack, mic?.track)
		if (!mic) return
		await this.waitForPicture(video.sender, videoTrack, mic.track)
		if (this.closed) return
		clearTimeout(this.pictureDeadline)
		this.options.microphone?.(mic.track)
		if (this.closed) return
		this.requireScreenReady(videoTrack, mic.track)
		videoTrack.onmute = mic.track.onmute = null
		mic.track.enabled = true
	}

	/** This sender has only ever carried the current, enabled display. One sent
	 * picture is enough even for a static desktop. It does not prove receipt. */
	private async waitForPicture(
		sender: RTCRtpSender,
		video: MediaStreamTrack,
		mic: MediaStreamTrack,
	) {
		while (!this.closed) {
			let report: RTCStatsReport
			try {
				report = await sender.getStats()
			} catch {
				throw pictureUnavailable()
			}
			if (this.closed) return
			this.requireScreenReady(video, mic)
			if (sentVideoEdge(report)) return
			await new Promise<void>((resolve) => {
				const resume = () => {
					clearTimeout(timer)
					this.cancelPictureWait = undefined
					resolve()
				}
				const timer = setTimeout(resume, PICTURE_STATS_INTERVAL_MS)
				this.cancelPictureWait = resume
			})
		}
	}

	private async attachVideo(video: RTCRtpTransceiver, videoTrack: MediaStreamTrack) {
		try {
			await video.sender.replaceTrack(videoTrack)
		} catch {
			throw new Error('Could not share the selected screen. Try again.')
		}
		// Prefer readable UI text when the encoder has to trade detail for frame rate.
		// Some browsers expose the parameter but reject it for a negotiated codec.
		if (!this.closed && video.sender.getParameters && video.sender.setParameters) {
			try {
				const parameters = video.sender.getParameters()
				parameters.degradationPreference = 'maintain-resolution'
				await video.sender.setParameters(parameters)
			} catch {
				// The existing video sender is still usable.
			}
		}
	}

	/** One attempt on the already visible live share. Never retry or switch peers. */
	ask(request: ScreenInput): boolean {
		if (
			!this.ready ||
			this.closed ||
			this.screenOnly ||
			!this.screenSession ||
			request.sessionId !== this.screenSession ||
			!request.eventId ||
			this.screenCommandPending ||
			this.channel?.readyState !== 'open'
		)
			return false
		const video = this.screen?.getTracks()[0]
		const mic = this.capture?.getAudioTracks()[0]
		if (video?.kind !== 'video' || !mic) return false
		try {
			this.requireScreenReady(video, mic)
			this.channel.send(
				JSON.stringify({
					type: 'input.text.append',
					event_id: request.eventId,
					submission_id: request.eventId,
					source: 'typed',
					text: request.text,
				}),
			)
			return true
		} catch {
			return false
		}
	}

	/** Only the original peer can answer this inspect request. A change in
	 * encoder settings does not prove that a particular frame was received. */
	inspect(request: ScreenInspection): void {
		if (
			!this.screenSession ||
			request.sessionId !== this.screenSession ||
			!this.detail ||
			this.closed ||
			this.channel?.readyState !== 'open'
		)
			return
		this.detail.inspect(null)
		const code = this.detail.inspect(request.captureNtp)
		if (!code) return
		try {
			this.channel.send(
				JSON.stringify({
					type: 'computer.command.results',
					event_id: crypto.randomUUID(),
					results: [{ command_id: request.commandId, status: 'skipped', code }],
				}),
			)
		} catch {
			// No retries on another channel or on a later session.
			this.lost()
		}
	}

	/** Only user transcript progress from the authenticated host can extend a pending deadline. */
	transcriptProgress(final: boolean): void {
		if (this.closed || !this.ready || this.screen) return
		clearTimeout(this.responseTimer)
		this.responseTimer = undefined
		// The data channel and the host message stream can deliver in either order.
		if (final) this.ignoreVadUntil = performance.now() + LATE_VAD_GRACE_MS
		else this.expectTranscript()
	}

	private expectTranscript(): void {
		if (this.closed || !this.ready || this.responseTimer !== undefined) return
		this.responseTimer = setTimeout(() => {
			this.stop(new Error('No voice transcript arrived.'), 'no-transcript')
		}, TRANSCRIPT_TIMEOUT_MS)
	}

	private screenConnectionChanged(pc: RTCPeerConnection): void {
		if (this.closed) return
		const connection = pc.connectionState
		const ice = pc.iceConnectionState
		if (
			connection === 'failed' ||
			connection === 'closed' ||
			ice === 'failed' ||
			ice === 'closed'
		) {
			this.lost()
			return
		}
		if (connection === 'disconnected' || ice === 'disconnected') {
			this.detail?.interrupt()
			// The host cannot safely complete an older partial command across an outage.
			if (this.screenCommandPending) {
				this.lost()
				return
			}
			this.screenDisconnectTimer ??= setTimeout(() => this.lost(), SCREEN_DISCONNECT_GRACE_MS)
			return
		}
		if (connection === 'connected' && (ice === 'connected' || ice === 'completed')) {
			clearTimeout(this.screenDisconnectTimer)
			this.screenDisconnectTimer = undefined
		}
	}

	private screenUnavailable(pc: RTCPeerConnection) {
		return (
			this.screenDisconnectTimer !== undefined ||
			['disconnected', 'failed', 'closed'].includes(pc.connectionState) ||
			['disconnected', 'failed', 'closed'].includes(pc.iceConnectionState)
		)
	}

	private receive(data: unknown): void {
		if (this.closed) return
		const pc = this.connection
		if (this.screen && pc && this.screenUnavailable(pc)) {
			// Do not queue or drop individual data messages and then resume a sequence.
			this.lost()
			return
		}
		try {
			let text: string
			if (
				typeof data === 'string' &&
				data.length <= MAX_EVENT_BYTES &&
				new TextEncoder().encode(data).length <= MAX_EVENT_BYTES
			) {
				text = data
			} else if (data instanceof ArrayBuffer && data.byteLength <= MAX_EVENT_BYTES) {
				text = new TextDecoder('utf-8', { fatal: true }).decode(data)
			} else {
				this.lost()
				return
			}
			const event: unknown = JSON.parse(text)
			if (this.screen) {
				if (
					!event ||
					typeof event !== 'object' ||
					Array.isArray(event) ||
					!('type' in event) ||
					typeof event.type !== 'string' ||
					!/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(event.type)
				) {
					this.lost()
					return
				}
				if (
					event.type === 'session.created' &&
					'session' in event &&
					event.session &&
					typeof event.session === 'object' &&
					'id' in event.session &&
					typeof event.session.id === 'string' &&
					event.session.id
				)
					this.screenSession = event.session.id
				if (
					event.type === 'computer.command.cancelled' ||
					event.type === 'computer.input.nack' ||
					event.type === 'computer.safety.started'
				)
					this.detail?.interrupt()
				if (event.type === 'computer.command.cancelled') {
					// A late cancellation for a retired answer cannot clear a newer
					// partial's protection against resuming across a disconnect.
					if (
						'command_id' in event &&
						typeof event.command_id === 'string' &&
						event.command_id === this.screenCommandPending
					)
						this.screenCommandPending = false
				} else if (event.type === 'computer.commands') {
					const updates = 'updates' in event ? event.updates : undefined
					const last: unknown = Array.isArray(updates) ? updates.at(-1) : undefined
					// Main validates every update. A NACK can still require a partial to drain.
					if (!last || typeof last !== 'object' || !('op' in last)) this.screenCommandPending = true
					else if (last.op === 'ready' || last.op === 'cancelled') this.screenCommandPending = false
					else
						this.screenCommandPending =
							'command_id' in last && typeof last.command_id === 'string' && last.command_id
								? last.command_id
								: true
				}
				this.options.event(event)
				return
			}
			if (event && typeof event === 'object' && 'type' in event) {
				if (
					event.type === 'error' ||
					event.type === 'conversation.item.input_audio_transcription.failed'
				) {
					this.lost()
					return
				}
				// Background energy alone is not a speech signal. Wait for the service's
				// speech detector or actual host progress before expecting a transcript.
				if (
					(event.type === 'input_audio_buffer.speech_started' ||
						event.type === 'input_transcript.added') &&
					performance.now() >= this.ignoreVadUntil
				)
					this.expectTranscript()
			}
			this.options.event(event)
		} catch {
			this.lost()
		}
	}

	private lost(): void {
		this.stop(new Error('The voice connection was interrupted. Try again.'))
	}

	close(): void {
		this.stop()
	}

	private stop(error?: Error, reason?: 'no-transcript'): void {
		if (this.closed) return
		this.closed = true
		this.detail?.close()
		this.detail = undefined
		clearTimeout(this.pictureDeadline)
		this.cancelPictureWait?.()
		clearTimeout(this.responseTimer)
		clearTimeout(this.screenDisconnectTimer)
		if (this.screen) {
			release(this.screen)
			this.screen = undefined
		}
		if (this.capture) {
			release(this.capture)
			this.capture = undefined
		}
		if (this.channel) {
			this.channel.onopen = null
			this.channel.onmessage = null
			this.channel.onclose = null
			this.channel.onerror = null
			this.channel.close()
			this.channel = undefined
		}
		if (this.connection) {
			this.connection.onconnectionstatechange = null
			this.connection.oniceconnectionstatechange = null
			this.connection.close()
			this.connection = undefined
		}
		this.interrupt?.(error ?? new DOMException('Voice input stopped.', 'AbortError'))
		if (this.ready && error) this.options.failed(reason)
	}
}
