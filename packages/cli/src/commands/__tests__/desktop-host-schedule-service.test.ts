import { mkdirSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Sandbox, sandbox } from '../../schedule/__tests__/fixtures.js'
import { daemonCameUp, plainReason } from '../desktop-host-schedule-service.js'
import { createDesktopScheduleMethods } from '../desktop-host-schedule.js'

let sb: Sandbox
beforeEach(() => {
	sb = sandbox()
	vi.stubEnv('NAMZU_HOME', sb.home)
})
afterEach(() => {
	vi.unstubAllEnvs()
	sb.cleanup()
})

const NOW = Date.parse('2026-12-06T10:00:00.000Z')
const manifest = (platform: string) =>
	JSON.stringify({
		v: 1,
		kind: 'schedule-service',
		platform,
		name: 'namzu-scheduler',
		installedAt: 'x',
		cliVersion: '1',
		nodePath: '/n',
		binPath: '/b',
		namzuHome: sb.home,
		artifacts: [],
	})

describe('why an installed service is not running', () => {
	it('puts the system words into one plain clause, and says nothing it does not know', () => {
		expect(
			plainReason(
				'Task Scheduler: Ready, enabled, last result: access was denied (2147942405, 0x80070005)',
			),
		).toBe('Windows refused to start it (access denied)')
		expect(plainReason('Task Scheduler: task not found')).toBe('Windows has no task for it')
		expect(
			plainReason('Task Scheduler: Ready, enabled, last result: succeeded (0)'),
		).toBeUndefined()
		expect(plainReason('systemd: active')).toBeUndefined()
	})

	it('adds the reason to the service answer only while the service is installed and not answering', async () => {
		const methods = createDesktopScheduleMethods({
			pal: () => false,
			now: () => NOW,
			reason: async () => 'Windows refused to start it (access denied)',
		}).methods
		const service = () => methods['namzu/schedule/service']({})
		await expect(service()).resolves.not.toHaveProperty('reason')
		mkdirSync(sb.paths.daemon, { recursive: true })
		writeFileSync(sb.paths.service, manifest('windows-task'))
		await expect(service()).resolves.toMatchObject({
			status: 'installed',
			reason: 'Windows refused to start it (access denied)',
		})
		writeFileSync(sb.paths.heartbeat, JSON.stringify({ at: new Date(NOW - 5_000).toISOString() }))
		await expect(service()).resolves.toMatchObject({ status: 'running' })
		await expect(service()).resolves.not.toHaveProperty('reason')
	})
})

describe('waiting for the daemon after an install', () => {
	it("answers true at once for a fresh heartbeat and ignores the app's own scheduler", async () => {
		mkdirSync(sb.paths.daemon, { recursive: true })
		writeFileSync(
			sb.paths.heartbeat,
			JSON.stringify({ at: new Date(NOW).toISOString(), desktop: true }),
		)
		let clock = NOW
		const sleep = async (ms: number) => {
			clock += ms
		}
		expect(await daemonCameUp(sb.paths, 2_000, () => clock, sleep)).toBe(false)
		writeFileSync(sb.paths.heartbeat, JSON.stringify({ at: new Date(clock).toISOString() }))
		expect(await daemonCameUp(sb.paths, 2_000, () => clock, sleep)).toBe(true)
	})

	it('gives up after the wait on a fake clock, without waiting in real time', async () => {
		let clock = NOW
		const sleeps: number[] = []
		const sleep = async (ms: number) => {
			sleeps.push(ms)
			clock += ms
		}
		expect(await daemonCameUp(sb.paths, 3_000, () => clock, sleep)).toBe(false)
		expect(sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(3_000)
	})

	it('does not count a heartbeat the removed daemon left behind', async () => {
		let clock = NOW
		const sleep = async (ms: number) => {
			clock += ms
		}
		mkdirSync(sb.paths.daemon, { recursive: true })
		// Fresh by age, but written before the install began: the old daemon's.
		writeFileSync(sb.paths.heartbeat, JSON.stringify({ at: new Date(NOW - 5_000).toISOString() }))
		expect(await daemonCameUp(sb.paths, 2_000, () => clock, sleep, NOW)).toBe(false)
		writeFileSync(sb.paths.heartbeat, JSON.stringify({ at: new Date(clock).toISOString() }))
		expect(await daemonCameUp(sb.paths, 2_000, () => clock, sleep, NOW)).toBe(true)
	})

	it('counts a standby daemon (waiting for the app to close) as started', async () => {
		let clock = NOW
		const sleep = async (ms: number) => {
			clock += ms
		}
		mkdirSync(sb.paths.daemon, { recursive: true })
		writeFileSync(sb.paths.standbyHeartbeat, JSON.stringify({ at: new Date(clock).toISOString() }))
		expect(await daemonCameUp(sb.paths, 2_000, () => clock, sleep, NOW)).toBe(true)
	})

	it('answers running and waiting while only the standby daemon has written, the app owning the home', async () => {
		mkdirSync(sb.paths.daemon, { recursive: true })
		writeFileSync(sb.paths.service, manifest('windows-task'))
		// The app's own beat is ignored; the standby daemon's counts.
		writeFileSync(
			sb.paths.heartbeat,
			JSON.stringify({ desktop: true, at: new Date(NOW).toISOString() }),
		)
		writeFileSync(
			sb.paths.standbyHeartbeat,
			JSON.stringify({ at: new Date(NOW - 1_000).toISOString() }),
		)
		const methods = createDesktopScheduleMethods({
			pal: () => false,
			now: () => NOW,
		}).methods
		const answer = await methods['namzu/schedule/service']()
		expect(answer).toMatchObject({ status: 'running', installed: true, waiting: true })
	})
})
