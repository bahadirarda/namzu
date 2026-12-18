import { recentScreenCapture } from '../shared/screen-capture-time.js'

const DETAIL_EDGE = 2720
const DETAIL_MS = 3000

/** Keep the live encoder and the granted display track on the same frame budget. */
export const SCREEN_MAX_FPS = 5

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

	constructor(
		private readonly sender: RTCRtpSender,
		private readonly track: MediaStreamTrack,
		private readonly connected: () => boolean,
	) {}

	/** Bootstrap and track attachment can finish in either order. */
	start() {
		this.started = true
	}

	/** The host alone confirms the session id and capability (null), then
	 * forwards the capture time of each accepted detail request. The only
	 * synchronous results are known reasons to skip, never delivery receipts. */
	inspect(ntp: number | null): 'no_more_detail' | 'inspection_pending' | undefined {
		if (this.closed) return
		if (ntp === null) {
			this.enabled = true
			return
		}
		if (!this.enabled || !this.started || !this.available()) return
		const captured = recentScreenCapture(ntp, this.floor)
		if (captured === undefined) return
		this.floor = captured
		// A duplicate or overlapping request must never extend a boost.
		if (this.deadline !== undefined) return 'inspection_pending'
		if (this.changing) return
		// Negotiating inspect does not guarantee a later request. Keep the original
		// quality for the first answer and read the current scale only on demand.
		const profile = this.readProfile()
		if (!profile) return
		if (profile.normal <= profile.detail) return 'no_more_detail'
		this.profile = profile
		this.deadline = setTimeout(() => this.restore(), DETAIL_MS)
		void this.apply()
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

	private readProfile() {
		try {
			const encodings = this.sender.getParameters().encodings
			if (encodings.length !== 1 || encodings[0].active === false) return
			const normal = encodings[0].scaleResolutionDownBy
			if (typeof normal !== 'number' || !Number.isFinite(normal) || normal < 1) return
			if (normal === 1) return { normal, detail: 1 }
			const { width = 0, height = 0 } = this.track.getSettings()
			if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
			return { normal, detail: Math.max(1, Math.max(width, height) / DETAIL_EDGE) }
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
					await this.sender.setParameters(parameters)
					applied = true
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
			} else if (!this.closed && (this.deadline !== undefined) !== boost) {
				// A pending transaction can settle after cancellation or timeout.
				void this.apply()
			}
		}
	}

	private restore() {
		if (this.deadline === undefined) return
		clearTimeout(this.deadline)
		this.deadline = undefined
		void this.apply()
	}

	interrupt() {
		this.floor = Math.max(this.floor, Date.now())
		this.restore()
	}

	close() {
		this.closed = true
		clearTimeout(this.deadline)
	}
}
