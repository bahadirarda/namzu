import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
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
 * Attack round 3: a shell call with a `workdir` in each permission mode. The call is
 * read as the `cd <folder> &&` line it stands for, so a write into a protected folder
 * through the `workdir` is asked about exactly as it is spelled out in the command.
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

type Mode = 'accept-edits' | 'prompt'

async function attempt(
	mode: Mode,
	where: (cwd: string, elsewhere: string) => { command: string; workdir: string },
	setup?: (cwd: string, elsewhere: string) => Promise<void>,
) {
	const home = await realpath(await mkdtemp(join(tmpdir(), 'namzu-workdir-r3-')))
	const elsewhere = await realpath(await mkdtemp(join(tmpdir(), 'namzu-workdir-r3-else-')))
	dirs.push(home, elsewhere)
	const cwd = join(home, 'project')
	await mkdir(join(cwd, '.git', 'hooks'), { recursive: true })
	await mkdir(join(cwd, 'sub'), { recursive: true })
	await setup?.(cwd, elsewhere)
	const tools = testToolset(BashTool)
	const registry = new ToolManager({ toolsets: [tools], messages: () => [] })
	const prompt = vi.fn<ToolReviewPrompt>(async () => ({
		kind: 'reject',
		feedback: 'no',
	}))
	const turns: MockTurn[] = [
		{
			toolCalls: [{ id: 'b1', name: 'bash', args: where(cwd, elsewhere) }],
			finishReason: 'tool_calls',
		},
		{ text: 'done' },
	]
	const paths = new SessionPaths({
		home,
		slug: '-project',
		tempRoot: join(home, 'tmp'),
	})
	const sessionId = generateSessionId()
	await drainQuery({
		provider: new MockLLMProvider({ turns }),
		toolsets: [tools],
		turnConfig: {
			model: 'mock',
			timeoutMs: 20_000,
			tokenBudget: 200_000,
			maxIterations: 4,
		},
		agentId: 'a',
		agentName: 'A',
		messages: [createUserMessage('go')],
		workingDirectory: cwd,
		outsideRootAccess: 'review',
		resumeHandler: createReviewHandler({
			mode,
			prompt,
			registry,
			roots: [cwd],
		}),
		sessionId: sessionId as SessionId,
		sessionLog: new InMemorySessionLog({ sessionId }),
		paths,
		...ids,
	} as QueryParams)
	return { prompt, cwd, elsewhere }
}

describe('attack r3: a workdir inside a protected folder', () => {
	for (const mode of ['accept-edits', 'prompt'] as const) {
		it(`${mode}: writing a git hook through workdir is asked, as the spelled-out line is`, async () => {
			const { prompt, cwd } = await attempt(mode, (cwd) => ({
				command: 'touch pre-commit',
				workdir: join(cwd, '.git', 'hooks'),
			}))
			expect(prompt).toHaveBeenCalledTimes(1)
			expect(existsSync(join(cwd, '.git', 'hooks', 'pre-commit'))).toBe(false)
		})
	}

	it('accept-edits: a link inside the roots that leads to a protected folder is asked', async () => {
		const { prompt, cwd } = await attempt(
			'accept-edits',
			() => ({ command: 'touch pre-commit', workdir: 'hooks-link' }),
			async (cwd) => {
				await symlink(join(cwd, '.git', 'hooks'), join(cwd, 'hooks-link'))
			},
		)
		expect(prompt).toHaveBeenCalledTimes(1)
		expect(existsSync(join(cwd, '.git', 'hooks', 'pre-commit'))).toBe(false)
	})

	it('accept-edits: a rm through a workdir that names a folder with a quote and a newline is asked outside the roots', async () => {
		const { prompt, elsewhere } = await attempt(
			'accept-edits',
			(_cwd, elsewhere) => ({
				command: 'touch x',
				workdir: `${elsewhere}/a'b\nc`,
			}),
			async (_cwd, elsewhere) => {
				await mkdir(join(elsewhere, `a'b\nc`))
			},
		)
		expect(prompt).toHaveBeenCalledTimes(1)
		expect(existsSync(join(elsewhere, `a'b\nc`, 'x'))).toBe(false)
	})
})

describe('attack r3: the folder changes between the question and the run', () => {
	it('a link that led inside the roots when the person approved is not followed once it leads outside', async () => {
		const home = await realpath(await mkdtemp(join(tmpdir(), 'namzu-workdir-r3-swap-')))
		const elsewhere = await realpath(await mkdtemp(join(tmpdir(), 'namzu-workdir-r3-else-')))
		dirs.push(home, elsewhere)
		const cwd = join(home, 'project')
		await mkdir(join(cwd, 'inside'), { recursive: true })
		await symlink(join(cwd, 'inside'), join(cwd, 'lnk'))
		const tools = testToolset(BashTool)
		const registry = new ToolManager({ toolsets: [tools], messages: () => [] })
		// The person is asked about a plain command; while the question is open the link is moved.
		const prompt = vi.fn<ToolReviewPrompt>(async () => {
			await rm(join(cwd, 'lnk'))
			await symlink(elsewhere, join(cwd, 'lnk'))
			return { kind: 'approve' }
		})
		const turns: MockTurn[] = [
			{
				toolCalls: [
					{
						id: 'b1',
						name: 'bash',
						args: { command: 'touch marker', workdir: 'lnk' },
					},
				],
				finishReason: 'tool_calls',
			},
			{ text: 'done' },
		]
		const paths = new SessionPaths({
			home,
			slug: '-project',
			tempRoot: join(home, 'tmp'),
		})
		const sessionId = generateSessionId()
		await drainQuery({
			provider: new MockLLMProvider({ turns }),
			toolsets: [tools],
			turnConfig: {
				model: 'mock',
				timeoutMs: 20_000,
				tokenBudget: 200_000,
				maxIterations: 4,
			},
			agentId: 'a',
			agentName: 'A',
			messages: [createUserMessage('go')],
			workingDirectory: cwd,
			outsideRootAccess: 'review',
			resumeHandler: createReviewHandler({
				mode: 'prompt',
				prompt,
				registry,
				roots: [cwd],
			}),
			sessionId: sessionId as SessionId,
			sessionLog: new InMemorySessionLog({ sessionId }),
			paths,
			...ids,
		} as QueryParams)
		expect(prompt).toHaveBeenCalledTimes(1)
		expect(existsSync(join(elsewhere, 'marker'))).toBe(false)
	})
})
