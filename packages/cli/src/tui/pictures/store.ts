/**
 * The pictures one part of the screen has sent the terminal: an id for each
 * picture at each box size, the bytes sent once, and deleted when the part no
 * longer wants them.
 */

import { loadSharp } from '../../integrations/clipboard/image-fit.js'
import type { CellBox } from './fit.js'
import { CELL_HEIGHT, CELL_WIDTH } from './fit.js'
import { deleteSequence, transmitSequence } from './kitty.js'
import type { PictureSource } from './source.js'

/** How many pictures stay with the terminal while they are off screen. */
const KEPT = 24

export interface DrawnPicture extends CellBox {
	readonly source: PictureSource
}

/** The bytes to send for a picture shown in `box`: a PNG no larger than the box needs. */
export type PreparePicture = (source: PictureSource, box: CellBox) => Promise<Buffer | undefined>

export const preparePicture: PreparePicture = async (source, box) => {
	const bytes = source.read()
	if (!bytes) return undefined
	const sharp = await loadSharp()
	if (sharp) {
		try {
			// Twice the nominal cell, so a dense screen still has detail to show.
			return await sharp(bytes)
				.rotate()
				.resize(box.cols * CELL_WIDTH * 2, box.rows * CELL_HEIGHT * 2, {
					fit: 'inside',
					withoutEnlargement: true,
				})
				.png()
				.toBuffer()
		} catch {
			// Fall through: a PNG can still be sent as it is.
		}
	}
	return source.format === 'image/png' ? bytes : undefined
}

// A random start, so two programs in one window are unlikely to name the same picture.
let lastId = 0x100000 + Math.floor(Math.random() * 0xd00000)

interface Held {
	readonly id: number
	sequence?: string
	sending?: Promise<void>
	/** The terminal dropped it while it was off screen: sent again when it comes back. */
	lost?: true
	/** Nothing could be made of its bytes: not read again. */
	failed?: true
}

export function pictureKey(picture: DrawnPicture): string {
	return `${picture.source.key}@${picture.cols}x${picture.rows}`
}

const live = new Set<PictureStore>()

let real: ((sequence: string) => void) | undefined

/**
 * Where the protocol goes when what the screen is drawn to is not the terminal: while the agents
 * screen shows this conversation, its text is drawn into a mirror, and the pictures that text names
 * have to be with the terminal itself. The codes move no cursor and print nothing.
 */
export function setPictureOutput(write: ((sequence: string) => void) | undefined): void {
	real = write
}

/**
 * Send every picture again. A terminal drops them when its screen is left and
 * entered again (ctrl+z and back, another screen put over this one).
 */
export function resendPictures(): void {
	for (const store of live) store.resend()
}

export class PictureStore {
	private readonly held = new Map<string, Held>()
	/** The pictures on screen at the last `show`. */
	private shown: ReadonlySet<string> = new Set()

	constructor(
		private readonly own: (sequence: string) => void,
		private readonly prepare: PreparePicture = preparePicture,
	) {}

	private write(sequence: string): void {
		const out = real ?? this.own
		out(sequence)
	}

	/** The id whose colour the picture's placeholders are printed in. */
	idOf(picture: DrawnPicture): number {
		return this.entry(pictureKey(picture)).id
	}

	/** Send the pictures on screen that the terminal does not have yet. */
	show(pictures: readonly DrawnPicture[]): void {
		live.add(this)
		const wanted = new Set<string>()
		for (const picture of pictures) {
			const key = pictureKey(picture)
			wanted.add(key)
			const entry = this.entry(key)
			// The newest used goes to the end, so the oldest is the first to be let go.
			this.held.delete(key)
			this.held.set(key, entry)
			if (entry.lost && entry.sequence !== undefined) {
				entry.lost = undefined
				this.write(entry.sequence)
			}
			if (entry.sequence !== undefined || entry.sending || entry.failed) continue
			entry.sending = this.prepare(picture.source, picture).then(
				(png) => {
					entry.sending = undefined
					if (!png) entry.failed = true
					if (!png || this.held.get(key) !== entry) return
					entry.sequence = transmitSequence(entry.id, png, picture.cols, picture.rows)
					this.write(entry.sequence)
				},
				() => {
					entry.sending = undefined
					entry.failed = true
				},
			)
		}
		for (const key of this.held.keys()) {
			if (this.held.size <= KEPT) break
			if (!wanted.has(key)) this.drop(key)
		}
		this.shown = wanted
	}

	/** Delete every picture not in `pictures`, and send those that are. */
	showOnly(pictures: readonly DrawnPicture[]): void {
		const wanted = new Set(pictures.map(pictureKey))
		for (const key of [...this.held.keys()]) if (!wanted.has(key)) this.drop(key)
		this.show(pictures)
	}

	/** The screen's pictures again; the others wait, so a long conversation is not sent at once. */
	resend(): void {
		for (const [key, entry] of this.held) {
			if (!entry.sequence) continue
			if (this.shown.has(key)) this.write(entry.sequence)
			else entry.lost = true
		}
	}

	/** Delete everything this store sent: its part of the screen is gone. */
	release(): void {
		for (const key of [...this.held.keys()]) this.drop(key)
		live.delete(this)
	}

	/** Resolves once nothing is being prepared. */
	async settled(): Promise<void> {
		await Promise.all([...this.held.values()].map((entry) => entry.sending))
	}

	private entry(key: string): Held {
		let entry = this.held.get(key)
		if (!entry) {
			lastId = lastId >= 0xfffffe ? 0x100000 : lastId + 1
			entry = { id: lastId }
			this.held.set(key, entry)
		}
		return entry
	}

	private drop(key: string): void {
		const entry = this.held.get(key)
		if (!entry) return
		this.held.delete(key)
		if (entry.sequence) this.write(deleteSequence(entry.id))
	}
}
