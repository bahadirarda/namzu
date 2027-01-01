/**
 * The helper a packaged program carries (`NAMZU_MAC_HELPER`): used as it is, so
 * a Mac without the Swift compiler has it and nothing is compiled or signed.
 * The apps here are fakes in a temporary folder; nothing is launched.
 */

import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	MAC_HELPER_APP_ENV,
	builtMacHelper,
	bundledMacHelper,
	connectMacHelper,
	ensureMacHelper,
	macHelperInfoPlist,
	macHelperPaths,
	macHelperSourceHash,
	macHelperSourcePath,
	olderMacHelper,
} from '../a11y/macos-helper.js'
import type { runCommand } from '../util/spawn.js'

const roots: string[] = []
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const BUILD = '0123456789abcdef'

function carried(plist = macHelperInfoPlist(BUILD), executable = true) {
	// Short, so the socket stays inside the Namzu home and is not moved to the system's folder.
	const root = mkdtempSync(join(tmpdir(), 'mh-'))
	roots.push(root)
	const bundle = join(root, 'Helpers', 'Namzu Computer Use.app')
	mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true })
	writeFileSync(join(bundle, 'Contents', 'Info.plist'), plist)
	if (executable) writeFileSync(join(bundle, 'Contents', 'MacOS', 'NamzuComputerUse'), 'fake')
	const env = { NAMZU_HOME: join(root, 'home'), [MAC_HELPER_APP_ENV]: bundle }
	return { root, bundle, env }
}

describe('a carried macOS helper', () => {
	it('is the helper, with nothing compiled or signed', async () => {
		const { bundle, env } = carried()
		const run = vi.fn() as unknown as typeof runCommand
		const hasTool = vi.fn(async () => false)
		const paths = await ensureMacHelper({ env, run, hasTool })
		expect(paths.bundle).toBe(bundle)
		expect(paths.executable).toBe(join(bundle, 'Contents', 'MacOS', 'NamzuComputerUse'))
		expect(paths.hash).toBe(BUILD)
		expect(builtMacHelper(env)).toEqual(paths)
		expect(run).not.toHaveBeenCalled()
		expect(hasTool).not.toHaveBeenCalled()
		expect(existsSync(paths.root)).toBe(true)
	})

	it('has a socket of its own, apart from a helper built from source with the same stamp', () => {
		const { env } = carried()
		const paths = bundledMacHelper(env)
		expect(paths?.socket).not.toBe(macHelperPaths(env, BUILD).socket)
		expect(paths?.state).not.toBe(macHelperPaths(env, BUILD).state)
	})

	it('is not taken for the same helper in another copy of the app', () => {
		const here = carried()
		const there = carried()
		const env = { ...here.env, [MAC_HELPER_APP_ENV]: there.bundle }
		expect(bundledMacHelper(env)?.socket).not.toBe(bundledMacHelper(here.env)?.socket)
		expect(bundledMacHelper(here.env)?.socket).toBe(bundledMacHelper(here.env)?.socket)
	})

	it('knows of a helper compiled here before, whose permission does not count for it', () => {
		const { env } = carried()
		expect(olderMacHelper(env)).toBe(false)
		const built = macHelperPaths(env, 'older')
		mkdirSync(join(built.bundle, 'Contents', 'MacOS'), { recursive: true })
		writeFileSync(built.executable, 'fake')
		expect(olderMacHelper(env)).toBe(true)
		expect(olderMacHelper({ NAMZU_HOME: env.NAMZU_HOME })).toBe(false)
	})

	it('is not taken when the app named is another, unfinished or gone', () => {
		const other = carried(macHelperInfoPlist(BUILD).replace('com.namzu.computer-use', 'x.y'))
		expect(bundledMacHelper(other.env)).toBeUndefined()
		expect(bundledMacHelper(carried(macHelperInfoPlist(BUILD), false).env)).toBeUndefined()
		expect(bundledMacHelper(carried(macHelperInfoPlist('')).env)).toBeUndefined()
		const gone = carried()
		rmSync(gone.bundle, { recursive: true })
		expect(bundledMacHelper(gone.env)).toBeUndefined()
		expect(bundledMacHelper({})).toBeUndefined()
	})

	it('leaves a helper built from source as it was when none is named', () => {
		const { root } = carried()
		const env = { NAMZU_HOME: join(root, 'built') }
		const paths = macHelperPaths(
			env,
			macHelperSourceHash(readFileSync(macHelperSourcePath(), 'utf8')),
		)
		mkdirSync(join(paths.bundle, 'Contents', 'MacOS'), { recursive: true })
		writeFileSync(paths.executable, 'fake')
		writeFileSync(paths.state, JSON.stringify({ hash: paths.hash, signing: 'identity' }))
		expect(builtMacHelper(env)).toEqual(paths)
	})

	it('is started from where it is, before this Namzu home has a helper folder', async () => {
		const { bundle, env } = carried()
		const paths = bundledMacHelper(env)
		if (!paths) throw new Error('no helper')
		const run = vi.fn(async () => ({
			exitCode: 1,
			stdout: '',
			stderr: 'no desktop session',
		})) as unknown as typeof runCommand
		await expect(connectMacHelper({ paths, env, run })).rejects.toThrow('no desktop session')
		expect(run).toHaveBeenCalledWith(
			'open',
			['-g', '-n', '-a', bundle, '--args', '--socket', paths.socket, '--build', BUILD],
			expect.anything(),
		)
	})

	// A link to the same app is followed by whoever compares the helper's own path.
	it('keeps the name it was given', () => {
		const { root, bundle, env } = carried()
		const link = join(root, 'link.app')
		symlinkSync(bundle, link)
		expect(bundledMacHelper({ ...env, [MAC_HELPER_APP_ENV]: link })?.bundle).toBe(link)
	})
})
