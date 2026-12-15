import { deflateSync } from 'node:zlib'
import { type RawImage, X11Connection, X11Error } from './xproto.js'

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
	for (const part of parts) {
		for (let i = 0; i < part.length; i++) {
			c = (CRC_TABLE[(c ^ (part[i] as number)) & 0xff] as number) ^ (c >>> 8)
		}
	}
	return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
	const head = Buffer.alloc(8)
	head.writeUInt32BE(data.length, 0)
	head.write(type, 4, 'latin1')
	const crc = Buffer.alloc(4)
	crc.writeUInt32BE(crc32([head.subarray(4), data]), 0)
	return Buffer.concat([head, data, crc])
}

/** An 8-bit RGB PNG from tightly packed rgb bytes. */
export function encodePng(width: number, height: number, rgb: Buffer): Buffer {
	const stride = width * 3
	const raw = Buffer.alloc((stride + 1) * height)
	for (let y = 0; y < height; y++) {
		rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
	}
	const ihdr = Buffer.alloc(13)
	ihdr.writeUInt32BE(width, 0)
	ihdr.writeUInt32BE(height, 4)
	ihdr[8] = 8
	ihdr[9] = 2 // truecolour
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(raw, { level: 1 })),
		chunk('IEND', Buffer.alloc(0)),
	])
}

function shiftOf(mask: number): { shift: number; max: number } {
	if (mask === 0) return { shift: 0, max: 1 }
	let shift = 0
	while (((mask >>> shift) & 1) === 0) shift++
	let bits = 0
	while (((mask >>> (shift + bits)) & 1) === 1) bits++
	return { shift, max: 2 ** bits - 1 }
}

/**
 * Convert a ZPixmap image (depth 24 or 32, 32 bits per pixel, either byte
 * order) to tightly packed rgb. The alpha or unused byte is ignored.
 */
export function pixelsToRgb(image: RawImage): Buffer {
	const { width, height, bitsPerPixel, data, littleEndian, visual } = image
	if (bitsPerPixel !== 32) {
		throw new X11Error(`screen capture needs 32 bits per pixel, the server uses ${bitsPerPixel}`)
	}
	if (data.length < width * height * 4) throw new X11Error('the X server sent a short image')
	const out = Buffer.alloc(width * height * 3)
	const r = shiftOf(visual.redMask)
	const g = shiftOf(visual.greenMask)
	const b = shiftOf(visual.blueMask)
	const plain = r.max === 255 && g.max === 255 && b.max === 255
	const count = width * height
	if (plain && littleEndian && r.shift === 16 && g.shift === 8 && b.shift === 0) {
		for (let i = 0, o = 0, p = 0; i < count; i++, p += 4, o += 3) {
			out[o] = data[p + 2] as number
			out[o + 1] = data[p + 1] as number
			out[o + 2] = data[p] as number
		}
		return out
	}
	for (let i = 0, o = 0, p = 0; i < count; i++, p += 4, o += 3) {
		const v = littleEndian ? data.readUInt32LE(p) : data.readUInt32BE(p)
		out[o] = plain ? (v >>> r.shift) & 255 : Math.round((((v >>> r.shift) & r.max) * 255) / r.max)
		out[o + 1] = plain
			? (v >>> g.shift) & 255
			: Math.round((((v >>> g.shift) & g.max) * 255) / g.max)
		out[o + 2] = plain
			? (v >>> b.shift) & 255
			: Math.round((((v >>> b.shift) & b.max) * 255) / b.max)
	}
	return out
}

export interface X11Screenshot {
	readonly data: Buffer
	readonly width: number
	readonly height: number
}

/** Capture the whole X screen as a PNG over the X protocol. Honours DISPLAY and XAUTHORITY. */
export async function captureX11Screen(
	env: NodeJS.ProcessEnv = process.env,
): Promise<X11Screenshot> {
	const conn = await X11Connection.open(env)
	try {
		const image = await conn.getImage()
		return {
			data: encodePng(image.width, image.height, pixelsToRgb(image)),
			width: image.width,
			height: image.height,
		}
	} finally {
		conn.close()
	}
}

/** Whether this process can reach an X server and read its screen. */
export async function canCaptureX11(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
	try {
		const conn = await X11Connection.open(env, 2000)
		const ok = conn.setup.bitsPerPixel.get(conn.setup.rootDepth) === 32
		conn.close()
		return ok
	} catch {
		return false
	}
}
