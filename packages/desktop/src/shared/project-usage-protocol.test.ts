import { describe, expect, it } from 'vitest'
import {
	readFolderPath,
	readProjectId,
	readTokens,
	sharesOf,
	totalTokens,
} from './project-usage-protocol.js'

describe('shares', () => {
	it('adds up to 100 whatever the rounding', () => {
		expect(sharesOf([1, 1, 1])).toEqual([34, 33, 33])
		const shares = sharesOf([203_000, 600, 300])
		expect(shares.reduce((a, b) => a + b, 0)).toBe(100)
		expect(sharesOf([1, 0, 0])).toEqual([100, 0, 0])
	})
	it('is zero for every row when nothing was used', () => {
		expect(sharesOf([0, 0])).toEqual([0, 0])
		expect(sharesOf([])).toEqual([])
	})
})

describe('what crosses the bridge', () => {
	it('totals the four figures', () => {
		expect(totalTokens({ input: 6, output: 417, cacheWrite: 28_400, cacheRead: 175_100 })).toBe(
			203_923,
		)
	})
	it('reads a project id and refuses an empty or huge one', () => {
		expect(readProjectId('p1')).toBe('p1')
		for (const bad of ['', 'x'.repeat(201), 3, undefined, null])
			expect(() => readProjectId(bad)).toThrow()
	})
	it('reads only absolute folders without control characters', () => {
		expect(readFolderPath('/home/a/b')).toBe('/home/a/b')
		expect(readFolderPath('C:\\Users\\a')).toBe('C:\\Users\\a')
		for (const bad of ['relative/path', '', '/a\u0000b', '/a\nb', 4, '..'])
			expect(() => readFolderPath(bad)).toThrow()
	})
	it('reads stored tokens and drops damaged ones', () => {
		expect(readTokens({ input: 1, output: 2 })).toEqual({
			input: 1,
			output: 2,
			cacheWrite: 0,
			cacheRead: 0,
		})
		expect(readTokens({ input: -1, output: 2 })).toBeUndefined()
		expect(readTokens({ input: 1, output: Number.NaN })).toBeUndefined()
		expect(readTokens([])).toBeUndefined()
	})
})
