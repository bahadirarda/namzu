/**
 * The scheduler task's action carries no PowerShell, and a task that still has the old form is
 * registered again in the new one.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { migrateLegacyScheduleTask } from '../../commands/desktop-host-schedule-service.js'
import { installService } from '../service/index.js'
import { type ServiceManifest, readManifest, writeManifest } from '../service/manifest.js'
import { migrateLegacyWindowsTask } from '../service/migrate.js'
import type { CommandRunner } from '../service/runner.js'
import { isPowerShellTaskAction, taskXml, windowsTaskAction } from '../service/windows-task.js'
import { type Sandbox, sandbox } from './fixtures.js'

let sb: Sandbox
beforeEach(() => {
	sb = sandbox()
})
afterEach(() => sb.cleanup())

const root = 'C:\\Windows'
const app = {
	node: 'C:\\Users\\Arda\\AppData\\Local\\Programs\\Namzu\\Namzu.exe',
	bin: 'C:\\Users\\Arda\\AppData\\Local\\Programs\\Namzu\\resources\\cli\\dist\\bin.js',
	namzuHome: 'C:\\Users\\Arda\\.namzu',
}
const npm = {
	node: 'C:\\Program Files\\nodejs\\node.exe',
	bin: 'C:\\Users\\Arda\\AppData\\Roaming\\npm\\node_modules\\@namzu\\cli\\dist\\bin.js',
	namzuHome: 'C:\\Users\\Arda\\.namzu',
}
const legacyXml = taskXml({
	userId: 'PC\\Arda',
	description: `namzu scheduler for NAMZU_HOME=${app.namzuHome}`,
	command: `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
	args: ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', 'AAAA'],
})

describe('the task action', () => {
	it('starts the app executable with the launcher switch for a Desktop install', () => {
		const xml = taskXml({
			userId: 'PC\\Arda',
			description: 'x',
			...windowsTaskAction(root, app, true),
		})
		expect(xml).toContain(`<Command>${app.node}</Command>`)
		expect(xml).toContain('--schedule-daemon --cli')
		expect(xml).toContain('<LogonType>InteractiveToken</LogonType>')
		expect(xml).toContain('<Interval>PT5M</Interval>')
		expect(xml).not.toMatch(/powershell|EncodedCommand/i)
		expect(isPowerShellTaskAction(xml)).toBe(false)
	})

	it('starts the CLI Node behind a headless console host for a CLI install', () => {
		const action = windowsTaskAction(root, npm, false)
		expect(action.command).toBe(`${root}\\System32\\conhost.exe`)
		expect(action.args.slice(0, 2)).toEqual(['--headless', npm.node])
		expect(JSON.stringify(action)).not.toMatch(/powershell|EncodedCommand/i)
	})

	it('recognises only the old PowerShell form', () => {
		expect(isPowerShellTaskAction(legacyXml)).toBe(true)
		expect(
			isPowerShellTaskAction(
				taskXml({ userId: 'PC\\Arda', description: 'x', ...windowsTaskAction(root, npm, false) }),
			),
		).toBe(false)
	})
})

function seed(): ServiceManifest {
	const manifest: ServiceManifest = {
		v: 1,
		kind: 'schedule-service',
		platform: 'windows-task',
		name: 'namzu-scheduler',
		installedAt: '2026-12-01T00:00:00.000Z',
		cliVersion: '1',
		nodePath: app.node,
		binPath: app.bin,
		namzuHome: app.namzuHome,
		artifacts: [{ type: 'windows-task', taskPath: '\\namzu\\namzu-scheduler' }],
		windows: { taskPath: '\\namzu\\namzu-scheduler', schtasks: `${root}\\System32\\schtasks.exe` },
	}
	writeManifest(sb.paths, manifest)
	return manifest
}

function runner(querySays: string, createCode = 0) {
	const calls: string[][] = []
	const created: string[] = []
	const run: CommandRunner = async (command, args) => {
		calls.push([command, ...args])
		if (command.endsWith('whoami.exe')) return { code: 0, stdout: 'PC\\Arda\r\n', stderr: '' }
		if (args[0] === '/Query') return { code: 0, stdout: querySays, stderr: '' }
		if (args[0] === '/Create') {
			created.push(readFileSync(String(args[4])).toString('utf16le'))
			return { code: createCode, stdout: '', stderr: createCode ? 'denied' : '' }
		}
		return { code: 0, stdout: '', stderr: '' }
	}
	return { run, calls, created }
}

describe('migration of an old task', () => {
	it('registers the launcher form under the same name and logs it', async () => {
		seed()
		const r = runner(legacyXml)
		const result = await migrateLegacyWindowsTask({
			paths: sb.paths,
			run: r.run,
			env: { SystemRoot: root },
			version: '1',
		})
		expect(result.status).toBe('migrated')
		expect(r.calls.some((c) => c[1] === '/Create' && c[3] === '\\namzu\\namzu-scheduler')).toBe(
			true,
		)
		const xml = r.created[0] ?? ''
		expect(xml).toContain('--schedule-daemon')
		expect(xml).toContain('<LogonTrigger>')
		expect(xml).toContain('<Interval>PT5M</Interval>')
		expect(xml).not.toMatch(/powershell/i)
		expect(readManifest(sb.paths)?.installedAt).toBe('2026-12-01T00:00:00.000Z')
		expect(existsSync(join(sb.paths.daemon, 'launcher-migration.log'))).toBe(true)
	})

	it('leaves a task another home registered under the same name alone', async () => {
		seed()
		const other = legacyXml.replace(app.namzuHome, 'C:\\Users\\Someone\\.namzu')
		const r = runner(other)
		const result = await migrateLegacyWindowsTask({
			paths: sb.paths,
			run: r.run,
			env: { SystemRoot: root },
			version: '1',
		})
		expect(result.status).toBe('none')
		expect(r.calls.some((c) => c[1] === '/Create')).toBe(false)
	})

	it('leaves a manifest that pinned a plain Node alone', async () => {
		writeManifest(sb.paths, { ...seed(), nodePath: npm.node })
		const r = runner(legacyXml)
		const result = await migrateLegacyWindowsTask({
			paths: sb.paths,
			run: r.run,
			env: { SystemRoot: root },
			version: '1',
		})
		expect(result.status).toBe('none')
		expect(r.calls.some((c) => c[1] === '/Create')).toBe(false)
	})

	it('leaves a current task alone', async () => {
		seed()
		const r = runner(
			taskXml({ userId: 'u\\u', description: 'x', ...windowsTaskAction(root, app, true) }),
		)
		const result = await migrateLegacyWindowsTask({
			paths: sb.paths,
			run: r.run,
			env: {},
			version: '1',
		})
		expect(result.status).toBe('none')
		expect(r.calls.some((c) => c[1] === '/Create')).toBe(false)
	})

	it('keeps the old task when the new one is refused', async () => {
		seed()
		const r = runner(legacyXml, 1)
		const result = await migrateLegacyWindowsTask({
			paths: sb.paths,
			run: r.run,
			env: { SystemRoot: root },
			version: '1',
		})
		expect(result.status).toBe('failed')
		expect(r.calls.some((c) => c[1] === '/Delete')).toBe(false)
		expect(readManifest(sb.paths)?.nodePath).toBe(app.node)
	})

	it('does nothing off Windows, and checks the heartbeat after a move', async () => {
		seed()
		const off = runner(legacyXml)
		expect(await migrateLegacyScheduleTask(sb.paths, { platform: 'linux', run: off.run })).toBe(
			'none',
		)
		expect(off.calls).toHaveLength(0)
		const r = runner(legacyXml)
		expect(
			await migrateLegacyScheduleTask(sb.paths, {
				platform: 'win32',
				run: r.run,
				env: { SystemRoot: root },
				cameUp: async () => true,
			}),
		).toBe('migrated')
	})
})

describe('install', () => {
	it('a repair-style install writes the launcher form for the Desktop host', async () => {
		const r = runner('')
		const out = await installService(
			{
				paths: sb.paths,
				run: r.run,
				env: { SystemRoot: root, ELECTRON_RUN_AS_NODE: '1' },
				version: '1',
			},
			{ platform: 'windows-task', name: 'namzu-scheduler', program: app },
		)
		expect(out.problems).toEqual([])
		expect(r.created[0]).toContain('--schedule-daemon')
		expect(r.created[0]).not.toMatch(/powershell/i)
	})
})
