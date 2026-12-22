import type {
	ScreenClickResult,
	ScreenInput,
	ScreenInputNotice,
	ScreenInspection,
} from '../shared/control-bar-voice.js'
import { recentScreenCapture } from '../shared/screen-capture-time.js'
import {
	NATIVE_SCREEN_COMMANDS,
	SCREEN_ERROR_INPUT,
	SCREEN_TERMINAL_EVENTS,
	type ScreenErrorInput,
	type ScreenInputKind,
	unsupportedScreenCommand,
} from '../shared/screen-command-types.js'
import { SCREEN_MAX_FPS, ScreenVideoDetail, sentVideoEdge } from './screen-video-detail.js'
import { CAPTURE_CONSTRAINTS, captureMessage } from './voice-capture.js'

type PlanVoiceFailure = 'no-transcript' | 'microphone-muted'
type ScreenHealth =
	| 'firstPicture'
	| 'pictureFlow'
	| 'videoSourceIdle'
	| 'videoEncodeIdle'
	| 'videoSendIdle'
	| 'videoStatsUnknown'
	| 'noiseSuppressionOn'
	| 'noiseSuppressionOff'
	| 'noiseSuppressionUnknown'
	| `resultSent.${ScreenClickResult['status'] | 'unsupported' | 'inspect'}`
	| 'resultHasOutput'
	| 'resultHasTimestamp'
	| 'inputNoticeSent'

/** the live service's codes for a result that did not succeed. */
const RESULT_CODES: ReadonlySet<string> = new Set([
	'invalid_command',
	'execution_failed',
	'user_input',
	'stale_context',
	'turn_ended',
])

/**
 * One result in the live service's shape: the command, its status, a code of the live service's set for anything but
 * success, and the host's clock only on success. It never carries words. A click's receipt never
 * carries the host's own code either: its status alone picks the code.
 */
function wireResult({ commandId, status, code, timestamp }: ScreenClickResult, native: boolean) {
	if (status === 'succeeded')
		return {
			command_id: commandId,
			status,
			...(typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp >= 0
				? { timestamp }
				: {}),
		}
	const fallback =
		status === 'interrupted'
			? 'user_input'
			: status === 'skipped'
				? 'stale_context'
				: 'execution_failed'
	return {
		command_id: commandId,
		status,
		code: native && code && RESULT_CODES.has(code) ? code : fallback,
	}
}

/** What the peer remembers of an input it sent, to read an error that names it. Never its body. */
interface SentInput {
	readonly kind: ScreenInputKind
	readonly at: number
	/** Not yet accepted by the service: a typed question, or a result that did not succeed. */
	pending: boolean
}

interface PendingCancellation {
	late: Promise<boolean>
	result?: ScreenClickResult
}

interface PlanVoiceOptions {
	/** The display the person selected. The peer owns its tracks, even before it starts. */
	screen?: MediaStream
	/** A typed request can share the selected display without opening a microphone. */
	screenOnly?: boolean
	signal(offer: string): Promise<string>
	event(event: unknown): undefined | Promise<boolean>
	microphone?(track: MediaStreamTrack): void
	/** Invalidate pending positions on the host. Never grants access to an action. */
	pictureGap?(sessionId: string): void
	/** The sender stopped advancing or has produced a new frame after a gap. */
	screenFlow?(stalled: boolean): void
	/** A gap warrants a visible warning. Never used to gate commands. */
	screenWarning?(): void
	/** Coarse local observations only. No content, identifiers or raw counters. */
	screenHealth?(stage: ScreenHealth): void
	failed(reason?: PlanVoiceFailure): void
}

const OPEN_TIMEOUT_MS = 30_000
const FIRST_PICTURE_TIMEOUT_MS = 3_000
const NEXT_PICTURE_TIMEOUT_MS = 4_500
const PICTURE_STATS_INTERVAL_MS = 50
const PICTURE_CHECK_MS = 250
const FRAME_STALL_MS = 2_000
const ENCODER_REFRESH_MS = 1_000
const ENCODER_WARNING_GRACE_MS = 1_500
const MAX_PICTURE_CHECK_AGE_MS = 2 * PICTURE_CHECK_MS
const TRANSCRIPT_TIMEOUT_MS = 15_000
const SCREEN_DISCONNECT_GRACE_MS = 2_000
const MICROPHONE_MUTE_GRACE_MS = 3_000
const LATE_VAD_GRACE_MS = 1000
const MAX_EVENT_BYTES = 1024 * 1024
const MAX_COMMANDS = 1024
const MAX_TEXT_RECEIPTS = 64
const MAX_UPDATES = 64
/** Inputs remembered for reading an error. One that has gone from here counts as accepted. */
const MAX_SENT_INPUTS = 64

// The requested constraints don't establish what the active device applied.
// Return only a boolean classification, never the settings or device IDs.
function noiseSuppressionStage(track: MediaStreamTrack): ScreenHealth {
	try {
		const enabled = track.getSettings?.().noiseSuppression
		if (enabled === true) return 'noiseSuppressionOn'
		if (enabled === false) return 'noiseSuppressionOff'
	} catch {
		// Optional device settings cannot prevent listening.
	}
	return 'noiseSuppressionUnknown'
}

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

interface PictureSize {
	width: number
	height: number
}

interface PictureBinding {
	video: RTCRtpTransceiver
	sender: RTCRtpSender
	track: MediaStreamTrack
	mic: MediaStreamTrack
	expected: PictureSize
	sent: NonNullable<ReturnType<typeof sentPicture>>
	checkedAt: number
	recovery?: { primed: boolean }
	capturedAfter?: number
}

/** Main requires equal capture times on the pointer pair and the text begin/ready.
 * Only text deltas legitimately continue a pending command without a timestamp. */
function freshPicturePacket(event: unknown, floor: number): boolean {
	if (
		!event ||
		typeof event !== 'object' ||
		!('type' in event) ||
		event.type !== 'computer.commands' ||
		!('updates' in event)
	)
		return false
	const { updates } = event
	return (
		Array.isArray(updates) &&
		updates.length > 0 &&
		updates.length <= MAX_UPDATES &&
		updates.every((update) => {
			if (!update || typeof update !== 'object') return false
			if (update.op === 'delta' && !('input_video_capture_ntp_ms' in update))
				return update.field === 'text' && typeof update.append === 'string' && !!update.append
			return (
				(update.op === 'ready' || update.op === 'begin' || update.op === 'delta') &&
				recentScreenCapture(update.input_video_capture_ntp_ms, floor) !== undefined
			)
		})
	)
}

/** Multiple outbound rasters cannot be disambiguated by an absolute pointer command. */
function sentPicture(report: RTCStatsReport) {
	let video: RTCOutboundRtpStreamStats | undefined
	for (const entry of report.values()) {
		if (entry.type !== 'outbound-rtp' || entry.kind !== 'video') continue
		if (video || entry.active === false) return
		video = entry
	}
	if (!video) return
	const { frameWidth: width = 0, frameHeight: height = 0, framesSent = 0 } = video
	if (
		!Number.isSafeInteger(width) ||
		width < 1 ||
		!Number.isSafeInteger(height) ||
		height < 1 ||
		!Number.isSafeInteger(framesSent) ||
		framesSent < 1
	)
		return
	const source = video.mediaSourceId && report.get(video.mediaSourceId)
	return {
		width,
		height,
		framesSent,
		encoded: video.framesEncoded,
		captured:
			source?.type === 'media-source' && source.kind === 'video' ? source.frames : undefined,
		source: video.mediaSourceId,
		ssrc: video.ssrc,
		resizes: video.qualityLimitationResolutionChanges,
	}
}

/** Compare counters from one sender only. An idle source can be a static
 * desktop. These diagnostics never restore a turn or authorize a click. */
function idleStage(
	before: PictureBinding['sent'],
	after: PictureBinding['sent'] | undefined,
	sampledAt: number,
): ScreenHealth {
	if (
		!after ||
		performance.now() - sampledAt > MAX_PICTURE_CHECK_AGE_MS ||
		!before.source ||
		before.source !== after.source ||
		!Number.isSafeInteger(before.ssrc) ||
		before.ssrc !== after.ssrc ||
		before.framesSent !== after.framesSent
	)
		return 'videoStatsUnknown'
	const counter = (n: unknown): n is number =>
		typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
	if (
		!counter(before.captured) ||
		!counter(after.captured) ||
		!counter(before.encoded) ||
		!counter(after.encoded) ||
		after.captured < before.captured ||
		after.encoded < before.encoded
	)
		return 'videoStatsUnknown'
	if (after.encoded > before.encoded) return 'videoSendIdle'
	return after.captured > before.captured ? 'videoEncodeIdle' : 'videoSourceIdle'
}

/** Never publish coordinates from a reduced first frame. A single identified
 * sender can still establish a new baseline at the original capture size. */
function initialPicture(
	track: MediaStreamTrack,
	sent: PictureBinding['sent'],
): Pick<PictureBinding, 'expected' | 'recovery' | 'capturedAfter'> | undefined {
	try {
		const { width = 0, height = 0 } = track.getSettings()
		if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
			return
		const expected = { width, height }
		if (sent.width === width && sent.height === height) return { expected }
		if (
			sent.width < width &&
			sent.height < height &&
			sent.width * height === sent.height * width &&
			typeof sent.source === 'string' &&
			sent.source.length > 0 &&
			Number.isSafeInteger(sent.ssrc) &&
			sent.ssrc >= 0 &&
			sent.ssrc <= 0xffffffff
		)
			return { expected, recovery: { primed: false }, capturedAfter: Date.now() }
	} catch {
		// Keep speech usable if the platform cannot identify the capture size.
	}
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
	/** Retire IDs in place so that a replay cannot create a second receipt. */
	private clickReceipts?: Map<string, 'pending' | 'retired' | PendingCancellation>
	/** The receipts above that belong to a keyboard, wheel or timing command. */
	private nativeReceipts?: Set<string>
	/** Text commands this peer saw complete. One is answered only when the host skipped it. */
	private textReceipts?: Set<string>
	/** Command IDs this peer already answered. A command is answered at most once, whoever asks. */
	private answered?: Set<string>
	/** The inputs this peer sent that the service answers by their id, newest last. */
	private sentInputs?: Map<string, SentInput>
	private closed = false
	private ready = false
	private responseTimer?: ReturnType<typeof setTimeout>
	private screenDisconnectTimer?: ReturnType<typeof setTimeout>
	private stopMicrophoneWatch?: () => void
	private microphoneSender?: RTCRtpSender
	/** A missing id on a partial stays pending across ambiguous cancellations. */
	private screenCommandPending: string | boolean = false
	private ignoreVadUntil = 0
	private interrupt?: (reason: Error) => void
	private pictureDeadline?: ReturnType<typeof setTimeout>
	private cancelPictureWait?: () => void
	private picture?: PictureBinding
	private pictureCheck?: ReturnType<typeof setTimeout>
	private frameCheck?: ReturnType<typeof setInterval>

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
			const mic = this.capture?.getAudioTracks()[0]
			if (videoTrack) this.requireScreenReady(videoTrack, mic)
			this.ready = true
			if (videoTrack) {
				videoTrack.onmute = () => {
					this.suspendPicture()
					this.detail?.interrupt()
				}
				this.detail?.start()
			}
			if (mic) this.watchMicrophone(mic, videoTrack !== undefined)
			if (videoTrack && this.picture) this.schedulePictureCheck(this.picture)
		} catch (error) {
			this.close()
			throw error
		} finally {
			this.interrupt = undefined
			clearTimeout(timer)
		}
	}

	/** Device switches can briefly mute a live track. Stop listening if capture does not resume. */
	private watchMicrophone(mic: MediaStreamTrack, withScreen: boolean) {
		let deadline: ReturnType<typeof setTimeout> | undefined
		const clear = () => {
			clearTimeout(deadline)
			deadline = undefined
		}
		const startDeadline = () => {
			if (this.closed || !mic.muted) return
			deadline ??= setTimeout(() => {
				deadline = undefined
				if (!this.closed && mic.muted)
					this.stop(new Error('The microphone remained muted.'), 'microphone-muted')
			}, MICROPHONE_MUTE_GRACE_MS)
		}
		mic.onmute = () => {
			if (this.closed) return
			if (withScreen) this.suspendPicture()
			startDeadline()
		}
		mic.onunmute = () => {
			if (!mic.muted) clear()
		}
		this.stopMicrophoneWatch = () => {
			clear()
			mic.onmute = mic.onunmute = null
		}
		if (!withScreen) startDeadline()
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
		await this.waitForPicture(video, videoTrack, mic.track)
		if (this.closed) return
		clearTimeout(this.pictureDeadline)
		this.microphoneSender = mic.audio.sender
		this.options.microphone?.(mic.track)
		if (this.closed) return
		this.requireScreenReady(videoTrack, mic.track)
		videoTrack.onmute = mic.track.onmute = null
		mic.track.enabled = true
		if (this.options.screenHealth) this.screenHealth(noiseSuppressionStage(mic.track))
	}

	/** Local, per-sender transport evidence only. Never collect candidates, audio
	 * or transcripts. A sender report cannot confirm what the service heard. */
	async microphoneCounters() {
		const sender = this.microphoneSender
		const track = sender?.track
		const current = () =>
			!this.closed &&
			this.ready &&
			this.connectedScreen() &&
			sender?.track === track &&
			this.capture?.getAudioTracks()[0] === track &&
			track?.readyState === 'live' &&
			track.enabled &&
			!track.muted
		if (!sender || !track || !current()) return
		try {
			const report = await sender.getStats()
			if (!current()) return
			for (const stat of report.values()) {
				if (stat.type !== 'outbound-rtp' || stat.kind !== 'audio') continue
				const { id, timestamp, packetsSent, bytesSent, mediaSourceId } = stat
				if (
					typeof id !== 'string' ||
					!id ||
					!Number.isFinite(timestamp) ||
					!Number.isSafeInteger(packetsSent) ||
					packetsSent < 0 ||
					!Number.isSafeInteger(bytesSent) ||
					bytesSent < 0
				)
					return
				const energy = report.get(mediaSourceId)?.totalAudioEnergy
				return {
					id,
					at: Number(timestamp),
					packets: Number(packetsSent),
					bytes: Number(bytesSent),
					energy: Number.isFinite(energy) ? Number(energy) : undefined,
				}
			}
		} catch {
			// Optional statistics must never interrupt a working session.
		}
	}

	private screenHealth(stage: ScreenHealth) {
		try {
			this.options.screenHealth?.(stage)
		} catch {
			// Diagnostics cannot affect microphone or video readiness.
		}
	}

	/** This sender has only ever carried the current display. Live voice needs
	 * more than a lone initial frame. Sender progress does not prove receipt. */
	private async waitForPicture(
		transceiver: RTCRtpTransceiver,
		video: MediaStreamTrack,
		mic: MediaStreamTrack,
	) {
		const sender = transceiver.sender
		const live = !this.screenOnly && !!this.options.screenFlow
		let first: PictureBinding['sent'] | undefined
		let latest: PictureBinding['sent'] | undefined
		let sampledAt = 0
		while (!this.closed) {
			let report: RTCStatsReport
			const checkedAt = performance.now()
			try {
				report = await sender.getStats()
			} catch {
				throw pictureUnavailable()
			}
			if (this.closed) return
			this.requireScreenReady(video, mic)
			const sent = sentPicture(report)
			if (live) {
				requireVideoSender(transceiver)
				if (sender !== transceiver.sender || sender.track !== video) throw pictureUnavailable()
				latest = sent
				sampledAt = checkedAt
				if (sent && !first) {
					first = sent
					this.screenHealth('firstPicture')
					if (this.closed) return
					if (sent.framesSent === 1) {
						// Only a valid first frame earns this extra time. Repeated
						// reports of that same frame never renew the deadline.
						clearTimeout(this.pictureDeadline)
						this.pictureDeadline = setTimeout(() => {
							this.screenHealth(idleStage(sent, latest, sampledAt))
							this.stop(pictureUnavailable())
						}, NEXT_PICTURE_TIMEOUT_MS)
					}
				}
				if (first && sent && (sent.ssrc !== first.ssrc || sent.source !== first.source))
					throw pictureUnavailable()
			}
			if (live ? sent && sent.framesSent >= 2 : sentVideoEdge(report)) {
				// A smaller frame still permits speech, but not pixel-based actions.
				if (live && sent) {
					this.screenHealth('pictureFlow')
					if (this.closed) return
					this.watchFrames(transceiver, sent)
				}
				const initial = sent && initialPicture(video, sent)
				if (sent && initial) {
					const binding = {
						video: transceiver,
						sender,
						track: video,
						mic,
						sent,
						checkedAt,
						...initial,
					}
					if (this.samePictureSource(binding)) this.picture = binding
				}
				return
			}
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

	/** A healthy microphone and a connected channel can outlive a frozen
	 * screen. Reuse the geometry check when bound. Otherwise observe the
	 * same sender without authorizing any coordinates or replaying pixels. */
	private watchFrames(video: RTCRtpTransceiver, initial: PictureBinding['sent']) {
		const { sender } = video
		const { track } = sender
		const sourceLive = () =>
			track?.readyState === 'live' &&
			track.enabled &&
			!track.muted &&
			track === sender.track &&
			sender === video.sender &&
			(video.currentDirection === 'sendonly' || video.currentDirection === 'sendrecv') &&
			this.connectedScreen()
		let baseline = initial
		let latest: PictureBinding['sent'] | undefined
		let previous: PictureBinding['sent'] | undefined
		let lastSample = 0
		let advanced = performance.now()
		let stalled = false
		let reading = false
		let warnAt: number | undefined
		let refreshing = false
		let refreshes = 0
		const refresh = async () => {
			refreshing = true
			refreshes++
			try {
				// Request a key frame on the existing single encoding without
				// changing the track, scale or negotiated budget. The browser may
				// ignore this hint. Only fresh sender stats count as progress.
				const params = sender.getParameters()
				if (params.encodings.length !== 1 || !params.encodings[0].active) return
				await sender.setParameters(params, { encodingOptions: [{ keyFrame: true }] })
			} catch {
				// An unsupported request cannot interrupt the session or lift a gap.
			} finally {
				refreshing = false
			}
		}
		const observe = (sent: PictureBinding['sent'] | undefined, sampledAt: number) => {
			if (this.closed) return
			previous = latest
			latest = sent
			lastSample = sampledAt
			if (!sent || sent.framesSent <= baseline.framesSent) return
			baseline = sent
			advanced = sampledAt
			refreshes = 0
			if (
				stalled &&
				sourceLive() &&
				sent.source === initial.source &&
				sent.ssrc === initial.ssrc &&
				!this.picture?.recovery &&
				performance.now() - sampledAt <= MAX_PICTURE_CHECK_AGE_MS
			) {
				stalled = false
				warnAt = undefined
				this.options.screenFlow?.(false)
			}
		}
		this.frameCheck = setInterval(() => {
			if (this.closed) return
			const now = performance.now()
			if (this.picture) observe(this.picture.sent, this.picture.checkedAt)
			else if (!reading) {
				// A hung stats query cannot delay invalidation or accumulate promises.
				reading = true
				void sender.getStats().then(
					(report) => {
						reading = false
						observe(sentPicture(report), now)
					},
					() => {
						reading = false
					},
				)
			}
			const idle = now - advanced
			if (idle < ENCODER_REFRESH_MS && warnAt === undefined) return
			// A moving source with no new encoded frame is distinct from
			// an ended track, missing stats, or network backpressure.
			const encodingIdle =
				previous &&
				previous.source === initial.source &&
				previous.ssrc === initial.ssrc &&
				idleStage(previous, latest, lastSample) === 'videoEncodeIdle' &&
				sourceLive() &&
				(!this.picture || this.pictureSourceReady(this.picture))
			if (
				encodingIdle &&
				!refreshing &&
				(refreshes === 0 || (refreshes === 1 && idle >= 2 * FRAME_STALL_MS))
			)
				void refresh()
			if (!stalled && idle >= FRAME_STALL_MS) {
				stalled = true
				// Delay only the warning during a brief encoder hiccup. Invalidate
				// stale speech, click receipts and positions at the original deadline.
				warnAt = now + (encodingIdle ? ENCODER_WARNING_GRACE_MS : 0)
				this.screenHealth(idleStage(baseline, latest, lastSample))
				this.options.screenFlow?.(true)
				if (this.picture) this.suspendPicture()
				else this.reportPictureGap()
			}
			if (warnAt !== undefined && (!encodingIdle || now >= warnAt)) {
				warnAt = undefined
				this.options.screenWarning?.()
			}
		}, 500)
	}

	private samePictureSource({ video, sender, track, expected }: PictureBinding): boolean {
		try {
			requireVideoSender(video)
			const tracks = this.screen?.getTracks()
			const { width, height, displaySurface } = track.getSettings()
			const { encodings } = sender.getParameters()
			return (
				tracks?.length === 1 &&
				tracks[0] === track &&
				video.sender === sender &&
				sender.track === track &&
				(displaySurface === undefined || displaySurface === 'monitor') &&
				width === expected.width &&
				height === expected.height &&
				encodings.length === 1 &&
				encodings[0].active === true &&
				(encodings[0].scaleResolutionDownBy ?? 1) === 1
			)
		} catch {
			return false
		}
	}

	private reportPictureGap() {
		if (
			!this.ready ||
			this.closed ||
			this.screenOnly ||
			!this.screenSession ||
			this.channel?.readyState !== 'open'
		)
			return
		try {
			this.options.pictureGap?.(this.screenSession)
		} catch {
			// A broken invalidation bridge cannot safely keep a live session.
			this.lost()
		}
	}

	private discardPicture(terminal = false) {
		const binding = this.picture
		clearTimeout(this.pictureCheck)
		this.picture = undefined
		if (!terminal && binding && !binding.recovery) this.reportPictureGap()
	}

	/** A new object invalidates any stats query started before this interruption. */
	private suspendPicture() {
		const binding = this.picture
		if (!binding) return
		this.retireClicks()
		if (!this.samePictureSource(binding)) return this.discardPicture()
		const entering = !binding.recovery
		binding.recovery = { primed: false }
		binding.capturedAfter = Math.max(binding.capturedAfter ?? 0, Date.now())
		if (entering) this.reportPictureGap()
	}

	private connectedScreen(): boolean {
		const pc = this.connection
		return (
			!!pc &&
			pc.signalingState === 'stable' &&
			pc.connectionState === 'connected' &&
			(pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') &&
			this.channel?.readyState === 'open' &&
			!this.screenUnavailable(pc)
		)
	}

	private pictureSourceReady(binding: PictureBinding): boolean {
		const { track, mic } = binding
		if (
			this.connection?.signalingState !== 'stable' ||
			this.channel?.readyState !== 'open' ||
			this.capture?.getAudioTracks()[0] !== mic ||
			!mic.enabled ||
			mic.readyState !== 'live' ||
			!track.enabled ||
			track.readyState !== 'live' ||
			!this.samePictureSource(binding)
		) {
			this.discardPicture()
			return false
		}
		if (track.muted || mic.muted || !this.connectedScreen()) {
			this.suspendPicture()
			return false
		}
		return true
	}

	get activeScreenId() {
		return this.ready && !this.closed && !this.screenOnly ? this.screenSession : undefined
	}

	/** A local measurement only. The host separately checks target and capture time.
	 * Never wait for stats in the ordered data-channel event handler. */
	pictureSize(event?: unknown, settledCapture?: number): PictureSize | undefined {
		const binding = this.picture
		if (!binding || !this.ready || this.closed || this.screenOnly || !this.screenSession) return
		if (!this.pictureSourceReady(binding) || binding.recovery) return
		const { sent, checkedAt, capturedAfter } = binding
		if (performance.now() - checkedAt > MAX_PICTURE_CHECK_AGE_MS) {
			this.suspendPicture()
			return
		}
		// A deferred boundary can only recheck the original ready frame.
		// It cannot freshen that frame with a newer command or stats sample.
		if (
			capturedAfter !== undefined &&
			(event === undefined && settledCapture !== undefined
				? recentScreenCapture(settledCapture, capturedAfter) === undefined
				: !freshPicturePacket(event, capturedAfter))
		)
			return
		return { width: sent.width, height: sent.height }
	}

	private schedulePictureCheck(binding: PictureBinding) {
		if (this.picture !== binding) return
		this.pictureCheck = setTimeout(async () => {
			if (this.picture !== binding) return
			if (!this.pictureSourceReady(binding)) return this.schedulePictureCheck(binding)
			const checkedAt = performance.now()
			if (checkedAt - binding.checkedAt > MAX_PICTURE_CHECK_AGE_MS) this.suspendPicture()
			if (this.picture !== binding) return
			const recovery = binding.recovery
			// Also invalidate a pending host action when stats stall and no new command arrives.
			if (!recovery) {
				this.pictureCheck = setTimeout(
					() => {
						if (this.picture === binding && !binding.recovery) this.suspendPicture()
					},
					MAX_PICTURE_CHECK_AGE_MS + 1 - (checkedAt - binding.checkedAt),
				)
			}
			try {
				const sent = sentPicture(await binding.sender.getStats())
				if (this.picture !== binding) return
				clearTimeout(this.pictureCheck)
				const previous = binding.sent
				const reachingFull =
					recovery &&
					!recovery.primed &&
					sent &&
					previous.width !== binding.expected.width &&
					sent.width === binding.expected.width &&
					sent.height === binding.expected.height &&
					sent.framesSent > previous.framesSent
				if (
					!sent ||
					(!reachingFull && (sent.width !== previous.width || sent.height !== previous.height)) ||
					sent.source !== previous.source ||
					sent.ssrc !== previous.ssrc ||
					(sent.resizes !== previous.resizes &&
						!(
							reachingFull &&
							typeof sent.resizes === 'number' &&
							typeof previous.resizes === 'number' &&
							sent.resizes >= previous.resizes
						)) ||
					sent.framesSent < previous.framesSent
				)
					return this.discardPicture()
				const timedOut =
					performance.now() - (recovery && !recovery.primed ? checkedAt : binding.checkedAt) >
					MAX_PICTURE_CHECK_AGE_MS
				binding.sent = sent
				binding.checkedAt = checkedAt
				if (!this.pictureSourceReady(binding)) return this.schedulePictureCheck(binding)
				if (timedOut) this.suspendPicture()
				else if (recovery && recovery === binding.recovery) {
					// Establish a baseline after recovery, then require a later sent frame.
					if (
						!recovery.primed &&
						sent.width === binding.expected.width &&
						sent.height === binding.expected.height
					) {
						recovery.primed = true
						binding.capturedAfter = Math.max(binding.capturedAfter ?? 0, Date.now())
					} else if (recovery.primed && sent.framesSent > previous.framesSent)
						binding.recovery = undefined
				}
				this.schedulePictureCheck(binding)
			} catch {
				if (this.picture !== binding) return
				// A temporary statistics failure invalidates the old evidence, but the
				// same authorized source can establish a new baseline and later frame.
				this.suspendPicture()
				this.schedulePictureCheck(binding)
			}
		}, PICTURE_CHECK_MS)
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
				// On macOS the H.264 encoder can stop after one frame even as a
				// low-rate display track advances. Bound the sender as well as the
				// track. Never loosen a negotiated cap or change the image scale.
				if (!this.screenOnly && this.options.screenFlow && parameters.encodings?.length === 1) {
					const encoding = parameters.encodings[0]
					encoding.maxFramerate = Math.min(encoding.maxFramerate ?? SCREEN_MAX_FPS, SCREEN_MAX_FPS)
				}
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
			this.remember(request.eventId, 'typedAsk', true)
			return true
		} catch {
			return false
		}
	}

	private retireClicks() {
		const receipts = this.clickReceipts
		if (receipts) for (const id of receipts.keys()) receipts.set(id, 'retired')
	}

	/** Only hold existing result notifications, never input or executable work.
	 * A later NACK, closed peer or repeated ID still permanently retires them. */
	private checkCancellation(id: unknown, verified: undefined | Promise<boolean>) {
		const receipts = this.clickReceipts
		const late = verified?.catch(() => {
			if (!this.closed) this.lost()
			return false
		})
		if (!receipts || !late || typeof id !== 'string' || receipts.get(id) !== 'retired') {
			this.retireClicks()
			this.detail?.interrupt()
			return
		}
		for (const [key, receipt] of receipts) {
			if (receipt === 'retired') continue
			const check: PendingCancellation =
				receipt === 'pending'
					? { late }
					: {
							late: Promise.all([receipt.late, late]).then(([a, b]) => a && b),
							result: receipt.result,
						}
			receipts.set(key, check)
			void check.late.then((keep) => {
				if (this.clickReceipts !== receipts || receipts.get(key) !== check) return
				receipts.set(key, keep ? 'pending' : 'retired')
				if (keep && check.result) this.clickResult(check.result)
			})
		}
		void late.then((keep) => {
			if (!keep && this.clickReceipts === receipts) this.detail?.interrupt()
		})
	}

	/** Main alone validates the ordered stream and decides an outcome. Here we
	 * only remember which atomic left-click IDs this exact peer could answer. */
	private observeClicks(updates: unknown) {
		const receipts = this.clickReceipts
		if (!receipts) return
		if (!Array.isArray(updates) || !updates.length || updates.length > MAX_UPDATES) {
			this.clickReceipts = undefined
			return
		}
		let cancelled = false
		for (const update of updates) {
			if (!update || typeof update !== 'object') continue
			const { op, command_id: id, command } = update
			if (op === 'cancelled') cancelled = true
			if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(id)) continue
			const texts = this.textReceipts
			if (op === 'ready' && command?.type === 'computer.text' && texts && !texts.has(id)) {
				// Only the most recent ones can still be skipped; an older one is simply forgotten.
				if (texts.size >= MAX_TEXT_RECEIPTS) texts.delete(texts.values().next().value as string)
				texts.add(id)
			}
			if (receipts.has(id)) {
				receipts.set(id, 'retired')
				continue
			}
			if (receipts.size >= MAX_COMMANDS) continue
			// Where native commands run, a move is answered too answers one.
			const native =
				typeof command?.type === 'string' &&
				(NATIVE_SCREEN_COMMANDS.has(command.type) ||
					(command.type === 'computer.move' && this.nativeReceipts !== undefined))
			const eligible =
				op === 'ready' &&
				// Every click with a button is answered, also one the host refuses, so that the model
				// hears why instead of waiting on a command that may have run.
				(native || (command?.type === 'computer.click' && typeof command.button === 'string')) &&
				this.ready &&
				this.connectedScreen()
			receipts.set(id, eligible ? 'pending' : 'retired')
			if (eligible && native) this.nativeReceipts?.add(id)
		}
		if (cancelled) this.retireClicks()
	}

	/** Every command gets a result, as in the live session. One the host never runs is answered at once, as
	 * failed with invalid_command answers a command it cannot read: the model can send the
	 * request another way instead of telling the speaker it cannot be done. Nothing ran, so this can
	 * never repeat an action. */
	private refuseUnsupported(updates: unknown) {
		const answered = this.answered
		if (
			!this.clickReceipts ||
			!answered ||
			!Array.isArray(updates) ||
			!updates.length ||
			updates.length > MAX_UPDATES
		)
			return
		for (const update of updates) {
			if (!update || typeof update !== 'object' || update.op !== 'ready') continue
			const { command_id: id, command } = update
			if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(id) || answered.has(id))
				continue
			if (!command || typeof command !== 'object' || !unsupportedScreenCommand(command.type))
				continue
			if (!this.ready || this.closed || !this.channel) return
			if (
				!this.sendResults(
					{ command_id: id, status: 'failed', code: 'invalid_command' },
					'unsupported',
				)
			)
				return
		}
	}

	/**
	 * Sends one command's result, once: a command already answered is never answered again, whichever
	 * path asks. The event is remembered by its id, and pending when the result did not succeed, until
	 * the service accepts it. False when the channel failed.
	 */
	private sendResults(
		result: { readonly command_id: string; readonly status: string; readonly code?: string },
		label: ScreenClickResult['status'] | 'unsupported' | 'inspect',
		held?: readonly string[],
	): boolean {
		const answered = this.answered
		const channel = this.channel
		if (!answered || !channel || answered.has(result.command_id)) return true
		const eventId = crypto.randomUUID()
		try {
			channel.send(
				JSON.stringify({
					type: 'computer.command.results',
					event_id: eventId,
					results: [result],
					...(held ? { held_modifiers: [...held] } : {}),
				}),
			)
		} catch {
			this.lost()
			return false
		}
		// The oldest goes first: by then every path that could answer it has long since done so.
		if (answered.size >= MAX_COMMANDS) answered.delete(answered.values().next().value as string)
		answered.add(result.command_id)
		const kind: ScreenInputKind =
			label === 'unsupported'
				? 'resultUnsupported'
				: label === 'inspect'
					? 'inspectSkipped'
					: label === 'succeeded'
						? 'resultSucceeded'
						: label === 'failed'
							? 'resultFailed'
							: label === 'skipped'
								? 'resultSkipped'
								: 'resultInterrupted'
		this.remember(eventId, kind, result.status !== 'succeeded')
		this.screenHealth(`resultSent.${label}`)
		if ('output' in result) this.screenHealth('resultHasOutput')
		if ('timestamp' in result) this.screenHealth('resultHasTimestamp')
		return true
	}

	/** Remembers one input by its event id, the oldest going first once there are too many. */
	private remember(eventId: string, kind: ScreenInputKind, pending: boolean) {
		const inputs = this.sentInputs
		if (!inputs) return
		inputs.delete(eventId)
		if (inputs.size >= MAX_SENT_INPUTS) inputs.delete(inputs.keys().next().value as string)
		inputs.set(eventId, { kind, pending, at: performance.now() })
	}

	/** What this peer knows of the input an error names. One it no longer remembers is not pending. */
	private inputFor(eventId: string): ScreenErrorInput {
		const input = this.sentInputs?.get(eventId)
		if (!input) return { kind: 'none', pending: false }
		const age = performance.now() - input.at
		return {
			kind: input.kind,
			pending: input.pending,
			age: age < 100 ? 'lt100ms' : age < 1000 ? 'lt1s' : 'ge1s',
		}
	}

	/** The error the host reads: the service's own `error` field, and beside it what this peer itself
	 * knows of the input the error names. Nothing else of the event crosses. */
	private errorEvent(event: Record<string, unknown>) {
		const error = event.error
		const named =
			error &&
			typeof error === 'object' &&
			!Array.isArray(error) &&
			'client_event_id' in error &&
			typeof error.client_event_id === 'string' &&
			error.client_event_id
				? error.client_event_id
				: undefined
		return {
			type: 'error',
			error,
			...(named ? { [SCREEN_ERROR_INPUT]: this.inputFor(named) } : {}),
		}
	}

	clickResult(result: ScreenClickResult): void {
		const receipts = this.clickReceipts
		if (!receipts || !result) return
		const { sessionId, commandId, status } = result
		if (sessionId !== this.screenSession) return
		// The person's own input or Escape ended it: said once, also for a text or a click command.
		const byPerson = status === 'interrupted' && result.code === 'user_input'
		if (this.textReceipts?.delete(commandId)) {
			// A text command is answered once answers each command: done, certainly not
			// run, or skipped for a stale context. One whose effect is unknown is never answered.
			if (status === 'skipped')
				this.sendResult({ sessionId, commandId, status, code: 'stale_context' }, true)
			else if (status === 'succeeded' || status === 'failed' || byPerson)
				this.sendResult(result, true)
			return
		}
		// A click the host ran as a native command, after a move, answers with its code and the held keys too.
		const native = this.nativeReceipts?.has(commandId) === true || Array.isArray(result.held)
		const receipt = receipts.get(commandId)
		if (typeof receipt === 'object') {
			receipt.result ??= native || byPerson ? result : { sessionId, commandId, status }
			return
		}
		if (receipt !== 'pending') return
		receipts.set(commandId, 'retired')
		if (
			!this.ready ||
			this.closed ||
			this.screenOnly ||
			!this.channel ||
			!this.connectedScreen() ||
			(status !== 'succeeded' &&
				status !== 'failed' &&
				status !== 'skipped' &&
				(status !== 'interrupted' || !(native || byPerson)))
		)
			return
		this.sendResult(result, native)
	}

	/** Tells the live model that the person used the computer, in the live service's shape. The host sends it once
	 * for each stretch of use. */
	inputNotice(notice: ScreenInputNotice): void {
		const channel = this.channel
		if (
			!notice ||
			notice.sessionId !== this.screenSession ||
			!this.ready ||
			this.closed ||
			this.screenOnly ||
			channel?.readyState !== 'open' ||
			!this.connectedScreen()
		)
			return
		const eventId = crypto.randomUUID()
		try {
			channel.send(
				JSON.stringify({
					type: 'computer.input.nack',
					event_id: eventId,
					nack: notice.nack,
					held_modifiers: [...notice.heldModifiers],
				}),
			)
		} catch {
			this.lost()
			return
		}
		// Not waited for: a service that refuses the notice does not end the session.
		this.remember(eventId, 'inputNotice', false)
		this.screenHealth('inputNoticeSent')
	}

	/** Sends one result in the live service's shape, only while this peer's picture and microphone are live. */
	private sendResult(result: ScreenClickResult, native: boolean) {
		if (!this.ready || this.closed || this.screenOnly || !this.channel || !this.connectedScreen())
			return
		const video = this.screen?.getTracks()[0]
		const mic = this.capture?.getAudioTracks()[0]
		if (
			video?.kind !== 'video' ||
			!video.enabled ||
			video.muted ||
			video.readyState !== 'live' ||
			!mic?.enabled ||
			mic.muted ||
			mic.readyState !== 'live'
		)
			return
		// Held keys always go with a native result, also when empty sends them, so the model
		// sees them let go.
		this.sendResults(
			wireResult(result, native),
			result.status,
			native && Array.isArray(result.held) ? result.held : undefined,
		)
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
		// Do not let a temporary inspect boost mask a lower-resolution source.
		if (this.picture && !this.samePictureSource(this.picture)) this.discardPicture()
		this.detail.inspect(null)
		const code = this.detail.inspect(request.captureNtp)
		if (!code) return
		// No retries on another channel or on a later session.
		this.sendResults({ command_id: request.commandId, status: 'skipped', code }, 'inspect')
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
			// The host cannot safely complete an older partial command across an outage.
			if (this.screenCommandPending) {
				this.lost()
				return
			}
			this.retireClicks()
			this.suspendPicture()
			if (this.closed) return
			this.detail?.interrupt()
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
				if (SCREEN_TERMINAL_EVENTS.has(event.type)) {
					this.clickReceipts = undefined
					this.nativeReceipts = undefined
					this.textReceipts = undefined
					this.answered = undefined
					this.sentInputs = undefined
					this.discardPicture(true)
				}
				// The service took an input: an error about it no longer ends the session.
				if (
					event.type === 'input.accepted' &&
					'client_event_id' in event &&
					typeof event.client_event_id === 'string'
				) {
					const input = this.sentInputs?.get(event.client_event_id)
					if (input) input.pending = false
				}
				// Read before anything else changes, while the receipts and the inputs it may name are all
				// still here. The host decides whether the session goes on.
				if (event.type === 'error') {
					this.options.event(this.errorEvent(event as Record<string, unknown>))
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
				) {
					if (this.screenSession) this.discardPicture(true)
					this.clickReceipts = this.screenSession || this.screenOnly ? undefined : new Map()
					this.nativeReceipts = this.clickReceipts && new Set()
					this.textReceipts = this.clickReceipts && new Set()
					// Any session answers what it inspected, also one that runs no commands of its own.
					this.answered = new Set()
					this.sentInputs = new Map()
					this.screenSession = event.session.id
				}
				if (event.type === 'computer.input.nack' || event.type === 'computer.safety.started') {
					this.retireClicks()
					this.detail?.interrupt()
				}
				if (event.type === 'computer.command.cancelled') {
					// A late cancellation for a retired answer cannot clear a newer
					// partial's protection against resuming across a disconnect.
					if (
						'command_id' in event &&
						typeof event.command_id === 'string' &&
						event.command_id === this.screenCommandPending
					)
						this.screenCommandPending = false
					this.checkCancellation(
						'command_id' in event ? event.command_id : undefined,
						this.options.event(event),
					)
					return
				}
				if (event.type === 'computer.commands') {
					const updates = 'updates' in event ? event.updates : undefined
					this.observeClicks(updates)
					this.refuseUnsupported(updates)
					// Main may still drain an expired command's fragments after a newer
					// begin. Only the matching terminal update ends disconnect protection.
					if (!Array.isArray(updates) || !updates.length || updates.length > MAX_UPDATES)
						this.screenCommandPending = true
					else
						for (const update of updates) {
							const id = update?.command_id
							if (update?.op === 'cancelled' || update?.op === 'ready') {
								if (typeof id === 'string' && id === this.screenCommandPending)
									this.screenCommandPending = false
							} else if (update?.op !== 'delta')
								this.screenCommandPending = typeof id === 'string' && id ? id : true
						}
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

	private stop(error?: Error, reason?: PlanVoiceFailure): void {
		if (this.closed) return
		this.closed = true
		this.stopMicrophoneWatch?.()
		this.stopMicrophoneWatch = undefined
		this.microphoneSender = undefined
		this.clickReceipts = undefined
		this.nativeReceipts = undefined
		this.textReceipts = undefined
		this.answered = undefined
		this.sentInputs = undefined
		clearInterval(this.frameCheck)
		this.discardPicture(true)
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
