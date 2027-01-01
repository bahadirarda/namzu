import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureProject, slugForCwd } from '@namzu/sdk'
import { afterEach, describe, expect, it } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { canonicalFolder } from './folder-access.js'
import { Operator } from './operator.js'
import { ProjectNameStore } from './project-names.js'
import { ProjectOriginStore, isNamzuFolder } from './project-origins.js'
import { tmpRoot } from './test-temp-root.js'
import { TrustedFolderStore, createFolderTrustGuard } from './trusted-folders.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

async function setup(
	options: {
		rename?: (from: string, to: string) => Promise<void>
		saveListFails?: number
		journal?: { begin(entry: { from: string; to: string; name: string }): void; end(): void }
		/** Keeps the record of each trusted folder's automatic settings, as the app does. */
		guarded?: boolean
		env?: NodeJS.ProcessEnv
	} = {},
) {
	const root = tmpRoot('namzu-folder-rename-')
	directories.push(root)
	const namzuParent = join(root, 'Documents', 'Namzu')
	const home = join(root, 'home')
	await mkdir(namzuParent, { recursive: true })
	await mkdir(home, { recursive: true })
	const names = new ProjectNameStore(join(root, 'project-names.json'))
	const origins = new ProjectOriginStore(join(root, 'project-origins.json'))
	const saved: string[][] = []
	let failures = options.saveListFails ?? 0
	const events: DesktopEvent[] = []
	const trustedFolders = new TrustedFolderStore(join(root, 'trusted-folders.json'))
	const owner: Operator = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, ...options.env },
		},
		(event) => events.push(event),
		root,
		undefined,
		undefined,
		undefined,
		options.guarded
			? createFolderTrustGuard({
					store: trustedFolders,
					enabled: () => true,
					canonical: canonicalFolder,
				})
			: undefined,
		{
			projectNames: names,
			projectFolders: {
				owns: (path) => isNamzuFolder(path, namzuParent, origins),
				home: () => home,
				moved: (from, to) => origins.move(from, to),
				saveList: () => {
					if (failures > 0) {
						failures -= 1
						throw new Error('disk full')
					}
					saved.push(owner.listProjects().map((item) => item.path))
				},
				...(options.rename ? { rename: options.rename } : {}),
				...(options.journal ? { journal: options.journal } : {}),
			},
		},
	)
	owners.push(owner)
	return { owner, root, namzuParent, home, names, origins, saved, events, trustedFolders }
}

async function namzuProject(env: Awaited<ReturnType<typeof setup>>, folder = 'New project') {
	const path = join(env.namzuParent, folder)
	await mkdir(path)
	env.origins.add(path)
	const project = await env.owner.openProject(path)
	// A conversation record under the Namzu home, as the engine would have written one.
	const ensured = await ensureProject({ home: env.home, cwd: path })
	await writeFile(join(ensured.projectDir, 'one.jsonl'), '{"line":1}\n')
	return { project, path, ensured }
}

describe('renameProjectAndFolder', () => {
	it('renames the folder Namzu made and moves everything that holds its path', async () => {
		const env = await setup()
		const { project, path, ensured } = await namzuProject(env)
		expect(project.folderIsNamzus).toBe(true)
		const renamed = await env.owner.renameProjectAndFolder(project.id, 'Copenhagen Trip')
		const target = join(env.namzuParent, 'Copenhagen Trip')
		expect(renamed).toMatchObject({
			id: project.id,
			path: target,
			name: 'Copenhagen Trip',
			folderRenamed: true,
		})
		await expect(stat(path)).rejects.toThrow()
		expect((await stat(target)).isDirectory()).toBe(true)
		// The conversation records followed the folder.
		expect(await readdir(join(env.home, 'projects'))).toEqual([slugForCwd(target)])
		expect(
			await readFile(join(env.home, 'projects', slugForCwd(target), 'one.jsonl'), 'utf8'),
		).toBe('{"line":1}\n')
		expect(ensured.slug).not.toBe(slugForCwd(target))
		// The stores that key by path.
		expect(env.names.get(path)).toBeUndefined()
		expect(env.names.get(target)).toBe('Copenhagen Trip')
		expect(env.origins.has(path)).toBe(false)
		expect(env.origins.has(target)).toBe(true)
		expect(env.saved.at(-1)).toEqual([target])
		// Still one project, ready and trusted at the new place, with the same id.
		const listed = env.owner.listProjects()
		expect(listed).toHaveLength(1)
		expect(listed[0]).toMatchObject({
			id: project.id,
			path: target,
			status: 'ready',
			trusted: true,
		})
	})

	it('clears the line about the engine closing from an open conversation', async () => {
		const env = await setup()
		const { project } = await namzuProject(env)
		const session = await env.owner.newConversation(project.id)
		env.events.length = 0
		await env.owner.renameProjectAndFolder(project.id, 'Trip')
		const states = env.events.filter(
			(event) => event.kind === 'state' && event.sessionId === session.id,
		)
		expect(states[0]).toMatchObject({ error: 'Renaming the project…' })
		expect(states.at(-1)).toMatchObject({ clearError: true })
		expect(states.at(-1)).not.toHaveProperty('error')
	})

	it('takes the next free name when the folder name is taken', async () => {
		const env = await setup()
		await mkdir(join(env.namzuParent, 'Trip'))
		const { project } = await namzuProject(env)
		const renamed = await env.owner.renameProjectAndFolder(project.id, 'Trip')
		expect(renamed.path).toBe(join(env.namzuParent, 'Trip 2'))
		expect(renamed.name).toBe('Trip')
	})

	it('never renames a folder the person chose; only the shown name changes', async () => {
		const env = await setup()
		const chosen = join(env.root, 'my-own-folder')
		await mkdir(chosen)
		const project = await env.owner.openProject(chosen)
		expect(project.folderIsNamzus).toBeUndefined()
		const renamed = await env.owner.renameProjectAndFolder(project.id, 'Trip')
		expect(renamed).toMatchObject({ path: chosen, name: 'Trip' })
		expect(renamed.folderRenamed).toBeUndefined()
		expect((await stat(chosen)).isDirectory()).toBe(true)
	})

	it('keeps the folder name and says so when something holds the folder', async () => {
		const env = await setup({
			rename: async () => {
				throw Object.assign(new Error('resource busy'), { code: 'EBUSY' })
			},
		})
		const { project, path, ensured } = await namzuProject(env)
		env.events.length = 0
		const renamed = await env.owner.renameProjectAndFolder(project.id, 'Trip')
		// The windows hear the new name too: the reopening before it told them the old one.
		const told = env.events.flatMap((event) =>
			event.kind === 'connection' && event.project.id === project.id ? [event.project] : [],
		)
		expect(told.at(-1)).toMatchObject({ name: 'Trip', path, status: 'ready' })
		expect(renamed.folderNote).toBe('The folder keeps its name because something is using it.')
		expect(renamed).toMatchObject({ id: project.id, path, name: 'Trip', status: 'ready' })
		expect(renamed.folderRenamed).toBeUndefined()
		expect((await stat(path)).isDirectory()).toBe(true)
		expect(await readdir(join(env.home, 'projects'))).toEqual([ensured.slug])
		expect(env.names.get(path)).toBe('Trip')
		expect(env.origins.has(path)).toBe(true)
		// The window is told the new name; the reopened connection went out with the old one.
		expect(env.events.filter((event) => event.kind === 'connection').at(-1)).toMatchObject({
			project: { id: project.id, path, name: 'Trip', status: 'ready' },
		})
	})

	it('puts everything back when a step after the move fails', async () => {
		const env = await setup({ saveListFails: 1 })
		const { project, path, ensured } = await namzuProject(env)
		await expect(env.owner.renameProjectAndFolder(project.id, 'Trip')).rejects.toThrow(
			'Could not rename the folder; the name was kept as it was.',
		)
		expect((await stat(path)).isDirectory()).toBe(true)
		await expect(stat(join(env.namzuParent, 'Trip'))).rejects.toThrow()
		expect(await readdir(join(env.home, 'projects'))).toEqual([ensured.slug])
		const doc = JSON.parse(await readFile(join(ensured.projectDir, 'project.json'), 'utf8'))
		expect(doc.cwd).toBe(path)
		expect(env.names.get(path)).toBeUndefined()
		expect(env.names.get(join(env.namzuParent, 'Trip'))).toBeUndefined()
		expect(env.origins.has(path)).toBe(true)
		expect(env.origins.has(join(env.namzuParent, 'Trip'))).toBe(false)
		const listed = env.owner.listProjects()
		expect(listed).toHaveLength(1)
		expect(listed[0]).toMatchObject({ id: project.id, path, status: 'ready', name: 'New project' })
	})

	it('gives two projects renamed to the same name at once two different folders', async () => {
		const env = await setup()
		const first = await namzuProject(env, 'New project')
		const second = await namzuProject(env, 'New project 2')
		const [a, b] = await Promise.all([
			env.owner.renameProjectAndFolder(first.project.id, 'Trip'),
			env.owner.renameProjectAndFolder(second.project.id, 'Trip'),
		])
		expect(new Set([a.path, b.path]).size).toBe(2)
		expect([a.path, b.path].sort()).toEqual([
			join(env.namzuParent, 'Trip'),
			join(env.namzuParent, 'Trip 2'),
		])
	})

	it('keeps a note of the move while it runs and drops it when it ends', async () => {
		const begun: Array<{ from: string; to: string; name: string }> = []
		let ended = 0
		const env = await setup({
			journal: {
				begin: (entry) => {
					begun.push(entry)
				},
				end: () => {
					ended += 1
				},
			},
		})
		const { project, path } = await namzuProject(env)
		await env.owner.renameProjectAndFolder(project.id, 'Trip')
		expect(begun).toEqual([{ from: path, to: join(env.namzuParent, 'Trip'), name: 'Trip' }])
		expect(ended).toBe(1)
	})

	it('does not move a folder with a label-only rename when the name is cleared', async () => {
		const env = await setup()
		const { project, path } = await namzuProject(env)
		const renamed = await env.owner.renameProjectAndFolder(project.id, '')
		expect(renamed.path).toBe(path)
		expect((await stat(path)).isDirectory()).toBe(true)
	})
})

describe('the trust of a renamed project', () => {
	const SETTINGS = 'namzu.config.json'
	const rules = (bash: string) => JSON.stringify({ permissions: { bash } })

	/** A trusted project with settings, whose folder `meanwhile` works on as it is renamed. */
	async function renamedWhile(
		meanwhile: (target: string) => Promise<void>,
		engineTrusts = true,
		folder = 'New project',
	) {
		const marker = tmpRoot('namzu-folder-rename-engine-')
		directories.push(marker)
		const env = await setup({
			guarded: true,
			env: engineTrusts ? {} : { FIXTURE_UNTRUSTED_FILE: marker },
			rename: async (from, to) => {
				await rename(from, to)
				await meanwhile(to)
			},
		})
		const path = join(env.namzuParent, folder)
		await mkdir(path)
		await writeFile(join(path, SETTINGS), rules('ask'))
		env.origins.add(path)
		const project = await env.owner.openProject(path)
		if (!project.trusted) await env.owner.trust(project.id)
		const renamed = await env.owner.renameProjectAndFolder(project.id, 'Trip')
		return { env, path, project, renamed, target: join(env.namzuParent, 'Trip') }
	}

	it.each([
		['the engine trusts by itself', true],
		['the engine is told to trust', false],
	])('goes along with a folder nobody touched, which %s', async (_what, engineTrusts) => {
		const { env, path, renamed, target } = await renamedWhile(async () => undefined, engineTrusts)
		expect(renamed).toMatchObject({ path: target, trusted: true, folderRenamed: true })
		expect(renamed.settingsChanged).toBeUndefined()
		expect(env.trustedFolders.get(target)?.parts).toHaveProperty('config:permissions')
		expect(env.trustedFolders.get(path)).toBeUndefined()
	})

	it('is kept when only the letter case of the name changes', async () => {
		const { env, renamed, target } = await renamedWhile(async () => undefined, true, 'trip')
		expect(renamed).toMatchObject({ path: target, trusted: true, folderRenamed: true })
		expect(env.trustedFolders.get(target)?.parts).toHaveProperty('config:permissions')
	})

	it.each([
		['the engine trusts by itself', true],
		['the engine is told to trust', false],
	])(
		'is asked about again under the new name after a change, where %s',
		async (_what, engineTrusts) => {
			const { env, path, project, renamed, target } = await renamedWhile(
				(folder) => writeFile(join(folder, SETTINGS), rules('allow')),
				engineTrusts,
			)
			const changed = {
				id: project.id,
				name: 'Trip',
				path: target,
				status: 'ready',
				trusted: false,
				settingsChanged: ['permission rules changed'],
			}
			expect(renamed).toMatchObject({ ...changed, folderRenamed: true })
			expect(env.owner.listProjects()).toMatchObject([changed])
			expect(env.events.filter((event) => event.kind === 'connection').at(-1)).toMatchObject({
				project: changed,
			})
			// The rename stands, and the yes that follows covers the folder as it is now.
			await expect(stat(path)).rejects.toThrow()
			await expect(env.owner.newConversation(project.id)).rejects.toThrow(/trust/i)
			expect((await env.owner.trust(project.id)).trusted).toBe(true)
			await expect(env.owner.newConversation(project.id)).resolves.toBeDefined()
		},
	)
})
