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

	it('meet when one is written from the project folder and the other with an absolute path or a detour', () => {
		const root = '/work/site'
		const a = normalizeThreadPaths(['/work/site/src/a.ts'], root)
		const b = normalizeThreadPaths(['src/../src/a.ts'], root)
		expect(a).toEqual(['src/a.ts'])
		expect(b).toEqual(['src/a.ts'])
		expect(pathsOverlap(a, normalizeThreadPaths(['src'], root))).toBe(true)
		expect(normalizeThreadPaths(['/work/site'], root)).toEqual([''])
		expect(normalizeThreadPaths(['C:\\work\\site\\src\\a.ts'], 'C:\\work\\site')).toEqual([
			'src/a.ts',
		])
		// A path outside the folder stays as written and meets only itself.
		expect(normalizeThreadPaths(['/etc/hosts'], root)).toEqual(['/etc/hosts'])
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
