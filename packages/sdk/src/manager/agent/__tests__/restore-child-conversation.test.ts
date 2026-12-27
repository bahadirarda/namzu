import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { QueryAgent } from '../../../agents/QueryAgent.js'
import { MOCK_CAPABILITIES } from '../../../provider/index.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { LocalTaskScheduler } from '../../../scheduler/local.js'
import { testToolset } from '../../../test-support/toolset.js'
import { defineTool } from '../../../tools/defineTool.js'
import { ProviderError } from '../../../types/provider/errors.js'
import { readChildSessionMeta } from '../child-session.js'
import { harness, required, tenant } from './child-continuation-harness.js'

const profile = { agent: 'worker', model: 'mock' }
const agentFor = (saved: Readonly<Record<string, string>>) => saved.agent

/** A child finished by one process, and a second process over the same saved state. */
async function afterRestart(options: { recordProfile?: boolean } = {}) {
	const first = await harness({ disk: true })
	const gateway = new LocalTaskScheduler(first.manager, first.context())
	const task = await gateway.createTask({
		...first.taskOptions,
		...(options.recordProfile === false ? {} : { continuationProfile: profile }),
	})
	await gateway.waitForTask(task.taskId)
	const childSessionId = required(task.childSessionId)
	const provider = new MockLLMProvider({ turns: [{ text: 'answer after the restart' }] })
	const second = await harness({
		provider,
		restartOf: first,
	})
	return {
		first,
		second,
		provider,
		childSessionId,
		scheduler: new LocalTaskScheduler(second.manager, second.context()),
	}
}

describe('restoring a saved child conversation', () => {
	it('records what a later process needs in the child meta document', async () => {
		const { first, childSessionId } = await afterRestart()
		const paths = required(first.paths)
		const meta = await readChildSessionMeta(
			paths.subagentMeta({ sessionId: first.parent.id, ancestors: [] }, childSessionId),
		)
		expect(meta?.continuation).toEqual({ workspace: 'shared', profile })
		// The document stays valid JSON the way it was written.
		expect(
			JSON.parse(
				await readFile(
					paths.subagentMeta({ sessionId: first.parent.id, ancestors: [] }, childSessionId),
					'utf8',
				),
			),
		).toMatchObject({ continuation: { profile } })
	})

	it('continues a child that finished in an earlier process, with its saved history', async () => {
		const { second, provider, childSessionId, scheduler } = await afterRestart()
		const restored = await scheduler.restoreChild?.({
			childSessionId,
			workingDirectory: '/tmp',
			agentFor,
		})
		expect(restored).toMatchObject({ status: 'restored', agentId: 'worker', profile })

		const resumed = await scheduler.createTask({
			...second.taskOptions,
			prompt: 'follow-up request',
			resumeSessionId: childSessionId,
		})
		const done = await scheduler.waitForTask(resumed.taskId)
		expect(done.result?.lastError).toBeUndefined()
		expect(done.state).toBe('completed')
		expect(done.childSessionId).toBe(childSessionId)
		const sent = JSON.stringify(provider.requests[0]?.messages)
		expect(sent).toContain('original request')
		expect(sent).toContain('follow-up request')
	})

	it('recreates the child session and edge when the store lost them with the process', async () => {
		const { second, provider, childSessionId, scheduler } = await afterRestart()
		for (const edge of await second.store.getChildren(second.parent.id, tenant))
			await second.store.deleteSubSession(edge.id, tenant)
		await second.store.deleteSession(childSessionId, tenant)

		expect(
			await scheduler.restoreChild?.({ childSessionId, workingDirectory: '/tmp', agentFor }),
		).toMatchObject({ status: 'restored' })
		const resumed = await scheduler.createTask({
			...second.taskOptions,
			prompt: 'follow-up request',
			resumeSessionId: childSessionId,
		})
		expect((await scheduler.waitForTask(resumed.taskId)).state).toBe('completed')
		expect(JSON.stringify(provider.requests[0]?.messages)).toContain('original request')
	})

	it('refuses a child whose host recorded nothing to rebuild it from', async () => {
		const { childSessionId, scheduler, second } = await afterRestart({ recordProfile: false })
		expect(
			await scheduler.restoreChild?.({ childSessionId, workingDirectory: '/tmp', agentFor }),
		).toEqual({ status: 'refused', reason: 'not-resumable' })
		await expect(
			scheduler.createTask({ ...second.taskOptions, resumeSessionId: childSessionId }),
		).rejects.toThrow('continuation authority is unavailable')
	})

	it('refuses an id nothing saved, an agent the host cannot rebuild, and a missing layout', async () => {
		const { childSessionId, scheduler } = await afterRestart()
		expect(
			await scheduler.restoreChild?.({
				childSessionId: '11111111-2222-4333-8444-555555555555' as typeof childSessionId,
				workingDirectory: '/tmp',
				agentFor,
			}),
		).toEqual({ status: 'refused', reason: 'not-saved' })
		expect(
			await scheduler.restoreChild?.({
				childSessionId,
				workingDirectory: '/tmp',
				agentFor: () => undefined,
			}),
		).toEqual({ status: 'refused', reason: 'not-resumable' })
		expect(
			await scheduler.restoreChild?.({
				childSessionId,
				workingDirectory: '/tmp',
				agentFor: () => 'no-such-agent',
			}),
		).toEqual({ status: 'refused', reason: 'not-resumable' })

		const inMemory = await harness()
		const memoryScheduler = new LocalTaskScheduler(inMemory.manager, inMemory.context())
		expect(
			await memoryScheduler.restoreChild?.({ childSessionId, workingDirectory: '/tmp', agentFor }),
		).toEqual({ status: 'refused', reason: 'no-layout' })
	})

	it('refuses a child that never recorded the end of a turn', async () => {
		const first = await harness({
			disk: true,
			run: async () => {
				throw new Error('the process went away')
			},
		})
		const gateway = new LocalTaskScheduler(first.manager, first.context())
		const task = await gateway.createTask({ ...first.taskOptions, continuationProfile: profile })
		await gateway.waitForTask(task.taskId).catch(() => undefined)
		const second = await harness({
			restartOf: first,
		})
		const scheduler = new LocalTaskScheduler(second.manager, second.context())
		expect(
			await scheduler.restoreChild?.({
				childSessionId: required(task.childSessionId),
				workingDirectory: '/tmp',
				agentFor,
			}),
		).toEqual({ status: 'refused', reason: 'unsettled' })
	})

	it('restores a child paused on a failure, so that a message continues it', async () => {
		const agent = new QueryAgent({
			id: 'worker',
			name: 'Worker',
			type: 'test',
			version: '1',
			category: 'test',
			description: 'test child',
		})
		const unreachable = {
			id: 'unreachable',
			name: 'Unreachable',
			capabilities: MOCK_CAPABILITIES,
			// biome-ignore lint/correctness/useYield: it fails before producing anything
			async *chatStream() {
				throw new ProviderError({ code: 'network', message: 'no route', providerId: 'x' })
			},
		}
		const first = await harness({
			disk: true,
			run: (input, config, listener) =>
				agent.run(
					input,
					{
						...config,
						provider: unreachable,
						toolsets: [],
						retry: false,
					} as Parameters<typeof agent.run>[1],
					listener,
				),
		})
		const gateway = new LocalTaskScheduler(first.manager, first.context())
		const task = await gateway.createTask({ ...first.taskOptions, continuationProfile: profile })
		expect((await gateway.waitForTask(task.taskId)).result?.stopReason).toBe('paused')
		const childSessionId = required(task.childSessionId)

		const provider = new MockLLMProvider({ turns: [{ text: 'went on' }] })
		const second = await harness({ provider, restartOf: first })
		const scheduler = new LocalTaskScheduler(second.manager, second.context())
		// A new process holds nothing of the child but what is on disk.
		for (const edge of await second.store.getChildren(second.parent.id, tenant))
			await second.store.deleteSubSession(edge.id, tenant)
		await second.store.deleteSession(childSessionId, tenant)
		expect(
			await scheduler.restoreChild?.({ childSessionId, workingDirectory: '/tmp', agentFor }),
		).toMatchObject({ status: 'restored' })
		const resumed = await scheduler.createTask({
			...second.taskOptions,
			prompt: 'follow-up request',
			resumeSessionId: childSessionId,
		})
		const done = await scheduler.waitForTask(resumed.taskId)
		expect(done.result?.lastError).toBeUndefined()
		expect(done.state).toBe('completed')
		expect(JSON.stringify(provider.requests[0]?.messages)).toContain('original request')
	})

	it('closes a turn that never ended only when the host says its writer is gone', async () => {
		const { first, childSessionId, scheduler } = await afterRestart()
		// The log as a process killed before the turn ended leaves it.
		const file = required(first.paths).subagentLog(
			{ sessionId: first.parent.id, ancestors: [] },
			childSessionId,
		)
		const lines = (await readFile(file, 'utf8')).split('\n')
		const end = lines.findIndex((line) => line.includes('"type":"turn_completed"'))
		expect(end).toBeGreaterThan(0)
		await writeFile(file, `${lines.slice(0, end).join('\n')}\n`)

		const ask = { childSessionId, workingDirectory: '/tmp', agentFor }
		expect(await scheduler.restoreChild?.(ask)).toEqual({
			status: 'refused',
			reason: 'unsettled',
		})
		expect(await scheduler.restoreChild?.({ ...ask, closeUnfinished: true })).toMatchObject({
			status: 'restored',
		})
	})

	it('keeps what a call had answered when the child was killed part-way through its batch', async () => {
		const agent = new QueryAgent({
			id: 'worker',
			name: 'Worker',
			type: 'test',
			version: '1',
			category: 'test',
			description: 'test child',
		})
		const step = (name: string) =>
			defineTool({
				name,
				description: name,
				inputSchema: z.object({}),
				category: 'custom',
				permissions: [],
				readOnly: true,
				destructive: false,
				concurrencySafe: false,
				execute: async () => ({ success: true, output: `${name} answered` }),
			})
		const working = new MockLLMProvider({
			turns: [
				{
					toolCalls: [
						{ id: 'call_first', name: 'first', args: {} },
						{ id: 'call_second', name: 'second', args: {} },
					],
					finishReason: 'tool_calls',
				},
				{ text: 'both done' },
			],
		})
		const first = await harness({
			disk: true,
			run: (input, config, listener) =>
				agent.run(
					input,
					{
						...config,
						provider: working,
						toolsets: [testToolset(step('first'), step('second'))],
					} as Parameters<typeof agent.run>[1],
					listener,
				),
		})
		const gateway = new LocalTaskScheduler(first.manager, first.context())
		const task = await gateway.createTask({ ...first.taskOptions, continuationProfile: profile })
		await gateway.waitForTask(task.taskId)
		const childSessionId = required(task.childSessionId)
		// The log as a process killed after the first call answered leaves it.
		const file = required(first.paths).subagentLog(
			{ sessionId: first.parent.id, ancestors: [] },
			childSessionId,
		)
		const lines = (await readFile(file, 'utf8')).split('\n')
		const answered = lines.findIndex((line) => line.includes('"type":"tool_completed"'))
		expect(answered).toBeGreaterThan(0)
		await writeFile(file, `${lines.slice(0, answered + 1).join('\n')}\n`)

		const provider = new MockLLMProvider({ turns: [{ text: 'went on' }] })
		const second = await harness({ provider, restartOf: first })
		const scheduler = new LocalTaskScheduler(second.manager, second.context())
		expect(
			await scheduler.restoreChild?.({
				childSessionId,
				workingDirectory: '/tmp',
				agentFor,
				closeUnfinished: true,
			}),
		).toMatchObject({ status: 'restored' })
		const resumed = await scheduler.createTask({
			...second.taskOptions,
			prompt: 'follow-up request',
			resumeSessionId: childSessionId,
		})
		await scheduler.waitForTask(resumed.taskId)

		const results = new Map(
			(provider.requests[0]?.messages ?? []).flatMap((message) =>
				message.role === 'tool' ? [[message.toolCallId, String(message.content)]] : [],
			),
		)
		expect(results.get('call_first')).toContain('first answered')
		// The call that never answered is still not claimed to have run.
		expect(results.get('call_second')).not.toContain('second answered')
		expect(results.get('call_second')).toContain('did not run')
	})

	it('does not restore a child twice while its continuation runs', async () => {
		const { childSessionId, scheduler, second } = await afterRestart()
		await scheduler.restoreChild?.({ childSessionId, workingDirectory: '/tmp', agentFor })
		const resumed = await scheduler.createTask({
			...second.taskOptions,
			prompt: 'again',
			resumeSessionId: childSessionId,
		})
		await scheduler.waitForTask(resumed.taskId)
		// Settled again: restoring is idempotent and keeps the same retained conversation.
		expect(
			await scheduler.restoreChild?.({ childSessionId, workingDirectory: '/tmp', agentFor }),
		).toMatchObject({ status: 'restored' })
	})

	describe('refuses what is not the saved child of this conversation or cannot be continued', () => {
		/** Rewrite fields of the child's saved meta document, as a hand edit or another program would. */
		async function editMeta(
			world: Awaited<ReturnType<typeof afterRestart>>,
			change: (meta: Record<string, unknown>) => void,
		) {
			const path = required(world.first.paths).subagentMeta(
				{ sessionId: world.first.parent.id, ancestors: [] },
				world.childSessionId,
			)
			const meta = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
			change(meta)
			await writeFile(path, JSON.stringify(meta))
		}
		const ask = (world: Awaited<ReturnType<typeof afterRestart>>) =>
			world.scheduler.restoreChild?.({
				childSessionId: world.childSessionId,
				workingDirectory: '/tmp',
				agentFor,
			})

		it('a meta document that names another session', async () => {
			const world = await afterRestart()
			await editMeta(world, (meta) => {
				meta.sessionId = randomUUID()
			})
			expect(await ask(world)).toEqual({ status: 'refused', reason: 'foreign' })
		})

		it('a meta document that names another parent session', async () => {
			const world = await afterRestart()
			await editMeta(world, (meta) => {
				meta.parentSessionId = randomUUID()
			})
			expect(await ask(world)).toEqual({ status: 'refused', reason: 'foreign' })
		})

		it('a log written under another project', async () => {
			const world = await afterRestart()
			const other = new LocalTaskScheduler(world.second.manager, {
				...world.second.context(),
				projectId: randomUUID() as ReturnType<typeof world.second.context>['projectId'],
			})
			expect(
				await other.restoreChild?.({
					childSessionId: world.childSessionId,
					workingDirectory: '/tmp',
					agentFor,
				}),
			).toEqual({ status: 'refused', reason: 'foreign' })
		})

		it('a log written under another topic', async () => {
			const world = await afterRestart()
			const other = new LocalTaskScheduler(world.second.manager, {
				...world.second.context(),
				topicId: randomUUID() as ReturnType<typeof world.second.context>['topicId'],
			})
			expect(
				await other.restoreChild?.({
					childSessionId: world.childSessionId,
					workingDirectory: '/tmp',
					agentFor,
				}),
			).toEqual({ status: 'refused', reason: 'foreign' })
		})

		it('a child that worked in an isolated workspace', async () => {
			const world = await afterRestart()
			await editMeta(world, (meta) => {
				meta.continuation = { workspace: 'isolated', profile }
			})
			expect(await ask(world)).toEqual({ status: 'refused', reason: 'not-resumable' })
			await expect(
				world.scheduler.createTask({
					...world.second.taskOptions,
					resumeSessionId: world.childSessionId,
				}),
			).rejects.toThrow('continuation authority is unavailable')
		})

		it('a child that was stopped', async () => {
			const world = await afterRestart()
			await editMeta(world, (meta) => {
				meta.status = 'cancelled'
			})
			expect(await ask(world)).toEqual({ status: 'refused', reason: 'stopped' })
			const again = {
				childSessionId: world.childSessionId,
				workingDirectory: '/tmp',
				agentFor,
			}
			// A writer that is merely gone does not undo a stop; the host's word that it
			// only interrupted the child does.
			expect(await world.scheduler.restoreChild?.({ ...again, closeUnfinished: true })).toEqual({
				status: 'refused',
				reason: 'stopped',
			})
			expect(await world.scheduler.restoreChild?.({ ...again, interrupted: true })).toMatchObject({
				status: 'restored',
			})
		})
	})
})
