import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type ChatCompletionParams,
	FileTaskStore,
	type LLMProvider,
	MockLLMProvider,
	type MockTurn,
	type PluginLifecycleManager,
	TeamStore,
	defineTool,
	mcpJsonSchemaToZod,
	toolset,
} from '@namzu/sdk'
import { afterEach, expect, it } from 'vitest'

import { removeTempDir } from '../../../__fixtures__/temp-dir.js'
import type { PermissionMode } from '../../../permissions/mode.js'
import { type PermissionFn, makeResumeHandler } from '../../../tui/agent.js'
import { teamNameFor } from '../../teams/runner.js'
import { subagentParentFixture } from '../__fixtures__/parent.js'
import { type SubagentMessage, createSubagentRuntime } from '../runtime.js'

// A teammate never asks in a screen of its own. Its ask reaches the person in the lead's conversation
// under the member's name, is bound to that call's id, and comes back to that teammate only. A plan a
// teammate sends is put to the same person the same way and is never approved by anything else.

const roots: string[] = []
afterEach(() => {
	for (const root of roots.splice(0)) removeTempDir(root)
})

function deferred<T = void>() {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((settle) => {
		resolve = settle
	})
	return { promise, resolve }
}

/** The task a teammate is told to finish, set by the test that uses it. */
const claimTarget: { id: string } = { id: '' }

const LOOKUP = '{"mode":"direct","time":"unspecified","termIds":[],"basis":[]}'

/** What each teammate does on its first turn, told apart by the brief it was given. */
function script(requests: ChatCompletionParams[]): (params: ChatCompletionParams) => MockTurn {
	return (params) => {
		requests.push(params)
		if (requests.length > 60) return { text: 'script ran away' }
		const first = String(params.messages[0]?.content ?? '')
		if (first.includes('Resolve a conversation-history search query')) return { text: LOOKUP }
		const everything = JSON.stringify(params.messages)
		const results = params.messages.filter((m) => m.role === 'tool').length
		if (everything.includes('Finish the task')) {
			// Load the task tool by name, take the task, complete it, then stop.
			if (results === 0)
				return {
					toolCalls: [{ id: 'ld', name: 'search_tools', args: { query: 'select:task_update' } }],
				}
			if (results === 1)
				return {
					toolCalls: [
						{ id: 'cl', name: 'task_update', args: { id: claimTarget.id, status: 'in_progress' } },
					],
				}
			if (results === 2)
				return {
					toolCalls: [
						{ id: 'fin', name: 'task_update', args: { id: claimTarget.id, status: 'completed' } },
					],
				}
			return { text: 'done' }
		}
		if (results > 0) return { text: 'finished' }
		// Both teammates use the same call id on purpose: the ask is told apart by session as well.
		if (everything.includes('Touch bob'))
			return { toolCalls: [{ id: 'c1', name: 'touch', args: { path: 'bob.txt' } }] }
		if (everything.includes('Touch alice'))
			return { toolCalls: [{ id: 'c1', name: 'touch', args: { path: 'alice.txt' } }] }
		if (everything.includes('Plan it'))
			return {
				toolCalls: [
					{
						id: 'p1',
						name: 'exit_plan_mode',
						args: { plan: 'Step 1: read the parser\nStep 2: change it' },
					},
				],
			}
		return { text: 'ready' }
	}
}

interface Asked {
	readonly request: Parameters<PermissionFn>[0]
	readonly teammate: { team: string; name: string } | undefined
	readonly answer: (value: Awaited<ReturnType<PermissionFn>>) => void
}

async function setup(
	options: {
		mode?: PermissionMode
		/** What the lead's rules skip review for, as the TUI's `reviewExemptionFor` does for the plan tool. */
		exempt?: (name: string) => boolean
		manager?: PluginLifecycleManager
	} = {},
) {
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-team-asks-'))
	roots.push(cwd)
	const parent = await subagentParentFixture(cwd)
	const store = new TeamStore({ rootDir: join(cwd, 'teams') })
	const tasks = new FileTaskStore({
		listId: teamNameFor(String(parent.scope.sessionId)),
		rootDir: join(cwd, 'tasks'),
	})
	const requests: ChatCompletionParams[] = []
	const messages: SubagentMessage[] = []
	const asked: Asked[] = []
	const askWaiters: (() => void)[] = []
	const completionWaiters: (() => void)[] = []
	const messageWaiters: (() => void)[] = []
	let completions = 0
	// The lead's own review channel: what the TUI builds, with a prompt that records who is asking.
	const runtimeRef: { current?: Awaited<ReturnType<typeof createSubagentRuntime>> } = {}
	const prompt: PermissionFn = (request) => {
		return new Promise((resolve) => {
			asked.push({
				request,
				teammate: runtimeRef.current?.teammateAsking(request),
				answer: resolve,
			})
			for (const wake of askWaiters.splice(0)) wake()
		})
	}
	const handler = makeResumeHandler(
		{ all: false },
		prompt,
		options.mode ?? 'prompt',
		// Loading a tool by name and the task list's bookkeeping ask nobody, as in the TUI.
		(name) =>
			['search_tools', 'task_update', 'task_create'].includes(name) ||
			options.exempt?.(name) === true,
	)
	const touch = defineTool({
		name: 'touch',
		description: 'creates a file',
		inputSchema: mcpJsonSchemaToZod({
			type: 'object',
			properties: { path: { type: 'string' } },
			required: ['path'],
		}),
		category: 'filesystem',
		permissions: [],
		readOnly: false,
		destructive: false,
		concurrencySafe: false,
		execute: async (input) => {
			const { path } = input as { path: string }
			writeFileSync(join(cwd, path), 'x')
			return { success: true, output: `created ${path}` }
		},
	})
	const runtime = await createSubagentRuntime({
		cwd,
		model: 'mock',
		resolveParent: parent.resolveParent,
		buildTools: () => [toolset('test', [touch])],
		backgroundByDefault: true,
		ephemeral: true,
		resolveResumeHandler: () => handler,
		...(options.manager ? { resolvePluginManager: () => options.manager } : {}),
		teams: {
			enabled: () => ({ enabled: true, source: 'setting' }),
			limits: () => ({ maxTeammates: 5, idleExitMinutes: 30, shutdownGraceSeconds: 20 }),
			store,
			taskStoreFor: () => tasks,
			setTimer: () => 0,
			clearTimer: () => {},
		},
		buildProvider: () => {
			const mock = new MockLLMProvider({ nextTurn: (params) => script(requests)(params) })
			return {
				id: 'worker',
				name: 'Worker',
				chatStream: (params) => mock.chatStream(params),
			} satisfies LLMProvider
		},
	})
	runtimeRef.current = runtime
	runtime.onChildMessage((message) => {
		messages.push(message)
		for (const wake of messageWaiters.splice(0)) wake()
	})
	runtime.onBackgroundCompletion(() => {
		completions += 1
		for (const wake of completionWaiters.splice(0)) wake()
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
		cwd,
		runtime,
		context,
		store,
		tasks,
		requests,
		messages,
		asked,
		team: teamNameFor(String(parent.scope.sessionId)),
		/** Resolves once `count` asks are open at the lead's review. */
		async asks(count: number) {
			while (asked.length < count) {
				const arrived = deferred()
				askWaiters.push(arrived.resolve)
				await arrived.promise
			}
		},
		nextCompletion() {
			const turn = deferred()
			completionWaiters.push(turn.resolve)
			return turn.promise
		},
		/** Resolves once `count` teammate turns have ended in all (at once if they already have). */
		async completionsReached(count: number) {
			while (completions < count) {
				const turn = deferred()
				completionWaiters.push(turn.resolve)
				await turn.promise
			}
		},
		/** Resolves once the lead has been shown a message that `matches` (at once if it has). */
		async messageShown(matches: (message: SubagentMessage) => boolean) {
			while (!messages.some(matches)) {
				const arrived = deferred()
				messageWaiters.push(arrived.resolve)
				await arrived.promise
			}
		},
		async close() {
			await runtime.close()
		},
	}
}

const spawnCall = (name: string, prompt: string) => ({
	description: `${name} works`,
	prompt,
	name,
})

// Esc ends a wait; the teammate that wait was for is a member of the team, not work the wait owns.
// Stopping it with the wait made its answer never come, which looked like a reply that got lost.
it('keeps a teammate running when the lead’s wait for it is ended with Esc, and its answer still arrives', async () => {
	const t = await setup()
	try {
		await t.runtime.agentTool.execute(spawnCall('bob', 'Touch bob'), t.context)
		await t.asks(1)
		const pressed = new AbortController()
		const waiting = t.runtime.waitForTaskTool.execute({ task_id: 'bob' }, {
			...(t.context as object),
			abortSignal: pressed.signal,
		} as never)
		const ended = waiting.then(
			(result) => (result.success ? 'returned' : 'aborted'),
			() => 'aborted',
		)
		// Let the wait open before it is ended: turns of the event loop, not a clock.
		for (let turn = 0; turn < 10; turn++)
			await new Promise<void>((resolve) => setImmediate(resolve))
		pressed.abort(new Error('Esc'))
		expect(await ended).toBe('aborted')
		const bob = t.runtime.activity.getSnapshot().find((entry) => entry.description === 'bob works')
		expect(bob?.stoppedBy).toBeUndefined()
		expect(bob?.status).toBe('working')
		// The teammate goes on: the person says yes, it finishes, and the lead is told.
		const done = t.nextCompletion()
		t.asked[0]?.answer({ kind: 'approve' })
		await done
		expect(existsSync(join(t.cwd, 'bob.txt'))).toBe(true)
		const after = t.runtime.activity
			.getSnapshot()
			.find((entry) => entry.description === 'bob works')
		expect(after?.stoppedBy).toBeUndefined()
	} finally {
		await t.close()
	}
})
