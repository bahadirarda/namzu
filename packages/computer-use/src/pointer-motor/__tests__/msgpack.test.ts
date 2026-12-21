import { describe, expect, it } from 'vitest'
import {
	DEFAULT_LIMITS,
	Float64,
	type MsgLimits,
	type MsgValue,
	MsgpackError,
	decode,
	encode,
} from '../msgpack.js'

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')
const unhex = (text: string) => new Uint8Array(Buffer.from(text.replaceAll(' ', ''), 'hex'))

describe('msgpack integers, in their smallest form as Python packs them', () => {
	const cases: [number, string][] = [
		[0, '00'],
		[127, '7f'],
		[128, 'cc80'],
		[255, 'ccff'],
		[256, 'cd0100'],
		[1512, 'cd05e8'],
		[65535, 'cdffff'],
		[65536, 'ce00010000'],
		[0xffffffff, 'ceffffffff'],
		[2 ** 32, 'cf0000000100000000'],
		[Number.MAX_SAFE_INTEGER, 'cf001fffffffffffff'],
		[-1, 'ff'],
		[-32, 'e0'],
		[-33, 'd0df'],
		[-128, 'd080'],
		[-129, 'd1ff7f'],
		[-32768, 'd18000'],
		[-32769, 'd2ffff7fff'],
		[-(2 ** 31), 'd280000000'],
		[-(2 ** 31) - 1, 'd3ffffffff7fffffff'],
	]
	it.each(cases)('%d is %s both ways', (value, bytes) => {
		expect(hex(encode(value))).toBe(bytes)
		expect(decode(unhex(bytes))).toBe(value)
	})

	it('reads the wider forms Python never writes for small numbers', () => {
		expect(decode(unhex('cd0001'))).toBe(1)
		expect(decode(unhex('d3ffffffffffffffff'))).toBe(-1)
	})

	it('refuses an integer outside the safe range, both ways', () => {
		expect(() => encode(2 ** 53)).toThrow(MsgpackError)
		expect(() => encode(1.5)).toThrow(/Float64/)
		expect(() => decode(unhex('cf0020000000000000'))).toThrow(/safe range/)
		expect(() => decode(unhex('d3ffdfffffffffffff'))).toThrow(/safe range/)
	})
})

describe('msgpack floats', () => {
	it('writes every float as float64, a whole one too, as Python does', () => {
		expect(hex(encode(new Float64(0.5)))).toBe('cb3fe0000000000000')
		expect(hex(encode(new Float64(0.05)))).toBe('cb3fa999999999999a')
		expect(hex(encode(new Float64(1)))).toBe('cb3ff0000000000000')
		expect(hex(encode(new Float64(0)))).toBe('cb0000000000000000')
		expect(hex(encode(new Float64(120.5)))).toBe('cb405e200000000000')
	})

	it('keeps a float apart from an integer when reading', () => {
		const value = decode(unhex('cb3ff0000000000000'))
		expect(value).toBeInstanceOf(Float64)
		expect((value as Float64).value).toBe(1)
	})

	it('refuses float32, which Python never writes, and a float that is not finite', () => {
		expect(() => decode(unhex('ca3f800000'))).toThrow(/0xca/)
		expect(() => encode(new Float64(Number.NaN))).toThrow(/finite/)
		expect(() => encode(new Float64(Number.POSITIVE_INFINITY))).toThrow(/finite/)
	})
})

describe('msgpack strings and byte strings', () => {
	it('uses fixstr up to 31 bytes, then str8, str16, str32', () => {
		expect(hex(encode(''))).toBe('a0')
		expect(hex(encode('type'))).toBe('a474797065')
		expect(hex(encode('a'.repeat(31))).slice(0, 2)).toBe('bf')
		expect(hex(encode('a'.repeat(32))).slice(0, 4)).toBe('d920')
		expect(hex(encode('a'.repeat(256))).slice(0, 6)).toBe('da0100')
		expect(hex(encode('a'.repeat(65_535))).slice(0, 6)).toBe('daffff')
		expect(
			hex(encode('a'.repeat(65_536), { ...DEFAULT_LIMITS, maxStringBytes: 70_000 })).slice(0, 10),
		).toBe('db00010000')
		expect(decode(encode('ünïcode ✓'))).toBe('ünïcode ✓')
	})

	it('uses bin8, bin16 for bytes', () => {
		expect(hex(encode(new Uint8Array([0xff, 0xd8])))).toBe('c402ffd8')
		expect(hex(encode(new Uint8Array(256))).slice(0, 6)).toBe('c50100')
		expect(hex(encode(new Uint8Array(65_535))).slice(0, 6)).toBe('c5ffff')
		expect(hex(encode(new Uint8Array(65_536))).slice(0, 10)).toBe('c600010000')
	})

	it('returns a copy of a byte string, never a view of the received data', () => {
		const data = unhex('c403010203')
		const bytes = decode(data) as Uint8Array
		data[2] = 9
		expect([...bytes]).toEqual([1, 2, 3])
	})

	it('refuses bad UTF-8 and a lone surrogate', () => {
		expect(() => decode(unhex('a2c328'))).toThrow(/UTF-8/)
		expect(() => encode('\ud800')).toThrow(/Unicode/)
	})
})

describe('msgpack arrays and maps', () => {
	it('uses fix forms below 16 entries, then 16-bit counts', () => {
		expect(hex(encode([]))).toBe('90')
		expect(hex(encode(Array.from({ length: 15 }, () => 0))).slice(0, 2)).toBe('9f')
		expect(hex(encode(Array.from({ length: 16 }, () => 0))).slice(0, 6)).toBe('dc0010')
		const sixteen = new Map<string, MsgValue>(Array.from({ length: 16 }, (_, i) => [`k${i}`, i]))
		expect(hex(encode(sixteen)).slice(0, 6)).toBe('de0010')
		expect(hex(encode(new Map()))).toBe('80')
	})

	it('keeps map order and reads maps into a Map, where __proto__ is a key like any other', () => {
		const value = decode(unhex('82 a9 5f5f70726f746f5f5f 01 a1 61 c0')) as Map<string, MsgValue>
		expect(value).toBeInstanceOf(Map)
		expect([...value.keys()]).toEqual(['__proto__', 'a'])
		expect(value.get('__proto__')).toBe(1)
	})

	it('refuses a key that is not a string, and a key named twice', () => {
		expect(() => decode(unhex('81 01 02'))).toThrow(/key must be a string/)
		expect(() => decode(unhex('82 a1 61 01 a1 61 02'))).toThrow('a map names a key twice')
	})

	it('round-trips nil, booleans and nesting', () => {
		const value = new Map<string, MsgValue>([
			['n', null],
			['t', true],
			['f', false],
			['list', [1, -1, new Float64(0.25), 'x', new Uint8Array([7])]],
		])
		expect(decode(encode(value))).toEqual(value)
	})
})

describe('msgpack refuses what is outside the subset or too large', () => {
	it.each([
		['the reserved byte', 'c1'],
		['ext 8', 'c70101aa'],
		['ext 16', 'c8000101aa'],
		['ext 32', 'c900000001 01 aa'],
		['fixext 1', 'd401aa'],
		['fixext 16', `d801${'00'.repeat(16)}`],
	])('%s', (_name, bytes) => {
		expect(() => decode(unhex(bytes))).toThrow(MsgpackError)
	})

	it('refuses data cut short, and bytes after the value', () => {
		expect(() => decode(unhex(''))).toThrow(/ends before/)
		expect(() => decode(unhex('cd01'))).toThrow(/ends before/)
		expect(() => decode(unhex('a3 6162'))).toThrow(/ends before/)
		expect(() => decode(unhex('00 00'))).toThrow(/follow/)
	})

	const small: MsgLimits = {
		maxBytes: 64,
		maxDepth: 2,
		maxEntries: 4,
		maxStringBytes: 8,
		maxBinBytes: 4,
	}

	it('checks a declared length against the limit before reading it', () => {
		// The lengths claim 4 GiB; the limit refuses them before the data runs out.
		expect(() => decode(unhex('dbffffffff'), small)).toThrow(/longer than 8 bytes/)
		expect(() => decode(unhex('c6ffffffff'), small)).toThrow(/longer than 4 bytes/)
		expect(() => decode(unhex('ddffffffff'), small)).toThrow(/more than 4 entries/)
		expect(() => decode(unhex('dfffffffff'), small)).toThrow(/more than 4 entries/)
	})

	it('refuses a count the remaining data cannot hold, within the limit', () => {
		expect(() => decode(unhex('dc0003 00'), { ...small, maxEntries: 100 })).toThrow(/ends before/)
	})

	it('refuses deep nesting and long messages', () => {
		expect(() => decode(unhex('919191 00'), small)).toThrow(/deeper/)
		expect(() => encode([[[0]]], small)).toThrow(/deeper/)
		expect(() => decode(new Uint8Array(65), small)).toThrow(/longer than 64/)
		expect(() => encode('a'.repeat(9), small)).toThrow(/longer than 8/)
		expect(() => encode(new Uint8Array(70), { ...small, maxBinBytes: 100 })).toThrow(
			/longer than 64/,
		)
	})

	it('defaults to the server cap of 16 MiB', () => {
		expect(DEFAULT_LIMITS.maxBytes).toBe(16 * 1024 * 1024)
	})
})
