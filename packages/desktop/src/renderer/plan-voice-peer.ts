import {
	BAR_VOICE_MESSAGES,
	SCREEN_ASK_MARK,
	type ScreenClickResult,
	type ScreenInput,
	type ScreenInputNotice,
	type ScreenInspection,
	type ScreenMemoryReply,
	planAllowanceMessage,
	refusalReset,
} from '../shared/control-bar-voice.js'
import { screenCaptureTime, sentScreenCapture } from '../shared/screen-capture-time.js'
import {
	NATIVE_SCREEN_COMMANDS,
	SCREEN_ERROR_INPUT,
	SCREEN_TERMINAL_EVENTS,
	type ScreenErrorInput,
	type ScreenInputKind,
	TASK_SCREEN_COMMANDS,
	unsupportedScreenCommand,
} from '../shared/screen-command-types.js'
import { heldPictures } from './screen-denied-gate.js'
import {
	type DetailOutcome,
	PictureRecord,
	SCREEN_MAX_FPS,
	ScreenVideoDetail,
	detailScale,
	liveBitrate,
	liveScale,
	sentVideoEdge,
} from './screen-video-detail.js'
import {
	CAPTURE_CONSTRAINTS,
	captureMessage,
	deviceConstraints,
	namedMicrophone,
	openMicrophoneNamed,
} from './voice-capture.js'

type PlanVoiceFailure =
	| 'no-transcript'
	| 'microphone-muted'
	| 'microphone-lost'
	| 'microphone-denied'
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
	| 'toolCallRefused'
	| 'inspectUnconfirmed'
	| 'commandErrorSent'
	| 'commandErrorFailed'

/** The service's codes for a result that did not succeed. */
const RESULT_CODES: ReadonlySet<string> = new Set([
	'invalid_command',
	'execution_failed',
	'user_input',
	'stale_context',
	'turn_ended',
])

/**
 * One result in the service's shape: the command, its status, a code of its set for anything but
 * success, and the host's clock only on success. A click's receipt never carries the host's own
 * code: its status alone picks the code.
 */
function wireResult({ commandId, status, code, timestamp }: ScreenClickResult, native: boolean) {
	// `ScreenClickResult.output` stays in the app: the service answered `invalid_event` and the
	// session ended both times a result carried words as `output`. Why a command failed goes in a
	// `client.error` of its own.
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

/** Why a command failed where the host gave no sentence of its own. */
const FAILURE_WORDS: Readonly<Record<string, string>> = {
	// Also what answers an input that may have gone out, so it does not say that nothing did.
	execution_failed: 'The command could not be confirmed. Check the next picture.',
	invalid_command: 'Namzu could not run that command.',
}
/** The longest reason and command id a `client.error` takes. */
const MAX_ERROR_MESSAGE_CHARS = 1024
const MAX_ERROR_COMMAND_ID_LENGTH = 128
/** Seconds between the start of NTP time and of Unix time, in milliseconds. */
const NTP_EPOCH_OFFSET_MS = 2_208_988_800_000

/** What the peer remembers of an input it sent, to read an error that names it. Never its body. */
interface SentInput {
	readonly kind: ScreenInputKind
	readonly at: number
	/** Not yet accepted by the service: a typed question, or a result that did not succeed. */
	pending: boolean
}

interface PlanVoiceOptions {
	/** The display the person selected. The peer owns its tracks, even before it starts. */
	screen?: MediaStream
	/** A typed request can share the selected display without opening a microphone. */
	screenOnly?: boolean
	/** The large screen in a picture of several, in its pixels. Undefined: the picture is one screen. */
	screenArea?(): { readonly width: number; readonly height: number } | undefined
	signal(offer: string): Promise<string>
	event(event: unknown): undefined | Promise<boolean>
	microphone?(track: MediaStreamTrack): void
	/** The name of the microphone the person chose, read at each open. */
	microphoneName?(): string | undefined
	/** The microphone ended or stopped delivering sound, or is back. Nothing of it is sent while
	 * away. */
	microphoneAway?(away: boolean): void
	/** Invalidate pending positions on the host. Never grants access to an action. */
	pictureGap?(sessionId: string): void
	/** The sender stopped advancing or has produced a new frame after a gap. */
	screenFlow?(stalled: boolean): void
	/** A gap warrants a visible warning. Never used to gate commands. */
	screenWarning?(): void
	/** Coarse local observations only. No content, identifiers or raw counters. */
	screenHealth?(stage: ScreenHealth): void
	failed(reason?: PlanVoiceFailure): void
	/** The owner keeps the display and microphone tracks, so that a new peer can take them over
	 * when this connection is lost. This peer then never stops them. */
	retain?: {
		/** The microphone of the peer before this one, used instead of opening it again. */
		readonly microphone?: MediaStream
		captured(microphone: MediaStream): void
	}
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
/** A microphone muted this long is treated as gone. A device switch mutes for less. */
const MICROPHONE_SETTLE_MS = 1_000
/** How long a microphone has to come back, or another to take its place. */
const MICROPHONE_REPLACE_MS = 2_000
const MICROPHONE_CHECK_MS = 250
const MICROPHONE_RETRY_MS = 500
const LATE_VAD_GRACE_MS = 1000
const MAX_EVENT_BYTES = 1024 * 1024
const MAX_TEXT_RECEIPTS = 64
const MAX_UPDATES = 64
/** Inputs remembered for reading an error. One that has gone from here counts as accepted. */
const MAX_SENT_INPUTS = 64

const microphoneSettings = new WeakMap<MediaStreamTrack, MediaTrackSettings | undefined>()

/** What a microphone's track says it applied and records, asked once. */
function settingsOf(track: MediaStreamTrack): MediaTrackSettings | undefined {
	if (!microphoneSettings.has(track)) {
		let settings: MediaTrackSettings | undefined
		try {
			settings = track.getSettings?.()
		} catch {
			// Optional device settings cannot prevent listening.
		}
		microphoneSettings.set(track, settings)
	}
	return microphoneSettings.get(track)
}

// The requested constraints don't establish what the active device applied.
// Return only a boolean classification, never the settings or device IDs.
function noiseSuppressionStage(track: MediaStreamTrack): ScreenHealth {
	const enabled = settingsOf(track)?.noiseSuppression
	if (enabled === true) return 'noiseSuppressionOn'
	if (enabled === false) return 'noiseSuppressionOff'
	return 'noiseSuppressionUnknown'
}

function microphoneError(error: unknown): Error {
	const name = error instanceof Error ? error.name : ''
	if (name === 'NotAllowedError' || name === 'SecurityError')
		return new Error(BAR_VOICE_MESSAGES.microphone)
	if (name === 'NotFoundError' || name === 'OverconstrainedError')
		return new Error(captureMessage('missing'))
	return new Error(captureMessage(name === 'NotReadableError' ? 'busy' : 'unavailable'))
}

interface WantedMicrophone {
	/** The person's own choice, not the system's default. */
	readonly chosen?: true
	/** Tells one input from another. */
	readonly key: string
	/** The device itself, to open it rather than a default already open. */
	readonly deviceId?: string
	/** The hardware it is, as an open track names its own. */
	readonly group?: string
}

/** The wanted input each open microphone was opened on, so that a stream taken over later is
 * compared with what it really records. */
const openedOn = new WeakMap<MediaStream, string>()

/** The input to record: the one of this name while it is there, else the system's default, or
 * nothing where the browser doesn't name it. */
async function wantedMicrophone(name?: string): Promise<WantedMicrophone | undefined> {
	try {
		const devices = await navigator.mediaDevices.enumerateDevices()
		const inputs = devices.filter((device) => device.kind === 'audioinput')
		const named = name ? namedMicrophone(inputs, name) : undefined
		if (named)
			return {
				chosen: true,
				key: JSON.stringify([named.groupId, named.label]),
				deviceId: named.deviceId,
				...(named.groupId ? { group: named.groupId } : {}),
			}
		const chosen = inputs.find((device) => device.deviceId === 'default')
		if (!chosen || (!chosen.groupId && !chosen.label)) return
		const real = inputs.find(
			(device) =>
				device.deviceId !== 'default' &&
				device.deviceId !== 'communications' &&
				!!device.groupId &&
				device.groupId === chosen.groupId,
		)
		return {
			key: JSON.stringify([chosen.groupId, chosen.label]),
			...(real?.deviceId ? { deviceId: real.deviceId } : {}),
			...(chosen.groupId ? { group: chosen.groupId } : {}),
		}
	} catch {
		// Without the list the open microphone stays in use.
	}
}

function release(stream: MediaStream) {
	for (const track of stream.getTracks()) {
		track.onended = null
		track.onmute = null
		track.stop()
	}
}

/** Lets go of a stream that lives on: its tracks keep running, enabled as they were captured. */
function handBack(stream: MediaStream) {
	for (const track of stream.getTracks()) {
		track.onended = null
		track.onmute = null
		track.enabled = true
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
	/** The size of the captured picture. It is sent at this size, or at the live size. */
	expected: PictureSize
	/** The sizes really sent, by when. A command's picture is read from here. */
	record: PictureRecord
	sent: NonNullable<ReturnType<typeof sentPicture>>
	checkedAt: number
	recovery?: { primed: boolean }
	capturedAfter?: number
}

/** Main requires equal capture times on the pointer pair and the text begin/ready.
 * Only deltas, of words or of ink points, legitimately continue a command without a timestamp. */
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
				return update.field === 'points'
					? Array.isArray(update.append) &&
							update.append.every((point: unknown) => typeof point === 'string')
					: update.field === 'text' && typeof update.append === 'string'
			// The time is optional. Whether one without it is of before the gap is decided where it runs.
			if (
				(update.op === 'ready' || update.op === 'begin') &&
				!('input_video_capture_ntp_ms' in update)
			)
				return true
			return (
				(update.op === 'ready' || update.op === 'begin' || update.op === 'delta') &&
				sentScreenCapture(update.input_video_capture_ntp_ms, floor) !== undefined
			)
		})
	)
}

/** The capture times a command packet was planned on. */
function packetCaptures(event: unknown): number[] {
	if (!event || typeof event !== 'object' || !('updates' in event)) return []
	const { updates } = event
	if (!Array.isArray(updates) || updates.length > MAX_UPDATES) return []
	return updates.flatMap((update) => {
		const captured = screenCaptureTime(update?.input_video_capture_ntp_ms)
		return captured === undefined ? [] : [captured]
	})
}

/** Whether a sent frame has a size this session sends: the captured one, or that one made smaller
 * for the live picture, by `live`, or for a sharper one, and rounded by the encoder. */
function knownSize(sent: PictureSize, full: PictureSize, live: number): boolean {
	if (sent.width === full.width && sent.height === full.height) return true
	return [live, detailScale(full.width, full.height)].some(
		(by) =>
			by > 1 &&
			Math.abs(sent.width - full.width / by) <= 2 &&
			Math.abs(sent.height - full.height / by) <= 2,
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
	scaleOf: (picture: PictureSize) => number,
): Pick<PictureBinding, 'expected' | 'recovery' | 'capturedAfter'> | undefined {
	try {
		const { width = 0, height = 0 } = track.getSettings()
		if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
			return
		const expected = { width, height }
		if (knownSize(sent, expected, scaleOf(expected))) return { expected }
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
	/** When the display was attached to the sender. Nothing was sent before it. */
	private attachedAt = 0
	/** The captured size the live sender's bitrate cap is worked out for, where it was set. */
	private liveSource?: PictureSize
	/** The sender's bitrate cap as negotiated, before this session lowered it. */
	private bitrateCeiling?: number
	/** Inspect requests still waiting for their sharp picture. */
	private readonly inspecting = new Set<string>()
	/** Retire IDs in place so that a replay cannot create a second receipt. */
	/** The commands about a task of the service's memory. */
	private readonly taskReceipts = new Set<string>()
	private clickReceipts?: Map<string, 'pending' | 'retired'>
	/** The receipts above that belong to a keyboard, wheel or timing command. */
	private nativeReceipts?: Set<string>
	/** Text commands this peer saw complete. One is answered only when the host skipped it. */
	private textReceipts?: Set<string>
	/** Results that came before their command was complete: the words of a typing command run while
	 * they still stream. Each is sent when the command ends. */
	private readonly early = new Map<string, ScreenClickResult>()
	/** Command IDs this peer already answered. A command is answered at most once, whoever asks. */
	private answered?: Set<string>
	/** Command IDs whose first complete command was one this client knows. */
	private readonly admitted = new Set<string>()
	/** Commands that began with a type this client does not know, until they are complete. */
	private readonly refusing = new Set<string>()
	/** The inputs this peer sent that the service answers by their id, newest last. */
	private sentInputs?: Map<string, SentInput>
	/** Typed words the service has not said it took, by their event. They outlive the connection. */
	private readonly typed = new Map<string, string>()
	private closed = false
	private ready = false
	/** The connection was lost in a way a new session may make good. */
	private dropped = false
	/** The service said it ended this session for a reason no new session may follow. */
	private refused = false
	private responseTimer?: ReturnType<typeof setTimeout>
	private screenDisconnectTimer?: ReturnType<typeof setTimeout>
	private stopMicrophoneWatch?: () => void
	private stopDeviceWatch?: () => void
	/** Looks at the default microphone again, as when the devices change. */
	private followDefault?: () => void
	private microphoneSender?: RTCRtpSender
	/** Where the microphone is attached. */
	private audioSender?: RTCRtpSender
	/** Nothing of the microphone is sent while this is set. */
	private held = false
	/** Settles once the sender carries what `held` asks for. */
	private holding: Promise<void> = Promise.resolve()
	private holdRequests = 0
	/** The track a pause turned off until the sender has let go of it. */
	private silenced?: MediaStreamTrack
	/** A wait for the microphone to come back, or for another to take its place. */
	private replacement?: {
		/** The devices changed while it waited, which it has not looked at. */
		changed?: true
		/** How often the chosen one opened and gave nothing. */
		silent?: number
		/** The system refused the microphone, which the next try does not change by itself. */
		denied?: true
		next?: ReturnType<typeof setTimeout>
		deadline: ReturnType<typeof setTimeout>
		/** Why it began: what voice says if no microphone can be used. */
		reason: 'microphone-muted' | 'microphone-lost'
	}
	/** A missing id on a partial stays pending across ambiguous cancellations. */
	private screenCommandPending: string | boolean = false
	private ignoreVadUntil = 0
	private interrupt?: (reason: Error) => void
	private pictureDeadline?: ReturnType<typeof setTimeout>
	private cancelPictureWait?: () => void
	private picture?: PictureBinding
	private pictureCheck?: ReturnType<typeof setTimeout>
	private frameCheck?: ReturnType<typeof setInterval>
	private videoTransceiver?: RTCRtpTransceiver
	private sharpen?: (track: MediaStreamTrack) => ScreenVideoDetail
	/** The picture changed its size while the connection was still opening. */
	private reshapedEarly = false
	/** Counts the pictures bound again, so that only the latest one is waited for. */
	private pictureBindings = 0

	constructor(private readonly options: PlanVoiceOptions) {
		this.screen = options.screen
		this.screenOnly = options.screenOnly === true
	}

	/** What to say where the service ended this peer for a used-up allowance. */
	allowance?: string

	/** Whether this peer stopped because its connection was lost, so that a new one may take over. */
	get recoverable(): boolean {
		return this.dropped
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
			if (this.reshapedEarly) void this.rebindScreen()
			if (videoTrack) {
				videoTrack.onmute = () => {
					this.suspendPicture()
					this.detail?.interrupt()
				}
				this.detail?.start()
			}
			if (mic) {
				this.watchMicrophone(mic, videoTrack !== undefined)
				this.watchDevices(videoTrack !== undefined)
			}
			if (videoTrack && this.picture) this.schedulePictureCheck(this.picture)
		} catch (error) {
			this.close()
			throw error
		} finally {
			this.interrupt = undefined
			clearTimeout(timer)
		}
	}

	/** A microphone that ends, or stays muted, is opened again. The screen and the session stay. */
	private watchMicrophone(mic: MediaStreamTrack, withScreen: boolean) {
		let deadline: ReturnType<typeof setTimeout> | undefined
		const clear = () => {
			clearTimeout(deadline)
			deadline = undefined
		}
		const startDeadline = () => {
			if (this.closed || !mic.muted || this.replacement) return
			deadline ??= setTimeout(() => {
				deadline = undefined
				if (!this.closed && mic.muted) this.replaceMicrophone(withScreen, 'microphone-muted')
			}, MICROPHONE_SETTLE_MS)
		}
		mic.onmute = () => {
			if (this.closed) return
			this.options.microphoneAway?.(true)
			if (withScreen) this.suspendPicture()
			startDeadline()
		}
		mic.onunmute = () => {
			if (mic.muted) return
			clear()
			if (!this.closed && mic.readyState !== 'ended') this.options.microphoneAway?.(false)
			// Back by itself: nothing is left to wait for.
			if (this.replacement?.reason === 'microphone-muted' && this.endReplacement())
				this.followDefault?.()
		}
		mic.onended = () => {
			if (this.closed) return
			clear()
			this.options.microphoneAway?.(true)
			this.replaceMicrophone(withScreen, 'microphone-lost')
		}
		this.stopMicrophoneWatch = () => {
			clear()
			mic.onmute = mic.onunmute = mic.onended = null
		}
		if (!withScreen) {
			if (mic.muted) this.options.microphoneAway?.(true)
			startDeadline()
		}
	}

	private wantedMicrophone() {
		return wantedMicrophone(this.options.microphoneName?.())
	}

	/** Another microphone was chosen: it takes the place of the one in use. */
	followMicrophone(): void {
		this.followDefault?.()
	}

	/** Follows the chosen microphone or the system's default input, also while the one in use still
	 * works. */
	private watchDevices(withScreen: boolean) {
		const devices = navigator.mediaDevices
		const stream = this.capture
		if (!stream || !devices?.addEventListener) return
		const changed = () => {
			void this.wantedMicrophone().then((current) => {
				if (this.closed || !current) return
				// Looked at again once the replacement under way is over.
				if (this.replacement) {
					this.replacement.changed = true
					return
				}
				const before = this.capture && openedOn.get(this.capture)
				if (before !== undefined && before !== current.key)
					this.replaceMicrophone(withScreen, 'microphone-lost')
			})
		}
		devices.addEventListener('devicechange', changed)
		this.followDefault = changed
		this.stopDeviceWatch = () => {
			this.followDefault = undefined
			devices.removeEventListener('devicechange', changed)
		}
		// One taken over from a lost connection may have been left behind meanwhile.
		changed()
	}

	/** Looks every 250 ms for up to 2 s: the same microphone back, or another default to open. Only
	 * when neither works does voice end. */
	private replaceMicrophone(withScreen: boolean, reason: 'microphone-muted' | 'microphone-lost') {
		if (this.closed || this.replacement) return
		this.replacement = {
			reason,
			deadline: setTimeout(() => {
				const track = this.capture?.getAudioTracks()[0]
				const denied = this.replacement?.denied
				const failed = this.replacement?.reason
				const changed = this.endReplacement()
				// The microphone in use still works: only following the new default failed. A default
				// chosen meanwhile is followed now.
				if (track && track.readyState !== 'ended' && !track.muted) {
					if (changed) this.followDefault?.()
					return
				}
				// One connected meanwhile is tried before voice ends.
				if (changed) return this.replaceMicrophone(withScreen, failed ?? reason)
				this.stop(
					new Error('The microphone could not be used.'),
					denied ? 'microphone-denied' : track?.readyState === 'ended' ? 'microphone-lost' : failed,
				)
			}, MICROPHONE_REPLACE_MS),
		}
		void this.checkMicrophone(withScreen)
	}

	/** Whether the devices changed while it waited. */
	private endReplacement() {
		const changed = this.replacement?.changed
		clearTimeout(this.replacement?.next)
		clearTimeout(this.replacement?.deadline)
		this.replacement = undefined
		return changed
	}

	private async checkMicrophone(withScreen: boolean) {
		const wait = this.replacement
		if (!wait) return
		clearTimeout(wait.next)
		wait.next = undefined
		const again = (after: number) => {
			if (this.closed || this.replacement !== wait) return
			clearTimeout(wait.next)
			wait.next = setTimeout(() => void this.checkMicrophone(withScreen), after)
		}
		const current = await this.wantedMicrophone()
		if (this.closed || this.replacement !== wait) return
		const track = this.capture?.getAudioTracks()[0]
		const before = this.capture && openedOn.get(this.capture)
		const moved = !!current && before !== undefined && before !== current.key
		const ended = !track || track.readyState === 'ended'
		if (!ended && !moved) {
			if (!track.muted) {
				this.options.microphoneAway?.(false)
				if (this.endReplacement()) this.followDefault?.()
				return
			}
			// The same microphone is not opened again and again: wait for it.
			return again(MICROPHONE_CHECK_MS)
		}
		let fellBack = false
		// While the old one still works, the new default is opened by its own name: asking for
		// the default again could hand back the capture that is already open.
		const refused = (error: unknown) => {
			if (error instanceof Error && error.name === 'NotAllowedError') wait.denied = true
			return undefined
		}
		let stream: MediaStream | undefined = await navigator.mediaDevices
			.getUserMedia(
				current?.deviceId && (current.chosen || !ended)
					? deviceConstraints(CAPTURE_CONSTRAINTS, current.deviceId)
					: CAPTURE_CONSTRAINTS,
			)
			.catch(refused)
		// A chosen one that opens and twice gives nothing counts as one that cannot be opened.
		const opening = stream?.getAudioTracks()[0]
		if (stream && current?.chosen && (opening?.readyState !== 'live' || opening.muted)) {
			wait.silent = (wait.silent ?? 0) + 1
			if (wait.silent > 1) {
				release(stream)
				stream = undefined
			}
		}
		if (!stream) {
			// A chosen microphone that is listed and cannot be opened does not end voice: the default
			// takes its place, also from another one that works, which the person chose away from.
			const system = current?.chosen ? await wantedMicrophone() : undefined
			const fallback =
				current?.chosen &&
				(ended ||
					track.muted ||
					// Where the default cannot be told apart it is opened too, once.
					(system ? before !== undefined && before !== system.key : before !== ''))
					? await navigator.mediaDevices
							.getUserMedia(
								system?.deviceId
									? deviceConstraints(CAPTURE_CONSTRAINTS, system.deviceId)
									: CAPTURE_CONSTRAINTS,
							)
							.catch(refused)
					: undefined
			if (!fallback) return again(MICROPHONE_RETRY_MS)
			stream = fallback
			fellBack = true
		}
		const next = stream.getAudioTracks()[0]
		if (this.closed || this.replacement !== wait || next?.readyState !== 'live' || next.muted) {
			release(stream)
			return again(MICROPHONE_RETRY_MS)
		}
		// The default can change again while this one opens, and that change is not waited for twice.
		const latest = current && (await this.wantedMicrophone())
		if (this.closed || this.replacement !== wait) return release(stream)
		if (current && latest && latest.key !== current.key) {
			release(stream)
			return again(0)
		}
		// It can have ended or gone quiet meanwhile, before anything watches it.
		if (next.readyState !== 'live' || next.muted) {
			release(stream)
			return again(MICROPHONE_RETRY_MS)
		}
		// The default in the chosen one's place is not filed as the chosen one: that one is tried
		// again, now and at the next change of devices.
		const opened = fellBack ? ((await wantedMicrophone())?.key ?? '') : current?.key
		if (this.closed || this.replacement !== wait) return release(stream)
		this.endReplacement()
		if (opened !== undefined) openedOn.set(stream, opened)
		await this.useMicrophone(stream, next, withScreen)
		// One that came while it was put in place.
		if (!this.closed) this.followDefault?.()
	}

	/** Puts another microphone in the old one's place: the sender, the watch and the turn meter. */
	private async useMicrophone(stream: MediaStream, track: MediaStreamTrack, withScreen: boolean) {
		const old = this.capture
		this.stopMicrophoneWatch?.()
		this.capture = stream
		if (this.picture) this.picture.mic = track
		if (old) release(old)
		this.options.retain?.captured(stream)
		this.watchMicrophone(track, withScreen)
		// Said before it is attached: nothing is heard while the bar still says voice is paused.
		this.options.microphoneAway?.(track.muted)
		this.holding = this.sendMicrophone()
		await this.holding
		if (this.closed || this.capture !== stream) return
		this.options.microphone?.(track)
	}

	/** While held, nothing of the microphone is sent. The session, the screen and the results of
	 * commands go on. `discard` also drops what the service has not used yet. */
	hold(held: boolean, discard = false): void {
		if (this.closed) return
		if (held !== this.held) {
			this.held = held
			// No transcript is waited for from audio that stops here.
			clearTimeout(this.responseTimer)
			this.responseTimer = undefined
			this.holding = this.sendMicrophone()
		}
		// The service of a screen session alone knows this message.
		if (discard && held && this.options.screen)
			void this.holding.then(() => {
				if (this.closed || !this.held || this.channel?.readyState !== 'open') return
				try {
					this.channel.send(JSON.stringify({ type: 'audio_clear' }))
				} catch {
					this.lost()
				}
			})
	}

	/** Attaches the microphone to its sender, or nothing while held. The track itself stays live
	 * and enabled, so the picture and results never depend on a pause. */
	private async sendMicrophone() {
		const sender = this.audioSender
		const track = this.capture?.getAudioTracks()[0]
		if (!sender || !track) return
		const request = ++this.holdRequests
		// Detaching takes a moment, and the bar already says voice is paused: silent from now.
		if (this.held && track.enabled) {
			track.enabled = false
			this.silenced = track
		}
		try {
			await sender.replaceTrack(this.held ? null : track)
		} catch {
			// What is sent is no longer known.
			if (!this.closed) this.broken()
			return
		}
		// Only the latest request: an earlier one must not undo the silence under a later pause.
		// Detached or attached as asked, the track is enabled again, so that the meter reads on.
		if (request === this.holdRequests && this.silenced === track) {
			track.enabled = true
			this.silenced = undefined
		}
	}

	/** The same display through another track, on the same connection. The picture is bound and
	 * watched again from what the sender reports of the new one. */
	async replaceScreen(screen: MediaStream): Promise<void> {
		const video = this.videoTransceiver
		const track = screen.getVideoTracks()[0]
		if (this.closed || !video || !track) return
		this.discardPicture()
		clearInterval(this.frameCheck)
		this.detail?.close()
		this.screen = screen
		track.onended = () => this.broken()
		track.onmute = () => {
			this.suspendPicture()
			this.detail?.interrupt()
		}
		await video.sender.replaceTrack(track)
		this.bindScreen(video, track)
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
			this.videoTransceiver = video
			this.sharpen = (track) =>
				new ScreenVideoDetail(
					video.sender,
					track,
					() => !this.closed && channel.readyState === 'open' && !this.screenUnavailable(pc),
					(scale) => {
						const source = this.liveSource
						if (!source) return
						const bitrate = liveBitrate(source.width, source.height, scale)
						// A negotiated cap holds for the sharper picture too.
						return Math.min(this.bitrateCeiling ?? bitrate, bitrate)
					},
					(step, expected) => this.picture?.record[step](Date.now(), expected),
				)
			this.detail = this.sharpen(videoTrack)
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
		if (!this.closed) this.options.microphone?.(track)
	}

	private async openMicrophone() {
		let stream = this.options.retain?.microphone
		// One whose device went away while there was no connection is opened again.
		if (stream?.getAudioTracks()[0]?.readyState === 'ended') stream = undefined
		if (!stream) {
			try {
				stream = await openMicrophoneNamed(this.options.microphoneName?.(), CAPTURE_CONSTRAINTS)
			} catch (error) {
				throw microphoneError(error)
			}
			// The system permission sheet can outlive a hidden or closed panel.
			if (this.closed) {
				release(stream)
				return
			}
			this.options.retain?.captured(stream)
			const opened = stream
			const recording = opened.getAudioTracks()[0]
			const captured = recording && settingsOf(recording)
			void this.wantedMicrophone().then((current) => {
				if (!current || openedOn.has(opened)) return
				// The default can change while the microphone opens: what was captured says which it is.
				const device =
					captured?.deviceId && captured.deviceId !== 'default' ? captured.deviceId : undefined
				const same = !captured
					? // A track that says nothing of itself leaves nothing to compare.
						true
					: device && current.deviceId
						? device === current.deviceId
						: captured.groupId && current.group
							? captured.groupId === current.group
							: false
				// Where neither can be told, the default is not taken to be what records: it is opened.
				openedOn.set(
					opened,
					same ? current.key : JSON.stringify([device ?? captured?.groupId ?? null]),
				)
				if (!same) this.followDefault?.()
			})
		}
		if (this.closed) return
		this.capture = stream
		const track = stream.getAudioTracks()[0]
		if (!track || track.readyState === 'ended') throw new Error(captureMessage('missing'))
		track.onended = () => this.broken()
		return track
	}

	private async attachMicrophone(audio: RTCRtpTransceiver, track: MediaStreamTrack) {
		this.audioSender = audio.sender
		try {
			await audio.sender.replaceTrack(this.held ? null : track)
		} catch {
			throw new Error(captureMessage('unavailable'))
		}
	}

	private requireScreenReady(videoTrack: MediaStreamTrack, track?: MediaStreamTrack) {
		const pc = this.connection
		if (!pc || this.channel?.readyState !== 'open' || this.screenUnavailable(pc))
			throw new Error('The voice connection was interrupted. Try again.')
		if (
			videoTrack.readyState !== 'live' ||
			videoTrack.muted ||
			(!videoTrack.enabled && !heldPictures.has(videoTrack))
		)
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
		/** Given where a picture that changed is bound again: false once a later change took over. */
		current?: () => boolean,
	) {
		const sender = transceiver.sender
		const live = !this.screenOnly && !!this.options.screenFlow
		let first: PictureBinding['sent'] | undefined
		let latest: PictureBinding['sent'] | undefined
		let sampledAt = 0
		let watching = false
		while (!this.closed) {
			let report: RTCStatsReport
			const checkedAt = performance.now()
			try {
				report = await sender.getStats()
			} catch {
				throw pictureUnavailable()
			}
			if (this.closed || current?.() === false) return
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
				if (live && sent && !watching) {
					watching = true
					this.screenHealth('pictureFlow')
					if (this.closed) return
					this.watchFrames(transceiver, sent)
				}
				const initial = sent && initialPicture(video, sent, (picture) => this.pictureScale(picture))
				if (sent && initial) {
					const binding = {
						video: transceiver,
						sender,
						track: video,
						mic,
						sent,
						checkedAt,
						record: new PictureRecord(this.attachedAt),
						...initial,
					}
					binding.record.note(Date.now(), sent.width, sent.height, sent.framesSent)
					if (this.samePictureSource(binding)) this.picture = binding
					return
				}
				// After a change of shape the reports can still be of the picture before it: one of the
				// new picture is waited for.
				if (!current) return
			}
			await new Promise<void>((resolve) => {
				const resume = () => {
					clearTimeout(timer)
					if (this.cancelPictureWait === resume) this.cancelPictureWait = undefined
					resolve()
				}
				const timer = setTimeout(resume, current ? PICTURE_CHECK_MS : PICTURE_STATS_INTERVAL_MS)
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
			const scale = encodings[0]?.scaleResolutionDownBy ?? 1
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
				[1, this.pictureScale(expected), detailScale(expected.width, expected.height)].some(
					(by) => Math.abs(scale - by) < 0.01,
				)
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
			this.broken()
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
		// A microphone that ended says nothing about the screen: another is being opened.
		if (
			this.connection?.signalingState !== 'stable' ||
			this.channel?.readyState !== 'open' ||
			this.capture?.getAudioTracks()[0] !== mic ||
			// One this session silenced for a moment, to pause it, says nothing about the screen.
			(!mic.enabled && this.silenced !== mic) ||
			(!track.enabled && !heldPictures.has(track)) ||
			track.readyState !== 'live' ||
			!this.samePictureSource(binding)
		) {
			this.discardPicture()
			return false
		}
		if (
			track.muted ||
			heldPictures.has(track) ||
			(mic.readyState !== 'ended' && mic.muted) ||
			!this.connectedScreen()
		) {
			this.suspendPicture()
			return false
		}
		return true
	}

	get activeScreenId() {
		return this.ready && !this.closed && !this.screenOnly ? this.screenSession : undefined
	}

	/** When the picture was last established again. The host drops what was planned before then. */
	get pictureSince() {
		return this.picture?.capturedAfter
	}

	/** A local measurement only. The host separately checks target and capture time.
	 * Never wait for stats in the ordered data-channel event handler. */
	pictureSize(event?: unknown, settledCapture?: number): PictureSize | undefined {
		const binding = this.picture
		if (!binding || !this.ready || this.closed || this.screenOnly || !this.screenSession) return
		if (!this.pictureSourceReady(binding) || binding.recovery) return
		const { sent, checkedAt, capturedAfter, record } = binding
		if (performance.now() - checkedAt > MAX_PICTURE_CHECK_AGE_MS) {
			this.suspendPicture()
			return
		}
		// A deferred boundary can only recheck the original ready frame.
		// It cannot freshen that frame with a newer command or stats sample.
		if (
			capturedAfter !== undefined &&
			(event === undefined && settledCapture !== undefined
				? sentScreenCapture(settledCapture, capturedAfter) === undefined
				: !freshPicturePacket(event, capturedAfter))
		)
			return
		// The size is the one of the picture the command was planned on, which a sharper
		// inspect picture or the normal one may have been.
		const captures =
			event === undefined && settledCapture !== undefined
				? [screenCaptureTime(settledCapture)]
				: packetCaptures(event)
		if (!captures.length)
			return record.settled ? { width: sent.width, height: sent.height } : undefined
		const sizes = captures.map((captured) => record.sizeOf(captured))
		const [size] = sizes
		if (!size || sizes.some((s) => s?.width !== size.width || s.height !== size.height)) return
		return size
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
				const scale = this.pictureScale(binding.expected)
				const reachingFull =
					recovery &&
					!recovery.primed &&
					sent &&
					!knownSize(previous, binding.expected, scale) &&
					knownSize(sent, binding.expected, scale) &&
					sent.framesSent > previous.framesSent
				// This session's own change between the live picture and the sharper one. The
				// record keeps which size each picture had.
				const rescaled =
					!!sent &&
					(sent.width !== previous.width || sent.height !== previous.height) &&
					knownSize(previous, binding.expected, scale) &&
					knownSize(sent, binding.expected, scale)
				if (!sent) {
					// One report without the video says nothing about the source. The same one can
					// show a new baseline and a later frame; a changed one fails the checks below.
					this.suspendPicture()
					return this.schedulePictureCheck(binding)
				}
				if (
					(!reachingFull &&
						!rescaled &&
						(sent.width !== previous.width || sent.height !== previous.height)) ||
					sent.source !== previous.source ||
					sent.ssrc !== previous.ssrc ||
					(sent.resizes !== previous.resizes &&
						!rescaled &&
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
				binding.record.note(Date.now(), sent.width, sent.height, sent.framesSent)
				if (!this.pictureSourceReady(binding)) return this.schedulePictureCheck(binding)
				if (timedOut) this.suspendPicture()
				else if (recovery && recovery === binding.recovery) {
					// Establish a baseline after recovery, then require a later sent frame.
					if (!recovery.primed && knownSize(sent, binding.expected, scale)) {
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
		this.attachedAt = Date.now()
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
				// The live picture has a long edge near 1024 at up to 60 a second,
				// with a bitrate to match. Never loosen a negotiated cap. The encoder lowers
				// the rate by itself when the Mac or the network cannot keep up.
				if (!this.screenOnly && this.options.screenFlow && parameters.encodings?.length === 1) {
					const encoding = parameters.encodings[0]
					encoding.maxFramerate = Math.min(encoding.maxFramerate ?? SCREEN_MAX_FPS, SCREEN_MAX_FPS)
					this.limitPicture(encoding, videoTrack)
				}
				await video.sender.setParameters(parameters)
			} catch {
				// The existing video sender is still usable.
			}
		}
	}

	/** How much the sender makes this picture smaller. Several screens in one picture are scaled
	 * as the large one of them alone would be, so that it is sent no less sharp. */
	private pictureScale(picture: PictureSize): number {
		const { width, height } = this.options.screenArea?.() ?? picture
		return liveScale(width, height)
	}

	/** The picture changed its size on purpose, as when another screen is sent large: it is bound
	 * and measured again, and scaled for what it holds now. */
	async rebindScreen(): Promise<void> {
		const video = this.videoTransceiver
		const track = this.screen?.getVideoTracks()[0]
		if (this.closed || !video || !track) return
		if (!this.ready) {
			this.reshapedEarly = true
			return
		}
		this.discardPicture(true)
		clearInterval(this.frameCheck)
		// A wait for the picture before this one is over.
		this.pictureBindings++
		this.detail?.close()
		if (video.sender.getParameters && video.sender.setParameters) {
			try {
				const parameters = video.sender.getParameters()
				const [encoding] = parameters.encodings
				if (this.options.screenFlow && parameters.encodings.length === 1 && encoding) {
					encoding.scaleResolutionDownBy = 1
					encoding.maxBitrate = this.bitrateCeiling
					this.limitPicture(encoding, track)
					await video.sender.setParameters(parameters)
				}
			} catch {
				// The sender goes on as it was, and the picture is measured as it is sent.
			}
		}
		// A picture captured before now was not of this size.
		this.attachedAt = Date.now()
		this.bindScreen(video, track)
	}

	/** Watches the sender again for the picture of `track`. Without reports of it the session goes
	 * on, and nothing is pointed at on this picture. */
	private bindScreen(video: RTCRtpTransceiver, track: MediaStreamTrack) {
		const mic = this.capture?.getAudioTracks()[0]
		if (this.closed || !mic) return
		this.detail = this.sharpen?.(track)
		this.detail?.start()
		const binding = ++this.pictureBindings
		const latest = () => binding === this.pictureBindings
		void this.waitForPicture(video, track, mic, latest).then(
			() => latest() && this.picture && this.schedulePictureCheck(this.picture),
			() => undefined,
		)
	}

	private limitPicture(encoding: RTCRtpEncodingParameters, track: MediaStreamTrack) {
		let width: number
		let height: number
		try {
			;({ width = 0, height = 0 } = track.getSettings())
		} catch {
			return
		}
		if (width < 1 || height < 1) return
		const scale = Math.max(
			encoding.scaleResolutionDownBy ?? 1,
			this.pictureScale({ width, height }),
		)
		if (scale > 1) encoding.scaleResolutionDownBy = scale
		this.liveSource = { width, height }
		const bitrate = liveBitrate(width, height, scale)
		this.bitrateCeiling = encoding.maxBitrate
		encoding.maxBitrate = Math.min(encoding.maxBitrate ?? bitrate, bitrate)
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
			this.requireScreenReady(video, this.replacement ? undefined : mic)
			this.channel.send(
				JSON.stringify({
					type: 'input.text.append',
					event_id: request.eventId,
					submission_id: request.eventId,
					source: 'typed',
					text: `${SCREEN_ASK_MARK}${request.text}`,
				}),
			)
			this.typed.set(request.eventId, request.text)
			this.remember(request.eventId, 'typedAsk', true)
			return true
		} catch {
			return false
		}
	}

	/** Words the person typed for the live work, sent once into the session that listens. Unlike a
	 * question it does not wait for a command under way: the words may be about it. */
	type(request: ScreenInput): boolean {
		if (
			!this.ready ||
			this.closed ||
			this.screenOnly ||
			!this.screenSession ||
			request.sessionId !== this.screenSession ||
			!request.eventId ||
			this.channel?.readyState !== 'open'
		)
			return false
		try {
			this.channel.send(
				JSON.stringify({
					type: 'input.text.append',
					event_id: request.eventId,
					// An approval goes under an id of its own, which says what it is.
					...(request.approval ? { submission_id: request.eventId } : {}),
					source: 'typed',
					text: request.text,
				}),
			)
			// An approval that does not arrive is not words of theirs to hand back.
			if (!request.approval) this.typed.set(request.eventId, request.text)
			// Pending until the service takes it, so that an error about it is read as for speech.
			this.remember(request.eventId, 'typedAsk', true)
			return true
		} catch {
			return false
		}
	}

	/** The typed words that may never have arrived, once: whoever ends this connection hands them
	 * back to the person, who alone sends them again. */
	unconfirmed(): string {
		const words = [...this.typed.values()].join('\n')
		this.typed.clear()
		return words
	}

	/** The service no longer wants an answer to the one command it names. Nothing else is touched:
	 * every other command is still answered. A cancellation the host cannot place as late ends the
	 * sharper inspect picture too. */
	private cancel(id: unknown, verified: undefined | Promise<boolean>) {
		if (typeof id === 'string') {
			if (this.clickReceipts?.has(id)) this.clickReceipts.set(id, 'retired')
			this.textReceipts?.delete(id)
			this.inspecting.delete(id)
			this.refusing.delete(id)
		}
		if (!verified) return this.detail?.interrupt()
		void verified.then(
			(late) => {
				if (!late && !this.closed) this.detail?.interrupt()
			},
			() => {
				if (!this.closed) this.broken()
			},
		)
	}

	/** Main alone validates the ordered stream and decides an outcome. Here we
	 * only remember which completed commands this exact peer could answer. A gap,
	 * an interruption or a mute never takes that away: each is answered once. */
	private observeClicks(updates: unknown) {
		const receipts = this.clickReceipts
		if (!receipts) return
		if (!Array.isArray(updates) || !updates.length || updates.length > MAX_UPDATES) {
			this.clickReceipts = undefined
			return
		}
		for (const update of updates) {
			if (!update || typeof update !== 'object') continue
			const { op, command_id: id, command } = update
			if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(id)) continue
			if (op === 'cancelled') {
				if (receipts.has(id)) receipts.set(id, 'retired')
				this.textReceipts?.delete(id)
				this.early.delete(id)
				this.inspecting.delete(id)
				this.refusing.delete(id)
				continue
			}
			// An answered command keeps only its id: nothing about it is answered or kept again.
			if (this.answered?.has(id)) continue
			// The type a command is first declared with is the one it is answered as, whatever
			// completes it: at its begin, or at its ready for one that comes whole.
			if (op === 'begin' && !this.admitted.has(id)) {
				const declared = update.command_type
				if (unsupportedScreenCommand(declared)) this.refusing.add(id)
				else if (typeof declared === 'string' && declared.startsWith('computer.'))
					this.admitted.add(id)
			}
			if (op !== 'ready' || typeof command?.type !== 'string' || this.refusing.has(id)) continue
			const texts = this.textReceipts
			if (command.type === 'computer.text') {
				// Only the most recent ones can still be answered; an older one is simply forgotten.
				if (texts && !texts.has(id)) {
					if (!receipts.has(id)) this.admitted.add(id)
					if (texts.size >= MAX_TEXT_RECEIPTS) texts.delete(texts.values().next().value as string)
					texts.add(id)
					this.answerEarly(id)
				}
				continue
			}
			// A repeated id changes nothing: the command keeps its one receipt, and one already answered
			// gets no second. Ids are kept for the whole session.
			if (receipts.has(id)) continue
			const known = command.type.startsWith('computer.') && !unsupportedScreenCommand(command.type)
			// A command about a task of the service's memory is answered with or without a picture.
			const task = TASK_SCREEN_COMMANDS.has(command.type)
			if (task) this.taskReceipts.add(id)
			// Where native commands run, a move is answered too.
			const native =
				NATIVE_SCREEN_COMMANDS.has(command.type) ||
				(command.type === 'computer.move' && this.nativeReceipts !== undefined)
			if (known) this.admitted.add(id)
			// One that comes before the session is ready is still answered, as skipped or interrupted.
			const eligible = known && (task || this.connectedScreen())
			receipts.set(id, eligible ? 'pending' : 'retired')
			if (eligible && native) this.nativeReceipts?.add(id)
			this.answerEarly(id)
		}
	}

	private answerEarly(id: string) {
		const result = this.early.get(id)
		if (!result) return
		this.early.delete(id)
		this.clickResult(result)
	}

	/** Every command gets a result. One the host never runs is answered at once, as
	 * failed with invalid_command, as for a command that cannot be read: the model can send the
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
			if (!update || typeof update !== 'object') continue
			const { op, command_id: id, command } = update
			if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_.:-]{0,127}$/iu.test(id) || answered.has(id))
				continue
			if (op !== 'ready') continue
			// An id is answered for the command it first named, never for a later one that reuses it.
			if (this.admitted.has(id)) {
				this.refusing.delete(id)
				continue
			}
			// One that began as unknown is answered so, whatever it ends with.
			if (!this.refusing.delete(id) && !unsupportedScreenCommand(command?.type)) continue
			if (!this.ready || this.closed || !this.channel) return
			if (
				!this.sendResults(
					{ command_id: id, status: 'failed', code: 'invalid_command' },
					'unsupported',
					undefined,
					'Namzu does not run this command.',
				)
			)
				return
		}
	}

	/**
	 * Sends one command's result, once: a command already answered is never answered again, whichever
	 * path asks. A command that failed is told why just before. The event is remembered by its id, and
	 * pending when the result did not succeed, until the service accepts it. False when the channel
	 * failed.
	 */
	private sendResults(
		result: { readonly command_id: string; readonly status: string; readonly code?: string },
		label: ScreenClickResult['status'] | 'unsupported' | 'inspect',
		held?: readonly string[],
		reason?: string,
	): boolean {
		const answered = this.answered
		const channel = this.channel
		if (!answered || !channel || answered.has(result.command_id)) return true
		if (result.status === 'failed') this.sendCommandError(result, reason)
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
		answered.add(result.command_id)
		this.clickReceipts?.delete(result.command_id)
		this.nativeReceipts?.delete(result.command_id)
		this.admitted.delete(result.command_id)
		this.refusing.delete(result.command_id)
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

	/** Tells the service why a command failed, in a `client.error`: a result has no words.
	 * Best effort: it is not waited for or remembered, so an error that names it is read as one of an
	 * input nobody waits for, and a failure to send it never holds back the result. */
	private sendCommandError(
		{ command_id: commandId, code }: { readonly command_id: string; readonly code?: string },
		reason: string | undefined,
	) {
		const fallback = code ? FAILURE_WORDS[code] : undefined
		if (!fallback) return
		try {
			this.channel?.send(
				JSON.stringify({
					type: 'client.error',
					event_id: crypto.randomUUID(),
					observed_at_ntp_ms: Date.now() + NTP_EPOCH_OFFSET_MS,
					code: 'command_failed',
					...(commandId.length <= MAX_ERROR_COMMAND_ID_LENGTH ? { command_id: commandId } : {}),
					message: Array.from(reason || fallback)
						.slice(0, MAX_ERROR_MESSAGE_CHARS)
						.join(''),
				}),
			)
			this.screenHealth('commandErrorSent')
		} catch {
			this.screenHealth('commandErrorFailed')
		}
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
			// A text command is answered once: done, certainly not
			// run, skipped for a stale context, or interrupted.
			if (status === 'skipped')
				// What the host says of why goes with it, and the keys still held.
				this.sendResult({ ...result, code: 'stale_context' }, true)
			else if (status === 'succeeded' || status === 'failed' || byPerson)
				this.sendResult(result, true)
			return
		}
		if (Array.isArray(result.held) && !receipts.has(commandId) && !this.answered?.has(commandId)) {
			if (this.early.size >= MAX_TEXT_RECEIPTS)
				this.early.delete(this.early.keys().next().value as string)
			this.early.set(commandId, result)
			return
		}
		// A click the host ran as a native command, after a move, answers with its code and the held keys too.
		const native = this.nativeReceipts?.has(commandId) === true || Array.isArray(result.held)
		if (receipts.get(commandId) !== 'pending') return
		receipts.set(commandId, 'retired')
		if (
			status !== 'succeeded' &&
			status !== 'failed' &&
			status !== 'skipped' &&
			(status !== 'interrupted' || !(native || byPerson))
		)
			return
		this.sendResult(native || byPerson ? result : { sessionId, commandId, status }, native)
	}

	/** The answer to an update of the service's own memory, which it may send before the session is
	 * ready. Best effort: an update that gets no answer is sent again, and answered the same way. */
	memoryReply(reply: ScreenMemoryReply): void {
		const channel = this.channel
		if (
			!reply ||
			// Before the session says it is ready, its id is not yet known here.
			(this.screenSession !== undefined && reply.sessionId !== this.screenSession) ||
			this.closed ||
			channel?.readyState !== 'open'
		)
			return
		try {
			channel.send(JSON.stringify(reply.answer))
		} catch {
			this.lost()
		}
	}

	/** Tells the live model that the person used the computer, in the service's shape. The host sends it once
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

	/** Sends one result in the service's shape. A result tells of something that already happened, so a
	 * gap or a muted track never holds it back: only a peer or channel that is gone does. The ordered
	 * channel holds it over a short disconnect. */
	private sendResult(result: ScreenClickResult, native: boolean) {
		// Before the session is ready, only that a command did not run can be told, and what became of
		// one about a task, which needs no picture.
		const unrun =
			result.status === 'skipped' ||
			result.status === 'interrupted' ||
			this.taskReceipts.has(result.commandId)
		if ((!this.ready && !unrun) || this.closed || this.screenOnly) return
		if (this.channel?.readyState !== 'open') return
		if (this.screen?.getTracks()[0]?.readyState === 'ended') return
		// Held keys always go with a native result, also when empty, so the model
		// sees them let go.
		this.sendResults(
			wireResult(result, native),
			result.status,
			native && Array.isArray(result.held) ? result.held : undefined,
			result.reason,
		)
	}

	/** Only the original peer can answer this inspect request, once: when the service reports having
	 * a sharper picture that left the sender, or with the reason it did not. */
	inspect(request: ScreenInspection): void {
		const { commandId } = request
		if (
			!this.screenSession ||
			request.sessionId !== this.screenSession ||
			!this.detail ||
			this.closed ||
			this.channel?.readyState !== 'open' ||
			this.inspecting.has(commandId) ||
			this.answered?.has(commandId)
		)
			return
		// Do not let a temporary inspect boost mask a lower-resolution source.
		if (this.picture && !this.samePictureSource(this.picture)) this.discardPicture()
		this.detail.inspect(null)
		this.inspecting.add(commandId)
		const code = this.detail.inspect(request.captureNtp, (outcome) =>
			this.answerInspect(commandId, outcome),
		)
		if (!code) return
		this.inspecting.delete(commandId)
		// No retries on another channel or on a later session.
		this.sendResults({ command_id: commandId, status: 'skipped', code }, 'inspect')
	}

	/** Every `tool.call` is answered: this client offers the service no tools, and a
	 * call left open would leave it waiting. */
	private refuseToolCall(callId: unknown) {
		const channel = this.channel
		if (!this.screenSession || channel?.readyState !== 'open') return
		if (typeof callId !== 'string' || !callId || callId.length > 256) return
		const eventId = crypto.randomUUID()
		try {
			channel.send(
				JSON.stringify({
					type: 'tool.result.submit',
					event_id: eventId,
					call_id: callId,
					status: 'failed',
					output: 'No tool is available in this app, so nothing ran.',
				}),
			)
		} catch {
			this.lost()
			return
		}
		this.remember(eventId, 'toolResult', false)
		this.screenHealth('toolCallRefused')
	}

	private answerInspect(commandId: string, outcome: DetailOutcome) {
		if (!this.inspecting.delete(commandId) || this.closed || this.channel?.readyState !== 'open')
			return
		if (outcome === 'timeout') this.screenHealth('inspectUnconfirmed')
		this.sendResults(
			outcome === 'sent'
				? { command_id: commandId, status: 'succeeded' }
				: outcome === 'stale'
					? { command_id: commandId, status: 'skipped', code: 'stale_context' }
					: {
							command_id: commandId,
							status: 'failed',
							code: outcome === 'timeout' ? 'inspection_timeout' : 'execution_failed',
						},
			'inspect',
		)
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
		if (this.closed || !this.ready || this.held || this.responseTimer !== undefined) return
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
				this.broken()
				return
			}
			const event: unknown = JSON.parse(text)
			if (
				event &&
				typeof event === 'object' &&
				'type' in event &&
				event.type === 'session.closed'
			) {
				// Only an expired or server-closed session may be followed by a new one.
				const reason = 'reason' in event ? event.reason : undefined
				if (reason !== 'expired' && reason !== 'server_closed') this.refused = true
			}
			if (this.screen) {
				if (
					!event ||
					typeof event !== 'object' ||
					Array.isArray(event) ||
					!('type' in event) ||
					typeof event.type !== 'string' ||
					!/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/.test(event.type)
				) {
					this.broken()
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
					this.typed.delete(event.client_event_id)
				}
				if (event.type === 'tool.call') {
					this.refuseToolCall('call_id' in event ? event.call_id : undefined)
					return
				}
				// The service says which picture it has: what a closer look waits for.
				if (event.type === 'computer.inspect.started' || event.type === 'telemetry.frame') {
					this.detail?.receipt(
						'input_video_capture_ntp_ms' in event ? event.input_video_capture_ntp_ms : undefined,
					)
					// One comes with every few pictures and says nothing to the host.
					if (event.type === 'telemetry.frame') return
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
				if (event.type === 'computer.input.nack' || event.type === 'computer.safety.started')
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
					this.cancel(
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
					// A refusal is the service's answer, not a lost connection.
					const refusal = (event as { error?: { code?: unknown } | null }).error
					if (refusal?.code === 'rate_limit_exceeded') {
						this.allowance = planAllowanceMessage(refusalReset(refusal))
						this.stop(new Error(this.allowance))
					} else if (refusal?.code === 'forbidden' || refusal?.code === 'input_too_large') {
						// Said as what it is, also where it arrives while the connection still opens: no
						// further attempt can change it.
						this.refused = true
						this.stop(new Error(BAR_VOICE_MESSAGES.planRefused))
					} else this.lost()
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
			this.broken()
		}
	}

	/** The connection itself failed: a new session may take over. */
	private lost(): void {
		if (!this.closed) this.dropped = !this.refused
		this.broken()
	}

	/** Something went wrong that a new session would not make good. */
	private broken(): void {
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
		this.stopDeviceWatch?.()
		this.stopDeviceWatch = undefined
		this.endReplacement()
		this.microphoneSender = undefined
		this.audioSender = undefined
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
		const done = this.options.retain ? handBack : release
		if (this.screen) {
			done(this.screen)
			this.screen = undefined
		}
		if (this.capture) {
			done(this.capture)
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
