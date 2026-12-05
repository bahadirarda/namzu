import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'

import { pinnedFetch } from '../guarded-fetch.js'

describe('a server whose compressed body is corrupt', () => {
	const servers: ReturnType<typeof createServer>[] = []
	const uncaught: unknown[] = []
	const onUncaught = (error: unknown) => uncaught.push(error)
	afterEach(() => {
		process.off('uncaughtException', onUncaught)
		for (const server of servers.splice(0)) server.close()
	})

	for (const encoding of ['gzip', 'br', 'deflate']) {
		it(`${encoding}: the reader gets an error and nothing escapes the socket`, async () => {
			process.on('uncaughtException', onUncaught)
			const server = createServer((_req, res) => {
				res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': encoding })
				res.end(Buffer.from('this is not a compressed stream at all'))
			})
			servers.push(server)
			await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
			const port = (server.address() as AddressInfo).port
			const response = await pinnedFetch(new URL(`http://decode.invalid:${port}/`), {}, [
				'127.0.0.1',
			])
			await expect(response.text()).rejects.toThrow()
			expect(uncaught).toEqual([])
		})
	}

	// A 1xx is an interim answer: the HTTP client waits past it for the final status, and
	// a server that never sends one is ended by the fetch deadline, so only final statuses
	// outside the range are read here.
	for (const status of [600, 999]) {
		it(`status ${status} comes back as data`, async () => {
			process.on('uncaughtException', onUncaught)
			const server = createServer((_req, res) => {
				res.writeHead(status, { 'content-type': 'text/plain' })
				res.end('x')
			})
			servers.push(server)
			await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
			const port = (server.address() as AddressInfo).port
			const response = await pinnedFetch(new URL(`http://range.invalid:${port}/`), {}, [
				'127.0.0.1',
			])
			expect(response.status).toBe(status)
			expect(uncaught).toEqual([])
		})
	}
})
