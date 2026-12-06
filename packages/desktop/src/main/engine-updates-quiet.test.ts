import { describe, expect, it, vi } from 'vitest'
import type { EngineUpdateNotice, EngineUpdatesState } from '../shared/engine-update-protocol.js'
import { quietRunner } from './engine-updates-system.js'
import { EngineUpdates, type EngineUpdatesDeps, emptyCache } from './engine-updates.js'

const CODEX = { path: '/h/.npm-global/bin/codex', shim: false }
const NPM = { path: '/usr/bin/npm', shim: false }

function build(runQuietly?: EngineUpdatesDeps['runQuietly']) {
	const versions = new Map<string, string>([[CODEX.path, '0.154.0']])
	const notices: EngineUpdateNotice[] = []
	const states: EngineUpdatesState[] = []
	const opened: string[] = []
	const updates = new EngineUpdates({
		platform: 'linux',
		install: { platform: 'linux', home: '/home/arda', npmPrefix: '/h/.npm-global' },
		find: (name) => (name === 'codex' ? CODEX : name === 'npm' ? NPM : undefined),
		realPath: () => undefined,
		version: async (program) => versions.get(program.path),
		latest: async () => ({ ok: true, version: '0.162.0' }),
		bundledVersion: () => '35.0.0',
		cache: { read: () => emptyCache(), write: () => undefined },
		clock: { now: () => 1_000_000_000, after: () => () => undefined, every: () => () => undefined },
		blocker: () => undefined,
		stopServers: async () => undefined,
		open: async () => {
			opened.push('tab')
			return { tabId: 'terminal-1' }
		},
		updated: () => undefined,
		broadcast: (state) => states.push(state),
		notice: (_window, notice) => notices.push(notice),
		record: () => undefined,
		...(runQuietly ? { runQuietly } : {}),
	})
	return { updates, versions, notices, states, opened }
}

describe('an update with no terminal and no project', () => {
	it('runs a known install in the background, shows it updating, and reports the result', async () => {
		let finish: (value: { exitCode: number }) => void = () => undefined
		const launches: string[][] = []
		const fake = build(
			(launch) =>
				new Promise((resolve) => {
					launches.push([launch.command, ...launch.args])
					finish = resolve
				}),
		)
		await fake.updates.check()
		// No project is named anywhere in the context.
		const result = await fake.updates.update('codex-cli', { windowId: 'w1', groupId: 'g1' })
		expect(result).toEqual({ ok: true })
		expect(fake.opened).toEqual([])
		expect(launches[0]?.slice(0, 3)).toEqual(['/usr/bin/npm', 'install', '-g'])
		expect(fake.updates.state().items.find((i) => i.id === 'codex-cli')?.status).toBe('updating')
		fake.versions.set(CODEX.path, '0.162.0')
		finish({ exitCode: 0 })
		await vi.waitFor(() => expect(fake.notices).toHaveLength(1))
		expect(fake.notices[0]).toEqual({ text: 'Codex CLI updated to 0.162.0', tone: 'success' })
		expect(fake.updates.state().items.find((i) => i.id === 'codex-cli')?.status).toBe('current')
	})

	it('shows the failure in the row without pointing at a terminal tab', async () => {
		const fake = build(async () => ({ exitCode: 1, tail: 'EACCES: permission denied' }))
		await fake.updates.check()
		await fake.updates.update('codex-cli', { groupId: 'g1' })
		await vi.waitFor(() =>
			expect(fake.updates.state().items.find((i) => i.id === 'codex-cli')?.status).toBe('failed'),
		)
		const row = fake.updates.state().items.find((i) => i.id === 'codex-cli')
		expect(row?.error).toMatch(/permission to write/)
		expect(row?.error).not.toMatch(/terminal tab/)
	})

	it('falls back to a terminal tab where no background runner exists', async () => {
		const fake = build()
		await fake.updates.check()
		expect(await fake.updates.update('codex-cli', { groupId: 'g1' })).toEqual({
			ok: true,
			tabId: 'terminal-1',
		})
		expect(fake.opened).toEqual(['tab'])
	})
})

describe('quietRunner', () => {
	it('resolves 0 on success and the error code and output tail on failure', async () => {
		const ok = quietRunner({ run: (_f, _a, _o, cb) => cb(null, 'done', '') })
		expect(await ok({ command: 'x', args: [] })).toEqual({ exitCode: 0, tail: 'done' })
		const bad = quietRunner({
			run: (_f, _a, _o, cb) => cb(Object.assign(new Error('boom'), { code: 3 }), '', 'EACCES'),
		})
		expect(await bad({ command: 'x', args: [] })).toMatchObject({ exitCode: 3 })
		const thrown = quietRunner({
			run: () => {
				throw new Error('nope')
			},
		})
		expect(await thrown({ command: 'x', args: [] })).toEqual({ exitCode: 1, tail: 'nope' })
	})
})
