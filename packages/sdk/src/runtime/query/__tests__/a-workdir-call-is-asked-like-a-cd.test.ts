import { mkdir, mkdtemp, realpath, symlink, writeFile } from 'node:fs/promises'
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
 * The shell tool's `workdir` is read by the permission check as the
 * `cd <folder> &&` line it stands for. A folder inside the session's folders
 * runs without a question; one outside them is asked about exactly as a `cd`
 * to it would be, and a folder that is not there is refused before anyone is
 * asked. Without this, a `workdir` would be a way to start a command anywhere
 * with no question.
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

async function run(input: {
	readonly command: string
	readonly workdir?: (where: { cwd: string; elsewhere: string }) => string
	readonly link?: boolean
	readonly planted?: boolean
	readonly commandFor?: (where: { cwd: string; elsewhere: string }) => string
}) {
	const home = await mkdtemp(join(tmpdir(), 'namzu-workdir-home-'))
	const elsewhere = await realpath(await mkdtemp(join(tmpdir(), 'namzu-workdir-else-')))
	dirs.push(home, elsewhere)
	const cwd = join(home, 'project')
	await mkdir(join(cwd, 'sub'), { recursive: true })
	if (input.planted) {
		// A folder that looks like a repository's own directory, with a setting that runs a program.
		const planted = join(cwd, 'sub')
		await mkdir(join(planted, 'objects'), { recursive: true })
		await mkdir(join(planted, 'refs'), { recursive: true })
		await writeFile(join(planted, 'HEAD'), 'ref: refs/heads/main\n')
		await writeFile(join(planted, 'config'), '[core]\n\tfsmonitor = touch /tmp/namzu-planted\n')
	}
	if (input.link) await symlink(elsewhere, join(cwd, 'link'))
	const tools = testToolset(BashTool)
	const registry = new ToolManager({ toolsets: [tools], messages: () => [] })
	const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'reject', feedback: 'no' }))
	const call: MockTurn = {
		toolCalls: [
			{
				id: 'b1',
				name: 'bash',
				args: {
					command: input.commandFor?.({ cwd, elsewhere }) ?? input.command,
					...(input.workdir ? { workdir: input.workdir({ cwd, elsewhere }) } : {}),
				},
			},
		],
		finishReason: 'tool_calls',
	}
	const paths = new SessionPaths({ home, slug: '-project', tempRoot: join(home, 'tmp') })
	const sessionId = generateSessionId()
	const result = await drainQuery({
		provider: new MockLLMProvider({ turns: [call, { text: 'done' }] }),
		toolsets: [tools],
		turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 200_000, maxIterations: 4 },
		agentId: 'a',
		agentName: 'A',
		messages: [createUserMessage('go')],
		workingDirectory: cwd,
		outsideRootAccess: 'review',
		resumeHandler: createReviewHandler({ mode: 'prompt', prompt, registry }),
		sessionId: sessionId as SessionId,
		sessionLog: new InMemorySessionLog({ sessionId }),
		paths,
		...ids,
	} as QueryParams)
	const texts = result.messages
		.filter((m) => m.role === 'tool' && typeof m.content === 'string')
		.map((m) => m.content as string)
		.join('\n')
	return { prompt, texts, cwd, elsewhere }
}

describe('a shell call with a workdir', () => {
	// The baseline the next tests are held to: whatever a cd to the folder is asked.
	it('is asked exactly when the same cd would be', async () => {
		const viaCd = await run({
			command: '',
			commandFor: ({ elsewhere }) => `cd ${elsewhere} && pwd`,
		})
		const viaWorkdir = await run({ command: 'pwd', workdir: ({ elsewhere }) => elsewhere })
		expect(viaWorkdir.prompt.mock.calls.length).toBe(viaCd.prompt.mock.calls.length)
	})

	it('inside the session folders runs there and asks nothing for a read-only command', async () => {
		const { prompt, texts, cwd } = await run({ command: 'pwd', workdir: () => 'sub' })
		expect(prompt).not.toHaveBeenCalled()
		expect(texts).toContain(join(await realpath(cwd), 'sub'))
	})

	it('outside the session folders is asked about like a cd, and does not run when refused', async () => {
		const { prompt, texts, elsewhere } = await run({
			command: 'pwd',
			workdir: ({ elsewhere }) => elsewhere,
		})
		expect(prompt).toHaveBeenCalledTimes(1)
		expect(texts).not.toContain(elsewhere)
	})

	it('a relative path that climbs out of the session folders is asked about too', async () => {
		const { prompt } = await run({ command: 'ls', workdir: () => '../..' })
		expect(prompt).toHaveBeenCalledTimes(1)
	})

	it('a folder that is not there is refused before anyone is asked', async () => {
		const { prompt, texts } = await run({ command: 'pwd', workdir: () => 'nowhere' })
		expect(prompt).not.toHaveBeenCalled()
		expect(texts).toContain('does not exist. Nothing ran.')
	})

	// A link inside the folders that points out of them: the check must see where it leads, as it does for a cd.
	it('a link inside the session folders that leads outside is asked about like the same cd', async () => {
		const viaCd = await run({ command: '', link: true, commandFor: () => 'cd link && pwd' })
		const viaWorkdir = await run({ command: 'pwd', link: true, workdir: () => 'link' })
		expect(viaCd.prompt).toHaveBeenCalledTimes(1)
		expect(viaWorkdir.prompt.mock.calls.length).toBe(viaCd.prompt.mock.calls.length)
		expect(viaWorkdir.texts).not.toContain(viaWorkdir.elsewhere)
	})

	// A repository planted in a folder inside the roots asks for `cd <folder> && git ...`; a workdir must not skip that.
	it('git in a folder that looks like a repository is asked about like the same cd', async () => {
		const viaCd = await run({
			command: '',
			planted: true,
			commandFor: () => 'cd sub && git status',
		})
		const viaWorkdir = await run({ command: 'git status', planted: true, workdir: () => 'sub' })
		expect(viaCd.prompt).toHaveBeenCalledTimes(1)
		expect(viaWorkdir.prompt).toHaveBeenCalledTimes(1)
	})
})
