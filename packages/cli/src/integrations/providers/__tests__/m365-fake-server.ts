/**
 * A stand-in for the Microsoft 365 proxy: node:http on an ephemeral loopback
 * port. It never reaches a real proxy or Microsoft. It speaks the shape the
 * proxy documents: `/health`, `/v1/models`, `/v1/chat/completions` with SSE or
 * a plain reply, one tool call, and the four error codes as HTTP 422.
 */

import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeProxyOptions {
	/** Require `Authorization: Bearer <key>` everywhere except `/health`. */
	readonly key?: string
	/** `/health` answers 404, like a proxy version without it. */
	readonly noHealth?: boolean
	/** Model ids `/v1/models` lists; `null` makes the route fail. */
	readonly models?: readonly string[] | null
	/** Answer every chat request with this error code (HTTP 422). */
	readonly errorCode?: string
	/** Answer every chat request with 401 and this code, as when the proxy's sign-in ran out. */
	readonly authError?: string
	/** Reply to a chat request with one tool call instead of text. */
	readonly toolCall?: { readonly name: string; readonly args: string }
}

export interface FakeProxy {
	readonly url: string
	readonly origin: string
	/** Every chat request body received, parsed. */
	readonly chatBodies: Record<string, unknown>[]
	readonly chatAuth: (string | undefined)[]
	close(): Promise<void>
}

function readBody(req: IncomingMessage): Promise<string> {
	return new Promise((resolve) => {
		let text = ''
		req.on('data', (chunk: Buffer) => {
			text += chunk.toString('utf8')
		})
		req.on('end', () => resolve(text))
	})
}

function json(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { 'content-type': 'application/json' })
	res.end(JSON.stringify(body))
}

export async function startFakeProxy(options: FakeProxyOptions = {}): Promise<FakeProxy> {
	const chatBodies: Record<string, unknown>[] = []
	const chatAuth: (string | undefined)[] = []
	const server: Server = createServer(async (req, res) => {
		const path = req.url ?? ''
		if (path === '/health') {
			if (options.noHealth) return json(res, 404, { error: 'not found' })
			return json(res, 200, { ok: true })
		}
		if (options.key && req.headers.authorization !== `Bearer ${options.key}`)
			return json(res, 401, {
				error: { message: 'bad key', type: 'invalid_request_error', code: 'invalid_api_key' },
			})
		if (path === '/v1/models') {
			if (options.models === null) return json(res, 500, { error: 'no list' })
			const ids = options.models ?? ['gpt-5.5-think-deeper', 'm365-copilot']
			return json(res, 200, { object: 'list', data: ids.map((id) => ({ id, object: 'model' })) })
		}
		if (path === '/v1/chat/completions' && req.method === 'POST') {
			const body = JSON.parse(await readBody(req)) as Record<string, unknown>
			chatBodies.push(body)
			chatAuth.push(req.headers.authorization)
			if (options.authError)
				return json(res, 401, {
					error: { message: 'sign in', type: 'invalid_request_error', code: options.authError },
				})
			if (options.errorCode)
				return json(res, 422, {
					error: {
						message: `proxy says ${options.errorCode}`,
						type: 'invalid_request_error',
						code: options.errorCode,
					},
				})
			const delta = options.toolCall
				? {
						tool_calls: [
							{
								index: 0,
								id: 'call_1',
								type: 'function',
								function: { name: options.toolCall.name, arguments: options.toolCall.args },
							},
						],
					}
				: { content: 'Hello from the fake proxy' }
			const finish = options.toolCall ? 'tool_calls' : 'stop'
			if (body.stream === true) {
				res.writeHead(200, { 'content-type': 'text/event-stream' })
				const frame = (value: unknown) => res.write(`data: ${JSON.stringify(value)}\n\n`)
				frame({ id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta }] })
				frame({
					id: 'c1',
					object: 'chat.completion.chunk',
					choices: [{ index: 0, delta: {}, finish_reason: finish }],
				})
				res.write('data: [DONE]\n\n')
				return res.end()
			}
			return json(res, 200, {
				id: 'c1',
				object: 'chat.completion',
				model: body.model,
				choices: [
					{
						index: 0,
						message: { role: 'assistant', content: 'Hello from the fake proxy', ...delta },
						finish_reason: finish,
					},
				],
			})
		}
		return json(res, 404, { error: 'not found' })
	})
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
	const port = (server.address() as AddressInfo).port
	return {
		url: `http://127.0.0.1:${port}/v1`,
		origin: `http://127.0.0.1:${port}`,
		chatBodies,
		chatAuth,
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections()
				server.close(() => resolve())
			}),
	}
}
