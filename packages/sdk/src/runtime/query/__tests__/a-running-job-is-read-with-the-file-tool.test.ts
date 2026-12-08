import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import { JobTool } from '../../../tools/builtins/job.js'
import { WaitForJobTool } from '../../../tools/builtins/wait-for-job.js'
import { defineTool } from '../../../tools/defineTool.js'
import {
	generateProjectId,
	generateSessionId,
	generateTenantId,
	generateTopicId,
} from '../../../utils/id.js'
import { privateTempRootPath } from '../../../utils/temp.js'
import { BackgroundJobRegistry } from '../../jobs/registry.js'
import { drainQuery } from '../index.js'

/**
 * Guard tests: where a background job's output is saved to a file, the model is
 * not offered a tool that reads or waits on a running job. It reads the file with
 * the ordinary `read` tool and ends its turn; the exit wakes it.
 */

const dirs: string[] = []
let base: string

beforeEach(async () => {
	base = await mkdtemp(join(tmpdir(), 'namzu-job-tools-'))
	dirs.push(base)
	vi.stubEnv('NAMZU_TMPDIR', base)
})
afterEach(async () => {
	vi.unstubAllEnvs()
	await removeTempDirs(dirs)
	dirs.length = 0
})

const stopTask = defineTool({
	name: 'stop_task',
	description: 'stops work',
	inputSchema: z.object({ id: z.string() }),
	category: 'custom',
	permissions: [],
	readOnly: false,
	destructive: false,
	concurrencySafe: false,
	execute: async () => ({ success: true, output: 'stopped' }),
})

async function offered(
	extra: Record<string, unknown>,
	tools = [stopTask, JobTool, WaitForJobTool],
) {
	const sessionId = generateSessionId()
	const provider = new MockLLMProvider({ turns: [{ text: 'done' }] })
	await drainQuery({
		provider,
		toolsets: [testToolset(...tools)],
		agentId: 'a',
		agentName: 'A',
		messages: [{ role: 'user', content: 'go' }],
		workingDirectory: base,
		projectId: generateProjectId(),
		sessionId,
		sessionLog: new InMemorySessionLog({ sessionId }),
		tenantId: generateTenantId(),
		topicId: generateTopicId(),
		turnConfig: { model: 'mock', maxIterations: 4, tokenBudget: 200_000, timeoutMs: 20_000 },
		backgroundJobs: new BackgroundJobRegistry(),
		...extra,
	} as never)
	return (provider.requests[0]?.tools ?? []).map((tool) => tool.function.name)
}

const withScratch = () => ({
	scratchpadDirectory: join(privateTempRootPath(), 'ephemeral', generateSessionId(), 'scratchpad'),
})

describe('the tools a turn with background jobs offers', () => {
	it('leave out job and wait_for_job when the output is saved to a file and a stop tool takes a job id', async () => {
		const names = await offered(withScratch())
		expect(names).toContain('stop_task')
		expect(names).not.toContain('job')
		expect(names).not.toContain('wait_for_job')
	})

	it('keep them where there is no file to read: no scratch folder', async () => {
		const names = await offered({})
		expect(names).toContain('job')
		expect(names).toContain('wait_for_job')
	})

	it('keep them where nothing else can stop a job', async () => {
		const names = await offered(withScratch(), [JobTool, WaitForJobTool])
		expect(names).toContain('job')
		expect(names).toContain('wait_for_job')
	})

	it('keep them when stop_task is denied for the turn, so a job can still be stopped', async () => {
		const names = await offered({ ...withScratch(), deniedTools: ['stop_task'] })
		expect(names).not.toContain('stop_task')
		expect(names).toContain('job')
	})

	it('keep them when the turn names its tools and stop_task is not among them', async () => {
		const names = await offered({ ...withScratch(), allowedTools: ['job', 'wait_for_job'] })
		expect(names).not.toContain('stop_task')
		expect(names).toContain('job')
		expect(names).toContain('wait_for_job')
	})

	it('keep them when the host asks for them, for a caller written before the file was the way to read', async () => {
		const names = await offered({ ...withScratch(), exposeJobTools: true })
		expect(names).toContain('job')
		expect(names).toContain('wait_for_job')
	})
})
