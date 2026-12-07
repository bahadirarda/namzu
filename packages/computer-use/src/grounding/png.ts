/**
 * Just enough PNG to draw numbered boxes on a window picture: reads the
 * common 8-bit forms (grey, grey+alpha, palette, RGB, RGBA; not interlaced),
 * and writes RGBA. Anything else is not decoded, and the caller keeps the
 * picture as it was.
 */

import { deflateSync, inflateSync } from 'node:zlib'

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Pixels, four bytes each (R, G, B, A), row after row. */
export interface Raster {
	readonly width: number
	readonly height: number
	readonly rgba: Uint8Array
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256)
	for (let n = 0; n < 256; n++) {
		let c = n
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
		table[n] = c >>> 0
	}
	return table
})()

function crc32(parts: readonly Buffer[]): number {
	let c = 0xffffffff
	for (const part of parts)
		for (let i = 0; i < part.length; i++)
			c = (CRC_TABLE[(c ^ (part[i] as number)) & 0xff] as number) ^ (c >>> 8)
	return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
	const head = Buffer.alloc(8)
	head.writeUInt32BE(data.length, 0)
	head.write(type, 4, 'latin1')
	const tail = Buffer.alloc(4)
	tail.writeUInt32BE(crc32([head.subarray(4), data]), 0)
	return Buffer.concat([head, data, tail])
}

/** The size the picture will have when the pixels must fit in memory comfortably. */
const MAX_PIXELS = 40_000_000

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

function paeth(a: number, b: number, c: number): number {
	const p = a + b - c
	const pa = Math.abs(p - a)
	const pb = Math.abs(p - b)
	const pc = Math.abs(p - c)
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** The pixels of a PNG, or undefined when it is a form this does not read. */
export function decodePng(data: Buffer): Raster | undefined {
	if (data.length < 33 || !data.subarray(0, 8).equals(SIGNATURE)) return undefined
	let width = 0
	let height = 0
	let colorType = -1
	let palette: Buffer | undefined
	let trns: Buffer | undefined
	const idat: Buffer[] = []
	let offset = 8
	while (offset + 12 <= data.length) {
		const length = data.readUInt32BE(offset)
		const type = data.toString('latin1', offset + 4, offset + 8)
		const body = data.subarray(offset + 8, offset + 8 + length)
		if (body.length !== length) return undefined
		if (type === 'IHDR') {
			if (length < 13) return undefined
			width = body.readUInt32BE(0)
			height = body.readUInt32BE(4)
			if (body[8] !== 8 || body[12] !== 0) return undefined
			colorType = body[9] as number
		} else if (type === 'PLTE') palette = Buffer.from(body)
		else if (type === 'tRNS') trns = Buffer.from(body)
		else if (type === 'IDAT') idat.push(body)
		else if (type === 'IEND') break
		offset += 12 + length
	}
	const channels = CHANNELS[colorType]
	if (!channels || width < 1 || height < 1 || width * height > MAX_PIXELS) return undefined
	if (colorType === 3 && !palette) return undefined
	let raw: Buffer
	try {
		raw = inflateSync(Buffer.concat(idat))
	} catch {
		return undefined
	}
	const stride = width * channels
	if (raw.length < (stride + 1) * height) return undefined
	const rows = Buffer.alloc(stride * height)
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)] as number
		const src = y * (stride + 1) + 1
		const dst = y * stride
		for (let i = 0; i < stride; i++) {
			const x = raw[src + i] as number
			const left = i >= channels ? (rows[dst + i - channels] as number) : 0
			const up = y > 0 ? (rows[dst - stride + i] as number) : 0
			const upLeft = y > 0 && i >= channels ? (rows[dst - stride + i - channels] as number) : 0
			let value: number
			switch (filter) {
				case 0:
					value = x
					break
				case 1:
					value = x + left
					break
				case 2:
					value = x + up
					break
				case 3:
					value = x + ((left + up) >> 1)
					break
				case 4:
					value = x + paeth(left, up, upLeft)
					break
				default:
					return undefined
			}
			rows[dst + i] = value & 0xff
		}
	}
	const rgba = new Uint8Array(width * height * 4)
	for (let p = 0; p < width * height; p++) {
		const s = p * channels
		const d = p * 4
		switch (colorType) {
			case 0:
				rgba[d] = rgba[d + 1] = rgba[d + 2] = rows[s] as number
				rgba[d + 3] = 255
				break
			case 4:
				rgba[d] = rgba[d + 1] = rgba[d + 2] = rows[s] as number
				rgba[d + 3] = rows[s + 1] as number
				break
			case 2:
				rgba[d] = rows[s] as number
				rgba[d + 1] = rows[s + 1] as number
				rgba[d + 2] = rows[s + 2] as number
				rgba[d + 3] = 255
				break
			case 3: {
				const index = rows[s] as number
				const pal = palette as Buffer
				rgba[d] = pal[index * 3] ?? 0
				rgba[d + 1] = pal[index * 3 + 1] ?? 0
				rgba[d + 2] = pal[index * 3 + 2] ?? 0
				rgba[d + 3] = trns?.[index] ?? 255
				break
			}
			default:
				rgba[d] = rows[s] as number
				rgba[d + 1] = rows[s + 1] as number
				rgba[d + 2] = rows[s + 2] as number
				rgba[d + 3] = rows[s + 3] as number
		}
	}
	return { width, height, rgba }
}

/** An RGBA PNG of the pixels. */
export function encodePng(raster: Raster): Buffer {
	const { width, height, rgba } = raster
	const stride = width * 4
	const raw = Buffer.alloc((stride + 1) * height)
	for (let y = 0; y < height; y++) {
		raw[y * (stride + 1)] = 0
		Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1)
	}
	const header = Buffer.alloc(13)
	header.writeUInt32BE(width, 0)
	header.writeUInt32BE(height, 4)
	header[8] = 8
	header[9] = 6
	return Buffer.concat([
		SIGNATURE,
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(raw, { level: 6 })),
		chunk('IEND', Buffer.alloc(0)),
	])
}
