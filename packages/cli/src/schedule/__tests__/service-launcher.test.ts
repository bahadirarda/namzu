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
import {
	isPowerShellTaskAction,
	taskXml,
	versionFolderTaskProgram,
	versionedLauncher,
	windowsTaskAction,
} from '../service/windows-task.js'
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

// The versioned Desktop layout: one folder per version, a stable launcher beside current.json.
const install = 'C:\\Users\\Şule Öz\\AppData\\Local\\Programs\\Namzu'
const versioned = {
	node: `${install}\\app-0.8.47\\Namzu-app.exe`,
	bin: `${install}\\app-0.8.47\\resources\\cli\\dist\\bin.js`,
	namzuHome: 'C:\\Users\\Şule Öz\\.namzu',
}
const present = new Set([`${install}\\current.json`, `${install}\\Namzu.exe`])
const exists = (path: string): boolean => present.has(path)

describe('the task in the versioned layout', () => {
	it('finds the launcher from the app of any version folder, and only for a versioned install', () => {
		expect(versionedLauncher(versioned.node, exists)).toBe(`${install}\\Namzu.exe`)
		expect(versionedLauncher(`${install}\\app-0.9.0\\namzu-app.exe`, exists)).toBe(
			`${install}\\Namzu.exe`,
		)
		expect(versionedLauncher(`${install}\\Namzu.exe`, exists)).toBe(`${install}\\Namzu.exe`)
		// No current.json or no launcher: a flat install or a copy somewhere else.
		expect(versionedLauncher(versioned.node, () => false)).toBeUndefined()
		expect(versionedLauncher(`${install}\\Namzu-app.exe`, exists)).toBeUndefined()
		expect(versionedLauncher('C:\\Program Files\\nodejs\\node.exe', exists)).toBeUndefined()
		expect(versionedLauncher('/usr/bin/node', exists)).toBeUndefined()
	})

	it('registers the launcher and no path from a version folder', () => {
		const action = windowsTaskAction(root, versioned, true, exists)
		expect(action.command).toBe(`${install}\\Namzu.exe`)
		expect(action.args).toEqual(['--schedule-daemon', '--home', versioned.namzuHome])
		const xml = taskXml({ userId: 'PC\\Arda', description: 'x', ...action })
		expect(xml).not.toMatch(/app-0\.8\.47|--cli/)
		expect(versionFolderTaskProgram(xml)).toBeUndefined()
	})

	it('keeps the old form for a flat install', () => {
		const action = windowsTaskAction(root, app, true, exists)
		expect(action.command).toBe(app.node)
		expect(action.args).toContain('--cli')
	})

	it('recognises a task that still names a version folder', () => {
		const old = taskXml({
			userId: 'PC\\Arda',
			description: 'x',
			...windowsTaskAction(root, versioned, true, () => false),
		})
		expect(versionFolderTaskProgram(old)).toBe(versioned.node)
		const half = taskXml({
			userId: 'PC\\Arda',
			description: 'x',
			command: `${install}\\Namzu.exe`,
			args: ['--schedule-daemon', '--cli', versioned.bin, '--home', versioned.namzuHome],
		})
		expect(versionFolderTaskProgram(half)).toBe(`${install}\\Namzu.exe`)
		expect(versionFolderTaskProgram(legacyXml)).toBeUndefined()
	})

	it('does not take a folder that merely starts with app- for a version folder', () => {
		const odd = 'C:\\Tools\\app-tools\\Namzu'
		const task = taskXml({
			userId: 'PC\\Arda',
			description: 'x',
			command: `${odd}\\Namzu.exe`,
			args: ['--schedule-daemon', '--home', versioned.namzuHome],
		})
		expect(versionFolderTaskProgram(task)).toBeUndefined()
		expect(versionedLauncher(`${odd}\\app-tools\\Namzu-app.exe`, () => true)).toBeUndefined()
	})
})

describe('migration of a task that names a version folder', () => {
	const pinned = (): ServiceManifest => ({
		...seed(),
		nodePath: versioned.node,
		binPath: versioned.bin,
		namzuHome: versioned.namzuHome,
	})
	const oldXml = taskXml({
		userId: 'PC\\Arda',
		description: `namzu scheduler for NAMZU_HOME=${versioned.namzuHome}`,
		...windowsTaskAction(root, versioned, true, () => false),
	})

	it('registers the stable launcher under the same name, after the folder was cleaned away', async () => {
		writeManifest(sb.paths, pinned())
		const r = runner(oldXml)
		const result = await migrateLegacyWindowsTask(
			{ paths: sb.paths, run: r.run, env: { SystemRoot: root }, version: '1' },
			exists,
		)
		expect(result.status).toBe('migrated')
		const xml = r.created[0] ?? ''
		expect(xml).toContain(`<Command>${install}\\Namzu.exe</Command>`)
		expect(xml).toContain('--schedule-daemon')
		expect(xml).not.toMatch(/app-0\.8\.47|--cli/)
		expect(xml).toContain('<Interval>PT5M</Interval>')
		expect(readManifest(sb.paths)?.installedAt).toBe('2026-12-01T00:00:00.000Z')
	})

	it('does it once: the task it wrote is left alone at the next start', async () => {
		writeManifest(sb.paths, pinned())
		const first = runner(oldXml)
		await migrateLegacyWindowsTask(
			{ paths: sb.paths, run: first.run, env: { SystemRoot: root }, version: '1' },
			exists,
		)
		const second = runner(first.created[0] ?? '')
		const result = await migrateLegacyWindowsTask(
			{ paths: sb.paths, run: second.run, env: { SystemRoot: root }, version: '1' },
			exists,
		)
		expect(result.status).toBe('none')
		expect(second.calls.some((c) => c[1] === '/Create')).toBe(false)
	})

	it('leaves it alone when the install is not versioned (nothing to resolve a launcher from)', async () => {
		writeManifest(sb.paths, pinned())
		const r = runner(oldXml)
		const result = await migrateLegacyWindowsTask(
			{ paths: sb.paths, run: r.run, env: { SystemRoot: root }, version: '1' },
			() => false,
		)
		expect(result.status).toBe('none')
		expect(r.calls.some((c) => c[1] === '/Create')).toBe(false)
	})
})
