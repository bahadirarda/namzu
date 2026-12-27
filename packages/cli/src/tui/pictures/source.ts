/** A picture that can be drawn: where its bytes are and how large it is. */

import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import {
	type ImageFormat,
	headerDimensions,
	sniffImageFormat,
} from '../../integrations/clipboard/image-fit.js'

/** A larger file is left as its text row. */
const MAX_BYTES = 32 * 1024 * 1024
/** Enough of a file to find a JPEG's size behind its metadata. */
const HEAD_BYTES = 256 * 1024

export interface PictureSource {
	/** The same for the same bytes, different when they change. */
	readonly key: string
	readonly width: number
	readonly height: number
	readonly format: ImageFormat
	/** The bytes, read when the picture is first sent; undefined when they are gone. */
	read(): Buffer | undefined
}

let resizer: boolean | undefined

/** Whether the optional image library is installed: without it only a PNG can be sent. */
function canConvert(): boolean {
	if (resizer === undefined) {
		try {
			createRequire(import.meta.url).resolve('sharp')
			resizer = true
		} catch {
			resizer = false
		}
	}
	return resizer
}

export function sourceFrom(
	key: string,
	head: Buffer,
	read: () => Buffer | undefined,
): PictureSource | undefined {
	const format = sniffImageFormat(head)
	if (format === null || format === 'image/bmp') return undefined
	if (format !== 'image/png' && !canConvert()) return undefined
	const size = headerDimensions(head, format)
	return size ? { key, ...size, format, read } : undefined
}

/** Only a file named as a picture is opened: a document's row names a file too. */
const PICTURE_NAME = /\.(png|jpe?g|gif|webp)$/i

const files = new Map<string, { stamp: string; source: PictureSource | undefined }>()

/** The picture in a file, or undefined when it is missing, too large or no picture. */
export function pictureFile(path: string): PictureSource | undefined {
	if (!PICTURE_NAME.test(path)) return undefined
	try {
		const stat = statSync(path)
		if (!stat.isFile() || stat.size === 0 || stat.size > MAX_BYTES) return undefined
		const stamp = `${stat.mtimeMs}:${stat.size}`
		const held = files.get(path)
		if (held?.stamp === stamp) return held.source
		const head = Buffer.alloc(Math.min(HEAD_BYTES, stat.size))
		const handle = openSync(path, 'r')
		try {
			readSync(handle, head, 0, head.length, 0)
		} finally {
			closeSync(handle)
		}
		const source = sourceFrom(`${path}:${stamp}`, head, () => {
			try {
				return readFileSync(path)
			} catch {
				return undefined
			}
		})
		files.set(path, { stamp, source })
		return source
	} catch {
		return undefined
	}
}
