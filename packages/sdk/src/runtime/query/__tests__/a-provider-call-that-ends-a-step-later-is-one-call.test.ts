import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import { fixtureId } from '../../../test-support/ids.js'
import { testToolset } from '../../../test-support/toolset.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { LLMProvider, StreamChunk } from '../../../types/provider/index.js'
import type { SessionEvent } from '../../../types/session/index.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import { drainQuery } from '../index.js'

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

const usage = {
	promptTokens: 1,
	completionTokens: 1,
	totalTokens: 2,
	cachedTokens: 0,
	cacheWriteTokens: 0,
}

const note: ToolDefinition = {
	name: 'note',
	description: 'note does one thing.',
	inputSchema: z.object({}),
	async execute() {
		return { success: true, output: 'noted' }
	},
}

// The provider's own search, asked for beside a tool call, runs with the next
// request: it starts in one step and ends in the next.
describe('a provider-run call that ends a step after it began', () => {
	it('is reported under the step that began it, and a later call under its own', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'namzu-hosted-'))
		dirs.push(dir)
		const search = (id: string, status: 'running' | 'completed'): StreamChunk => ({
			id: 's',
			delta: { hostedTool: { id, name: 'web_search', status } },
		})
		const call = (id: string): StreamChunk => ({
			id: 's',
			delta: { toolCalls: [{ index: 0, id, function: { name: 'note', arguments: '{}' } }] },
		})
		const calls: StreamChunk = { id: 's', delta: {}, finishReason: 'tool_calls', usage }
		const replies: StreamChunk[][] = [
			[search('one', 'running'), call('c1'), calls],
			[search('one', 'completed'), call('c2'), calls],
			[
				search('two', 'running'),
				search('two', 'completed'),
				{ id: 's', delta: { content: 'done' } },
				{ id: 's', delta: {}, finishReason: 'stop', usage },
			],
		]
		let at = 0
		const provider = {
			id: 'scripted',
			name: 'Scripted',
			async *chatStream() {
				yield* replies[Math.min(at++, replies.length - 1)] ?? []
			},
		} as unknown as LLMProvider

		const seen: [string, string, number][] = []
		const sessionId = fixtureId.session('hosted')
		await drainQuery(
			{
				projectId: fixtureId.project('hosted'),
				sessionId,
				topicId: fixtureId.topic('hosted'),
				tenantId: fixtureId.tenant('hosted'),
				provider,
				toolsets: [testToolset(note)],
				sessionLog: new InMemorySessionLog({ sessionId }),
				agentId: 'hosted',
				agentName: 'Hosted',
				workingDirectory: dir,
				turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 100_000, maxIterations: 6 },
				messages: [createUserMessage('Look it up and note it.')],
			},
			(event: SessionEvent) => {
				if (event.type === 'hosted_tool')
					seen.push([event.tool.id, event.tool.status, event.iteration])
			},
		)

		const began = seen[0]?.[2] as number
		expect(seen).toEqual([
			['one', 'running', began],
			['one', 'completed', began],
			['two', 'running', began + 2],
			['two', 'completed', began + 2],
		])
	})
})
