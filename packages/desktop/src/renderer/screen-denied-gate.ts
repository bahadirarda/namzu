/**
 * Keeps applications on the Denied apps list out of a shared screen.
 *
 * With a list, each captured frame waits until the windows have been read again after it arrived.
 * While a listed application is on the shared display a black picture of the same size goes out in
 * its place. Without a list the captured track is used as it is and nothing stands in its way.
 */

import type { ScreenDenied } from '../shared/control-bar-voice.js'

/** After a listed window was last seen, the screen may still be drawing it away. */
const GONE_MS = 500
/** The least time between two reads of the windows, and how long a held frame waits for the next. */
const CHECK_SPACING_MS = 30
const RECHECK_MS = 100

type Check = () => Promise<ScreenDenied>

/** Captured tracks that send black for a moment on purpose: a gap in the picture, not a failure. */
export const heldPictures = new WeakSet<MediaStreamTrack>()

const forgets = new WeakMap<MediaStreamTrack, (through: number) => void>()

/**
 * No picture of `screen` with a timestamp up to `through` goes out any more, whether it waits, is
 * being asked about or was held back.
 */
export function forgetPictures(screen: MediaStreamTrack, through: number): void {
	forgets.get(screen)?.(through)
}

/** Keeps the captured picture from going out, or lets it again. The capture goes on. */
export function holdPicture(screen: MediaStream, held: boolean): void {
	const track = screen.getVideoTracks()[0]
	if (!track) return
	if (held) heldPictures.add(track)
	else heldPictures.delete(track)
	track.enabled = !held
}

/** Chromium's frames of a track, and a track made of frames. Neither is in the DOM types. */
declare const MediaStreamTrackProcessor: new (init: {
	track: MediaStreamTrack
}) => { readonly readable: ReadableStream<VideoFrame> }
declare const MediaStreamTrackGenerator: new (init: { kind: 'video' }) => MediaStreamTrack & {
	readonly writable: WritableStream<VideoFrame>
}

/**
 * Why nothing of the screen goes out now, or undefined while it does. `still`: what was off limits
 * is gone, and the next change of the screen is sent.
 */
export type ScreenHidden =
	| (Pick<ScreenDenied, 'app' | 'unknown'> & { readonly still?: true })
	| undefined

/** `screen` with what is off limits left out. Stopping the returned track stops the captured one. */
export function gateScreen(
	screen: MediaStream,
	check: Check,
	told: (hidden: ScreenHidden) => void,
): MediaStream {
	const source = screen.getVideoTracks()[0]
	if (!source) throw new Error('No screen track to keep applications out of.')
	const gated = new MediaStreamTrackGenerator({ kind: 'video' })
	const reader = new MediaStreamTrackProcessor({ track: source }).readable.getReader()
	const writer = gated.writable.getWriter()
	/** The newest frame not yet asked about, and when it arrived. */
	let held: VideoFrame | undefined
	let heldAt = 0
	/** The newest frame that was held back. It goes out if the list is emptied. */
	let kept: VideoFrame | undefined
	let busy = false
	let hiding = false
	let over = false
	let seenAt = Number.NEGATIVE_INFINITY
	let checkedAt = Number.NEGATIVE_INFINITY
	let sent = -1
	let later: ReturnType<typeof setTimeout> | undefined
	let cover: OffscreenCanvas | undefined
	let said = ''
	/** Pictures up to this timestamp are not to go out. */
	let forgotten = -1

	const say = (hidden: ScreenHidden) => {
		const next = hidden ? JSON.stringify(hidden) : ''
		if (next === said) return
		said = next
		told(hidden)
	}
	/** Each picture that goes out is newer than the one before it. */
	const write = (frame: VideoFrame) => {
		let out = frame
		if (frame.timestamp <= sent) {
			out = new VideoFrame(frame, { timestamp: sent + 1 })
			frame.close()
		}
		sent = out.timestamp
		void writer.write(out).catch(() => out.close())
	}
	const black = (width: number, height: number, timestamp: number) => {
		if (cover?.width !== width || cover.height !== height) {
			cover = new OffscreenCanvas(width, height)
			const paint = cover.getContext('2d')
			if (!paint) return
			paint.fillStyle = '#000'
			paint.fillRect(0, 0, width, height)
		}
		write(new VideoFrame(cover, { timestamp: Math.max(timestamp, sent + 1) }))
	}
	const keep = (frame?: VideoFrame) => {
		kept?.close()
		kept = frame
	}
	forgets.set(source, (through) => {
		forgotten = through
		if (held && held.timestamp <= through) {
			held.close()
			held = undefined
		}
		if (kept && kept.timestamp <= through) keep()
	})
	const again = (wait: number) => {
		clearTimeout(later)
		later = setTimeout(() => void pump(), wait)
	}
	const pump = async (): Promise<void> => {
		// Without a frame the windows are still read while the screen is hidden, so that the end of
		// it is noticed on a screen that stands still.
		if (busy || over || !(held || hiding)) return
		const early = checkedAt + CHECK_SPACING_MS - performance.now()
		if (early > 0) return again(early)
		busy = true
		clearTimeout(later)
		// Taken before the question: the answer is newer than the frame.
		let frame = held
		const arrived = heldAt
		held = undefined
		checkedAt = performance.now()
		let answer: ScreenDenied
		try {
			answer = await check()
		} catch {
			answer = { listed: true, unknown: true }
		}
		busy = false
		if (over) return frame?.close()
		if (frame && frame.timestamp <= forgotten) {
			frame.close()
			frame = undefined
		}
		const now = performance.now()
		if (answer.app !== undefined || answer.unknown === true) {
			seenAt = now
			hiding = true
			say(answer.unknown ? { unknown: true } : { app: answer.app })
			if (frame) {
				black(frame.displayWidth, frame.displayHeight, frame.timestamp)
				keep(frame)
			}
		} else if (!answer.listed) {
			// The list was emptied: nothing is left to keep out, so the screen as it stands goes out,
			// which may be a frame held back before, since a still screen sends no other.
			hiding = false
			seenAt = Number.NEGATIVE_INFINITY
			say(undefined)
			const last = frame ?? kept
			if (last === kept) kept = undefined
			keep()
			if (last) write(last)
		} else if (now - seenAt >= GONE_MS) {
			hiding = false
			// Only a frame from after the window was gone for good goes out: a capturer may drop the
			// last change of a screen, so an older frame proves nothing about the screen now.
			if (frame && arrived >= seenAt + GONE_MS) {
				say(undefined)
				keep()
				write(frame)
			} else {
				say({ still: true })
				if (frame) keep(frame)
			}
		} else if (frame) keep(frame)
		if (held) void pump()
		else if (hiding) again(RECHECK_MS)
	}

	const end = () => {
		if (over) return
		over = true
		clearTimeout(later)
		held?.close()
		held = undefined
		keep()
		void reader.cancel().catch(() => undefined)
		void writer.close().catch(() => undefined)
		say(undefined)
	}
	const stop = gated.stop.bind(gated)
	gated.stop = () => {
		end()
		source.stop()
		stop()
	}
	// The sender and the sizing read the captured display's size.
	gated.getSettings = () => source.getSettings()
	source.addEventListener('mute', () => gated.dispatchEvent(new Event('mute')))
	source.addEventListener('ended', () => {
		end()
		gated.dispatchEvent(new Event('ended'))
	})

	void (async () => {
		for (;;) {
			const { value, done } = await reader.read()
			if (done || over) {
				value?.close()
				return
			}
			if (value.timestamp <= forgotten) {
				value.close()
				continue
			}
			held?.close()
			held = value
			heldAt = performance.now()
			void pump()
		}
	})().catch(() => {
		end()
		gated.dispatchEvent(new Event('ended'))
	})

	return new MediaStream([gated])
}
