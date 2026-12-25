import { sentScreenCapture } from '../shared/screen-capture-time.js'

const DETAIL_EDGE = 2720
const DETAIL_MS = 3000
/** How often a boost is checked for its first sharp picture. */
const DETAIL_SENT_MS = 100
/** The normal live picture: a long edge of 1024 and at most 768 patches of
 * 32 by 32 pixels. */
const LIVE_EDGE = 1024
const LIVE_PIXELS = 768 * 32 * 32
/** How many sent pictures stay on record. */
const RECORDED_PICTURES = 1024
/** A frame taken this shortly before a size was last seen may already have the next one. */
const SIZE_CHANGE_MARGIN_MS = 100
/** This many frames sent after the sender took a change of scale, still at a size within the one
 * asked for, show that the encoder was already scaling below it. */
const SIZE_SETTLE_FRAMES = 10

/** Keep the live encoder and the granted display track on the same frame budget. The encoder lowers
 * its own rate when the Mac or the network cannot keep up. */
export const SCREEN_MAX_FPS = 60

/** How much the sender makes a captured picture smaller. It never makes one larger. */
export function liveScale(width: number, height: number): number {
	return Math.max(1, Math.max(width, height) / LIVE_EDGE, Math.sqrt((width * height) / LIVE_PIXELS))
}

/** How much the sender makes a sharper picture smaller: not at all up to its longest edge. */
export function detailScale(width: number, height: number): number {
	return Math.max(1, Math.max(width, height) / DETAIL_EDGE)
}

/** The cap at the live frame rate: four bits for each pixel sent, at least 500 kbit/s. */
export function liveBitrate(width: number, height: number, scale: number): number {
	return Math.max(500_000, Math.round((width / scale) * (height / scale) * 4))
}

/** The pictures really sent on one sender: the size each had, by when it was sent. */
export class PictureRecord {
	private readonly spans: { from: number; to: number; width: number; height: number }[] = []
	private readonly counts: { at: number; frames: number }[]
	/** A change of scale that no report shows yet, and the size it was asked to give. */
	private change?: {
		readonly at: number
		expected?: { width: number; height: number }
		applied?: true
		/** The frames sent by the first report after the sender took the change. */
		sent?: number
	}

	/** `since` is when the display was attached: nothing was sent before it. */
	constructor(private readonly since: number) {
		this.counts = [{ at: since, frames: 0 }]
	}

	/** The sender's scale is about to change: until a report shows it, what it sends has no known size. */
	changing(at: number, expected?: { width: number; height: number }) {
		const last = this.spans.at(-1)
		if (!last) return
		if (!this.change) last.to = at
		this.change = { at: this.change?.at ?? at, expected }
	}

	/** The sender has taken the change. Only its reports show what it now sends. */
	applied(_at: number) {
		if (this.change) this.change.applied = true
	}

	/** The sender refused the change: it goes on sending what it sent. */
	refused(_at: number) {
		this.change = undefined
	}

	/** Whether the size of what is sent now is known. */
	get settled() {
		return !this.change
	}

	/** One verified sender report, read at `at`. */
	note(at: number, width: number, height: number, frames: number) {
		const last = this.spans.at(-1)
		const same = !!last && last.width === width && last.height === height
		if (this.change) {
			const { expected, applied } = this.change
			// The old size is no proof, however long it lasts: it takes a new frame that has another
			// size or the one asked for, or many frames that stay within what was asked.
			let shown =
				frames > (this.counts.at(-1)?.frames ?? 0) &&
				(!same ||
					(!!expected &&
						Math.abs(width - expected.width) <= 2 &&
						Math.abs(height - expected.height) <= 2))
			if (!shown && applied && expected) {
				this.change.sent ??= frames
				shown =
					frames - this.change.sent >= SIZE_SETTLE_FRAMES &&
					width <= expected.width + 2 &&
					height <= expected.height + 2
			}
			if (shown) {
				this.change = undefined
				this.spans.push({ from: at, to: at, width, height })
			}
		} else if (same) last.to = at
		else this.spans.push({ from: last ? at : this.since, to: at, width, height })
		if (frames > (this.counts.at(-1)?.frames ?? 0)) this.counts.push({ at, frames })
		while ((this.counts[1]?.frames ?? Number.POSITIVE_INFINITY) <= frames - RECORDED_PICTURES)
			this.counts.shift()
		while (this.spans.length > 1 && (this.spans[0]?.to ?? at) < (this.counts[0]?.at ?? 0))
			this.spans.shift()
	}

	/** The size of the picture taken at `captured`, when it is one of the pictures on record. */
	sizeOf(captured: number | undefined): { width: number; height: number } | undefined {
		if (captured === undefined || captured < (this.counts[0]?.at ?? captured)) return
		for (let index = this.spans.length - 1; index >= 0; index--) {
			const span = this.spans[index]
			if (!span || captured < span.from) continue
			const latest = index === this.spans.length - 1
			if (
				(latest && !this.change) ||
				captured <= (latest ? (this.change?.at ?? span.to) : span.to) - SIZE_CHANGE_MARGIN_MS
			)
				return { width: span.width, height: span.height }
			return
		}
	}
}

/** How an inspect request ended: the service reported having a sharper picture (`sent`), it did not
 * in time, its picture no longer counts, or this sender cannot make one now. */
export type DetailOutcome = 'sent' | 'timeout' | 'stale' | 'unavailable'

/** The measured frame can be smaller than either the source or the requested encoding. */
export function sentVideoEdge(report: RTCStatsReport): number | undefined {
	for (const entry of report.values()) {
		const stats: RTCOutboundRtpStreamStats = entry
		if (
			stats.type === 'outbound-rtp' &&
			stats.kind === 'video' &&
			stats.active !== false &&
			(stats.framesSent ?? 0) > 0 &&
			(stats.frameWidth ?? 0) > 0 &&
			(stats.frameHeight ?? 0) > 0
		)
			return Math.max(stats.frameWidth ?? 0, stats.frameHeight ?? 0)
	}
}

/** The width of the latest picture that left the sender. */
function sentVideoWidth(report: RTCStatsReport): number | undefined {
	for (const entry of report.values()) {
		const stats: RTCOutboundRtpStreamStats = entry
		if (stats.type === 'outbound-rtp' && stats.kind === 'video') return stats.frameWidth
	}
}

/** Restrict changes to the one already authorized sender. No new track, pixels,
 * permission, microphone or action. A scale request is not a delivery receipt. */
export class ScreenVideoDetail {
	private enabled = false
	private started = false
	private closed = false
	private floor = Date.now() - 1
	private profile?: { normal: number; detail: number }
	private deadline?: ReturnType<typeof setTimeout>
	private changing = false
	/** The sender's bitrate cap before the boost that is out. */
	private capBefore?: number
	/** Pictures at the detail size are going out in the current boost. */
	private sharp = false
	/** The inspect request waiting for the service to report a sharper picture. */
	private waiting?: {
		done: (outcome: DetailOutcome) => void
		timer?: ReturnType<typeof setTimeout>
		/** A picture captured from this time on is encoded at the sharper size. */
		from?: number
		/** A picture at that size has left the sender. */
		sent?: true
		/** The service reported one captured from `from` on. */
		reported?: true
	}

	constructor(
		private readonly sender: RTCRtpSender,
		private readonly track: MediaStreamTrack,
		private readonly connected: () => boolean,
		/** The sender's bitrate cap at a scale, where this session set one. */
		private readonly bitrate?: (scale: number) => number | undefined,
		/** Told as the scale is about to change and whether the sender took it. */
		private readonly rescaled?: (
			step: 'changing' | 'applied' | 'refused',
			expected?: { width: number; height: number },
		) => void,
	) {}

	/** Bootstrap and track attachment can finish in either order. */
	start() {
		this.started = true
	}

	/** The host alone confirms the session id and capability (null), then
	 * forwards the capture time of each accepted detail request. The only
	 * synchronous results are known reasons to skip, never delivery receipts.
	 * Every other request ends in `done`, once: with `sent` only when `receipt`
	 * names a picture that was captured at the sharper size and one has gone out. */
	inspect(
		ntp: number | null,
		done?: (outcome: DetailOutcome) => void,
	): 'no_more_detail' | 'inspection_pending' | undefined {
		if (this.closed) return
		if (ntp === null) {
			this.enabled = true
			return
		}
		const unable = (outcome: DetailOutcome) => {
			done?.(outcome)
			return undefined
		}
		if (!this.enabled || !this.started || !this.available()) return unable('unavailable')
		const captured = sentScreenCapture(ntp, this.floor)
		if (captured === undefined) return unable('stale')
		this.floor = captured
		// A duplicate or overlapping request must never extend a boost.
		if (this.deadline !== undefined) {
			if (this.waiting || !done || !this.sharp) return 'inspection_pending'
			// The last one is answered and its sharper pictures still go out: this one waits for one of
			// them captured from now on.
			clearTimeout(this.deadline)
			this.deadline = setTimeout(() => this.restore(), DETAIL_MS)
			this.waiting = { done, from: Date.now(), sent: true }
			return
		}
		if (this.changing) return unable('unavailable')
		// Negotiating inspect does not guarantee a later request. Keep the original
		// quality for the first answer and read the current scale only on demand.
		const profile = this.readProfile()
		if (!profile) return unable('unavailable')
		if (profile.normal <= profile.detail) return 'no_more_detail'
		this.profile = profile
		this.waiting = done && { done }
		this.deadline = setTimeout(() => this.restore(), DETAIL_MS)
		void this.apply()
	}

	/** The service says it has the picture captured at `ntp`. */
	receipt(ntp: unknown) {
		const waiting = this.waiting
		if (this.closed || waiting?.from === undefined) return
		if (sentScreenCapture(ntp, waiting.from - 1) === undefined) return
		waiting.reported = true
		if (waiting.sent) this.finish('sent')
	}

	/** Watches the sender until a picture at the detail size has gone out. From then the service has
	 * the same time again to report it. */
	private watchSent(scale: number) {
		const waiting = this.waiting
		if (!waiting) return
		waiting.timer = setTimeout(async () => {
			try {
				const { width = 0 } = this.track.getSettings()
				const edge = sentVideoWidth(await this.sender.getStats())
				if (this.waiting !== waiting) return
				if (edge !== undefined && edge >= width / scale - 2) {
					waiting.sent = true
					this.sharp = true
					if (waiting.reported) return this.finish('sent')
					clearTimeout(this.deadline)
					this.deadline = setTimeout(() => this.restore(), DETAIL_MS)
					return
				}
			} catch {
				// A failed report says nothing either way; the deadline ends the wait.
			}
			if (this.waiting === waiting) this.watchSent(scale)
		}, DETAIL_SENT_MS)
	}

	private finish(outcome: DetailOutcome) {
		const waiting = this.waiting
		if (!waiting) return
		this.waiting = undefined
		clearTimeout(waiting.timer)
		waiting.done(outcome)
	}

	private available() {
		try {
			return (
				!this.closed &&
				this.connected() &&
				this.track.readyState === 'live' &&
				this.track.enabled &&
				!this.track.muted &&
				this.sender.track === this.track
			)
		} catch {
			return false
		}
	}

	/** The size the track would be sent at with this scale. */
	private rasterAt(scale: number) {
		try {
			const { width = 0, height = 0 } = this.track.getSettings()
			if (width > 0 && height > 0)
				return {
					width: Math.floor(width / scale),
					height: Math.floor(height / scale),
				}
		} catch {
			// Without the source's size only a report of another size shows the change.
		}
	}

	private readProfile() {
		try {
			const encodings = this.sender.getParameters().encodings
			if (encodings.length !== 1 || encodings[0].active === false) return
			const normal = encodings[0].scaleResolutionDownBy
			if (typeof normal !== 'number' || !Number.isFinite(normal) || normal < 1) return
			if (normal === 1) return { normal, detail: 1 }
			const { width = 0, height = 0 } = this.track.getSettings()
			if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
			return { normal, detail: detailScale(width, height) }
		} catch {
			// Missing source dimensions or encoding controls leave the track alone.
		}
	}

	private async apply() {
		if (this.closed || !this.profile || this.changing) return
		const boost = this.deadline !== undefined
		const scale = boost ? this.profile.detail : this.profile.normal
		this.changing = true
		let applied = false
		try {
			// RTC parameter transactions expire. Retry once with fresh parameters.
			for (let attempt = 0; attempt < 2; attempt++) {
				if (
					this.closed ||
					this.sender.track !== this.track ||
					(this.deadline !== undefined) !== boost ||
					(boost && !this.available())
				)
					return
				try {
					const parameters = this.sender.getParameters()
					const [encoding] = parameters.encodings
					if (
						parameters.encodings.length !== 1 ||
						!encoding ||
						encoding.active === false ||
						// A different negotiation now owns the sender's scale.
						(encoding.scaleResolutionDownBy ?? 1) !==
							(boost ? this.profile.normal : this.profile.detail)
					)
						return
					encoding.scaleResolutionDownBy = scale
					const before = encoding.maxBitrate
					// Back from a boost, the cap is exactly what it was before it.
					const bitrate = (boost ? undefined : this.capBefore) ?? this.bitrate?.(scale)
					if (bitrate !== undefined) encoding.maxBitrate = bitrate
					if (boost) this.capBefore = before
					this.rescaled?.('changing', this.rasterAt(scale))
					try {
						await this.sender.setParameters(parameters)
					} catch (error) {
						this.rescaled?.('refused')
						throw error
					}
					this.rescaled?.('applied')
					applied = true
					if (boost && this.waiting) {
						this.waiting.from = Date.now()
						this.watchSent(scale)
					}
					return
				} catch {
					// The existing stream remains usable if the codec refuses the request.
				}
			}
		} finally {
			this.changing = false
			if (boost && !applied) {
				// A rejected request is no longer pending. Nothing changed to restore.
				clearTimeout(this.deadline)
				this.deadline = undefined
				this.finish('unavailable')
			} else if (!this.closed && (this.deadline !== undefined) !== boost) {
				// A pending transaction can settle after cancellation or timeout.
				void this.apply()
			}
		}
	}

	/** `outcome` answers a request still waiting: its time ran out, or its picture no longer counts. */
	private restore(outcome: 'timeout' | 'stale' = 'timeout') {
		if (this.deadline === undefined) return
		this.sharp = false
		clearTimeout(this.deadline)
		this.deadline = undefined
		this.finish(outcome)
		void this.apply()
	}

	interrupt() {
		this.floor = Math.max(this.floor, Date.now())
		this.restore('stale')
	}

	close() {
		this.closed = true
		clearTimeout(this.deadline)
		// The session is over: nothing is answered.
		clearTimeout(this.waiting?.timer)
		this.waiting = undefined
	}
}
