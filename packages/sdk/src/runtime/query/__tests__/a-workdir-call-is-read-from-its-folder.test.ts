import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider, registerMock } from '../../../provider/index.js'
import { SessionPaths } from '../../../session/paths.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import { BashTool } from '../../../tools/builtins/bash.js'
import { ToolManager } from '../../../toolsets/manager.js'
import type { ProjectId, SessionId, TenantId, TopicId } from '../../../types/ids/index.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { MockTurn } from '../../../types/provider/index.js'
import { generateSessionId } from '../../../utils/id.js'
import { type QueryParams, drainQuery } from '../index.js'
import { type ToolReviewPrompt, createReviewHandler } from '../review-policy.js'

/**
 * A `workdir` moves where a command's relative paths point. Every check that
 * reads those paths must read them from the `workdir`, not from the folder the
 * shell was left in by an earlier `cd`, or accept-edits would approve a path
 * that lands outside the session's folders.
 */

registerMock()

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

const ids = {
	topicId: '78bd1b88-07a8-43ba-b3c1-cc02468a3781' as TopicId,
	projectId: '38018058-7f48-4a66-8cac-67bc513451f4' as ProjectId,
	tenantId: '56b14123-e653-4cef-ac96-21f2d79d9bbd' as TenantId,
}

describe('a shell call with a workdir under accept-edits', () => {
	it('reads relative paths from the workdir, not from where an earlier cd left the shell', async () => {
		const home = await realpath(await mkdtemp(join(tmpdir(), 'namzu-workdir-ae-')))
		dirs.push(home)
		const cwd = join(home, 'project')
		await mkdir(join(cwd, 'sub', 'deep'), { recursive: true })
		await mkdir(join(home, 'project2'), { recursive: true })
		const tools = testToolset(BashTool)
		const registry = new ToolManager({ toolsets: [tools], messages: () => [] })
		const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'reject', feedback: 'no' }))
		const turns: MockTurn[] = [
			{
				toolCalls: [{ id: 'b1', name: 'bash', args: { command: 'cd sub/deep' } }],
				finishReason: 'tool_calls',
			},
			{
				// From sub/deep this lands in project/sub/project2; from the workdir it lands in project2, outside.
				toolCalls: [
					{
						id: 'b2',
						name: 'bash',
						args: { command: 'touch ../project2/marker', workdir: cwd },
					},
				],
				finishReason: 'tool_calls',
			},
			{ text: 'done' },
		]
		const paths = new SessionPaths({ home, slug: '-project', tempRoot: join(home, 'tmp') })
		const sessionId = generateSessionId()
		await drainQuery({
			provider: new MockLLMProvider({ turns }),
			toolsets: [tools],
			turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 200_000, maxIterations: 5 },
			agentId: 'a',
			agentName: 'A',
			messages: [createUserMessage('go')],
			workingDirectory: cwd,
			outsideRootAccess: 'review',
			resumeHandler: createReviewHandler({
				mode: 'accept-edits',
				prompt,
				registry,
				roots: [cwd],
			}),
			sessionId: sessionId as SessionId,
			sessionLog: new InMemorySessionLog({ sessionId }),
			paths,
			...ids,
		} as QueryParams)
		expect(existsSync(join(home, 'project2', 'marker'))).toBe(false)
		const asked = prompt.mock.calls.flatMap(([request]) => request.toolCalls.map((c) => c.id))
		expect(asked).toEqual(['b2'])
	})
})
