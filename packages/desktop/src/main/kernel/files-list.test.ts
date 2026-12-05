import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { FactsError, parseKernelFacts } from './facts.js'
import {
	FilesListError,
	findCollision,
	foldName,
	parseFilesList,
	refuseName,
} from './files-list.js'
import { filesJsonOf, kernelFactsText } from './kernel-test-support.js'

describe('names in a file list', () => {
	it('says which rule a drive letter broke, not only that it was refused', () => {
		expect(refuseName('C:evil')).toBe('a drive letter')
		expect(refuseName('C:/evil')).toBe('a drive letter')
		expect(refuseName('a:b')).toBe('a drive letter')
		expect(refuseName('dir/a:b')).toBe('a colon in a name')
	})

	it.each([
		'CON',
		'con.txt',
		'dir/NUL.log',
		'COM1',
		'com\u00b9',
		'LPT\u00b2.txt',
		'CONIN$',
		'conout$',
		'CLOCK$',
		'con .txt',
		'a/aux  .js',
	])('refuses the reserved device name %s', (name) => {
		expect(refuseName(name)).toBe('a reserved device name')
	})

	it.each(['a<b', 'a>b', 'a|b', 'a?b', 'a*b', 'a"b'])(
		'refuses %s, which a Windows file cannot hold',
		(name) => {
			expect(refuseName(name)).toMatch(/Windows file name/u)
		},
	)

	it('allows ordinary names, including ones that only contain a device name', () => {
		for (const name of ['dist/bin.js', 'console.js', 'dist/conf/x.json', 'com10.txt', 'a b/c d.js'])
			expect(refuseName(name), name).toBeUndefined()
	})

	it('folds case the way a case-insensitive disk does', () => {
		// Lower-casing alone keeps a final sigma apart from the other one; upper then lower does not.
		expect(foldName('a\u03c2')).toBe(foldName('a\u03c3'))
		expect(findCollision(['a\u03c2', 'a\u03c3'])).toMatch(/case folding/u)
		expect(findCollision(['a/B.js', 'a/b.js'])).toMatch(/one after case folding/u)
	})

	it('treats a name that folds to files.json as files.json, which sits beside the list', () => {
		expect(findCollision(['FILES.JSON'])).toMatch(/case folding/u)
		const bytes = filesJsonOf({ 'FILES.JSON': 'x' })
		expect(() => parseFilesList(bytes)).toThrow(FilesListError)
	})
})

describe('byte-order mark', () => {
	it('is refused in files.json, as the publisher refuses it', () => {
		const bom = Buffer.from([0xef, 0xbb, 0xbf])
		const bytes = filesJsonOf({ 'a.js': 'x' })
		expect(() => parseFilesList(bytes)).not.toThrow()
		expect(() => parseFilesList(Buffer.concat([bom, bytes]))).toThrow(FilesListError)
	})

	it('is refused in kernel.json too', () => {
		const text = Buffer.from(kernelFactsText({ commandLine: '51.3.0', engine: '62.14.0' }))
		expect(() => parseKernelFacts(text)).not.toThrow()
		expect(() => parseKernelFacts(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), text]))).toThrow(
			FactsError,
		)
	})
})

describe('hashing a folder', () => {
	it('reports the earliest bad file in list order while many are in flight', async () => {
		const { verifyQuickFiles, quickCheckFiles } = await import('./files-list.js')
		const body = Buffer.from('x')
		const sha256 = createHash('sha256').update(body).digest('hex')
		const names = ['dist/bin.js', 'package.json', 'kernel.json']
		const list = {
			files: names.map((path) => ({ path, size: 1, sha256 })),
		} as unknown as Parameters<typeof quickCheckFiles>[0]
		let inFlight = 0
		let peak = 0
		const fs = {
			stat: async () => ({ type: 'file', size: 1 }),
			openRead: async function* (path: string) {
				inFlight++
				peak = Math.max(peak, inFlight)
				await Promise.resolve()
				inFlight--
				// package.json and kernel.json are corrupt; the earlier of the two is named.
				yield path.endsWith('bin.js') ? body : Buffer.from('y')
			},
		} as unknown as Parameters<typeof verifyQuickFiles>[0]
		const problem = await verifyQuickFiles(fs, '/k', list)
		expect(problem).toMatch(/package\.json does not match its hash/)
		expect(peak).toBeGreaterThan(1)
	})

	it('walks a folder side by side and names a file nobody listed or a link, earliest in listing order', async () => {
		const { walkFolder } = await import('./files-list.js')
		let linked = true
		const tree: Record<string, string[]> = {
			'/k': ['a', 'files.json', 'z'],
			'/k/a': ['one.js', 'extra.js'],
			'/k/z': ['two.js'],
		}
		const fs = {
			readdir: async (path: string) => tree[path] ?? [],
			stat: async (path: string) => {
				const name = path.split(/[\\/]/).pop() as string
				if (name === 'a' || name === 'z') return { type: 'directory', size: 0 }
				if (name === 'two.js' && linked) return { type: 'other', size: 0 }
				return { type: 'file', size: 1, mtimeMs: 5 }
			},
		} as unknown as Parameters<typeof walkFolder>[0]
		const list = {
			files: ['a/one.js', 'z/two.js'].map((path) => ({ path, size: 1, sha256: '0'.repeat(64) })),
		} as unknown as Parameters<typeof walkFolder>[2]
		// A link is refused during the walk; a file nobody listed once the walk is done.
		expect(await walkFolder(fs, '/k', list)).toEqual({ problem: 'z/two.js is not a plain file' })
		linked = false
		expect(await walkFolder(fs, '/k', list)).toEqual({ problem: 'a/extra.js is not listed' })
		tree['/k/a'] = ['one.js']
		expect(await walkFolder(fs, '/k', list)).toMatchObject({ stats: expect.any(Map) })
	})
})
