import { describe, expect, it, vi } from 'vitest'

import { MCP_MODERN_VERSIONS } from '../../../constants/mcp/index.js'
import type {
	MCPJsonRpcMessage,
	MCPTransport,
	MCPTransportUnion,
	MCPUrlElicitationRequest,
} from '../../../types/connector/index.js'
import { MCPClient } from '../client.js'
import { createMcpEraCache } from '../era.js'
import { MCPHttpStatusError } from '../errors.js'
import { MCP_TASKS_EXTENSION } from '../tasks.js'

/** A server's answer to one request: its result, `{ error }`, or a thrown transport failure. */
type Answer = () => unknown

const page = (url: string) => ({ mode: 'url', message: 'Sign the form first.', url })

const needsPages = (...urls: string[]) => ({
	error: {
		code: -32042,
		message: 'A page is needed first.',
		data: { elicitations: urls.map(page) },
	},
})

const done = { content: [{ type: 'text', text: 'done' }] }

function server(
	answers: Record<string, Answer>,
	options: { person?: 'accept' | 'decline' | 'nobody' } = {},
) {
	const sent: MCPJsonRpcMessage[] = []
	let deliver: ((m: MCPJsonRpcMessage) => void) | undefined
	const all: Record<string, Answer> = {
		'server/discover': () => ({}),
		initialize: () => ({ serverInfo: { name: 'fake' }, capabilities: {} }),
		...answers,
	}
	const transport: MCPTransport = {
		connect: async () => {},
		close: async () => {},
		isConnected: () => true,
		send: async (message) => {
			sent.push(message)
			const answer = message.method ? all[message.method] : undefined
			if (!answer) return
			const answered = answer() as { error?: unknown }
			queueMicrotask(() =>
				deliver?.({
					jsonrpc: '2.0',
					id: message.id,
					...(answered.error ? { error: answered.error } : { result: answered }),
				} as MCPJsonRpcMessage),
			)
		},
		onMessage: (handler) => {
			deliver = handler
		},
		onClose: () => {},
		onError: () => {},
	}
	const asked = vi.fn(async (_request: MCPUrlElicitationRequest) => ({
		action: options.person === 'decline' ? ('decline' as const) : ('accept' as const),
	}))
	const client = new MCPClient({
		serverName: 'fake',
		transport: { type: 'stdio', command: 'noop' } as MCPTransportUnion,
		eraCache: createMcpEraCache(),
		...(options.person === 'nobody' ? {} : { onUrlElicitation: asked }),
	})
	;(client as unknown as { transport: MCPTransport }).transport = transport
	const calls = () => sent.filter((message) => message.method === 'tools/call').length
	const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
	const request = async (id: number, params: Record<string, unknown>) => {
		deliver?.({ jsonrpc: '2.0', id, method: 'elicitation/create', params })
		await settle()
		return sent.find((message) => message.id === id && !message.method)
	}
	return { client, sent, asked, calls, request }
}

describe('a server that asks the person to use a page', () => {
	it('is told this client opens pages only when it has someone to ask', async () => {
		const capabilities = async (person: 'accept' | 'nobody') => {
			const h = server({}, { person })
			await h.client.connect()
			const hello = h.sent.find((message) => message.method === 'initialize')
			return (hello?.params as { capabilities: Record<string, unknown> }).capabilities
		}

		expect(await capabilities('accept')).toMatchObject({ elicitation: { url: {} } })
		expect(await capabilities('nobody')).not.toHaveProperty('elicitation')
	})

	it('has its request put to the person, and only the answer goes back', async () => {
		const h = server({})
		await h.client.connect()

		const reply = await h.request(7, page('https://forms.example/sign'))

		expect(h.asked.mock.calls[0]?.[0]).toMatchObject({
			serverName: 'fake',
			message: 'Sign the form first.',
			url: 'https://forms.example/sign',
		})
		expect(reply?.result).toEqual({ action: 'accept' })
	})

	it.each([
		'http://forms.example/sign',
		'https://someone:secret@forms.example/',
		'file:///etc/hosts',
		'not an address',
	])('is refused for %s without asking anyone', async (url) => {
		const h = server({})
		await h.client.connect()

		const reply = await h.request(1, page(url))

		expect(h.asked).not.toHaveBeenCalled()
		expect(reply?.error?.code).toBe(-32602)
	})
})

describe('a call refused until a page has been used', () => {
	const refusedOnce = (...urls: string[]) => {
		let calls = 0
		return { 'tools/call': () => (++calls === 1 ? needsPages(...urls) : done) }
	}

	it('is made once more when the person has used every page', async () => {
		const h = server(refusedOnce('https://a.example/', 'http://localhost:3000/b'))
		await h.client.connect()

		await expect(h.client.callTool('send')).resolves.toEqual(done)

		expect(h.asked.mock.calls.map(([request]) => [request.url, request.retry])).toEqual([
			['https://a.example/', true],
			['http://localhost:3000/b', true],
		])
		expect(h.calls()).toBe(2)
	})

	it.each([
		['the person declines', 'https://a.example/', 'decline' as const],
		['there is nobody to ask', 'https://a.example/', 'nobody' as const],
		['the page cannot be offered', 'http://forms.example/', 'accept' as const],
	])('stays refused when %s', async (_why, url, person) => {
		const h = server(refusedOnce(url), { person })
		await h.client.connect()

		await expect(h.client.callTool('send')).rejects.toThrow('A page is needed first.')

		expect(h.calls()).toBe(1)
	})

	it('is not made a third time', async () => {
		const h = server({ 'tools/call': () => needsPages('https://a.example/') })
		await h.client.connect()

		await expect(h.client.callTool('send')).rejects.toThrow('A page is needed first.')

		expect(h.calls()).toBe(2)
	})
})

describe('a call the server already took as a task', () => {
	const asTask = (refusal: Answer) => ({
		'server/discover': () => ({
			supportedVersions: [...MCP_MODERN_VERSIONS],
			capabilities: { extensions: { [MCP_TASKS_EXTENSION]: {} } },
		}),
		'tools/call': () => ({
			resultType: 'task',
			taskId: 'T-1',
			status: 'working',
			pollIntervalMs: 100,
		}),
		'tasks/get': refusal,
	})

	it.each([
		['a page', () => needsPages('https://a.example/')],
		[
			'a sign-in',
			() => {
				throw new MCPHttpStatusError('tasks/get', 401, 'Unauthorized', '')
			},
		],
	])('is never made again when its result is refused for %s', async (_what, refusal) => {
		vi.useFakeTimers()
		try {
			const h = server(asTask(refusal))
			await h.client.connect()

			const outcome = h.client.callTool('send').then(
				() => 'answered',
				(error: Error) => error,
			)
			await vi.advanceTimersByTimeAsync(1_000)
			const error = await outcome

			// Neither a `-32042` nor a 401 any more: both would read as "nothing ran".
			expect((error as Error).message).toContain('accepted the call as task "T-1"')
			expect(error).not.toBeInstanceOf(MCPHttpStatusError)
			expect(h.asked).not.toHaveBeenCalled()
			expect(h.calls()).toBe(1)
		} finally {
			vi.useRealTimers()
		}
	})
})
