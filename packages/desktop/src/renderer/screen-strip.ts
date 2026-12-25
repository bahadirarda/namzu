/**
 * The picture of a share with several screens: one screen large, at the size it would be sent alone,
 * and a small picture of every screen with its number, to the right of the large one, or below it
 * where the large one is taller than it is wide.
 *
 * The large screen is at the top left, so a place in it has the same coordinates as when it is sent
 * alone. A small picture goes out only from a frame that was taken while no application on the
 * Denied apps list was showing; the whole picture is held back as one screen's is.
 */

import type { ScreenDenied } from '../shared/control-bar-voice.js'
import { forgetPictures, gateScreen } from './screen-denied-gate.js'
import { liveScale } from './screen-video-detail.js'

/** A small picture and its margin, in pixels of the picture as it is sent. */
const CELL = 112
/** How long the first picture of a screen is waited for. */
const FRAME_MS = 2000

/** Chromium's frames of a track, and a track made of frames. Neither is in the DOM types. */
declare const MediaStreamTrackProcessor: new (init: {
	track: MediaStreamTrack
}) => { readonly readable: ReadableStream<VideoFrame> }
declare const MediaStreamTrackGenerator: new (init: { kind: 'video' }) => MediaStreamTrack & {
	readonly writable: WritableStream<VideoFrame>
}

export interface CapturedScreen {
	readonly number: number
	readonly stream: MediaStream
}

export interface Size {
	readonly width: number
	readonly height: number
}

export interface ScreenComposite {
	/** One video track, as a captured display's is. Stopping it stops every capture. */
	readonly stream: MediaStream
	/** The large screen, in pixels of the whole picture. */
	area(): Size
	/** What a sent picture of this size holds of the large screen. */
	measure(sent: Size): Size & { readonly whole: Size }
	/**
	 * Sends the screen of this number large. False where it cannot, or a later call took over.
	 * `only` stops the others at once, whether or not a picture of the screen follows.
	 */
	view(number: number, only?: boolean): Promise<boolean>
	/** The screens in the picture. */
	numbers(): number[]
}

export interface ComposeOptions {
	/** The screens, the one to show large first. */
	readonly screens: readonly CapturedScreen[]
	/** Reads which windows are off limits, where there is a list. */
	readonly denied?: () => Promise<ScreenDenied>
	/** How often a capture is asked for pictures: often for the large one, seldom for the others. */
	rate(number: number, screen: MediaStream, large: boolean): Promise<void> | undefined
	/** The whole picture or the large screen in it changed its size. */
	reshaped(): void
	/**
	 * A screen's capture ended by itself. Where it was the large one, the picture stands still until
	 * `view` names another: the host maps what is pointed at, so only it may change the screen.
	 */
	lost(): void
}

interface Source {
	readonly number: number
	readonly stream: MediaStream
	readonly track: MediaStreamTrack
	/** A copy of the capture that is read seldom, with what is off limits left out. */
	readonly small: MediaStreamTrack
	readonly readers: ReadableStreamDefaultReader<VideoFrame>[]
	thumb?: VideoFrame
}

const even = (value: number) => Math.max(2, value - (value % 2))

/** The strip's cell, in pixels of the captured picture. */
export function stripCell(large: Size, count: number): number {
	if (count < 2) return 0
	const sent = Math.round(CELL * liveScale(large.width, large.height))
	// The strip runs along the short edge: every cell fits on it.
	return even(Math.min(sent, Math.floor(Math.min(large.width, large.height) / count)))
}

/** Resolves once the first picture has been written, so that its size can be read. */
export async function composeScreens(options: ComposeOptions): Promise<ScreenComposite> {
	const generator = new MediaStreamTrackGenerator({ kind: 'video' })
	const writer = generator.writable.getWriter()
	const canvas = new OffscreenCanvas(2, 2)
	const strip = new OffscreenCanvas(2, 2)
	let sources: Source[] = []
	let active: Source
	/** The screen the latest change that succeeded showed, which a failed one goes back to. */
	let shown: Source
	/** Counts the changes of the large screen: only the latest one says how it ended. */
	let turn = 0
	let over = false
	let shape = { width: 2, height: 2, whole: { width: 2, height: 2 } }
	let cell = 0
	let sent = -1
	let stale = true
	/** The size changed and no picture of the new one has gone out yet. */
	let untold = false
	/** The screen that is large on the canvas. */
	let drawn: Source | undefined
	/** The composite has been handed out: from then on its size is news. */
	let ready = false
	/** Waits for the next large picture. */
	let waiting: ((shown: boolean) => void) | undefined

	const settle = (shown: boolean) => {
		const done = waiting
		waiting = undefined
		done?.(shown)
	}

	const close = (source: Source) => {
		for (const reader of source.readers) void reader.cancel().catch(() => undefined)
		source.small.stop()
		for (const track of source.stream.getTracks()) track.stop()
		source.thumb?.close()
		source.thumb = undefined
	}

	const end = () => {
		if (over) return
		over = true
		for (const source of sources) close(source)
		sources = []
		settle(false)
		void writer.close().catch(() => undefined)
	}

	const drawStrip = () => {
		stale = false
		const column = shape.height <= shape.width
		strip.width = column ? Math.max(2, cell) : shape.whole.width
		strip.height = column ? shape.whole.height : Math.max(2, cell)
		const paint = strip.getContext('2d')
		if (!paint || !cell) return
		paint.fillStyle = '#111'
		paint.fillRect(0, 0, strip.width, strip.height)
		const gap = Math.max(2, Math.floor(cell / 9))
		const box = cell - gap
		const text = Math.max(10, Math.round(box * 0.24))
		const ordered = [...sources].sort((a, b) => a.number - b.number)
		for (const [at, source] of ordered.entries()) {
			const x = (column ? 0 : at * cell) + gap / 2
			const y = (column ? at * cell : 0) + gap / 2
			paint.fillStyle = '#444'
			let [left, top, width, height] = [x, y, box, box]
			const thumb = source.thumb
			if (thumb) {
				const fit = box / Math.max(thumb.displayWidth, thumb.displayHeight)
				width = thumb.displayWidth * fit
				height = thumb.displayHeight * fit
				left = x + (box - width) / 2
				top = y + (box - height) / 2
				paint.drawImage(thumb, left, top, width, height)
			} else paint.fillRect(x, y, box, box)
			if (source === active) {
				paint.strokeStyle = '#e5484d'
				paint.lineWidth = Math.max(2, Math.round(gap / 3))
				paint.strokeRect(left, top, width, height)
			}
			paint.fillStyle = '#000'
			paint.fillRect(x, y, text * 1.2, text * 1.3)
			paint.fillStyle = '#fff'
			paint.font = `600 ${text}px sans-serif`
			paint.textBaseline = 'top'
			paint.fillText(String(source.number), x + text * 0.3, y + text * 0.15)
		}
	}

	const draw = (frame: VideoFrame) => {
		const large = { width: even(frame.displayWidth), height: even(frame.displayHeight) }
		const next = stripCell(large, sources.length)
		const column = large.height <= large.width
		const whole = {
			width: large.width + (column ? next : 0),
			height: large.height + (column ? 0 : next),
		}
		const reshaped =
			large.width !== shape.width ||
			large.height !== shape.height ||
			whole.width !== shape.whole.width ||
			whole.height !== shape.whole.height
		if (reshaped) {
			shape = { ...large, whole }
			cell = next
			canvas.width = whole.width
			canvas.height = whole.height
			stale = true
			untold = true
		}
		if (stale) drawStrip()
		const paint = canvas.getContext('2d')
		// A reader that has not taken the last picture yet is not given another.
		if (paint && (writer.desiredSize ?? 1) > 0) {
			paint.drawImage(frame, 0, 0, large.width, large.height)
			drawn = active
			if (cell) paint.drawImage(strip, column ? large.width : 0, column ? 0 : large.height)
			sent = Math.max(frame.timestamp, sent + 1)
			const out = new VideoFrame(canvas, { timestamp: sent })
			void writer.write(out).catch(() => out.close())
			settle(true)
			if (untold) {
				untold = false
				if (ready) options.reshaped()
			}
		}
		frame.close()
	}

	const read = (
		reader: ReadableStreamDefaultReader<VideoFrame>,
		take: (frame: VideoFrame) => void,
		failed: () => void,
	) => {
		void (async () => {
			for (;;) {
				const { value, done } = await reader.read()
				if (done || over) {
					value?.close()
					return
				}
				take(value)
			}
		})().catch(failed)
	}

	const next = () =>
		new Promise<boolean>((resolve) => {
			settle(false)
			const timer = setTimeout(() => settle(false), FRAME_MS)
			waiting = (shown) => {
				clearTimeout(timer)
				resolve(shown)
			}
		})

	const drop = (source: Source) => {
		if (over || !sources.includes(source)) return
		sources = sources.filter((one) => one !== source)
		close(source)
		stale = true
		if (!sources.length) {
			end()
			generator.dispatchEvent(new Event('ended'))
		}
	}

	/** A capture that ended without being asked to. */
	const lose = (source: Source) => {
		if (over || !sources.includes(source)) return
		drop(source)
		if (ready && !over) options.lost()
	}

	try {
		for (const { number, stream } of options.screens) {
			const track = stream.getVideoTracks()[0]
			if (!track) throw new Error('No screen track to put into the picture.')
			const copy = track.clone()
			options.rate(number, new MediaStream([copy]), false)
			const gated = options.denied
				? (gateScreen(new MediaStream([copy]), options.denied, () => {}).getVideoTracks()[0] ??
					copy)
				: copy
			const large = new MediaStreamTrackProcessor({ track }).readable.getReader()
			const small = new MediaStreamTrackProcessor({ track: gated }).readable.getReader()
			const source: Source = {
				number,
				stream,
				track,
				small: gated,
				readers: [large, small],
			}
			sources.push(source)
			read(
				large,
				(frame) => (source === active ? draw(frame) : frame.close()),
				() => lose(source),
			)
			read(
				small,
				(frame) => {
					source.thumb?.close()
					source.thumb = frame
					stale = true
				},
				() => lose(source),
			)
			track.addEventListener('ended', () => lose(source))
			track.addEventListener('mute', () => {
				if (source === active) generator.dispatchEvent(new Event('mute'))
			})
		}
		const first = sources[0]
		if (!first) throw new Error('No screen to put into the picture.')
		active = first
		shown = first
		// The captures take their sizes before the first picture is read.
		await Promise.all(
			sources.map((source) => options.rate(source.number, source.stream, source === active)),
		)
		if (!(await next())) throw new Error('The screens gave no picture.')
		ready = true
	} catch (error) {
		// The captures stay the caller's, to share one of them alone.
		over = true
		for (const source of sources) {
			for (const reader of source.readers) void reader.cancel().catch(() => undefined)
			source.small.stop()
			source.thumb?.close()
		}
		void writer.close().catch(() => undefined)
		generator.stop()
		throw error
	}

	const stop = generator.stop.bind(generator)
	generator.stop = () => {
		end()
		stop()
	}
	generator.getSettings = () => ({ ...shape.whole, displaySurface: 'monitor' })

	return {
		stream: new MediaStream([generator]),
		area: () => ({ width: shape.width, height: shape.height }),
		numbers: () => sources.map((source) => source.number),
		measure: (size) => ({
			width: Math.round((size.width * shape.width) / shape.whole.width),
			height: Math.round((size.height * shape.height) / shape.whole.height),
			whole: { width: size.width, height: size.height },
		}),
		view: async (number, only = false) => {
			const chosen = sources.find((one) => one.number === number)
			if (over || !chosen) return false
			const mine = ++turn
			const show = (source: Source) => {
				if (source === active) return
				if (sources.includes(active)) options.rate(active.number, active.stream, false)
				active = source
				options.rate(source.number, source.stream, true)
				stale = true
			}
			show(chosen)
			// The others stop before anything more is drawn, also where no new picture follows.
			if (only) {
				for (const source of sources.filter((one) => one !== chosen)) drop(source)
				// A picture composed before now shows the screens turned off: none still on its way
				// goes out.
				forgetPictures(generator, sent)
			}
			const picture = next()
			// A screen that stands still sends nothing new: where it was the large one already, it is
			// cut out of the picture composed last.
			if (only && drawn === chosen)
				draw(
					new VideoFrame(canvas, {
						timestamp: sent,
						visibleRect: { x: 0, y: 0, width: shape.width, height: shape.height },
					}),
				)
			const written = await picture
			// A later change has taken over: it says what is shown, and only it goes back.
			if (over || mine !== turn) return false
			if (!written) {
				if (!only && sources.includes(shown)) show(shown)
				return false
			}
			shown = chosen
			return true
		},
	}
}
