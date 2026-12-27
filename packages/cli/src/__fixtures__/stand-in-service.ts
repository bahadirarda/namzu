/**
 * One local server standing in for every model service, and a `fetch` that sends every request to
 * it. It records which address the request was meant for and which key or token it carried, and
 * refuses it, so a test can prove where a credential went without any real service being asked.
 */

import { type IncomingMessage, type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface SentRequest {
	/** The origin the request was addressed to, before it was brought here. */
	readonly to: string
	readonly path: string
	/** `x-api-key`, the `authorization` bearer and `x-goog-api-key`, in that order, as present. */
	readonly credentials: readonly string[]
}

export interface StandInService {
	readonly requests: SentRequest[]
	/** Give this to `vi.stubGlobal('fetch', …)` before anything builds a client. */
	readonly fetch: typeof globalThis.fetch
	close(): Promise<void>
}

const TO = 'x-stand-in-to'

function credentialsOf(request: IncomingMessage): string[] {
	const bearer = request.headers.authorization?.replace(/^Bearer /, '')
	return [request.headers['x-api-key'], bearer, request.headers['x-goog-api-key']].filter(
		(value): value is string => typeof value === 'string' && value.length > 0,
	)
}

export async function startStandInService(): Promise<StandInService> {
	const requests: SentRequest[] = []
	const real = globalThis.fetch
	const server: Server = createServer((request, response) => {
		requests.push({
			to: String(request.headers[TO] ?? ''),
			path: (request.url ?? '').split('?')[0] ?? '',
			credentials: credentialsOf(request),
		})
		request.resume()
		response.writeHead(401, { 'content-type': 'application/json' })
		response.end(JSON.stringify({ error: { message: 'stand-in', code: 401 } }))
	})
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
	const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
	return {
		requests,
		fetch: async (input, init) => {
			const asked = input instanceof Request ? input : undefined
			const url = new URL(asked ? asked.url : String(input))
			const headers = new Headers(init?.headers ?? asked?.headers)
			headers.set(TO, url.origin)
			return real(`${base}${url.pathname}${url.search}`, {
				method: init?.method ?? asked?.method ?? 'GET',
				headers,
				...(typeof init?.body === 'string' ? { body: init.body } : {}),
				...(init?.signal ? { signal: init.signal } : {}),
			})
		},
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections()
				server.close(() => resolve())
			}),
	}
}
