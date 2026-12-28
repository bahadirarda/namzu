/**
 * The development server methods the application calls, over a real runtime with a stand-in
 * conversation: who may ask, what a conversation nothing has opened shows, and that the question a
 * run needs is put to the person outside any reply. No model is called and nothing waits on a clock.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateSessionId } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { openSessions } from '../../integrations/sessions/store.js'
import {
	type AcpRuntimeDependencies,
	type CliAcpRuntimeOptions,
	createCliAcpRuntime,
} from '../acp.js'
import type { DevServerControl, PersonRun } from '../desktop-dev-server-control.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

let root: string
let cwd: string
beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-desktop-dev-servers-')))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.namzu'), { recursive: true })
	mkdirSync(join(root, 'state'))
	writeFileSync(
		join(cwd, '.namzu', 'launch.json'),
		JSON.stringify({ configurations: [{ name: 'web', program: 'server.js', port: 4173 }] }),
	)
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

const pane = { offers: () => false, personTabs: () => false, ask: async () => ({}) } as never
const call = { id: 'c1', name: 'bash', input: { command: 'node server.js' }, isDestructive: false }

function fixture(options: CliAcpRuntimeOptions, jobs: () => readonly unknown[] = () => []) {
	const asked: PersonRun[] = []
	const snapshot = { servers: [], jobs: [] }
	const control = {
		snapshot: vi.fn(async () => snapshot),
		run: vi.fn(async (_name: string, by: PersonRun) => {
			asked.push(by)
		}),
		stop: vi.fn(async () => {}),
		stopAll: vi.fn(async () => {}),
		rest: vi.fn(async () => [{ name: 'web', port: 4173, digest: 'abc' }]),
		wake: vi.fn(async () => true),
		output: vi.fn(async () => undefined),
	} satisfies DevServerControl
	/** What the engine was told beside each message. */
	const told: (readonly string[])[] = []
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			probe: async () => ({
				preferences: { version: 3, providers: [{ id: 'mock' }], subagents: { active: [] } },
				detected: [],
			}),
			decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
			resolveProjectContext: (value: unknown) => value,
			openSessions: (dir: string) =>
				openSessions(dir, { stateRoot: join(root, 'state'), indexBackend: 'scan' }),
			resolveSession: async (sessionId: string) => ({ sessionId }),
			createSession: async () => ({
				hasProvider: true,
				errorHint: null,
				mcpFailed: [],
				close: async () => {},
				presenter: {
					presentCall: () => ({ kind: 'generic', label: 'Fixture' }),
					presentResult: () => ({ kind: 'generic', label: 'Fixture' }),
				},
				jobs,
				devServers: async () => control,
				send: async function* (_messages: unknown, turn: { hostContext?: () => string[] }) {
					told.push(turn.hostContext?.() ?? [])
					yield { kind: 'done', stopReason: 'end_turn' } as const
				},
			}),
		} as unknown as AcpRuntimeDependencies,
		options,
	)
	const say = (sessionId: string) =>
		runtime.gateway.prompt({
			sessionId: sessionId as never,
			prompt: 'Go on',
			cwd,
			history: [],
			filesystem: undefined,
			signal: new AbortController().signal,
			onEvent: () => {},
			ask: async () => ({ kind: 'reject' }),
		})
	return { runtime, control, asked, snapshot, told, say }
}

describe('a development server run by the person', () => {
	it('is asked about outside any reply, and the answer names the person', async () => {
		const put = vi.fn(async (_request: unknown) => ({ kind: 'approve' as const }))
		const here = fixture({ askSession: put as never, browserPane: pane })
		const sessionId = generateSessionId()
		try {
			await here.runtime.devServers?.run(sessionId, cwd, 'web', 'prompt')
			expect(here.control.run).toHaveBeenCalledWith('web', expect.anything())
			const by = here.asked[0] as PersonRun
			expect(by.mode()).toBe('prompt')

			const answer = await by.ask({ toolCalls: [call] } as never)

			expect(put).toHaveBeenCalledWith(
				expect.objectContaining({
					sessionId,
					outsideTurn: true,
					toolCalls: [expect.objectContaining({ id: 'c1' })],
				}),
			)
			expect(answer).toMatchObject({ kind: 'approve', answeredBy: { kind: 'user' } })
		} finally {
			await here.runtime.close()
		}
	})

	it('is refused where the person says no or cannot be asked', async () => {
		let reachable = true
		const here = fixture({
			askSession: async () => {
				if (!reachable) throw new Error('gone')
				return { kind: 'reject' }
			},
			browserPane: pane,
		})
		try {
			await here.runtime.devServers?.run(generateSessionId(), cwd, 'web')
			const by = here.asked[0] as PersonRun
			expect(await by.ask({ toolCalls: [call] } as never)).toMatchObject({ kind: 'reject' })
			reachable = false
			expect(await by.ask({ toolCalls: [call] } as never)).toMatchObject({
				kind: 'reject',
				feedback: expect.any(String),
			})
		} finally {
			await here.runtime.close()
		}
	})

	it('reads nothing into a conversation nothing has opened', async () => {
		const desktop = fixture({ browserPane: pane })
		const plain = fixture({})
		const sessionId = generateSessionId()
		try {
			expect(await desktop.runtime.devServers?.list(sessionId)).toBeUndefined()
			expect(await plain.runtime.devServers?.list(sessionId)).toBeNull()
			await desktop.runtime.devServers?.stop(sessionId, 'web')
			expect(await desktop.runtime.devServers?.output(sessionId, 'web')).toBeNull()
			expect(desktop.control.stop).not.toHaveBeenCalled()

			await desktop.runtime.devServers?.run(sessionId, cwd, 'web')
			expect(await desktop.runtime.devServers?.list(sessionId)).toBe(desktop.snapshot)
		} finally {
			await desktop.runtime.close()
			await plain.runtime.close()
		}
	})
})

describe('the methods the application calls', () => {
	it('show nothing until the folder is trusted, then the file’s servers as stopped', async () => {
		const here = fixture({ browserPane: pane })
		const sessionId = generateSessionId()
		const methods = createDesktopHostExtensions(here.runtime, cwd, () => cwd)
		try {
			expect(await methods['namzu/dev-servers/list']({ sessionId })).toBeNull()
			createDesktopHostExtensions(here.runtime, cwd)['namzu/project/trust']({
				confirmed: true,
				cwd,
			})

			expect(await methods['namzu/dev-servers/list']({ sessionId })).toEqual({
				servers: [
					{
						name: 'web',
						port: 4173,
						url: 'http://localhost:4173',
						state: 'stopped',
						attempt: 0,
					},
				],
				jobs: [],
			})
			expect(await methods['namzu/dev-servers/log']({ sessionId, name: 'web' })).toBeNull()

			await methods['namzu/dev-servers/run']({ sessionId, name: 'web', permissionMode: 'prompt' })
			expect(here.control.run).toHaveBeenCalledWith('web', expect.anything())
			await methods['namzu/dev-servers/stop']({ sessionId, name: 'web' })
			expect(here.control.stop).toHaveBeenCalledWith('web')
		} finally {
			await here.runtime.close()
		}
	})

	it('rest a server and start it again, telling the model each with its next message', async () => {
		const here = fixture({ browserPane: pane })
		const sessionId = generateSessionId()
		const methods = createDesktopHostExtensions(here.runtime, cwd, () => cwd)
		createDesktopHostExtensions(here.runtime, cwd)['namzu/project/trust']({ confirmed: true, cwd })
		const about = (turn: number) =>
			here.told[turn]?.filter((note) => note.includes('development server'))
		try {
			// A conversation the engine has not opened has nothing to stop.
			expect(await methods['namzu/dev-servers/rest']({ sessionId })).toEqual({ servers: [] })
			await methods['namzu/dev-servers/run']({ sessionId, name: 'web' })

			expect(await methods['namzu/dev-servers/rest']({ sessionId })).toEqual({
				servers: [{ name: 'web', port: 4173, digest: 'abc' }],
			})
			await here.say(sessionId)
			await here.say(sessionId)
			expect(about(0)).toEqual([
				'Namzu stopped the development server "web" (port 4173) because nobody had looked at this conversation for half an hour. Start it again if you need it.',
			])
			expect(about(1)).toEqual([])

			const wake = { sessionId, name: 'web', port: 4173, digest: 'abc', permissionMode: 'prompt' }
			await expect(methods['namzu/dev-servers/wake']({ ...wake, port: 0 })).rejects.toThrow(
				'Invalid development server request.',
			)
			await methods['namzu/dev-servers/rest']({ sessionId })
			expect(await methods['namzu/dev-servers/wake'](wake)).toEqual({ started: true })
			await here.say(sessionId)
			expect(about(2)).toEqual([
				'Namzu stopped the development server "web" (port 4173) because nobody had looked at this conversation for half an hour, and started it again when the person came back.',
			])
		} finally {
			await here.runtime.close()
		}
	})

	it('find the project’s own server and write it down, only where the folder is trusted', async () => {
		const here = fixture({ browserPane: pane })
		const sessionId = generateSessionId()
		const methods = createDesktopHostExtensions(here.runtime, cwd, () => cwd)
		rmSync(join(cwd, '.namzu'), { recursive: true })
		writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }))
		writeFileSync(join(cwd, 'vite.config.js'), '')
		writeFileSync(join(cwd, 'pnpm-lock.yaml'), '')
		try {
			expect(await methods['namzu/dev-servers/detect']({ sessionId })).toBeNull()
			await expect(methods['namzu/dev-servers/add']({ sessionId, name: 'dev' })).rejects.toThrow(
				'No development server',
			)
			createDesktopHostExtensions(here.runtime, cwd)['namzu/project/trust']({
				confirmed: true,
				cwd,
			})
			expect(await methods['namzu/dev-servers/detect']({ sessionId })).toEqual({
				candidates: [
					{
						name: 'dev',
						command: 'pnpm run dev',
						port: 5173,
						framework: 'Vite',
					},
				],
			})
			// Only what the files say is written: the request names a script, never a command.
			expect(await methods['namzu/dev-servers/add']({ sessionId, name: 'gone' })).toEqual({
				ok: false,
				reason: 'write-failed',
			})
			expect(await methods['namzu/dev-servers/add']({ sessionId, name: 'dev' })).toEqual({
				ok: true,
			})
			expect(JSON.parse(readFileSync(join(cwd, '.namzu', 'launch.json'), 'utf8'))).toMatchObject({
				configurations: [
					{
						name: 'dev',
						runtimeExecutable: 'pnpm',
						runtimeArgs: ['run', 'dev'],
						port: 5173,
					},
				],
			})
			expect(await methods['namzu/dev-servers/add']({ sessionId, name: 'dev' })).toEqual({
				ok: false,
				reason: 'name-exists',
			})
			// Writing it down starts nothing.
			expect(here.control.run).not.toHaveBeenCalled()
		} finally {
			await here.runtime.close()
		}
	})

	it('take only their own fields', async () => {
		const here = fixture({ browserPane: pane })
		const sessionId = generateSessionId()
		const methods = createDesktopHostExtensions(here.runtime, cwd, () => cwd)
		try {
			createDesktopHostExtensions(here.runtime, cwd)['namzu/project/trust']({
				confirmed: true,
				cwd,
			})
			for (const [method, params] of [
				['namzu/dev-servers/list', { sessionId, name: 'web' }],
				['namzu/dev-servers/run', { sessionId, name: 'web', command: 'rm -rf .' }],
				['namzu/dev-servers/run', { sessionId, name: 'web', permissionMode: 'anything' }],
				['namzu/dev-servers/stop', { sessionId }],
				['namzu/dev-servers/log', { sessionId, name: 'web', path: '/etc' }],
			] as const)
				await expect(methods[method](params)).rejects.toThrow('Invalid')
			expect(here.control.run).not.toHaveBeenCalled()
		} finally {
			await here.runtime.close()
		}
	})
})

describe('a worktree chosen before the first message', () => {
	const git = (...args: string[]) =>
		execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' })

	it('stops the server the person ran there rather than refusing', async () => {
		git('init', '-b', 'main')
		git('config', 'user.email', 'test@example.invalid')
		git('config', 'user.name', 'Test')
		git('add', '.')
		git('commit', '-m', 'Start')
		let running = [{ id: 'job-1', status: 'running', command: 'node server.js' }]
		const here = fixture({ browserPane: pane }, () => running)
		here.snapshot.servers = [{ name: 'web', live: true, jobId: 'job-1' }] as never
		here.control.stopAll.mockImplementation(async () => {
			running = []
		})
		const sessionId = generateSessionId()
		const methods = createDesktopHostExtensions(here.runtime, cwd, () => cwd)
		createDesktopHostExtensions(here.runtime, cwd)['namzu/project/trust']({ confirmed: true, cwd })
		try {
			await methods['namzu/dev-servers/run']({ sessionId, name: 'web' })

			expect(await methods['namzu/conversations/checkout']({ sessionId })).toMatchObject({
				branch: expect.any(String),
			})
			expect(here.control.stopAll).toHaveBeenCalled()
		} finally {
			await here.runtime.close()
		}
	})
})
