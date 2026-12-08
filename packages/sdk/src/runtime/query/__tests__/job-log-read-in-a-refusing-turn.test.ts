import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider, registerMock } from '../../../provider/index.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import { ReadFileTool } from '../../../tools/builtins/read-file.js'
import { ToolManager } from '../../../toolsets/manager.js'
import { type Message, createUserMessage } from '../../../types/message/index.js'
import type { ProjectId, TenantId, TopicId } from '../../../types/session/ids.js'
import { generateSessionId } from '../../../utils/id.js'
import { privateTempRootPath } from '../../../utils/temp.js'
import { type QueryParams, drainQuery } from '../index.js'
import { createReviewHandler } from '../review-policy.js'

/**
 * A turn that refuses paths outside its roots still lets `read` open this
 * session's own background job output file, by its exact path.
 */

registerMock()

const NOTE = 'WALL: the setting permissions.outsideRoot is refuse.'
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

const texts = (messages: readonly Message[]): string =>
	messages
		.filter((m) => m.role === 'tool' && typeof m.content === 'string')
		.map((m) => m.content as string)
		.join('\n')

async function run(file: (jobs: string) => string) {
	const base = await mkdtemp(join(tmpdir(), 'namzu-job-log-turn-'))
	dirs.push(base)
	const cwd = join(base, 'project')
	// The scratch folder must sit in the private temporary folder, and it is not a
	// root of the file tools until a first call has been made: the job log is read
	// by its exact path regardless.
	const scratch = join(privateTempRootPath(), `job-log-turn-${randomUUID()}`)
	dirs.push(scratch)
	await mkdir(cwd)
	const jobs = join(scratch, 'jobs')
	await mkdir(jobs, { recursive: true, mode: 0o700 })
	await writeFile(join(jobs, 'b0abc12de.log'), 'progress 42%\r')
	await writeFile(join(jobs, 'notes.txt'), 'SECRET_ONE\n')
	const toolsets = testToolset(ReadFileTool)
	const registry = new ToolManager({ toolsets: [toolsets], messages: () => [] })
	const sessionId = generateSessionId()
	const sessionLog = new InMemorySessionLog({ sessionId })
	const result = await drainQuery({
		provider: new MockLLMProvider({
			turns: [
				{
					toolCalls: [{ id: 'c1', name: 'read', args: { path: file(jobs) } }],
					finishReason: 'tool_calls',
				},
				{ text: 'done' },
			],
		}),
		toolsets: [toolsets],
		turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 200_000, maxIterations: 4 },
		agentId: 'a',
		agentName: 'A',
		messages: [createUserMessage('go')],
		workingDirectory: cwd,
		scratchpadDirectory: scratch,
		outsideRootAccess: 'refuse',
		outsideRootRefusal: NOTE,
		resumeHandler: createReviewHandler({ mode: 'bypass', registry }),
		sessionId,
		sessionLog,
		...ids,
	} as QueryParams)
	return texts(result.messages)
}

describe('read of a job output file in a turn that refuses outside paths', () => {
	it('opens the job log', async () => {
		const out = await run((jobs) => join(jobs, 'b0abc12de.log'))
		expect(out).toContain('progress 42%')
		expect(out).not.toContain(NOTE)
	})
	it("refuses another session's job log and a cleaned session's log", async () => {
		const other = join(privateTempRootPath(), `job-log-other-${randomUUID()}`)
		dirs.push(other)
		await mkdir(join(other, 'jobs'), { recursive: true, mode: 0o700 })
		await writeFile(join(other, 'jobs', 'b0abc12de.log'), 'OTHER_SESSION\r')
		const foreign = await run(() => join(other, 'jobs', 'b0abc12de.log'))
		expect(foreign).toContain(NOTE)
		expect(foreign).not.toContain('OTHER_SESSION')

		const cleaned = await run((jobs) => join(jobs, 'b0gone000.log'))
		expect(cleaned).not.toContain('progress 42%')
	})
})
