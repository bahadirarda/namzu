import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { utils, write } from '@e965/xlsx'
import { afterEach, describe, expect, it } from 'vitest'

import { DEFAULT_CONNECTOR_MAX_DOWNLOAD_BYTES } from '../../../connector/http-operation.js'
import { GuardedFetchProvider } from '../../../connector/web/guarded-fetch.js'
import type { SessionId, TurnId } from '../../../types/ids/index.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { ReadFileTool } from '../read-file.js'
import { WebFetchTool } from '../web.js'

/**
 * `web_fetch` of something that is not text: the bytes are saved untouched in
 * the session's retained-output folder and the model is told the path. The
 * guard is the shipped one with private addresses allowed (the only way to
 * reach a loopback server the test started).
 */

type Route = {
	type?: string
	body?: Uint8Array | string
	status?: number
	location?: string
	disposition?: string
}

let servers: Server[] = []
let folders: string[] = []
afterEach(async () => {
	await Promise.all(
		servers.map(
			(s) =>
				new Promise<void>((done) => {
					s.closeAllConnections()
					s.close(() => done())
				}),
		),
	)
	servers = []
	await Promise.all(folders.map((f) => rm(f, { recursive: true, force: true })))
	folders = []
})

async function serve(routes: Record<string, Route>): Promise<string> {
	const server = createServer((request, response) => {
		const route = routes[request.url ?? '/']
		if (!route) {
			response.writeHead(404, { 'content-type': 'text/plain' })
			response.end('nothing')
			return
		}
		response.writeHead(route.status ?? 200, {
			'content-type': route.type ?? 'application/octet-stream',
			...(route.location ? { location: route.location } : {}),
			...(route.disposition ? { 'content-disposition': route.disposition } : {}),
		})
		response.end(route.body ?? '')
	})
	servers.push(server)
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function folder(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), 'web-save-'))
	folders.push(dir)
	return dir
}

function context(retained: string | undefined): ToolContext {
	return {
		sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as SessionId,
		turnId: 'b9dc517e-37ed-4289-afcd-b0d081254384' as TurnId,
		workingDirectory: '/tmp',
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
		...(retained === undefined ? {} : { retainedOutputDirectory: retained }),
		web: {
			fetch: new GuardedFetchProvider({ allowPrivateAddresses: true }),
		},
	}
}

const call = (ctx: ToolContext, url: string) =>
	WebFetchTool.execute({ url, prompt: 'what is it' }, ctx)
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

const ALL_BYTES = Uint8Array.from({ length: 1024 }, (_, i) => i % 256)
const PDF = Uint8Array.from([...Buffer.from('%PDF-1.7\n'), ...ALL_BYTES])
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...ALL_BYTES])
const ZIP = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, ...ALL_BYTES])
/** The first bytes of the old binary Office container. */
const OLE = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...ALL_BYTES])
const DOCX = storedZip('word/document.xml', '<w:document><w:p><w:t>Total</w:t></w:p></w:document>')
const book = utils.book_new()
utils.book_append_sheet(book, utils.aoa_to_sheet([['Total', 3]]), 'Sheet1')
const XLS = new Uint8Array(write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer)

/** A zip of one stored entry; the checksum is left zero, the reader does not use it. */
function storedZip(name: string, text: string): Uint8Array {
	const body = Buffer.from(text)
	const file = Buffer.from(name)
	const local = Buffer.alloc(30)
	local.writeUInt32LE(0x04034b50, 0)
	local.writeUInt32LE(body.length, 18)
	local.writeUInt32LE(body.length, 22)
	local.writeUInt16LE(file.length, 26)
	const head = Buffer.alloc(46)
	head.writeUInt32LE(0x02014b50, 0)
	head.writeUInt32LE(body.length, 20)
	head.writeUInt32LE(body.length, 24)
	head.writeUInt16LE(file.length, 28)
	const end = Buffer.alloc(22)
	end.writeUInt32LE(0x06054b50, 0)
	end.writeUInt16LE(1, 8)
	end.writeUInt16LE(1, 10)
	end.writeUInt32LE(head.length + file.length, 12)
	end.writeUInt32LE(local.length + file.length + body.length, 16)
	return Buffer.concat([local, file, body, head, file, end])
}

describe('a download that is not text is saved byte for byte', () => {
	it('saves a PDF and names the path and the pages rule', async () => {
		const origin = await serve({ '/paper.pdf': { type: 'application/pdf', body: PDF } })
		const dir = await folder()

		const result = await call(context(dir), `${origin}/paper.pdf`)

		expect(result.success).toBe(true)
		const path = (result.data as { path: string }).path
		expect(path).toBe(join(dir, 'paper.pdf'))
		expect(sha(await readFile(path))).toBe(sha(PDF))
		expect(result.output).toContain(`Binary content (application/pdf, 1.0 KiB) saved to ${path}`)
		expect(result.output).toContain('pages')
		expect(result.data).toMatchObject({ saved: true, bytes: PDF.byteLength })
	})

	it('saves a PNG and says the read tool shows it as a picture', async () => {
		const origin = await serve({ '/pic': { type: 'image/png', body: PNG } })
		const dir = await folder()

		const result = await call(context(dir), `${origin}/pic`)

		const path = (result.data as { path: string }).path
		expect(path).toBe(join(dir, 'pic.png'))
		expect(sha(await readFile(path))).toBe(sha(PNG))
		expect(result.output).toContain('as a picture')
	})

	it('names an Office file by its content type', async () => {
		const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
		const origin = await serve({ '/report': { type: docx, body: ZIP } })
		const dir = await folder()

		const result = await call(context(dir), `${origin}/report`)

		expect((result.data as { path: string }).path).toBe(join(dir, 'report.docx'))
	})

	// The read tool is named exactly where it opens the saved file; it refuses old Word and PowerPoint.
	it.each([
		['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', DOCX, true],
		['xls', 'application/vnd.ms-excel', XLS, true],
		['doc', 'application/msword', OLE, false],
		['ppt', 'application/vnd.ms-powerpoint', OLE, false],
	])('says how a saved .%s is read, and that way works', async (ext, type, body, readOpensIt) => {
		const origin = await serve({ [`/old.${ext}`]: { type, body } })
		const dir = await folder()

		const saved = await call(context(dir), `${origin}/old.${ext}`)
		const { path } = saved.data as { path: string }
		const read = await ReadFileTool.execute({ path } as never, {
			...context(dir),
			workingDirectory: dir,
		})

		expect(path).toBe(join(dir, `old.${ext}`))
		expect(read.success).toBe(readOpensIt)
		expect(saved.output).toContain(
			readOpensIt ? 'Read it with the read tool.' : 'Extract or convert it with a shell command.',
		)
		expect(saved.output.includes('read tool')).toBe(readOpensIt)
	})

	it('saves a zip as a zip', async () => {
		const origin = await serve({ '/bundle.zip': { type: 'application/zip', body: ZIP } })
		const dir = await folder()

		const result = await call(context(dir), `${origin}/bundle.zip`)

		expect((result.data as { path: string }).path).toBe(join(dir, 'bundle.zip'))
	})

	it('trusts the first bytes over an octet-stream type', async () => {
		const origin = await serve({ '/get?id=1': { type: 'application/octet-stream', body: PDF } })
		const dir = await folder()

		const result = await call(context(dir), `${origin}/get?id=1`)

		expect((result.data as { path: string }).path).toBe(join(dir, 'get.pdf'))
	})

	it('does not overwrite a file with the same name', async () => {
		const origin = await serve({ '/a.pdf': { type: 'application/pdf', body: PDF } })
		const dir = await folder()

		await call(context(dir), `${origin}/a.pdf`)
		const second = await call(context(dir), `${origin}/a.pdf`)

		expect((second.data as { path: string }).path).toBe(join(dir, 'a-2.pdf'))
		expect((await readdir(dir)).sort()).toEqual(['a-2.pdf', 'a.pdf'])
	})

	it('lets no server-chosen name pick the path', async () => {
		const origin = await serve({
			'/x': {
				type: 'application/pdf',
				body: PDF,
				disposition: 'attachment; filename="../../x.pdf"',
			},
			'/..%2F..%2Fevil.pdf': { type: 'application/pdf', body: PDF },
		})
		const dir = await folder()

		const first = await call(context(dir), `${origin}/x`)
		const second = await call(context(dir), `${origin}/..%2F..%2Fevil.pdf`)

		for (const result of [first, second]) {
			const path = (result.data as { path: string }).path
			expect(path.startsWith(`${dir}/`)).toBe(true)
			expect(path.slice(dir.length + 1)).not.toContain('/')
		}
		expect(await readdir(dir)).toHaveLength(2)
	})

	it('does not name a file after a Windows device', async () => {
		const origin = await serve({ '/CON.pdf': { type: 'application/pdf', body: PDF } })
		const dir = await folder()

		const result = await call(context(dir), `${origin}/CON.pdf`)

		expect((result.data as { path: string }).path).toBe(join(dir, 'download.pdf'))
	})

	it('says a sign-in page sent as an image is a page and saves nothing', async () => {
		const origin = await serve({
			'/img.png': {
				type: 'image/png',
				body: '<!doctype html><html><body><h1>Please sign in</h1></body></html>',
			},
		})
		const dir = await folder()

		const result = await call(context(dir), `${origin}/img.png`)

		expect(result.output).toContain('web page, not the file')
		expect(result.output).toContain('Please sign in')
		expect(result.data).toMatchObject({ saved: false })
		expect(await readdir(dir)).toEqual([])
	})

	it('saves a file reached through a redirect on the same site', async () => {
		const origin = await serve({
			'/go': { status: 302, location: '/file.pdf' },
			'/file.pdf': { type: 'application/pdf', body: PDF },
		})
		const dir = await folder()

		const result = await call(context(dir), `${origin}/go`)

		expect((result.data as { path: string }).path).toBe(join(dir, 'file.pdf'))
	})

	it('creates the folder when it does not exist yet', async () => {
		const origin = await serve({ '/a.pdf': { type: 'application/pdf', body: PDF } })
		const dir = join(await folder(), 'tool-results')

		const result = await call(context(dir), `${origin}/a.pdf`)

		expect((result.data as { path: string }).path).toBe(join(dir, 'a.pdf'))
	})

	it('keeps the old refusal, and writes nothing, when the turn keeps no output folder', async () => {
		const origin = await serve({ '/a.pdf': { type: 'application/pdf', body: PDF } })

		const result = await call(context(undefined), `${origin}/a.pdf`)

		expect(result.output).toContain('does not read PDFs')
	})

	it('still turns a text page into markdown', async () => {
		const origin = await serve({ '/p': { type: 'text/html', body: '<h1>Hello</h1><p>world</p>' } })
		const dir = await folder()

		const result = await call(context(dir), `${origin}/p`)

		expect(result.output).toContain('Hello')
		expect(await readdir(dir)).toEqual([])
	})
})

describe('the download cap', () => {
	it('is 100 MiB', () => {
		expect(DEFAULT_CONNECTOR_MAX_DOWNLOAD_BYTES).toBe(100 * 1024 * 1024)
	})

	it('stops the read mid-stream, saves no part of the file, and says so', async () => {
		const origin = await serve({ '/big.bin': { type: 'application/zip', body: ZIP } })
		const provider = new GuardedFetchProvider({ allowPrivateAddresses: true })

		const result = await provider.fetch({ url: `${origin}/big.bin`, binary: { maxBytes: 100 } })

		expect(result.tooLarge).toBe(true)
		expect(result.bytes).toBeUndefined()
	})

	it('returns every byte value unchanged under the cap', async () => {
		const origin = await serve({
			'/all.bin': { type: 'application/octet-stream', body: ALL_BYTES },
		})
		const provider = new GuardedFetchProvider({ allowPrivateAddresses: true })

		const result = await provider.fetch({ url: `${origin}/all.bin`, binary: { maxBytes: 4096 } })

		expect(sha(result.bytes as Uint8Array)).toBe(sha(ALL_BYTES))
		expect(result.body).toBe('')
	})

	it('leaves the text path alone when binary is asked for', async () => {
		const origin = await serve({ '/t': { type: 'text/plain', body: 'héllo' } })
		const provider = new GuardedFetchProvider({ allowPrivateAddresses: true })

		const result = await provider.fetch({ url: `${origin}/t`, binary: { maxBytes: 4096 } })

		expect(result.body).toBe('héllo')
		expect(result.bytes).toBeUndefined()
	})

	it('still refuses a private address with the binary option set', async () => {
		const provider = new GuardedFetchProvider()
		await expect(
			provider.fetch({ url: 'http://127.0.0.1:1/x.pdf', binary: { maxBytes: 10 } }),
		).rejects.toThrow(/Refused/)
	})
})
