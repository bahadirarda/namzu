import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider, registerMock } from '../../../provider/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import { createBrowserTools } from '../../../tools/builtins/browser.js'
import type { BrowserHost, BrowserPageInfo } from '../../../types/browser/index.js'
import type { SessionId, TenantId } from '../../../types/ids/index.js'
import { type Message, createUserMessage } from '../../../types/message/index.js'
import type { ChatCompletionParams, StreamChunk } from '../../../types/provider/index.js'
import type { ProjectId, TopicId } from '../../../types/session/ids.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import { drainQuery } from '../index.js'

/**
 * A message the person writes while a `steps` call runs: the kernel hands the
 * tool a look at the waiting message, and the model reads it once, next.
 */
registerMock()

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

class CapturingProvider extends MockLLMProvider {
	readonly sent: Message[][] = []
	override async *chatStream(params: ChatCompletionParams): AsyncIterable<StreamChunk> {
		this.sent.push([...(params.messages as Message[])])
		yield* super.chatStream(params)
	}
}

const page: BrowserPageInfo = {
	origin: 'https://shop.example.com',
	url: 'https://shop.example.com/cart',
	title: 'Your cart',
	tab: 't1',
}

const MESSAGE = 'use the other address'

async function run(arrivesDuring: string | undefined) {
	const workingDirectory = await mkdtemp(join(tmpdir(), 'namzu-browser-steps-'))
	dirs.push(workingDirectory)
	const clicked: string[] = []
	const inbox: Message[] = []
	const host: BrowserHost = {
		id: 'fake-browser',
		capabilities: { engine: 'fake', headless: true, screenshot: true, upload: false },
		observe: async () => ({ page }),
		act: async (action) => {
			const { ref } = action as { ref: string }
			clicked.push(ref)
			if (ref === arrivesDuring) inbox.push(createUserMessage(MESSAGE))
			return { page, message: 'clicked' }
		},
		describeRef: () => ({ role: 'button', name: 'Next' }),
		session: () => ({ profile: 'work', origin: page.origin }),
	}
	const [browser, act] = createBrowserTools(host)
	const provider = new CapturingProvider({
		turns: [
			{
				toolCalls: [
					{
						name: 'browser_act',
						args: {
							action: 'steps',
							origin: page.origin,
							steps: ['e1', 'e2', 'e3', 'e4', 'e5'].map((ref) => ({ action: 'click', ref })),
						},
					},
				],
			},
			{ text: 'done' },
		],
	})
	const result = await drainQuery({
		provider,
		toolsets: [testToolset(browser as ToolDefinition, act as ToolDefinition)],
		turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 200_000, maxIterations: 4 },
		agentId: 'a',
		agentName: 'A',
		messages: [createUserMessage('go')],
		workingDirectory,
		sessionId: '4970651e-37ae-4b4a-92c2-4c52e1428108' as SessionId,
		topicId: 'ce38fa45-e43f-42f8-93fb-3c172e86fbfd' as TopicId,
		projectId: '78c64c0b-4e41-463a-a5a7-b0aa85c33338' as ProjectId,
		tenantId: '2d00498b-cbc5-4c9a-a2bd-ff8eee5dbd80' as TenantId,
		inboundMessages: () => inbox.splice(0),
		operatorWaiting: () => inbox.length > 0,
	})
	const next = (provider.sent[1] ?? [])
		.map((message) => (typeof message.content === 'string' ? message.content : ''))
		.join('\n')
	return { result, clicked, next }
}

describe('a message sent while browser steps run', () => {
	it('stops the steps left, and reaches the model once, right after the call', async () => {
		const { result, clicked, next } = await run('e2')

		expect(result.status).toBe('completed')
		expect(clicked).toEqual(['e1', 'e2'])
		expect(next).toContain('Stopped before step 3 of 5: the person sent a message.')
		expect(next.split(MESSAGE)).toHaveLength(2)
	})

	it('changes nothing where no message waits', async () => {
		const { clicked, next } = await run(undefined)

		expect(clicked).toEqual(['e1', 'e2', 'e3', 'e4', 'e5'])
		expect(next).not.toContain('Stopped before step')
	})
})
