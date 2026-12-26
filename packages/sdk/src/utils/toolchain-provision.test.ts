import { createHash } from 'node:crypto'
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	MINGIT_PINS,
	type ProvisionEvent,
	type ToolPin,
	ToolchainUnavailableError,
	ensureGit,
	listProvisionedTools,
	provisionTool,
	readProvisionStatus,
	resetEnsureGitForTesting,
} from './toolchain-provision.js'

const ARCHIVE = Buffer.from('pretend zip archive '.repeat(200))
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const pin: ToolPin = {
	name: 'git',
	version: '9.9.9',
	url: 'https://example.invalid/downloads/MinGit-9.9.9.zip',
	sha256: sha(ARCHIVE),
	size: ARCHIVE.length,
	format: 'zip',
	entry: 'cmd/git.exe',
	binDir: 'cmd',
	notice: 'GPL notice',
}

const home = () => mkdtempSync(join(tmpdir(), 'namzu-toolchain-home-'))
const env = {} as NodeJS.ProcessEnv

/** Writes what an unpacked MinGit holds; the real extract is `tar`, which a unit test does not need. */
const extract = async (_archive: string, into: string) => {
	mkdirSync(join(into, 'cmd'), { recursive: true })
	writeFileSync(join(into, 'cmd', 'git.exe'), 'exe')
}

const serving = (body: Buffer, status = 200) =>
	vi.fn(async () => new Response(new Uint8Array(body), { status })) as unknown as typeof fetch

/** Yields to the event loop without reading a clock. */
const yieldOnce = () => new Promise<void>((resolve) => setImmediate(resolve))

afterEach(() => {
	resetEnsureGitForTesting()
})

describe('provisioning a pinned program', () => {
	it('fetches, checks the hash, unpacks beside and swaps in, reporting each step', async () => {
		const h = home()
		const events: ProvisionEvent[] = []
		const fetcher = serving(ARCHIVE)
		const tool = await provisionTool(pin, {
			env,
			home: h,
			fetch: fetcher,
			extract,
			onEvent: (e) => events.push(e),
		})
		expect(tool.source).toBe('download')
		expect(tool.root).toBe(join(h, '.namzu', 'toolchain', 'git', '9.9.9'))
		expect(tool.binDir).toBe(join(tool.root, 'cmd'))
		expect(readFileSync(join(tool.root, 'cmd', 'git.exe'), 'utf8')).toBe('exe')
		expect(events.map((e) => e.state).filter((s, i, all) => all.indexOf(s) === i)).toEqual([
			'preparing',
			'downloading',
			'verifying',
			'unpacking',
			'ready',
		])
		expect(events[0]?.message).toBe('GPL notice')
		expect(events.some((e) => e.state === 'downloading' && e.received === ARCHIVE.length)).toBe(
			true,
		)
		// Nothing is left beside the program: no partial archive, no staging folder, no lock.
		expect(readdirSync(join(h, '.namzu', 'toolchain', 'git')).sort()).toEqual([
			'9.9.9',
			'status.json',
		])
		expect(await readProvisionStatus('git', { env, home: h })).toMatchObject({
			state: 'ready',
			version: '9.9.9',
		})
		expect(await listProvisionedTools({ env, home: h })).toEqual(['git 9.9.9'])
	})

	it('serves a ready copy with no network at all', async () => {
		const h = home()
		await provisionTool(pin, { env, home: h, fetch: serving(ARCHIVE), extract })
		const fetcher = serving(ARCHIVE)
		const again = await provisionTool(pin, { env, home: h, fetch: fetcher, extract })
		expect(again.source).toBe('cache')
		expect(fetcher).not.toHaveBeenCalled()
	})

	it('installs nothing when the archive does not match its pin, and keeps no partial file', async () => {
		const h = home()
		const events: ProvisionEvent[] = []
		const wrong = Buffer.from(ARCHIVE)
		wrong[10] = (wrong[10] ?? 0) ^ 0xff
		await expect(
			provisionTool(pin, {
				env,
				home: h,
				fetch: serving(wrong),
				extract,
				onEvent: (e) => events.push(e),
			}),
		).rejects.toThrow(/did not match its pinned SHA-256/)
		const folder = join(h, '.namzu', 'toolchain', 'git')
		expect(readdirSync(folder)).toEqual(['status.json'])
		expect(events.at(-1)).toMatchObject({ state: 'failed' })
		expect(await readProvisionStatus('git', { env, home: h })).toMatchObject({ state: 'failed' })
	})

	it('refuses an archive that unpacks without the file that proves it whole', async () => {
		const h = home()
		await expect(
			provisionTool(pin, {
				env,
				home: h,
				fetch: serving(ARCHIVE),
				extract: async (_a, into) => {
					mkdirSync(into, { recursive: true })
				},
			}),
		).rejects.toThrow(/unpacked without cmd\/git\.exe/)
		expect(existsSync(join(h, '.namzu', 'toolchain', 'git', '9.9.9'))).toBe(false)
		expect(existsSync(join(h, '.namzu', 'toolchain', 'git', '9.9.9.staging'))).toBe(false)
	})

	it('says in plain words that the internet is needed when the network fails, and when a server refuses', async () => {
		const offline = vi.fn(async () => {
			throw new TypeError('fetch failed')
		}) as unknown as typeof fetch
		const error = await provisionTool(pin, { env, home: home(), fetch: offline, extract }).catch(
			(e: unknown) => e,
		)
		expect(error).toBeInstanceOf(ToolchainUnavailableError)
		expect((error as Error).message).toMatch(/Could not reach example\.invalid to fetch git/)
		expect((error as Error).message).toMatch(/internet connection/)
		await expect(
			provisionTool(pin, { env, home: home(), fetch: serving(Buffer.alloc(0), 404), extract }),
		).rejects.toThrow(/answered 404/)
	})

	it('does not fetch when fetching is turned off', async () => {
		const fetcher = serving(ARCHIVE)
		await expect(
			provisionTool(pin, { env, home: home(), fetch: fetcher, extract, download: false }),
		).rejects.toThrow(/fetching it is turned off/)
		expect(fetcher).not.toHaveBeenCalled()
	})

	it('resumes a partial download from where it stopped', async () => {
		const h = home()
		const folder = join(h, '.namzu', 'toolchain', 'git')
		mkdirSync(folder, { recursive: true })
		const cut = 1000
		writeFileSync(join(folder, '9.9.9.zip.partial'), ARCHIVE.subarray(0, cut))
		const seen: (string | undefined)[] = []
		const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
			seen.push((init?.headers as Record<string, string> | undefined)?.range)
			return new Response(new Uint8Array(ARCHIVE.subarray(cut)), {
				status: 206,
				headers: { 'content-length': String(ARCHIVE.length - cut) },
			})
		}) as unknown as typeof fetch
		const tool = await provisionTool(pin, { env, home: h, fetch: fetcher, extract })
		expect(seen).toEqual([`bytes=${cut}-`])
		expect(tool.source).toBe('download')
	})

	it('starts over when the server ignores the range', async () => {
		const h = home()
		const folder = join(h, '.namzu', 'toolchain', 'git')
		mkdirSync(folder, { recursive: true })
		writeFileSync(join(folder, '9.9.9.zip.partial'), Buffer.from('stale bytes'))
		const tool = await provisionTool(pin, { env, home: h, fetch: serving(ARCHIVE), extract })
		expect(tool.source).toBe('download')
	})

	it('fetches once when two callers ask at the same time', async () => {
		const h = home()
		const fetcher = serving(ARCHIVE)
		const options = { env, home: h, fetch: fetcher, extract, wait: yieldOnce }
		const [a, b] = await Promise.all([provisionTool(pin, options), provisionTool(pin, options)])
		expect(fetcher).toHaveBeenCalledTimes(1)
		expect([a.source, b.source].sort()).toEqual(['cache', 'download'])
	})

	it('takes over a lock left by a process that is gone', async () => {
		const h = home()
		const folder = join(h, '.namzu', 'toolchain', 'git')
		mkdirSync(folder, { recursive: true })
		writeFileSync(join(folder, '9.9.9.lock'), '2147483646:1:abcdef')
		const tool = await provisionTool(pin, {
			env,
			home: h,
			fetch: serving(ARCHIVE),
			extract,
			wait: yieldOnce,
		})
		expect(tool.source).toBe('download')
	})

	it('waits for a live process that holds the lock, then finds the program ready without fetching', async () => {
		const h = home()
		const folder = join(h, '.namzu', 'toolchain', 'git')
		mkdirSync(folder, { recursive: true })
		const lock = join(folder, '9.9.9.lock')
		// The test runner's parent is alive and is not this process: a real "other owner".
		writeFileSync(lock, `${process.ppid}:${Date.now()}:abcdef`)
		const fetcher = serving(ARCHIVE)
		let waits = 0
		const wait = async () => {
			waits += 1
			// The owner finishes: its program is in place and its lock is gone.
			mkdirSync(join(folder, '9.9.9', 'cmd'), { recursive: true })
			writeFileSync(join(folder, '9.9.9', 'cmd', 'git.exe'), 'exe')
			writeFileSync(join(folder, '9.9.9', '.namzu-ready'), 'ok')
			const { rmSync } = await import('node:fs')
			rmSync(lock)
		}
		const tool = await provisionTool(pin, { env, home: h, fetch: fetcher, extract, wait })
		expect(waits).toBe(1)
		expect(fetcher).not.toHaveBeenCalled()
		expect(tool.source).toBe('cache')
	})
})

describe('the pinned MinGit', () => {
	it('is a complete pin for both Windows architectures', () => {
		for (const mingit of [MINGIT_PINS.x64, MINGIT_PINS.arm64]) {
			expect(mingit.url).toMatch(
				/^https:\/\/github\.com\/git-for-windows\/git\/releases\/download\//,
			)
			expect(mingit.sha256).toMatch(/^[0-9a-f]{64}$/)
			expect(mingit.entry).toBe('cmd/git.exe')
			expect(mingit.notice).toMatch(/General Public License/)
		}
		expect(MINGIT_PINS.x64.sha256).not.toBe(MINGIT_PINS.arm64.sha256)
	})
})

describe('making sure git can be started', () => {
	const fakePins = { x64: pin, arm64: { ...pin, name: 'git-arm', sha256: sha(ARCHIVE) } }

	it('does nothing off Windows', async () => {
		await expect(ensureGit({ platform: 'linux' })).resolves.toEqual({ source: 'not-needed' })
		await expect(ensureGit({ platform: 'darwin' })).resolves.toEqual({ source: 'not-needed' })
	})

	it("leaves the machine's own git alone", async () => {
		const target: NodeJS.ProcessEnv = {
			Path: ['/machine/git/cmd', '/machine/windows'].join(delimiter),
		}
		const fetcher = serving(ARCHIVE)
		const result = await ensureGit({
			platform: 'win32',
			target,
			pins: fakePins,
			fetch: fetcher,
			isFile: (path) => path === join('/machine/git/cmd', 'git.exe'),
			home: home(),
			env,
		})
		expect(result).toEqual({ source: 'system' })
		expect(fetcher).not.toHaveBeenCalled()
		expect(target.Path).toBe(['/machine/git/cmd', '/machine/windows'].join(delimiter))
	})

	it('fetches the pinned one when there is none, and puts it on this process path only', async () => {
		const target: NodeJS.ProcessEnv = { PATH: '/machine/windows' }
		const h = home()
		const result = await ensureGit({
			platform: 'win32',
			arch: 'x64',
			target,
			pins: fakePins,
			fetch: serving(ARCHIVE),
			extract,
			isFile: () => false,
			home: h,
			env,
		})
		expect(result.source).toBe('provisioned')
		const folder = join(h, '.namzu', 'toolchain', 'git', '9.9.9', 'cmd')
		expect(target.PATH).toBe(`${folder}${delimiter}/machine/windows`)
	})

	it('takes the arm64 pin on an arm64 machine', async () => {
		const target: NodeJS.ProcessEnv = { PATH: '' }
		const h = home()
		await ensureGit({
			platform: 'win32',
			arch: 'arm64',
			target,
			pins: fakePins,
			fetch: serving(ARCHIVE),
			extract,
			isFile: () => false,
			home: h,
			env,
		})
		expect(existsSync(join(h, '.namzu', 'toolchain', 'git-arm', '9.9.9', 'cmd', 'git.exe'))).toBe(
			true,
		)
	})
})
