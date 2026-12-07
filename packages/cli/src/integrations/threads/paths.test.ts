import { describe, expect, it } from 'vitest'
import { normalizeThreadPaths, pathsOverlap } from './paths.js'

describe('the files a thread says are its own', () => {
	it('are written one way whatever the spelling', () => {
		expect(normalizeThreadPaths(['./src/', 'src\\a.ts', ' docs '])).toEqual([
			'docs',
			'src',
			'src/a.ts',
		])
		expect(normalizeThreadPaths(['.', 'src'])).toEqual([''])
		expect(normalizeThreadPaths(undefined)).toEqual([])
	})

	it('meet when one is the other or inside it', () => {
		expect(pathsOverlap(['src'], ['src/a.ts'])).toBe(true)
		expect(pathsOverlap(['src/a.ts'], ['src/a.ts'])).toBe(true)
		expect(pathsOverlap(['src'], ['srcs'])).toBe(false)
		expect(pathsOverlap([''], ['docs'])).toBe(true)
	})

	it('never meet when a thread declared nothing: it changes nothing', () => {
		expect(pathsOverlap([], ['src'])).toBe(false)
		expect(pathsOverlap([], [])).toBe(false)
	})
})
