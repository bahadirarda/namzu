import { describe, expect, it, vi } from 'vitest'
import {
	type EngineUpdateNotice,
	readEngineInstallRequest,
} from '../shared/engine-update-protocol.js'
import { quietRunner } from './engine-updates-system.js'
import {
	EngineUpdates,
	type EngineUpdatesDeps,
	emptyCache,
	installFailureText,
} from './engine-updates.js'

const CODEX = { path: '/h/.npm-global/bin/codex', shim: false }
const NPM = { path: '/h/node/bin/npm', shim: false }

function build(runQuietly?: EngineUpdatesDeps['runQuietly'], withNpm = true) {
	let codexPresent = false
	const notices: EngineUpdateNotice[] = []
	const envs: (NodeJS.ProcessEnv | undefined)[] = []
	const updates = new EngineUpdates({
		platform: 'linux',
		install: { platform: 'linux', home: '/home/a', npmPrefix: '/h/.npm-global' },
		find: (name) =>
			name === 'codex'
				? codexPresent
					? CODEX
					: undefined
				: name === 'npm' && withNpm
					? NPM
					: undefined,
		realPath: () => undefined,
		version: async () => '0.162.0',
		latest: async () => ({ ok: true, version: '0.162.0' }),
		bundledVersion: () => '35.0.0',
		cache: { read: () => emptyCache(), write: () => undefined },
		clock: { now: () => 1_000_000_000, after: () => () => undefined, every: () => () => undefined },
		blocker: () => undefined,
		stopServers: async () => undefined,
		open: async () => ({ tabId: 'never' }),
		updated: () => undefined,
		broadcast: () => undefined,
		notice: (_window, notice) => notices.push(notice),
		record: () => undefined,
		installEnv: async (npm) => ({ PATH: `${npm.path}:/usr/bin` }),
		...(runQuietly
			? {
					runQuietly: (launch) => {
						envs.push(launch.env)
						return runQuietly(launch)
					},
				}
			: {}),
	})
	return {
		updates,
		notices,
		envs,
		appear: () => {
			codexPresent = true
		},
	}
}

const row = (fake: ReturnType<typeof build>) =>
	fake.updates.state().items.find((item) => item.id === 'codex-cli')

describe('installing a missing program in the background', () => {
	it('runs npm with node first on PATH, shows Installing, then the installed version', async () => {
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
		expect(row(fake)?.missing).toBe(true)
		expect(await fake.updates.install('codex-cli', { windowId: 'w1' })).toEqual({ ok: true })
		expect(launches[0]).toEqual([NPM.path, 'install', '-g', '@openai/codex@latest'])
		expect(fake.envs[0]?.PATH?.startsWith(NPM.path)).toBe(true)
		expect(row(fake)).toMatchObject({ installing: true, status: 'updating' })
		fake.appear()
		finish({ exitCode: 0 })
		await vi.waitFor(() => expect(fake.notices).toHaveLength(1))
		expect(fake.notices[0]).toEqual({
			text: 'Codex CLI installed — version 0.162.0',
			tone: 'success',
		})
		expect(row(fake)?.missing).toBeUndefined()
		expect(row(fake)?.installing).toBeUndefined()
	})

	it('says plainly when npm cannot write to its folder', async () => {
		const fake = build(async () => ({ exitCode: 243, tail: 'npm ERR! EACCES: permission denied' }))
		await fake.updates.check()
		await fake.updates.install('codex-cli', {})
		await vi.waitFor(() => expect(row(fake)?.status).toBe('failed'))
		expect(row(fake)?.missing).toBe(true)
		expect(row(fake)?.error).toMatch(/cannot write to the folder/)
		expect(fake.notices[0]?.tone).toBe('error')
	})

	it('says plainly when the network did not answer', async () => {
		const fake = build(async () => ({ exitCode: 1, tail: 'npm ERR! code ENOTFOUND registry' }))
		await fake.updates.check()
		await fake.updates.install('codex-cli', {})
		await vi.waitFor(() => expect(row(fake)?.status).toBe('failed'))
		expect(row(fake)?.error).toMatch(/internet connection/)
		expect(row(fake)?.error).not.toMatch(/terminal/)
	})

	it('refuses with a reason when npm is missing, and never installs over a copy that appeared', async () => {
		const run = vi.fn(async () => ({ exitCode: 0 }))
		const noNpm = build(run, false)
		await noNpm.updates.check()
		expect(await noNpm.updates.install('codex-cli', {})).toMatchObject({
			ok: false,
			reason: expect.stringMatching(/Node\.js and npm/),
		})
		const there = build(run)
		await there.updates.check()
		there.appear()
		expect(await there.updates.install('codex-cli', {})).toMatchObject({ ok: false })
		expect(run).not.toHaveBeenCalled()
	})

	it('only installs the two outside programs, and reads a request strictly', async () => {
		const fake = build(async () => ({ exitCode: 0 }))
		expect(await fake.updates.install('namzu-cli', {})).toMatchObject({ ok: false })
		expect(readEngineInstallRequest({ engine: 'claude-code' })).toEqual({ engine: 'claude-code' })
		expect(() => readEngineInstallRequest({ engine: 'namzu-cli' })).toThrow()
		expect(() => readEngineInstallRequest({ engine: 'codex-cli', command: 'x' })).toThrow()
	})

	it('maps output to plain reasons', () => {
		expect(installFailureText('claude-code', 'linux', 'getaddrinfo EAI_AGAIN')).toMatch(/internet/)
		expect(installFailureText('claude-code', 'linux', 'boom')).toMatch(/Try again/)
	})

	it('passes a per-run environment through the quiet runner', async () => {
		const seen: NodeJS.ProcessEnv[] = []
		const run = quietRunner({
			env: { PATH: '/a' },
			run: (_f, _a, options, cb) => {
				seen.push(options.env)
				cb(null, 'ok', '')
			},
		})
		await run({ command: 'x', args: [], env: { PATH: '/b' } })
		expect(seen[0]?.PATH).toBe('/b')
	})
})
