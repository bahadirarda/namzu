/** A folder remembered for one project is in its local settings file, and can be taken back. */

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'

import { removeTempDir } from '../__fixtures__/temp-dir.js'
import { loadConfig } from '../config/load.js'
import { forgetFolder, rememberFolder } from './local-folders.js'

const roots: string[] = []
afterEach(() => {
	for (const root of roots.splice(0)) removeTempDir(root)
})

function project() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-local-folders-')))
	roots.push(root)
	const home = join(root, 'home')
	const cwd = join(root, 'project')
	const shared = join(root, 'shared')
	const own = join(root, 'own')
	for (const dir of [join(home, '.namzu'), cwd, shared, own]) mkdirSync(dir, { recursive: true })
	writeFileSync(
		join(home, '.namzu', 'config.yaml'),
		JSON.stringify({ additionalDirectories: [own] }),
	)
	const folders = () => loadConfig({ home, cwd, env: {} }).additionalDirectories
	const file = () =>
		JSON.parse(readFileSync(join(cwd, '.namzu', 'settings.local.json'), 'utf8')) as object
	return { home, cwd, shared, own, folders, file }
}

it('adds a remembered folder to the person’s own without taking one away, then removes it', () => {
	const at = project()
	expect(rememberFolder(at.cwd, at.shared, true)).toMatchObject({ ok: true })
	expect(at.file()).toMatchObject({ additionalDirectories: [at.shared] })
	expect(at.folders()).toEqual([at.own, at.shared])

	expect(forgetFolder(at.cwd, at.shared, true)).toMatchObject({ ok: true })
	expect(at.file()).not.toHaveProperty('additionalDirectories')
	expect(at.folders()).toEqual([at.own])
	// Nothing of this project's to remove: say nothing about its file.
	expect(forgetFolder(at.cwd, at.own, true)).toBeUndefined()
})

it('writes nothing into a folder that is not trusted', () => {
	const at = project()
	expect(rememberFolder(at.cwd, at.shared, false)).toMatchObject({ ok: false })
	expect(at.folders()).toEqual([at.own])
})

it('adds to a profile’s list too, and leaves an empty local list meaning none', () => {
	const at = project()
	const load = (profile?: string) =>
		loadConfig({ home: at.home, cwd: at.cwd, env: {}, ...(profile ? { profile } : {}) })
			.additionalDirectories
	writeFileSync(
		join(at.home, '.namzu', 'config.yaml'),
		JSON.stringify({ profiles: { review: { additionalDirectories: [at.own] } } }),
	)
	rememberFolder(at.cwd, at.shared, true)
	expect(load('review')).toEqual([at.own, at.shared])

	writeFileSync(
		join(at.home, '.namzu', 'config.yaml'),
		JSON.stringify({ additionalDirectories: [at.own] }),
	)
	writeFileSync(
		join(at.cwd, '.namzu', 'settings.local.json'),
		JSON.stringify({ additionalDirectories: [] }),
	)
	expect(load()).toEqual([])
	// A folder written into the empty list would only add, and bring the person's own folder back.
	expect(rememberFolder(at.cwd, at.shared, true)).toMatchObject({ ok: false })
	expect(at.file()).toEqual({ additionalDirectories: [] })
	expect(load()).toEqual([])
	// The same when an earlier local file still lists folders.
	writeFileSync(
		join(at.cwd, 'namzu.config.local.json'),
		JSON.stringify({ additionalDirectories: [at.shared] }),
	)
	expect(load()).toEqual([])
})
