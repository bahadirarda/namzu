import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type ChatCompletionParams,
	FileTaskStore,
	type LLMProvider,
	MockLLMProvider,
	type MockTurn,
	TeamStore,
} from '@namzu/sdk'
import { afterEach, expect, it } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import { teamNameFor } from '../../teams/runner.js'
import { subagentParentFixture } from '../__fixtures__/parent.js'
import { type SubagentMessage, createSubagentRuntime } from '../runtime.js'

// The lead is a live session whatever a window shows. A teammate's or thread's report to it is never
// refused for lack of a viewer and never lost: it waits for the first listener that attaches, once.

const roots: string[] = []
afterEach(() => {
	for (const root of roots.splice(0)) removeTempDir(root)
})

// The history lookup every turn makes is answered distinctly from the worker's own turns.
const LOOKUP = '{"mode":"direct","time":"unspecified","termIds":[],"basis":[]}'

async function setup() {
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-lead-report-'))
	roots.push(cwd)
	const parent = await subagentParentFixture(cwd)
	const store = new TeamStore({ rootDir: join(cwd, 'teams') })
	const tasks = new FileTaskStore({
		listId: teamNameFor(String(parent.scope.sessionId)),
		rootDir: join(cwd, 'tasks'),
	})
	const requests: ChatCompletionParams[] = []
	const waiters: (() => void)[] = []
	const toolOutputs: string[] = []
	const script = (params: ChatCompletionParams): MockTurn => {
		requests.push(params)
		if (requests.length > 30) return { text: 'script ran away' }
		const first = String(params.messages[0]?.content ?? '')
		if (first.includes('Resolve a conversation-history search query')) return { text: LOOKUP }
		const results = params.messages.filter((m) => m.role === 'tool')
		for (const result of results) toolOutputs.push(String(result.content))
		if (JSON.stringify(params.messages).includes('Report in') && results.length === 0)
			return {
				toolCalls: [
					{
						id: 'say',
						name: 'send_message',
						args: { to: 'lead', summary: 'herb poem', message: 'The herb poem is done' },
					},
				],
			}
		return { text: 'finished' }
	}
	const runtime = await createSubagentRuntime({
		cwd,
		model: 'mock',
		resolveParent: parent.resolveParent,
		buildTools: () => [],
		backgroundByDefault: true,
		ephemeral: true,
		resolveResumeHandler: () => async () => ({ action: 'approve_tools' }),
		teams: {
			enabled: () => ({ enabled: true, source: 'setting' }),
			limits: () => ({ maxTeammates: 5, idleExitMinutes: 30, shutdownGraceSeconds: 20 }),
			store,
			taskStoreFor: () => tasks,
			setTimer: () => 0,
			clearTimer: () => {},
		},
		buildProvider: () => {
			const mock = new MockLLMProvider({ nextTurn: script })
			return {
				id: 'worker',
				name: 'Worker',
				chatStream: (params) => mock.chatStream(params),
			} satisfies LLMProvider
		},
	})
	// A teammate that reported to the lead gets no second completion notice, so the end of its turn
	// is read from the team: it is idle again.
	runtime.team?.subscribe(() => {
		if (runtime.team?.members().some((member) => member.state === 'idle'))
			for (const wake of waiters.splice(0)) wake()
	})
	const context = {
		sessionId: parent.scope.sessionId,
		turnId: parent.scope.turnId,
		workingDirectory: cwd,
		abortSignal: new AbortController().signal,
		env: {},
		log() {},
	} as never
	return {
		runtime,
		context,
		toolOutputs,
		next: () => new Promise<void>((resolve) => waiters.push(resolve)),
	}
}

it('does not refuse a report to the lead when nothing is attached, and hands it to the first listener once', async () => {
	const t = await setup()
	try {
		const done = t.next()
		await t.runtime.agentTool.execute(
			{ description: 'poet works', prompt: 'Report in with the poem', name: 'poet' },
			t.context,
		)
		await done
		// The teammate's send_message was not refused.
		expect(t.toolOutputs.join('\n')).toContain('Sent to the lead')
		expect(t.toolOutputs.join('\n')).not.toContain('Not sent')
		// A viewer that attaches later hears it, exactly once.
		const heard: SubagentMessage[] = []
		const off = t.runtime.onChildMessage((message) => heard.push(message))
		expect(heard).toHaveLength(1)
		expect(heard[0]).toMatchObject({
			agentId: 'poet',
			text: 'The herb poem is done',
			teammate: { name: 'poet' },
		})
		off()
		const again: SubagentMessage[] = []
		t.runtime.onChildMessage((message) => again.push(message))
		expect(again).toEqual([])
	} finally {
		await t.runtime.close()
	}
})
