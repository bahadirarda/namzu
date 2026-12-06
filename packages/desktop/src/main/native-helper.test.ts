import { describe, expect, it } from 'vitest'
import { packedNativeHelper, withPackedNativeHelper } from './native-helper.js'

const there = () => true
const absent = () => false

describe('the packed native helper', () => {
	it('is found under resources/native on Windows when the file is there', () => {
		expect(packedNativeHelper('/r', 'win32', there)).toMatch(/native[\\/]namzu-native\.exe$/)
	})

	it('is none off Windows, without a resources folder, or when not packed', () => {
		expect(packedNativeHelper('/r', 'linux', there)).toBeUndefined()
		expect(packedNativeHelper('/r', 'darwin', there)).toBeUndefined()
		expect(packedNativeHelper(undefined, 'win32', there)).toBeUndefined()
		expect(packedNativeHelper('/r', 'win32', absent)).toBeUndefined()
	})
})

describe('the engine environment', () => {
	it('names the packed helper in NAMZU_NATIVE_HELPER', () => {
		const env = withPackedNativeHelper({ PATH: 'x' }, '/r', 'win32', there)
		expect(env.NAMZU_NATIVE_HELPER).toMatch(/namzu-native\.exe$/)
		expect(env.PATH).toBe('x')
	})

	it('leaves a path the person already set alone, under either name', () => {
		const own = { NAMZU_NATIVE_HELPER: 'C:\\mine.exe' }
		expect(withPackedNativeHelper(own, '/r', 'win32', there)).toBe(own)
		const old = { NAMZU_WIN_HELPER: 'C:\\old.exe' }
		expect(withPackedNativeHelper(old, '/r', 'win32', there)).toBe(old)
	})

	it('replaces a blank value', () => {
		expect(
			withPackedNativeHelper({ NAMZU_NATIVE_HELPER: ' ' }, '/r', 'win32', there)
				.NAMZU_NATIVE_HELPER,
		).toMatch(/namzu-native/)
	})

	it('changes nothing in development, off Windows, or with no packed file', () => {
		const env = { PATH: 'x' }
		expect(withPackedNativeHelper(env, undefined, 'win32', there)).toBe(env)
		expect(withPackedNativeHelper(env, '/r', 'linux', there)).toBe(env)
		expect(withPackedNativeHelper(env, '/r', 'win32', absent)).toBe(env)
	})
})
