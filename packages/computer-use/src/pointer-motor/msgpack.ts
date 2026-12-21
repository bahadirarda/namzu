/**
 * The msgpack subset the pointer server speaks, and nothing more.
 *
 * The server packs with Python's `msgpack.packb` defaults (`vla_protocol/messages.py`, `encode`):
 * nil, booleans, integers in their smallest form, floats as float64, strings, byte strings,
 * arrays and maps with string keys. Every other type byte (float32, extension types, the
 * reserved byte) is refused, and so is any declared length above a limit or past the end of
 * the data. Lengths are checked before anything is read or copied.
 *
 * A whole number and a float are different values here, as they are in Python: an integer
 * decodes to a `number`, a float64 to a `Float64`. A field the server reads with `read_int`
 * can therefore never be satisfied by a float, and a client float such as `0.0` is sent as a
 * float64, byte for byte what the Python client sends.
 */
import { TextDecoder, TextEncoder } from 'node:util'

/** A number that travels as a float64 even when it is whole. */
export class Float64 {
	constructor(readonly value: number) {}
}

export type MsgValue =
	| null
	| boolean
	/** An integer. Always a safe integer. */
	| number
	| Float64
	| string
	| Uint8Array
	| readonly MsgValue[]
	| MsgMap

/** A map with string keys, in the order they were written. */
export type MsgMap = ReadonlyMap<string, MsgValue>

export interface MsgLimits {
	/** The whole encoded value. */
	readonly maxBytes: number
	/** Nested arrays and maps. The top value is depth 0. */
	readonly maxDepth: number
	/** Items of one array, or entries of one map. */
	readonly maxEntries: number
	/** UTF-8 bytes of one string. */
	readonly maxStringBytes: number
	/** Bytes of one byte string. */
	readonly maxBinBytes: number
}

/** The server's own message cap (`dexter_server/config.py`, `MAX_MESSAGE_BYTES`). */
export const MAX_MESSAGE_BYTES = 16 * 1024 * 1024

export const DEFAULT_LIMITS: MsgLimits = {
	maxBytes: MAX_MESSAGE_BYTES,
	maxDepth: 8,
	maxEntries: 4096,
	maxStringBytes: 64 * 1024,
	maxBinBytes: MAX_MESSAGE_BYTES,
}

export class MsgpackError extends Error {
	override readonly name = 'MsgpackError'
}

const utf8 = new TextEncoder()
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

class Writer {
	private readonly chunks: Uint8Array[] = []
	private length = 0

	constructor(private readonly maxBytes: number) {}

	private grow(bytes: number): void {
		this.length += bytes
		if (this.length > this.maxBytes)
			throw new MsgpackError(`the message is longer than ${this.maxBytes} bytes`)
	}

	byte(value: number): void {
		this.grow(1)
		this.chunks.push(Uint8Array.of(value))
	}

	bytes(value: Uint8Array): void {
		this.grow(value.byteLength)
		this.chunks.push(value)
	}

	/** A type byte followed by a big-endian field of `size` bytes. */
	head(type: number, size: 1 | 2 | 4 | 8, write: (view: DataView) => void): void {
		const head = new Uint8Array(1 + size)
		head[0] = type
		write(new DataView(head.buffer, 1, size))
		this.bytes(head)
	}

	finish(): Uint8Array {
		const out = new Uint8Array(this.length)
		let at = 0
		for (const chunk of this.chunks) {
			out.set(chunk, at)
			at += chunk.byteLength
		}
		return out
	}
}

function writeInteger(out: Writer, value: number): void {
	if (!Number.isSafeInteger(value))
		throw new MsgpackError(`${value} is not a safe integer; send a float as Float64`)
	if (value >= 0) {
		if (value < 0x80) out.byte(value)
		else if (value <= 0xff) out.head(0xcc, 1, (v) => v.setUint8(0, value))
		else if (value <= 0xffff) out.head(0xcd, 2, (v) => v.setUint16(0, value))
		else if (value <= 0xffffffff) out.head(0xce, 4, (v) => v.setUint32(0, value))
		else out.head(0xcf, 8, (v) => v.setBigUint64(0, BigInt(value)))
		return
	}
	if (value >= -32) out.byte(value + 0x100)
	else if (value >= -0x80) out.head(0xd0, 1, (v) => v.setInt8(0, value))
	else if (value >= -0x8000) out.head(0xd1, 2, (v) => v.setInt16(0, value))
	else if (value >= -0x80000000) out.head(0xd2, 4, (v) => v.setInt32(0, value))
	else out.head(0xd3, 8, (v) => v.setBigInt64(0, BigInt(value)))
}

function writeLength(
	out: Writer,
	length: number,
	fix: { readonly base: number; readonly below: number } | undefined,
	types: readonly [number | undefined, number, number],
): void {
	const [one, two, four] = types
	if (fix && length < fix.below) out.byte(fix.base | length)
	else if (one !== undefined && length <= 0xff) out.head(one, 1, (v) => v.setUint8(0, length))
	else if (length <= 0xffff) out.head(two, 2, (v) => v.setUint16(0, length))
	else out.head(four, 4, (v) => v.setUint32(0, length))
}

function writeValue(out: Writer, value: MsgValue, limits: MsgLimits, depth: number): void {
	if (value === null) out.byte(0xc0)
	else if (value === false) out.byte(0xc2)
	else if (value === true) out.byte(0xc3)
	else if (typeof value === 'number') writeInteger(out, value)
	else if (value instanceof Float64) {
		if (!Number.isFinite(value.value)) throw new MsgpackError('a float must be finite')
		out.head(0xcb, 8, (v) => v.setFloat64(0, value.value))
	} else if (typeof value === 'string') {
		const bytes = utf8.encode(value)
		// TextEncoder replaces a lone surrogate silently. Never send other text than was given.
		if (strictUtf8.decode(bytes) !== value) throw new MsgpackError('a string is not valid Unicode')
		if (bytes.byteLength > limits.maxStringBytes)
			throw new MsgpackError(`a string is longer than ${limits.maxStringBytes} bytes`)
		writeLength(out, bytes.byteLength, { base: 0xa0, below: 32 }, [0xd9, 0xda, 0xdb])
		out.bytes(bytes)
	} else if (value instanceof Uint8Array) {
		if (value.byteLength > limits.maxBinBytes)
			throw new MsgpackError(`a byte string is longer than ${limits.maxBinBytes} bytes`)
		writeLength(out, value.byteLength, undefined, [0xc4, 0xc5, 0xc6])
		out.bytes(value)
	} else writeContainer(out, value, limits, depth)
}

function writeContainer(out: Writer, value: MsgValue, limits: MsgLimits, depth: number): void {
	if (depth + 1 > limits.maxDepth) throw new MsgpackError(`nesting deeper than ${limits.maxDepth}`)
	if (Array.isArray(value)) {
		const items = value as readonly MsgValue[]
		if (items.length > limits.maxEntries)
			throw new MsgpackError(`an array has more than ${limits.maxEntries} items`)
		writeLength(out, items.length, { base: 0x90, below: 16 }, [undefined, 0xdc, 0xdd])
		for (const item of items) writeValue(out, item, limits, depth + 1)
	} else if (value instanceof Map) {
		if (value.size > limits.maxEntries)
			throw new MsgpackError(`a map has more than ${limits.maxEntries} entries`)
		writeLength(out, value.size, { base: 0x80, below: 16 }, [undefined, 0xde, 0xdf])
		for (const [key, item] of value) {
			if (typeof key !== 'string') throw new MsgpackError('a map key must be a string')
			writeValue(out, key, limits, depth + 1)
			writeValue(out, item, limits, depth + 1)
		}
	} else throw new MsgpackError('a value outside the supported subset')
}

export function encode(value: MsgValue, limits: MsgLimits = DEFAULT_LIMITS): Uint8Array {
	const out = new Writer(limits.maxBytes)
	writeValue(out, value, limits, 0)
	return out.finish()
}

class Reader {
	private offset = 0
	private readonly view: DataView

	constructor(
		private readonly data: Uint8Array,
		private readonly limits: MsgLimits,
	) {
		this.view = new DataView(data.buffer, data.byteOffset, data.byteLength)
	}

	get done(): boolean {
		return this.offset === this.data.byteLength
	}

	private need(bytes: number): number {
		const at = this.offset
		if (bytes > this.data.byteLength - at)
			throw new MsgpackError('the data ends before the value does')
		this.offset += bytes
		return at
	}

	private u8(): number {
		return this.view.getUint8(this.need(1))
	}

	private u16(): number {
		return this.view.getUint16(this.need(2))
	}

	private u32(): number {
		return this.view.getUint32(this.need(4))
	}

	private safe(value: bigint): number {
		if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER))
			throw new MsgpackError('an integer outside the safe range')
		return Number(value)
	}

	private string(length: number): string {
		if (length > this.limits.maxStringBytes)
			throw new MsgpackError(`a string is longer than ${this.limits.maxStringBytes} bytes`)
		const at = this.need(length)
		try {
			return strictUtf8.decode(this.data.subarray(at, at + length))
		} catch {
			throw new MsgpackError('a string is not valid UTF-8')
		}
	}

	private bin(length: number): Uint8Array {
		if (length > this.limits.maxBinBytes)
			throw new MsgpackError(`a byte string is longer than ${this.limits.maxBinBytes} bytes`)
		const at = this.need(length)
		// A copy: what is returned never aliases the received buffer.
		return this.data.slice(at, at + length)
	}

	private count(entries: number, bytesPerEntry: number, depth: number): void {
		if (depth + 1 > this.limits.maxDepth)
			throw new MsgpackError(`nesting deeper than ${this.limits.maxDepth}`)
		if (entries > this.limits.maxEntries)
			throw new MsgpackError(`a container has more than ${this.limits.maxEntries} entries`)
		// Every entry takes at least one byte per value, so a count the data cannot hold is a lie.
		if (entries * bytesPerEntry > this.data.byteLength - this.offset)
			throw new MsgpackError('the data ends before the container does')
	}

	private array(length: number, depth: number): MsgValue[] {
		this.count(length, 1, depth)
		const items: MsgValue[] = []
		for (let i = 0; i < length; i++) items.push(this.value(depth + 1))
		return items
	}

	private map(length: number, depth: number): MsgMap {
		this.count(length, 2, depth)
		const map = new Map<string, MsgValue>()
		for (let i = 0; i < length; i++) {
			const key = this.value(depth + 1)
			if (typeof key !== 'string') throw new MsgpackError('a map key must be a string')
			if (map.has(key)) throw new MsgpackError('a map names a key twice')
			map.set(key, this.value(depth + 1))
		}
		return map
	}

	value(depth: number): MsgValue {
		const type = this.u8()
		if (type <= 0x7f) return type
		if (type >= 0xe0) return type - 0x100
		if (type <= 0x8f) return this.map(type & 0x0f, depth)
		if (type <= 0x9f) return this.array(type & 0x0f, depth)
		if (type <= 0xbf) return this.string(type & 0x1f)
		switch (type) {
			case 0xc0:
				return null
			case 0xc2:
				return false
			case 0xc3:
				return true
			case 0xc4:
				return this.bin(this.u8())
			case 0xc5:
				return this.bin(this.u16())
			case 0xc6:
				return this.bin(this.u32())
			case 0xcb:
				return new Float64(this.view.getFloat64(this.need(8)))
			case 0xcc:
				return this.u8()
			case 0xcd:
				return this.u16()
			case 0xce:
				return this.u32()
			case 0xcf:
				return this.safe(this.view.getBigUint64(this.need(8)))
			case 0xd0:
				return this.view.getInt8(this.need(1))
			case 0xd1:
				return this.view.getInt16(this.need(2))
			case 0xd2:
				return this.view.getInt32(this.need(4))
			case 0xd3:
				return this.safe(this.view.getBigInt64(this.need(8)))
			case 0xd9:
				return this.string(this.u8())
			case 0xda:
				return this.string(this.u16())
			case 0xdb:
				return this.string(this.u32())
			case 0xdc:
				return this.array(this.u16(), depth)
			case 0xdd:
				return this.array(this.u32(), depth)
			case 0xde:
				return this.map(this.u16(), depth)
			case 0xdf:
				return this.map(this.u32(), depth)
			default:
				throw new MsgpackError(`type byte 0x${type.toString(16)} is outside the supported subset`)
		}
	}
}

/** One whole value. Anything after it is refused. */
export function decode(data: Uint8Array, limits: MsgLimits = DEFAULT_LIMITS): MsgValue {
	if (data.byteLength > limits.maxBytes)
		throw new MsgpackError(`the message is longer than ${limits.maxBytes} bytes`)
	const reader = new Reader(data, limits)
	const value = reader.value(0)
	if (!reader.done) throw new MsgpackError('bytes follow the value')
	return value
}
