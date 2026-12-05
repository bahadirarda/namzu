import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'

import { pinnedFetch } from '../guarded-fetch.js'

describe('a server that answers with a status outside 200 to 599', () => {
	const servers: ReturnType<typeof createServer>[] = []
	afterEach(() => {
		for (const server of servers.splice(0)) server.close()
	})

	async function serve(status: number): Promise<number> {
		const server = createServer((_req, res) => {
			res.writeHead(status, { 'content-type': 'text/html' })
			res.end('<html>no</html>')
		})
		servers.push(server)
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
		return (server.address() as AddressInfo).port
	}

	it('pinnedFetch hands back the status instead of throwing out of the socket callback', async () => {
		const port = await serve(999)
		const response = await pinnedFetch(new URL(`http://linked.invalid:${port}/c`), {}, [
			'127.0.0.1',
		])
		expect(response.status).toBe(999)
		expect(response.ok).toBe(false)
		expect(await response.text()).toBe('<html>no</html>')
	})
})
