/**
 * A side chat that answers from the whole conversation, over the real query loop
 * with a scripted model: it may read and nothing else, it carries what the
 * conversation's model was last sent, and it changes nothing.
 */

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type ChatCompletionParams,
	type MessageId,
	MockLLMProvider,
	type SandboxProvider,
	createAssistantMessage,
	createUserMessage,
	generateProjectId,
	generateSessionId,
	generateTenantId,
	generateTopicId,
	getBuiltinTools,
	toolset,
} from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { cliGate } from '../../permissions/read-only-gate.js'
import { M365_PROVIDER_ID } from '../providers/m365-proxy.js'
import {
	type SideConversationDeps,
	SideConversationSource,
	askBesideConversation,
} from './side-conversation.js'

let cwd: string
beforeEach(() => {
	cwd = mkdtempSync(join(tmpdir(), 'namzu-side-chat-'))
	writeFileSync(join(cwd, 'notes.txt'), 'the server listens on port 4100')
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

const tools = getBuiltinTools()

function deps(
	provider: MockLLMProvider,
	over: Partial<SideConversationDeps> = {},
): SideConversationDeps {
	return {
		source: new SideConversationSource(),
		sessionId: generateSessionId(),
		tenantId: generateTenantId(),
		projectId: generateProjectId(),
		topicId: generateTopicId(),
		cwd,
		route: () => ({ provider, model: 'mock-model' }),
		toolsets: [toolset('test', tools)],
		toolNames: tools.map((tool) => tool.name),
		// The conversation’s own gate, with the person’s rules letting every tool through: what is
		// refused here is refused because this is a side chat.
		authorization: cliGate([{ type: 'allow_by_name', toolNames: ['write', 'edit', 'bash'] }]),
		...over,
	}
}

const ask = (
	d: SideConversationDeps,
	over: Partial<Parameters<typeof askBesideConversation>[1]> = {},
) =>
	askBesideConversation(d, {
		question: 'Which port?',
		earlier: [],
		history: () => [],
		signal: new AbortController().signal,
		...over,
	})

const said = (params: ChatCompletionParams) => JSON.stringify(params.messages)

describe('a side question', () => {
	it('reads files and is refused everything that writes or runs', async () => {
		const provider = new MockLLMProvider({
			turns: [
				{
					toolCalls: [
						{ name: 'read', args: { path: 'notes.txt' } },
						{ name: 'write', args: { path: 'made.txt', content: 'x' } },
						{ name: 'bash', args: { command: 'touch ran.txt' } },
						{ name: 'edit', args: { path: 'notes.txt', old_string: '4100', new_string: '1' } },
					],
				},
				{ text: 'Port 4100.' },
			],
		})
		const onActivity = vi.fn()
		expect(await ask(deps(provider), { onActivity })).toBe('Port 4100.')
		expect(said(provider.requests[1] as ChatCompletionParams)).toContain('listens on port 4100')
		expect(existsSync(join(cwd, 'made.txt'))).toBe(false)
		expect(existsSync(join(cwd, 'ran.txt'))).toBe(false)
		expect(onActivity.mock.calls.map(([activity]) => activity)).toEqual([
			{ tool: 'read', detail: 'notes.txt' },
		])
	})

	it('answers from a saved conversation whose messages carry the log’s own ids', async () => {
		const provider = new MockLLMProvider({ responseText: 'Port 4100.' })
		const history = [
			{ ...createUserMessage('start the server'), id: 'msg_from_the_log' as MessageId },
			{ ...createAssistantMessage('It listens on 4100.'), id: 'msg_from_the_log_2' as MessageId },
		]
		expect(await ask(deps(provider), { history: () => history })).toBe('Port 4100.')
		const sent = said(provider.requests[0] as ChatCompletionParams)
		expect(sent).toContain('It listens on 4100.')
		expect(sent).not.toContain('msg_from_the_log')
	})

	it('carries the instructions and tools last sent, without the service’s own web search', async () => {
		const provider = new MockLLMProvider({ responseText: 'Yes.' })
		const d = deps(provider)
		await drain(
			d.source.watch(provider, d.sessionId).chatStream({
				model: 'conversation-model',
				cacheKey: d.sessionId,
				messages: [
					{ role: 'system', content: 'The conversation’s own instructions.' },
					createUserMessage('hello'),
				],
				tools: [{ type: 'function', function: { name: 'write', parameters: {} } }],
				webSearch: {},
			} as unknown as ChatCompletionParams),
		)
		await ask(d, { history: () => [createUserMessage('what the log holds')] })
		const sent = provider.requests[1] as ChatCompletionParams
		expect(sent.model).toBe('conversation-model')
		expect(sent.cacheKey).toBe(d.sessionId)
		expect(sent.tools?.map((tool) => tool.function.name)).toEqual(['write'])
		expect(sent).not.toHaveProperty('webSearch')
		expect(said(sent)).toContain('The conversation’s own instructions.')
		expect(said(sent)).toContain('what the log holds')
	})

	it('sees the reply that is running, with the step that has no result yet', async () => {
		const provider = new MockLLMProvider({
			turns: [
				{ text: 'Running the tests now.', toolCalls: [{ name: 'bash', args: { command: 'pt' } }] },
				{ text: 'Testing.' },
			],
		})
		const d = deps(provider)
		const ended = d.source.turnStarted(d.sessionId)
		await drain(
			d.source.watch(provider, d.sessionId).chatStream({
				model: 'mock-model',
				cacheKey: d.sessionId,
				messages: [createUserMessage('run the tests')],
				tools: [{ type: 'function', function: { name: 'bash', parameters: {} } }],
			} as unknown as ChatCompletionParams),
		)
		const history = vi.fn(() => [])
		await ask(d, { history })
		const sent = said(provider.requests[1] as ChatCompletionParams)
		expect(sent).toContain('run the tests')
		expect(sent).toContain('Running the tests now.')
		expect(sent).toContain('Call started: bash')
		// The log does not hold the running reply yet.
		expect(history).not.toHaveBeenCalled()
		ended()
		await ask(d, { history })
		expect(history).toHaveBeenCalledOnce()
	})

	it('is left to the excerpt on a service that keeps the conversation itself', async () => {
		const provider = new MockLLMProvider({ responseText: 'no' })
		Object.defineProperty(provider, 'id', { value: M365_PROVIDER_ID })
		expect(await ask(deps(provider))).toBeNull()
		expect(provider.requests).toHaveLength(0)
	})

	it('reads inside the conversation’s sandbox', async () => {
		const provider = new MockLLMProvider({ responseText: 'no' })
		const create = vi.fn(async () => {
			throw new Error('no sandbox in this test')
		})
		const sandbox = {
			provider: {
				id: 'test',
				name: 'test',
				environment: 'basic',
				workspaceModes: ['working-directory'],
				create,
			} as unknown as SandboxProvider,
			workspace: 'working-directory' as const,
		}
		expect(await ask(deps(provider, { sandbox }))).toBeUndefined()
		expect(create).toHaveBeenCalledWith(expect.objectContaining({ workingDirectory: cwd }))
		expect(provider.requests).toHaveLength(0)
	})

	it('answers nothing once its question is withdrawn', async () => {
		const provider = new MockLLMProvider({ responseText: 'too late' })
		const withdrawn = new AbortController()
		withdrawn.abort()
		expect(await ask(deps(provider), { signal: withdrawn.signal })).toBeUndefined()
		expect(provider.requests).toHaveLength(0)
	})
})

async function drain(stream: AsyncIterable<unknown>): Promise<void> {
	for await (const _ of stream) {
	}
}
