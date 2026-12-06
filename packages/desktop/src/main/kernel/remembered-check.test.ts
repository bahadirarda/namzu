import { appendFile, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runCheck } from './check.js'
import { type KernelFs, nodeFs } from './fs.js'
import {
	FEED,
	type Harness,
	buildArchive,
	kernelFiles,
	makeFeed,
	makeHarness,
	manifestObject,
	signPair,
} from './kernel-test-support.js'
import type { ResolveInfo } from './manager.js'
import { pairPaths } from './state.js'
import { verifiedPath } from './verified.js'

const open: Harness[] = []
afterEach(async () => {
	await Promise.all(open.splice(0).map((h) => h.dispose()))
})

interface Run {
	infos: ResolveInfo[]
	failures: { version: string; reason: string }[]
}

async function installed(fs: KernelFs = nodeFs): Promise<{ h: Harness; run: Run }> {
	const run: Run = { infos: [], failures: [] }
	const h = await makeHarness({
		fs,
		manager: {
			onResolve: (info) => run.infos.push(info),
			onBackgroundFailure: (info) => run.failures.push(info),
			backgroundFallbackMs: 3_600_000,
		},
	})
	open.push(h)
	const feed = makeFeed()
	const built = buildArchive('51.3.0', kernelFiles('51.3.0', '62.14.0'))
	const pair = signPair(
		manifestObject({
			commandLine: '51.3.0',
			engine: '62.14.0',
			sequence: 1,
			bundles: { 'win32-x64': built.bundle },
		}),
		h.key,
	)
	feed.files.set('kernel-latest.json', pair.manifest)
	feed.files.set('kernel-latest.json.sig', pair.signature)
	feed.files.set(built.file, built.gz)
	await runCheck({
		manager: h.manager,
		feedBase: FEED,
		channel: 'latest',
		fetch: feed.fetch,
		now: h.clock.now,
		selfCheck: async () => undefined,
	})
	return { h, run }
}

const folderOf = (h: Harness) => join(h.kernelRoot, 'versions', '51.3.0')

describe('a full check that the next start remembers', () => {
	it('is hashed in full once, recorded beside the folder, and a restart hashes only the entry files first', async () => {
		const { h, run } = await installed()
		await h.manager.resolve()
		expect(run.infos.at(-1)?.mode).toBe('full')
		expect(await stat(verifiedPath(h.store.paths, '51.3.0'))).toBeTruthy()

		const next = await h.restart()
		const infos: ResolveInfo[] = []
		const again = new (next.manager.constructor as typeof import('./manager.js').KernelManager)({
			...next.manager.options,
			onResolve: (info) => infos.push(info),
			backgroundFallbackMs: 3_600_000,
		})
		const resolved = await again.resolve()
		expect(resolved.source).toBe('managed')
		expect(infos.at(-1)).toMatchObject({ mode: 'remembered', source: 'managed' })
		// Later choices in the same run only look at the entry files.
		await again.resolve()
		expect(infos.at(-1)?.mode).toBe('quick')
	})

	it('still runs the full pass after the first screen and ends well on an untouched folder', async () => {
		const { h } = await installed()
		await h.manager.resolve()
		const infos: ResolveInfo[] = []
		const failures: unknown[] = []
		const { KernelManager } = await import('./manager.js')
		const next = await h.restart()
		const again = new KernelManager({
			...next.manager.options,
			onResolve: (info) => infos.push(info),
			onBackgroundFailure: (info) => failures.push(info),
			backgroundFallbackMs: 3_600_000,
		})
		await again.resolve()
		await again.startBackgroundChecks()
		expect(infos.at(-1)).toMatchObject({ mode: 'background', ok: true })
		expect(failures).toEqual([])
	})

	it('gives the engine up and tells the person when the full pass finds a file changed in place', async () => {
		const { h } = await installed()
		const file = join(folderOf(h), 'dist', 'chunk-one.js')
		// A whole-second time survives the round trip through utimes exactly; a time with a fraction
		// of a millisecond does not on every file system, and the remembered record compares times exactly.
		const sameTime = 1_700_000_000
		await utimes(file, sameTime, sameTime)
		await h.manager.resolve()
		// Same size, same time: what the quick comparison cannot see.
		const original = await readFile(file)
		await writeFile(file, Buffer.alloc(original.length, 0x78))
		await utimes(file, sameTime, sameTime)

		const { KernelManager } = await import('./manager.js')
		const next = await h.restart()
		const infos: ResolveInfo[] = []
		const failures: { version: string; reason: string }[] = []
		const again = new KernelManager({
			...next.manager.options,
			onResolve: (info) => infos.push(info),
			onBackgroundFailure: (info) => failures.push(info),
			backgroundFallbackMs: 3_600_000,
		})
		expect((await again.resolve()).source).toBe('managed')
		await again.startBackgroundChecks()
		expect(failures).toEqual([
			{ version: '51.3.0', reason: expect.stringContaining('chunk-one.js') },
		])
		expect(infos.at(-1)).toMatchObject({ mode: 'background', ok: false })
		// The next choice no longer uses it.
		expect((await again.resolve()).source).toBe('bundled')
	})

	it('hashes in full when any size or time differs from the record', async () => {
		const { h } = await installed()
		await h.manager.resolve()
		await appendFile(join(folderOf(h), 'dist', 'chunk-one.js'), ' ')
		const { KernelManager } = await import('./manager.js')
		const next = await h.restart()
		const infos: ResolveInfo[] = []
		const again = new KernelManager({
			...next.manager.options,
			onResolve: (info) => infos.push(info),
		})
		// The changed file does not match its listed size: refused before the first host.
		expect((await again.resolve()).source).toBe('bundled')
		expect(infos.at(-1)?.mode).not.toBe('remembered')
	})

	it('hashes in full when a file was added or the record is damaged', async () => {
		const { h } = await installed()
		await h.manager.resolve()
		await writeFile(verifiedPath(h.store.paths, '51.3.0'), '{not json')
		const { KernelManager } = await import('./manager.js')
		const next = await h.restart()
		const infos: ResolveInfo[] = []
		const again = new KernelManager({
			...next.manager.options,
			onResolve: (info) => infos.push(info),
		})
		expect((await again.resolve()).source).toBe('managed')
		expect(infos.at(-1)?.mode).toBe('full')
	})

	it('keeps the record when cleaning up and removes it with its version', async () => {
		const { h } = await installed()
		await h.manager.resolve()
		await h.manager.cleanup()
		expect(await stat(verifiedPath(h.store.paths, '51.3.0'))).toBeTruthy()
		await h.store.removeVersion('51.3.0')
		await expect(stat(verifiedPath(h.store.paths, '51.3.0'))).rejects.toThrow()
		expect(pairPaths(h.store.paths, '51.3.0').manifest).toContain('51.3.0')
	})

	it('shares one pass over the files between connections that start together', async () => {
		let hashed = 0
		const counting: KernelFs = {
			...nodeFs,
			openRead: (path) => {
				if (path.endsWith(join('dist', 'chunk-one.js'))) hashed++
				return nodeFs.openRead(path)
			},
		}
		const { h } = await installed(counting)
		hashed = 0
		const [a, b, c, d] = await Promise.all([
			h.manager.resolve(),
			h.manager.resolve(),
			h.manager.resolve(),
			h.manager.resolve(),
		])
		expect([a, b, c, d].every((item) => item.source === 'managed')).toBe(true)
		expect(hashed).toBe(1)
	})
})
