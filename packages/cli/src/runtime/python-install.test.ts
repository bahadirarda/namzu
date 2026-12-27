/**
 * A download that is cut off is finished by the next attempt, not started again: a short command
 * ends long before the archive has arrived, and the next one asks only for the rest.
 */

import { createHash } from 'node:crypto'
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../__fixtures__/temp-dir.js'
import type { PythonAssets } from './python-assets.js'
import { pythonRuntimesFolder } from './python-install-state.js'
import { ensurePythonRuntime } from './python-install.js'

/** One file of a tar archive: the header block and its contents, padded to whole blocks. */
function entry(name: string, body: Buffer): Buffer {
	const header = Buffer.alloc(512)
	const octal = (value: number, at: number, width: number) =>
		header.write(`${value.toString(8).padStart(width - 1, '0')}\0`, at)
	header.write(name, 0)
	octal(0o755, 100, 8)
	octal(0, 108, 8)
	octal(0, 116, 8)
	octal(body.length, 124, 12)
	octal(0, 136, 12)
	header.fill(' ', 148, 156)
	header.write('0', 156)
	header.write('ustar\0', 257)
	header.write('00', 263)
	octal(
		header.reduce((sum, byte) => sum + byte, 0),
		148,
		7,
	)
	return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)])
}

const manifest = {
	schema: 1,
	platform: 'linux-x64',
	runtimeVersion: '9.9.9',
	pythonVersion: '3.12.0',
	interpreter: 'bin/python3',
}
// Stored, not squeezed, so the archive is long enough to be cut in several places.
const archive = gzipSync(
	Buffer.concat([
		entry('runtime.json', Buffer.from(JSON.stringify(manifest))),
		entry('bin/python3', Buffer.alloc(4096, 7)),
		Buffer.alloc(1024),
	]),
	{ level: 0 },
)
const sha256 = createHash('sha256').update(archive).digest('hex')
const assets: PythonAssets = {
	base: 'https://stand-in.invalid/python',
	runtimeVersion: '9.9.9',
	platforms: { 'linux-x64': { file: 'python.tar.gz', bytes: archive.length, sha256 } },
}

/** What a request asked for, and how many bytes were handed over for it. */
interface Asked {
	readonly range: string | undefined
	sent: number
}

interface Serving {
	/** Answer with a page of its own instead of the archive, as a Wi-Fi sign-in does. */
	readonly page?: true
	/** Refuse with this status. */
	readonly status?: number
	/** Cut the connection after this many bytes. */
	readonly cutAfter?: number
	/** Answer a request for a part with the whole file, or refuse it. */
	readonly range?: 'ignored' | 'refused' | 'elsewhere'
}

function standIn(...answers: Serving[]) {
	const asked: Asked[] = []
	const fetch: typeof globalThis.fetch = async (_url, init) => {
		const serving = answers[asked.length] ?? {}
		const range = new Headers(init?.headers).get('range') ?? undefined
		const request: Asked = { range, sent: 0 }
		asked.push(request)
		if (serving.page) return new Response('<html>Sign in to this network</html>')
		if (serving.status) return new Response(null, { status: serving.status })
		const from = range ? Number(/bytes=(\d+)-/.exec(range)?.[1]) : 0
		if (range && serving.range === 'refused') return new Response(null, { status: 416 })
		const partial = range !== undefined && serving.range !== 'ignored'
		const rest = archive.subarray(partial ? from : 0)
		const until = Math.min(serving.cutAfter ?? rest.length, rest.length)
		const body = new ReadableStream<Uint8Array>(
			{
				pull(controller) {
					if (request.sent < until) {
						const chunk = rest.subarray(request.sent, Math.min(request.sent + 512, until))
						request.sent += chunk.length
						controller.enqueue(new Uint8Array(chunk))
					} else if (until < rest.length) controller.error(new Error('the connection was cut'))
					else controller.close()
				},
			},
			{ highWaterMark: 0 },
		)
		const start = serving.range === 'elsewhere' ? from + 1 : from
		return new Response(body, {
			status: partial ? 206 : 200,
			headers: partial
				? { 'content-range': `bytes ${start}-${archive.length - 1}/${archive.length}` }
				: {},
		})
	}
	return { asked, fetch }
}

let home: string

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-python-resume-'))
})

afterEach(() => {
	removeTempDir(home)
})

const install = (fetch: typeof globalThis.fetch, env: NodeJS.ProcessEnv = {}) =>
	ensurePythonRuntime({
		assets,
		fetch,
		home,
		env,
		platform: 'linux',
		arch: 'x64',
		carriesOwnRuntime: () => false,
	})

const partialName = `python-download.linux-x64.${sha256.slice(0, 12)}.partial`
const partial = () => join(pythonRuntimesFolder(home), partialName)
const kept = () => statSync(partial()).size

describe('a cut download', () => {
	it('is continued by each next attempt until the runtime is there', async () => {
		const server = standIn({ cutAfter: 1500 }, { cutAfter: 2000 }, {})
		expect(await install(server.fetch)).toEqual({ status: 'failed', reason: 'network' })
		expect(kept()).toBe(1500)
		expect(await install(server.fetch)).toEqual({ status: 'failed', reason: 'network' })
		expect(kept()).toBe(3500)
		expect(await install(server.fetch)).toMatchObject({ status: 'installed' })
		expect(server.asked.map((request) => request.range)).toEqual([
			undefined,
			'bytes=1500-',
			'bytes=3500-',
		])
		// Not one byte twice.
		expect(server.asked.reduce((sum, request) => sum + request.sent, 0)).toBe(archive.length)
		expect(existsSync(partial())).toBe(false)
		expect(
			JSON.parse(
				readFileSync(join(pythonRuntimesFolder(home), 'python', '9.9.9', 'runtime.json'), 'utf8'),
			),
		).toEqual(manifest)
	})

	it.each(['ignored', 'refused', 'elsewhere'] as const)(
		'starts over when the server has the rest %s',
		async (range) => {
			const server = standIn({ cutAfter: 1500 }, { range }, {})
			await install(server.fetch)
			expect(await install(server.fetch)).toMatchObject({ status: 'installed' })
			expect(server.asked.map((request) => request.range)).toEqual(
				range === 'ignored' ? [undefined, 'bytes=1500-'] : [undefined, 'bytes=1500-', undefined],
			)
		},
	)

	it('is thrown away when what was kept does not check, and fetched again after that', async () => {
		const server = standIn({ cutAfter: 1500 }, {}, {})
		await install(server.fetch)
		writeFileSync(partial(), Buffer.alloc(1500, 1))
		expect(await install(server.fetch)).toEqual({ status: 'failed', reason: 'checksum' })
		expect(existsSync(partial())).toBe(false)
		expect(await install(server.fetch)).toMatchObject({ status: 'installed' })
		expect(server.asked[2]?.range).toBeUndefined()
	})

	it('does not keep a page that is not the archive, so the next attempt starts clean', async () => {
		const server = standIn({ page: true }, {})
		expect(await install(server.fetch)).toEqual({ status: 'failed', reason: 'checksum' })
		expect(existsSync(partial())).toBe(false)
		expect(await install(server.fetch)).toMatchObject({ status: 'installed' })
		expect(server.asked[1]?.range).toBeUndefined()
	})

	it('keeps what arrived through a refusal that passes', async () => {
		const server = standIn({ cutAfter: 1500 }, { status: 403 }, { status: 403 }, {})
		await install(server.fetch)
		expect(await install(server.fetch)).toEqual({ status: 'failed', reason: 'network' })
		expect(kept()).toBe(1500)
		expect(await install(server.fetch)).toMatchObject({ status: 'installed' })
		expect(server.asked.map((request) => request.range)).toEqual([
			undefined,
			'bytes=1500-',
			undefined,
			'bytes=1500-',
		])
	})

	it('removes what was kept once there is a runtime from somewhere else', async () => {
		await install(standIn({ cutAfter: 1500 }).fetch)
		expect(kept()).toBe(1500)
		const elsewhere = join(home, 'elsewhere')
		mkdirSync(join(elsewhere, 'bin'), { recursive: true })
		writeFileSync(join(elsewhere, 'runtime.json'), JSON.stringify(manifest))
		writeFileSync(join(elsewhere, 'bin', 'python3'), '', { mode: 0o755 })
		const server = standIn()
		expect(await install(server.fetch, { NAMZU_PYTHON_RUNTIME: elsewhere })).toMatchObject({
			status: 'present',
		})
		expect(existsSync(partial())).toBe(false)
		expect(server.asked).toEqual([])
	})

	it('asks for nothing when the whole archive is already there', async () => {
		mkdirSync(pythonRuntimesFolder(home), { recursive: true })
		writeFileSync(partial(), archive)
		const server = standIn()
		expect(await install(server.fetch)).toMatchObject({ status: 'installed' })
		expect(server.asked).toEqual([])
	})

	it('removes what was kept of an older archive, and leaves another platform’s', async () => {
		const runtimes = pythonRuntimesFolder(home)
		mkdirSync(runtimes, { recursive: true })
		const older = 'python-download.linux-x64.000000000000.partial'
		const theirs = 'python-download.linux-arm64.000000000000.partial'
		writeFileSync(join(runtimes, older), 'old')
		writeFileSync(join(runtimes, theirs), 'theirs')
		await install(standIn({ cutAfter: 1500 }).fetch)
		expect(readdirSync(runtimes).filter((name) => name.endsWith('.partial'))).toEqual(
			[theirs, partialName].sort(),
		)
	})
})
