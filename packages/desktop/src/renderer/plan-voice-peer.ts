import { CAPTURE_CONSTRAINTS, captureMessage } from './voice-capture.js'

interface PlanVoiceOptions {
	signal(offer: string): Promise<string>
	event(event: unknown): void
	failed(reason?: 'no-transcript'): void
}

const OPEN_TIMEOUT_MS = 30_000
const TRANSCRIPT_TIMEOUT_MS = 15_000
const SAMPLE_MS = 250
const MIN_VOICE_LEVEL = 0.015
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
		track.stop()
	}
}

/** A single, explicitly started microphone session. Only signaling crosses the host bridge. */
export class PlanVoicePeer {
	private connection?: RTCPeerConnection
	private channel?: RTCDataChannel
	private capture?: MediaStream
	private closed = false
	private ready = false
	private responseTimer?: ReturnType<typeof setTimeout>
	private statsTimer?: ReturnType<typeof setInterval>
	private revision = 0
	private interrupt?: (reason: Error) => void

	constructor(private readonly options: PlanVoiceOptions) {}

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
			await Promise.race([this.connect(), interrupted])
			if (this.closed) throw new DOMException('Voice input stopped.', 'AbortError')
			this.ready = true
			if (this.connection) this.watchAudio(this.connection)
		} catch (error) {
			this.close()
			throw error
		} finally {
			this.interrupt = undefined
			clearTimeout(timer)
		}
	}

	private async prepare() {
		const pc = new RTCPeerConnection({ iceServers: [] })
		this.connection = pc
		pc.onconnectionstatechange = () => {
			if (['closed', 'failed', 'disconnected'].includes(pc.connectionState)) this.lost()
		}
		pc.oniceconnectionstatechange = () => {
			if (['closed', 'failed', 'disconnected'].includes(pc.iceConnectionState)) this.lost()
		}
		// The service negotiates bidirectional audio. Never attach remote tracks to a player.
		const audio = pc.addTransceiver('audio', { direction: 'sendrecv' })
		const channel = pc.createDataChannel('oai-events')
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
		return { pc, audio, channel, opened, sdp }
	}

	private async connect(): Promise<void> {
		const local = await this.prepare().catch(() => {
			throw new Error('Could not prepare the voice connection.')
		})
		if (this.closed || !local) return
		const { pc, audio, channel, opened, sdp } = local
		const answer = await this.options.signal(sdp)
		if (this.closed) return
		try {
			await pc.setRemoteDescription({ type: 'answer', sdp: answer })
		} catch {
			// The native parser's exception may quote private lines from the answer.
			throw new Error('The voice service returned an invalid answer. Try again.')
		}
		if (this.closed) return
		if (channel.readyState !== 'open') await opened
		if (this.closed) return

		if (audio.currentDirection === 'recvonly' || audio.currentDirection === 'inactive')
			throw new Error('The voice service did not accept audio input.')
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
		try {
			await audio.sender.replaceTrack(track)
		} catch {
			throw new Error(captureMessage('unavailable'))
		}
	}

	/** Only user transcript progress from the authenticated host can extend a pending deadline. */
	transcriptProgress(final: boolean): void {
		if (this.closed || !this.ready) return
		this.revision++
		clearTimeout(this.responseTimer)
		this.responseTimer = undefined
		if (!final) this.expectTranscript()
	}

	private expectTranscript(): void {
		if (this.closed || !this.ready || this.responseTimer !== undefined) return
		this.responseTimer = setTimeout(() => {
			this.stop(new Error('No voice transcript arrived.'), 'no-transcript')
		}, TRANSCRIPT_TIMEOUT_MS)
	}

	/** Use aggregate local audio levels, never remote playback or an idle connection.
	 * Two consecutive samples avoid arming on an isolated click. No raw audio is read. */
	private watchAudio(pc: RTCPeerConnection): void {
		let previous: { energy: number; duration: number } | undefined
		let voiced = 0
		let reading = false
		let observedRevision = this.revision
		this.statsTimer = setInterval(async () => {
			if (reading || this.closed) return
			if (this.responseTimer !== undefined) return
			if (observedRevision !== this.revision) {
				previous = undefined
				voiced = 0
				observedRevision = this.revision
			}
			reading = true
			try {
				const report = await pc.getStats()
				if (this.closed || observedRevision !== this.revision) return
				let loud = false
				for (const stat of report.values()) {
					if (stat.type !== 'media-source' || stat.kind !== 'audio') continue
					const { totalAudioEnergy: energy, totalSamplesDuration: duration } = stat
					if (stat.audioLevel >= MIN_VOICE_LEVEL) loud = true
					if (!Number.isFinite(energy) || !Number.isFinite(duration)) continue
					if (
						previous &&
						duration > previous.duration &&
						energy - previous.energy >= MIN_VOICE_LEVEL ** 2 * (duration - previous.duration)
					)
						loud = true
					previous = { energy, duration }
				}
				voiced = loud ? voiced + 1 : 0
				if (voiced >= 2) this.expectTranscript()
			} catch {
				// Some engines omit local audio stats. Peer state and channel signals still apply.
			} finally {
				reading = false
			}
		}, SAMPLE_MS)
	}

	private receive(data: unknown): void {
		if (this.closed) return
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
			if (event && typeof event === 'object' && 'type' in event) {
				if (
					event.type === 'error' ||
					event.type === 'conversation.item.input_audio_transcription.failed'
				) {
					this.lost()
					return
				}
				if (event.type === 'input_audio_buffer.speech_started') this.expectTranscript()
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
		clearInterval(this.statsTimer)
		clearTimeout(this.responseTimer)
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
