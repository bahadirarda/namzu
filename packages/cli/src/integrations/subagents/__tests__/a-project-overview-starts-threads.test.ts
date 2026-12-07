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
import type { OverviewSource, ProjectRef } from '../../threads/overview.js'
import { subagentParentFixture } from '../__fixtures__/parent.js'
import { type SubagentCompletion, createSubagentRuntime } from '../runtime.js'

// A project Overview starts threads with start_thread. A thread is a teammate that carries the project's
// id, so the team machinery (mail, task list, idle, stop) is what runs them; the Overview's own tools are
// a thin gate over it.

const roots: string[] = []
afterEach(() => {
	for (const root of roots.splice(0)) removeTempDir(root)
})

const LOOKUP = '{"mode":"direct","time":"unspecified","termIds":[],"basis":[]}'

function script(requests: ChatCompletionParams[]): (params: ChatCompletionParams) => MockTurn {
	return (params) => {
		requests.push(params)
		if (requests.length > 40) return { text: 'script ran away' }
		const first = String(params.messages[0]?.content ?? '')
		if (first.includes('Resolve a conversation-history search query')) return { text: LOOKUP }
		const everything = JSON.stringify(params.messages)
		if (everything.includes('Profile the search')) return { text: 'search is 3x faster' }
		return { text: 'ready' }
	}
}

async function setup(
	project: ProjectRef | null = { id: 'proj-1', name: 'Website', goal: 'Launch in May' },
	options: { hold?: boolean } = {},
) {
	let release: () => void = () => {}
	const gate = new Promise<void>((resolve) => {
		release = resolve
	})
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-overview-'))
	roots.push(cwd)
	const parent = await subagentParentFixture(cwd)
	const store = new TeamStore({ rootDir: join(cwd, 'teams') })
	const tasks = new FileTaskStore({
		listId: teamNameFor(String(parent.scope.sessionId)),
		rootDir: join(cwd, 'tasks'),
	})
	const requests: ChatCompletionParams[] = []
	const completions: SubagentCompletion[] = []
	const waiters: (() => void)[] = []
	const state = { enabled: true, project: project ?? undefined }
	const overview: OverviewSource = { enabled: () => state.enabled, of: () => state.project }
	const runtime = await createSubagentRuntime({
		cwd,
		model: 'mock',
		resolveParent: parent.resolveParent,
		buildTools: () => [],
		backgroundByDefault: true,
		ephemeral: true,
		resolveResumeHandler: () => async () => ({ action: 'approve_tools' }),
		overview,
		teams: {
			enabled: () => ({ enabled: true, source: 'overview' }),
			limits: () => ({ maxTeammates: 1_000, idleExitMinutes: 30, shutdownGraceSeconds: 20 }),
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
				async *chatStream(params) {
					// With `hold`, every request waits here until the test lets it go.
					if (options.hold) await gate
					yield* mock.chatStream(params)
				},
			} satisfies LLMProvider
		},
	})
	runtime.onBackgroundCompletion((completion) => {
		completions.push(completion)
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
	const tool = (name: string) => {
		const found = runtime.threadTools?.find((entry) => entry.name === name)
		if (!found) throw new Error(`no ${name}`)
		return (input: Record<string, unknown>) =>
			found.execute(input as never, context) as Promise<{
				success: boolean
				output: string
				error?: string
				data?: Record<string, unknown>
			}>
	}
	return {
		runtime,
		store,
		requests,
		completions,
		state,
		tool,
		team: teamNameFor(String(parent.scope.sessionId)),
		nextCompletion: () => new Promise<void>((resolve) => waiters.push(resolve)),
		release: () => release(),
		close: async () => {
			release()
			await runtime.close()
		},
	}
}

it('offers the thread tools only when the host says this runtime has an Overview', async () => {
	const t = await setup()
	try {
		expect(t.runtime.threadTools?.map((tool) => tool.name).sort()).toEqual([
			'list_threads',
			'message_thread',
			'read_thread',
			'start_thread',
			'stop_thread',
		])
	} finally {
		await t.close()
	}
})

it('starts two threads, both teammates of the Overview that carry the project id', async () => {
	const t = await setup()
	try {
		const first = t.nextCompletion()
		const a = await t.tool('start_thread')({
			title: 'Speed up search',
			prompt: 'Profile the search.',
		})
		expect(a.success, a.error).toBe(true)
		const b = await t.tool('start_thread')({ title: 'Fix footer', prompt: 'Fix the footer links.' })
		expect(b.success, b.error).toBe(true)
		await first
		const team = t.store.readTeam(t.team)
		expect(team?.project).toBe('proj-1')
		expect(team?.members.map((member) => member.name).sort()).toEqual([
			'fix-footer',
			'speed-up-search',
		])
		const listed = await t.tool('list_threads')({})
		expect(listed.data).toMatchObject({ projectId: 'proj-1' })
		expect((listed.data?.threads as { projectId: string }[]).map((row) => row.projectId)).toEqual([
			'proj-1',
			'proj-1',
		])
		// A thread was told which project it belongs to, and the project goal as background.
		const brief = JSON.stringify(
			t.requests.find((r) => JSON.stringify(r.messages).includes('Profile the search'))?.messages,
		)
		expect(brief).toContain('a thread of the project \\"Website\\"')
		expect(brief).toContain('Launch in May')
	} finally {
		await t.close()
	}
})

it('keeps a finished thread result for read_thread and calls it finished in the list', async () => {
	const t = await setup()
	try {
		const done = t.nextCompletion()
		await t.tool('start_thread')({ title: 'Speed up search', prompt: 'Profile the search.' })
		await done
		const read = await t.tool('read_thread')({ thread: 'speed-up-search' })
		expect(read.success).toBe(true)
		expect(read.output).toContain('search is 3x faster')
		expect(read.data).toMatchObject({ state: 'done', projectId: 'proj-1' })
		const stop = await t.tool('stop_thread')({ thread: 'speed-up-search' })
		expect(stop.success).toBe(false)
		expect(stop.error).toContain('already finished')
	} finally {
		await t.close()
	}
})

it('refuses a thread from a conversation that is not an Overview, and starts nothing', async () => {
	const t = await setup(null)
	try {
		const result = await t.tool('start_thread')({ title: 'x', prompt: 'y' })
		expect(result.success).toBe(false)
		expect(result.error).toContain('not one')
		expect(t.store.readTeam(t.team)).toBeUndefined()
	} finally {
		await t.close()
	}
})

it('refuses a thread for an unknown project', async () => {
	const t = await setup({ id: '', name: 'Ghost' })
	try {
		const result = await t.tool('start_thread')({ title: 'x', prompt: 'y' })
		expect(result.success).toBe(false)
		expect(result.error).toContain('does not belong to a project Namzu knows')
	} finally {
		await t.close()
	}
})

it('refuses at the next call once the setting is turned off', async () => {
	const t = await setup()
	try {
		t.state.enabled = false
		const result = await t.tool('start_thread')({ title: 'x', prompt: 'y' })
		expect(result.success).toBe(false)
		expect(result.error).toContain('overview is off')
	} finally {
		await t.close()
	}
})

it('messages a finished thread, which resumes with the message', async () => {
	const t = await setup()
	try {
		const done = t.nextCompletion()
		await t.tool('start_thread')({ title: 'Speed up search', prompt: 'Profile the search.' })
		await done
		const again = t.nextCompletion()
		const sent = await t.tool('message_thread')({
			thread: 'speed-up-search',
			message: 'Now the index too.',
		})
		expect(sent.success, sent.error).toBe(true)
		await again
		expect(JSON.stringify(t.requests.at(-1)?.messages)).toContain('Now the index too.')
	} finally {
		await t.close()
	}
})

it('stops a thread that is still working', async () => {
	const t = await setup(null, { hold: true })
	t.state.project = { id: 'proj-1', name: 'Website' }
	try {
		await t.tool('start_thread')({ title: 'Slow job', prompt: 'Take your time.' })
		const rows = (await t.tool('list_threads')({})).data?.threads as { state: string }[]
		expect(rows[0]?.state).toBe('working')
		const stop = await t.tool('stop_thread')({ thread: 'slow-job', reason: 'wrong way' })
		expect(stop.success, stop.error).toBe(true)
	} finally {
		await t.close()
	}
})
