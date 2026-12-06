import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AdapterUnavailableError } from '../adapters/types.js'
import { Win32PowerShellAdapter } from '../adapters/win32-powershell.js'
import { Win32Adapter } from '../adapters/win32.js'
import {
	NATIVE_HELPER_RELEASE,
	type NativeHelperRelease,
	nativeHelperAsset,
	resolveManagedNativeHelper,
} from '../native/provision.js'

const BYTES = Buffer.from('MZ fake helper build')
const SIGNER = 'CN=Namzu Test Publisher'
const release: NativeHelperRelease = {
	version: '1.2.3',
	tag: 'namzu-native-v1.2.3',
	baseUrl: 'https://example.invalid/releases',
	windows: {
		x64: {
			file: 'namzu-native-x86_64-pc-windows-msvc.exe',
			size: BYTES.length,
			sha256: createHash('sha256').update(BYTES).digest('hex'),
			signer: SIGNER,
		},
	},
}
const valid = async () => ({ status: 'Valid', subject: SIGNER })
const okFetch = (body: Buffer = BYTES) =>
	vi.fn(async () => new Response(new Uint8Array(body), { status: 200 })) as unknown as typeof fetch

let dir: string
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'namzu-helper-pin-'))
})
afterEach(async () => {
	await rm(dir, { recursive: true, force: true })
	vi.restoreAllMocks()
})

describe('the managed native helper', () => {
	it('has no published build yet, so nothing is downloaded', async () => {
		expect(nativeHelperAsset('x64')).toBeUndefined()
		expect(NATIVE_HELPER_RELEASE.windows).toEqual({})
		const fetcher = okFetch()
		const found = await resolveManagedNativeHelper({ arch: 'x64', cacheDir: dir, fetch: fetcher })
		expect(found.kind).toBe('none')
		expect(fetcher).not.toHaveBeenCalled()
	})

	it('refuses a response announcing more bytes than the pin, without reading it', async () => {
		const big = vi.fn(
			async () =>
				new Response(new Uint8Array(BYTES), {
					status: 200,
					headers: { 'content-length': String(BYTES.length + 1) },
				}),
		) as unknown as typeof fetch
		const found = await resolveManagedNativeHelper({
			arch: 'x64',
			release,
			cacheDir: dir,
			fetch: big,
			verifySignature: valid,
		})
		expect(found.kind).toBe('none')
		expect(await readdir(dir)).toEqual([])
	})

	it('downloads once, checks hash and signature, and then uses the cache', async () => {
		const fetcher = okFetch()
		const told: string[] = []
		const first = await resolveManagedNativeHelper({
			arch: 'x64',
			release,
			cacheDir: dir,
			fetch: fetcher,
			verifySignature: valid,
			onDownload: (n) => told.push(n),
		})
		expect(first).toEqual({
			kind: 'ready',
			path: join(dir, 'namzu-native.exe'),
			source: 'download',
		})
		expect(told).toHaveLength(1)
		expect(await readFile(join(dir, 'namzu-native.exe'))).toEqual(BYTES)
		const second = await resolveManagedNativeHelper({
			arch: 'x64',
			release,
			cacheDir: dir,
			fetch: fetcher,
			verifySignature: valid,
		})
		expect(second).toMatchObject({ kind: 'ready', source: 'cache' })
		expect(fetcher).toHaveBeenCalledTimes(1)
	})

	it('refuses a download whose hash differs and keeps nothing', async () => {
		const found = await resolveManagedNativeHelper({
			arch: 'x64',
			release,
			cacheDir: dir,
			fetch: okFetch(Buffer.from('MZ other build!!!!!')),
			verifySignature: valid,
		})
		expect(found).toMatchObject({ kind: 'none' })
		expect(await readdir(dir)).toEqual([])
	})

	it('refuses a file with a bad signature or another signer and keeps nothing', async () => {
		for (const report of [
			{ status: 'NotSigned', subject: '' },
			{ status: 'Valid', subject: 'CN=Someone Else' },
		]) {
			const found = await resolveManagedNativeHelper({
				arch: 'x64',
				release,
				cacheDir: dir,
				fetch: okFetch(),
				verifySignature: async () => report,
			})
			expect(found).toMatchObject({ kind: 'none' })
			expect(await readdir(dir)).toEqual([])
		}
	})

	it('does not trust a cached file whose signature no longer checks', async () => {
		await writeFile(join(dir, 'namzu-native.exe'), BYTES)
		const found = await resolveManagedNativeHelper({
			arch: 'x64',
			release,
			cacheDir: dir,
			download: false,
			verifySignature: async () => ({ status: 'HashMismatch', subject: SIGNER }),
		})
		expect(found).toMatchObject({ kind: 'none' })
	})

	it('says none, never throws, when the network fails', async () => {
		const found = await resolveManagedNativeHelper({
			arch: 'x64',
			release,
			cacheDir: dir,
			fetch: (async () => {
				throw new Error('offline')
			}) as unknown as typeof fetch,
			verifySignature: valid,
		})
		expect(found).toMatchObject({ kind: 'none', reason: expect.stringContaining('offline') })
	})
})

describe('the Windows adapter and the managed helper', () => {
	const ps = () =>
		vi
			.spyOn(Win32PowerShellAdapter, 'create')
			.mockRejectedValue(new AdapterUnavailableError('PowerShell was asked for'))

	it('falls back to PowerShell, with the reason, when no helper can be had', async () => {
		const spy = ps()
		const failure = await Win32Adapter.create({
			backend: 'powershell',
			platform: 'win32',
			env: {},
			resolveManagedHelper: async () => ({ kind: 'none', reason: 'no signed helper yet' }),
		}).catch((e: unknown) => e)
		expect(failure).toBeInstanceOf(AdapterUnavailableError)
		expect(spy).toHaveBeenCalledWith(
			expect.objectContaining({ fallbackReason: expect.stringContaining('no signed helper yet') }),
		)
	})

	it('does not look for a managed helper when it is turned off or a path is named', async () => {
		ps()
		const resolveManagedHelper = vi.fn(async () => ({ kind: 'none' as const, reason: 'x' }))
		await Win32Adapter.create({
			backend: 'powershell',
			platform: 'win32',
			env: { NAMZU_NATIVE_HELPER: 'off' },
			resolveManagedHelper,
		}).catch(() => undefined)
		await Win32Adapter.create({
			backend: 'powershell',
			platform: 'linux',
			env: {},
			resolveManagedHelper,
		}).catch(() => undefined)
		expect(resolveManagedHelper).not.toHaveBeenCalled()
	})

	it('uses the managed helper when it is ready, and PowerShell when that one will not start', async () => {
		const spy = ps()
		const resolveManagedHelper = async () => ({
			kind: 'ready' as const,
			path: 'C:\\cache\\namzu-native.exe',
			source: 'cache' as const,
		})
		const started: unknown[] = []
		const failure = await Win32Adapter.create({
			backend: 'powershell',
			platform: 'win32',
			env: {},
			resolveManagedHelper,
			spawnHelper: (...args: unknown[]) => {
				started.push(args)
				throw new Error('ENOENT')
			},
		}).catch((e: unknown) => e)
		expect(started).toHaveLength(1)
		// The helper Namzu fetched did not start: PowerShell, with the reason, not an error.
		expect(failure).toBeInstanceOf(AdapterUnavailableError)
		expect(spy).toHaveBeenCalledWith(
			expect.objectContaining({ fallbackReason: expect.stringContaining('did not start') }),
		)
	})
})
