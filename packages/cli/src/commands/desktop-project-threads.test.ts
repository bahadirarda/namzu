import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
	type ThreadView,
	type ThreadsController,
	registerThreadsController,
} from '../integrations/threads/controller.js'
import {
	THREADS_CONTROL_METHOD,
	THREADS_LIST_METHOD,
	THREADS_PAUSE_METHOD,
	THREADS_STOP_ALL_METHOD,
	THREADS_UPDATE_MODELS_METHOD,
	createProjectContextHolder,
} from './desktop-project-context.js'

const offs: (() => void)[] = []
afterEach(() => {
	for (const off of offs.splice(0)) off()
})

const view = (name: string): ThreadView => ({
	name,
	title: name,
	projectId: 'p1',
	state: 'working',
	startedAt: 1,
	paths: [],
	after: [],
	worktree: false,
	usage: { tokens: 5, costUsd: 0, turns: 1 },
	followsHelper: true,
})

function fake() {
	const calls: string[] = []
	const controller: ThreadsController = {
		projectId: 'p1',
		list: () => [view('a')],
		pause: async (name) => {
			calls.push(`pause:${name}`)
			return { ok: true }
		},
		resume: async (name) => {
			calls.push(`resume:${name}`)
			return { ok: true }
		},
		restart: async (name) => {
			calls.push(`restart:${name}`)
			return { ok: true }
		},
		stop: async (name) => {
			calls.push(`stop:${name}`)
			return { ok: true }
		},
		stopAll: async (reason) => {
			calls.push(`stopAll:${reason}`)
			return ['a']
		},
		setPaused: async (paused) => {
			calls.push(`paused:${paused}`)
			return paused ? ['a'] : []
		},
		paused: () => false,
		staleModelThreads: () => ['a'],
		applyHelperModel: () => {
			calls.push('apply')
			return ['a']
		},
		usage: () => ({ tokens: 5, costUsd: 0, turns: 1, threads: 1 }),
	}
	offs.push(registerThreadsController(controller))
	return calls
}

const method = (name: string) => {
	const fn = createProjectContextHolder().extensions[name]
	if (!fn) throw new Error(`no ${name}`)
	return fn
}

describe('the app reads and drives a project’s threads', () => {
	it('lists them with usage and the threads a helper change left behind', async () => {
		fake()
		const answer = (await method(THREADS_LIST_METHOD)({ projectId: 'p1' })) as Record<
			string,
			unknown
		>
		expect((answer.threads as ThreadView[]).map((row) => row.name)).toEqual(['a'])
		expect(answer.stale).toEqual(['a'])
		expect(answer.usage).toMatchObject({ tokens: 5, threads: 1 })
	})

	it('answers a project with no threads here as empty, not as an error', async () => {
		const answer = (await method(THREADS_LIST_METHOD)({ projectId: 'nobody' })) as Record<
			string,
			unknown
		>
		expect(answer.threads).toEqual([])
	})

	it('pauses, resumes, restarts and stops one thread, and refuses a word it does not know', async () => {
		const calls = fake()
		for (const action of ['pause', 'resume', 'restart', 'stop'])
			await method(THREADS_CONTROL_METHOD)({ projectId: 'p1', name: 'a', action })
		expect(calls).toEqual(['pause:a', 'resume:a', 'restart:a', 'stop:a'])
		await expect(
			Promise.resolve().then(() =>
				method(THREADS_CONTROL_METHOD)({ projectId: 'p1', name: 'a', action: 'delete' }),
			),
		).rejects.toThrow('action')
	})

	it('holds the whole project, and stops every thread first when the project is removed', async () => {
		const calls = fake()
		expect(await method(THREADS_PAUSE_METHOD)({ projectId: 'p1', paused: true })).toEqual({
			ok: true,
			held: ['a'],
		})
		expect(await method(THREADS_STOP_ALL_METHOD)({ projectId: 'p1' })).toEqual({
			ok: true,
			stopped: ['a'],
		})
		expect(calls.at(-1)).toContain('stopAll:The project was removed')
	})

	it('updates running threads to the new helper setting only when the person said yes', async () => {
		const calls = fake()
		expect(await method(THREADS_UPDATE_MODELS_METHOD)({ projectId: 'p1', apply: false })).toEqual({
			ok: true,
			updated: [],
		})
		expect(calls).not.toContain('apply')
		expect(await method(THREADS_UPDATE_MODELS_METHOD)({ projectId: 'p1', apply: true })).toEqual({
			ok: true,
			updated: ['a'],
		})
	})
})

describe('the thread tools reach only the Overview', () => {
	it('is not mounted in every conversation of the app’s projects', () => {
		const source = readFileSync(fileURLToPath(new URL('./acp.ts', import.meta.url)), 'utf8')
		expect(source).not.toContain('mountEverywhere')
	})
})
