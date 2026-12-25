/**
 * The Overview's first turn: the app asks for it with a sentinel prompt. Only the conversation the app named
 * as a project's Overview, with the Overview and its first turn on, may run it. The turn's message is
 * written by the engine (never the sentinel), the tool list is cut to the looking tools, the effort is
 * low, and it asks for the small model.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Message, asSessionId } from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixtureUuid } from '../../../../sdk/src/test-support/ids.js'
import type { Preferences } from '../../integrations/providers/index.js'
import {
	OVERVIEW_FIRST_TURN_PREFIX,
	OVERVIEW_FIRST_TURN_TOOLS,
	OVERVIEW_FIRST_TURN_TOOLS_NO_FOLDER,
} from '../../integrations/threads/first-turn.js'
import { fileThreadStore, threadsFileFor } from '../../integrations/threads/store.js'
import type { SendOptions } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

function fixture(
	opts: {
		coordinator?: Record<string, boolean>
		overviewOf?: string
		folderless?: boolean
		cwd?: string
		launchCwd?: string
	} = {},
) {
	const sessionId = asSessionId(fixtureUuid('first-turn-owner'))
	const preferences: Preferences = {
		version: 3,
		providers: [{ id: 'zen', model: 'selected' }],
		allowCapabilityMismatch: true,
		subagents: { active: [] },
	}
	const sent: { messages: readonly Message[]; options: SendOptions }[] = []
	const send = vi.fn((messages: readonly Message[], options: SendOptions) =>
		(async function* () {
			sent.push({ messages, options })
			options.onConversationMessages?.(messages)
			yield { kind: 'done', stopReason: 'end_turn' } as const
		})(),
	)
	const createSession = vi.fn(async () => ({
		hasProvider: true,
		errorHint: null,
		mcpFailed: [],
		close: vi.fn(async () => {}),
		reasoningEffortLevels: ['low', 'high'] as const,
		reasoningEffortDefault: 'high' as const,
		jobs: () => [],
		send,
	}))
	const runtime = createCliAcpRuntime(
		{
			config: {},
			...(opts.launchCwd ? { launchCwd: opts.launchCwd } : {}),
			formatter: { name: 'text', print: () => {}, info: () => {}, error: () => {} },
		},
		{
			probe: async () => ({
				preferences,
				detected: [
					{ entry: { id: 'zen', label: 'Zen', defaultModel: 'selected' }, apiKey: 'synthetic' },
				],
				needsRepickReason: null,
			}),
			createSession,
			describeReasoning: async () => ({
				effortLevels: ['low', 'high'] as const,
				effortDefault: 'high',
			}),
			readPlugins: async () => ({ plugins: [], live: false, canChange: false }),
			decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
			resolveProjectContext: () => ({ config: { coordinator: opts.coordinator } }),
			resolveSession: async (wire: string) => ({ sessionId: asSessionId(wire) }),
		} as unknown as AcpRuntimeDependencies,
		{
			sessionFolder: () => opts.cwd ?? '/project',
			projectContext: () => ({
				brief: 'A garden planner.',
				overview: {
					sessionId: opts.overviewOf ?? sessionId,
					projectId: 'p1',
					projectName: 'Garden',
					...(opts.folderless ? { folderless: true as const } : {}),
				},
			}),
		},
	)
	const prompt = (text: string) =>
		runtime.gateway.prompt({
			sessionId,
			prompt: text,
			cwd: opts.cwd ?? '/project',
			history: [],
			filesystem: undefined,
			signal: new AbortController().signal,
			onEvent: () => {},
			ask: async () => ({ kind: 'approve' }),
			options: { permissionMode: 'prompt', effort: 'high' },
		})
	return { runtime, prompt, sent }
}

const text = (message: Message | undefined): string =>
	typeof message?.content === 'string' ? message.content : JSON.stringify(message?.content ?? '')

describe('the Overview first turn at the engine', () => {
	it('writes its own message, offers only the looking tools, runs at low effort and asks for the small model', async () => {
		const f = fixture()
		try {
			await f.prompt(OVERVIEW_FIRST_TURN_PREFIX)
			const turn = f.sent.at(-1)
			const last = turn?.messages.at(-1)
			expect(text(last)).toContain('opening of the project conversation of the project "Garden"')
			expect(text(last)).toContain('A garden planner.')
			expect(text(last)).not.toContain(OVERVIEW_FIRST_TURN_PREFIX)
			expect((last as { source?: unknown } | undefined)?.source).toMatchObject({
				type: 'runtime-context',
			})
			expect(turn?.options.onlyTools).toEqual(OVERVIEW_FIRST_TURN_TOOLS)
			expect(turn?.options.smallModel).toBe(true)
			expect(turn?.options.typedInput).toBe('')
			expect(turn?.options.effort).toBe('low')
		} finally {
			await f.runtime.close()
		}
	})

	it('is refused with the first turn off, with the Overview off, and for a conversation that is not the Overview', async () => {
		for (const f of [
			fixture({ coordinator: { firstTurn: false } }),
			fixture({ coordinator: { enabled: false } }),
			fixture({ overviewOf: 'some-other-conversation' }),
		]) {
			try {
				await expect(f.prompt(OVERVIEW_FIRST_TURN_PREFIX)).rejects.toThrow()
				expect(f.sent).toHaveLength(0)
			} finally {
				await f.runtime.close()
			}
		}
	})

	it('leaves an ordinary message with the composer’s own tools and effort', async () => {
		const f = fixture()
		try {
			await f.prompt('Hello')
			const turn = f.sent.at(-1)
			expect(turn?.options.onlyTools).toBeUndefined()
			expect(turn?.options.smallModel).toBeUndefined()
			expect(turn?.options.effort).toBe('high')
		} finally {
			await f.runtime.close()
		}
	})

	it('gives a project with no folder no file tool, and the names of the files already in its files area', async () => {
		const files = mkdtempSync(join(tmpdir(), 'namzu-first-turn-files-'))
		try {
			writeFileSync(join(files, 'plan.md'), 'x')
			writeFileSync(join(files, '.hidden'), 'x')
			mkdirSync(join(files, 'photos'))
			const f = fixture({ folderless: true, cwd: files })
			try {
				await f.prompt(OVERVIEW_FIRST_TURN_PREFIX)
				const turn = f.sent.at(-1)
				const said = text(turn?.messages.at(-1))
				expect(turn?.options.onlyTools).toEqual(OVERVIEW_FIRST_TURN_TOOLS_NO_FOLDER)
				expect(turn?.options.onlyTools).toEqual(['save_memory'])
				expect(said).toContain('plan.md')
				expect(said).toContain('photos/')
				expect(said).not.toContain('.hidden')
				expect(said).toContain('A garden planner.')
				expect(said).toContain('no folder yet')
				expect(turn?.options.smallModel).toBe(true)
			} finally {
				await f.runtime.close()
			}
		} finally {
			rmSync(files, { recursive: true })
		}
	})

	it('keeps the looking tools for a project that has a folder', async () => {
		const f = fixture()
		try {
			await f.prompt(OVERVIEW_FIRST_TURN_PREFIX)
			expect(f.sent.at(-1)?.options.onlyTools).toEqual(OVERVIEW_FIRST_TURN_TOOLS)
		} finally {
			await f.runtime.close()
		}
	})
})

describe('the threads of a project Overview after the app was relaunched', () => {
	afterEach(() => vi.unstubAllEnvs())

	it('are listed from the saved records before any conversation is open, and nothing is started', () => {
		const home = mkdtempSync(join(tmpdir(), 'namzu-acp-threads-'))
		try {
			vi.stubEnv('NAMZU_HOME', home)
			const folder = '/project'
			const base = {
				title: 'Speed up search',
				projectId: 'p1',
				startedAt: 1,
				prompt: 'Profile it.',
				followsHelper: false,
				after: [],
				paths: [],
				worktree: false,
				waitingOn: [],
				usage: { tokens: 5, costUsd: 0, turns: 1 },
				updatedAt: 2,
			}
			fileThreadStore(threadsFileFor(folder)).save([
				{ ...base, name: 'speed-up-search', status: 'done', result: 'It is faster.' },
				{ ...base, name: 'fix-footer', title: 'Fix footer', status: 'running' },
				{ ...base, name: 'other', title: 'Other', projectId: 'p2', status: 'done' },
			] as never)
			// Nothing is open yet, so they are read from the folder the engine was launched in, never
			// from a folder the conversation was only given to work in.
			const f = fixture({ launchCwd: folder, cwd: '/granted' })
			const rows = f.runtime.liveAgents?.(fixtureUuid('first-turn-owner')) ?? []
			expect(rows.map((row) => `${row.sessionId}:${row.status}`).sort()).toEqual([
				'thread:fix-footer:running',
				'thread:speed-up-search:completed',
			])
			expect(rows.find((row) => row.sessionId === 'thread:fix-footer')?.threadFields?.paused).toBe(
				true,
			)
			expect(f.sent).toEqual([])
		} finally {
			rmSync(home, { recursive: true, force: true })
		}
	})
})
