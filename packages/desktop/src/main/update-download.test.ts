import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DownloadError, downloadFile, realDownloadFs } from './update-download.js'

const body = Buffer.from('namzu '.repeat(500))
const sha512 = createHash('sha512').update(body).digest('hex')

function respond(status: number, data: Buffer): Response {
	return new Response(new Uint8Array(data), { status })
}

function setup() {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-dl-test-'))
	const calls: (string | undefined)[] = []
	const make = (handler: (range: string | undefined) => Response) => ({
		fetch: async (_url: string, init: { headers: Record<string, string> }) => {
			calls.push(init.headers.Range)
			return handler(init.headers.Range)
		},
		fs: realDownloadFs(),
		now: () => 1000,
		dirname,
	})
	return { dir, calls, make, dest: join(dir, 'sub', 'a.archive') }
}

describe('downloading the app archive', () => {
	it('writes the file whole and reports progress to 100', async () => {
		const t = setup()
		const seen: number[] = []
		await downloadFile(
			{ url: 'u', dest: t.dest, size: body.length, sha512, onProgress: (p) => seen.push(p) },
			t.make(() => respond(200, body)),
		)
		expect(readFileSync(t.dest).equals(body)).toBe(true)
		expect(existsSync(`${t.dest}.partial`)).toBe(false)
		expect(seen.at(-1)).toBe(100)
	})
	it('resumes from a partial file with a Range request', async () => {
		const t = setup()
		await downloadFile(
			{ url: 'u', dest: t.dest, size: body.length, sha512 },
			t.make(() => respond(200, body.subarray(0, 0))),
		).catch(() => undefined)
		writeFileSync(`${t.dest}.partial`, body.subarray(0, 1000))
		await downloadFile(
			{ url: 'u', dest: t.dest, size: body.length, sha512 },
			t.make((range) => {
				expect(range).toBe('bytes=1000-')
				return respond(206, body.subarray(1000))
			}),
		)
		expect(readFileSync(t.dest).equals(body)).toBe(true)
	})
	it('starts over when the server cannot satisfy the range', async () => {
		const t = setup()
		writeFileSync(`${t.dest}.partial`.replace('/sub', ''), '')
		const dep = t.make((range) => (range ? respond(416, Buffer.alloc(0)) : respond(200, body)))
		await dep.fs.mkdir(dirname(t.dest))
		writeFileSync(`${t.dest}.partial`, body.subarray(0, 10))
		await downloadFile({ url: 'u', dest: t.dest, size: body.length, sha512 }, dep)
		expect(t.calls).toEqual(['bytes=10-', undefined])
		expect(readFileSync(t.dest).equals(body)).toBe(true)
	})
	it('refuses a wrong hash and leaves nothing behind', async () => {
		const t = setup()
		const wrong = Buffer.from('x'.repeat(body.length))
		await expect(
			downloadFile(
				{ url: 'u', dest: t.dest, size: body.length, sha512 },
				t.make(() => respond(200, wrong)),
			),
		).rejects.toMatchObject({ reason: 'hash-mismatch' })
		expect(existsSync(`${t.dest}.partial`)).toBe(false)
		expect(existsSync(t.dest)).toBe(false)
	})
	it('refuses a short body, an http error and a failed fetch', async () => {
		const t = setup()
		await expect(
			downloadFile(
				{ url: 'u', dest: t.dest, size: body.length, sha512 },
				t.make(() => respond(200, body.subarray(0, 5))),
			),
		).rejects.toMatchObject({ reason: 'size-mismatch' })
		await expect(
			downloadFile(
				{ url: 'u', dest: t.dest, size: body.length, sha512 },
				t.make(() => respond(503, body)),
			),
		).rejects.toMatchObject({ reason: 'http', status: 503 })
		const failing = {
			...t.make(() => respond(200, body)),
			fetch: async () => {
				throw new Error('offline')
			},
		}
		await expect(
			downloadFile({ url: 'u', dest: t.dest, size: body.length, sha512 }, failing),
		).rejects.toBeInstanceOf(DownloadError)
	})
	it('does not start without twice the size free', async () => {
		const t = setup()
		const dep = t.make(() => respond(200, body))
		dep.fs = { ...dep.fs, freeBytes: async () => body.length }
		await expect(
			downloadFile({ url: 'u', dest: t.dest, size: body.length, sha512 }, dep),
		).rejects.toMatchObject({ reason: 'no-space' })
	})
	it('takes a whole file from an earlier run without fetching', async () => {
		const t = setup()
		const dep = t.make(() => respond(500, body))
		await dep.fs.mkdir(dirname(t.dest))
		writeFileSync(t.dest, body)
		await downloadFile({ url: 'u', dest: t.dest, size: body.length, sha512 }, dep)
		expect(t.calls).toEqual([])
	})
})
