import { describe, expect, it } from 'vitest'

import { ACP_PERMISSION_CAPABILITY } from '../../../constants/acp/index.js'
import { HostCommandRegistry } from '../../../registry/command/index.js'
import { createToolPresenter } from '../../../registry/tool/presentation.js'
import { framePastedMessages } from '../../../runtime/query/pasted-frames.js'
import { ToolManager } from '../../../toolsets/manager.js'
import type { MCPJsonRpcMessage } from '../../../types/connector/mcp.js'
import { type UserMessage, createUserMessage } from '../../../types/message/index.js'
import { ACPServer, type AcpAgentGateway } from '../server.js'

/** A host that writes a prompt from news it watches says so beside the words, not in them. */

const SESSION = '7532c215-cbb2-46ec-9aaf-02bc9c60d6af'

async function prompted(notice: unknown) {
	const sent: MCPJsonRpcMessage[] = []
	const asked: Parameters<AcpAgentGateway['prompt']>[0][] = []
	let deliver: (message: MCPJsonRpcMessage) => void = () => {}
	const server = new ACPServer({
		transport: {
			connect: async () => {},
			close: async () => {},
			send: async (message) => {
				sent.push(message)
			},
			onMessage: (handler) => {
				deliver = handler
			},
			onClose: () => {},
			onError: () => {},
			isConnected: () => true,
		},
		gateway: {
			prompt: async (request) => {
				asked.push(request)
				return { stopReason: 'end_turn' }
			},
		},
		commands: new HostCommandRegistry(),
		presenter: createToolPresenter(new ToolManager({ toolsets: [], messages: () => [] })),
		agentInfo: { name: 'namzu', version: '0.0.0-test' },
		newSessionId: () => SESSION,
	})
	await server.start()
	const call = async (id: number, method: string, params: unknown) => {
		deliver({ jsonrpc: '2.0', id, method, params: params as Record<string, unknown> })
		await new Promise((resolve) => setImmediate(resolve))
	}
	await call(1, 'initialize', { capabilities: [ACP_PERMISSION_CAPABILITY] })
	await call(2, 'session/new', {})
	await call(3, 'session/prompt', {
		sessionId: SESSION,
		prompt: 'Fix the checks.',
		...(notice === undefined ? {} : { notice }),
	})
	return { asked, reply: sent.find((message) => message.id === 3) }
}

describe('a prompt’s notice', () => {
	it('reaches the gateway as it was said', async () => {
		const notice = { kind: 'pull-request', news: ['checks', 'comments'] }
		const { asked } = await prompted(notice)
		expect(asked[0]?.notice).toEqual(notice)
		expect(asked[0]?.prompt).toBe('Fix the checks.')
	})

	it('is left out where none was said', async () => {
		const { asked } = await prompted(undefined)
		expect(asked[0] && 'notice' in asked[0]).toBe(false)
	})

	it.each([
		['a text', 'pull-request'],
		['no kind', { news: [] }],
		['words that are not words', { kind: 'pull-request', news: [1] }],
		['a text in place of a word', { kind: 'pull-request', news: ['x'.repeat(65)] }],
	])('refuses %s', async (_label, notice) => {
		const { asked, reply } = await prompted(notice)
		expect(asked).toEqual([])
		expect(reply?.error?.message).toContain('Invalid prompt notice.')
	})

	it('changes nothing of what the model is sent', () => {
		const plain = createUserMessage('Fix the checks.')
		const noted: UserMessage = { ...plain, notice: { kind: 'pull-request', news: ['checks'] } }
		const [request] = framePastedMessages([noted]) as UserMessage[]
		expect(request?.content).toBe(plain.content)
	})
})
