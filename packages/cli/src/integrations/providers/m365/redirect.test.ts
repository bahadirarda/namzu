import { describe, expect, it } from 'vitest'

import { isNativeclientAddress, parseNativeclientAddress } from './redirect.js'

const REDIRECT = 'https://login.microsoftonline.com/common/oauth2/nativeclient'

describe('the address the sign-in ends on', () => {
	it('recognises the registered redirect and nothing that merely looks like it', () => {
		expect(isNativeclientAddress(`${REDIRECT}?code=a`, REDIRECT)).toBe(true)
		expect(isNativeclientAddress(`${REDIRECT}/?code=a`, REDIRECT)).toBe(true)
		for (const other of [
			'https://login.microsoftonline.com/common/wrongplace?code=a',
			'https://login.microsoftonline.com.evil.example/common/oauth2/nativeclient?code=a',
			'http://login.microsoftonline.com/common/oauth2/nativeclient?code=a',
			'https://evil.example/https://login.microsoftonline.com/common/oauth2/nativeclient',
			'not an address',
		]) {
			expect(isNativeclientAddress(other, REDIRECT), other).toBe(false)
		}
	})

	it('reads each of the four forms', () => {
		expect(parseNativeclientAddress(`${REDIRECT}?code=abc&state=s1`, REDIRECT)).toEqual({
			kind: 'code',
			code: 'abc',
			state: 's1',
		})
		expect(parseNativeclientAddress('?code=abc&state=s1', REDIRECT)).toEqual({
			kind: 'code',
			code: 'abc',
			state: 's1',
		})
		expect(parseNativeclientAddress('abc#s1', REDIRECT)).toEqual({
			kind: 'code',
			code: 'abc',
			state: 's1',
		})
		expect(parseNativeclientAddress('  abc  ', REDIRECT)).toEqual({ kind: 'code', code: 'abc' })
	})

	it('reads an error redirect as an error, and refuses everything else', () => {
		expect(
			parseNativeclientAddress(`${REDIRECT}?error=access_denied&error_description=x`, REDIRECT),
		).toEqual({
			kind: 'error',
			error: 'access_denied',
			description: 'x',
		})
		for (const input of [
			'',
			'two words',
			`${REDIRECT}?state=only`,
			'https://example.com/?code=a',
			'x'.repeat(9000),
		]) {
			expect(parseNativeclientAddress(input, REDIRECT).kind, input.slice(0, 20)).toBe('invalid')
		}
	})
})
