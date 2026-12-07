import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	ProjectRecords,
	filesFolderFor,
	filesSlug,
	isFolderless,
	migrateLegacy,
	readLegacyAccess,
	readLegacyPaths,
	rollbackProjectRecords,
	workFolderOf,
} from './project-records.js'

function setup() {
	const root = mkdtempSync(join(tmpdir(), 'namzu-project-records-'))
	const file = join(root, 'project-records.json')
	const projectsFile = join(root, 'projects.json')
	const accessFile = join(root, 'project-access.json')
	const records = () => new ProjectRecords({ file })
	return { root, file, projectsFile, accessFile, records }
}
const legacyOf = (projectsFile: string, accessFile: string, ids: Record<string, string> = {}) => ({
	paths: readLegacyPaths(projectsFile),
	access: readLegacyAccess(accessFile),
	idOf: (path: string) => ids[path],
})

describe('migrating the older project files', () => {
	it('turns projects.json alone into one project with one granted folder each', () => {
		const s = setup()
		writeFileSync(s.projectsFile, JSON.stringify(['/work/site', '/work/api']))
		const list = s.records().load(legacyOf(s.projectsFile, s.accessFile, { '/work/site': 'id-1' }))
		expect(list).toHaveLength(2)
		expect(list[0]).toMatchObject({
			id: 'id-1',
			name: 'site',
			folders: [{ path: '/work/site', default: true, state: 'active' }],
		})
		expect(list[1]?.folders).toEqual([{ path: '/work/api', default: true, state: 'active' }])
		expect(isFolderless(list[0] as never)).toBe(false)
		expect(workFolderOf(list[0] as never)).toBe('/work/site')
	})
	it('reads project-access.json too: the computer choice and extra folders the person had listed', () => {
		const s = setup()
		writeFileSync(s.projectsFile, JSON.stringify(['/work/site']))
		writeFileSync(
			s.accessFile,
			JSON.stringify({
				version: 1,
				projects: { 'id-1': { computer: false, folders: ['/data/shared', '/work/site'] } },
			}),
		)
		const [one] = s.records().load(legacyOf(s.projectsFile, s.accessFile, { '/work/site': 'id-1' }))
		expect(one?.computer).toBe(false)
		// Nothing beyond what was already there: the extra is kept, the project's own folder is not doubled.
		expect(one?.folders.map((item) => item.path)).toEqual(['/work/site', '/data/shared'])
		expect(one?.folders[1]?.default).toBeUndefined()
	})
	it('never rewrites the older files and writes the record beside them', () => {
		const s = setup()
		const projects = JSON.stringify(['/work/site'])
		const access = JSON.stringify({ version: 1, projects: { x: { computer: false } } })
		writeFileSync(s.projectsFile, projects)
		writeFileSync(s.accessFile, access)
		s.records().load(legacyOf(s.projectsFile, s.accessFile))
		expect(readFileSync(s.projectsFile, 'utf8')).toBe(projects)
		expect(readFileSync(s.accessFile, 'utf8')).toBe(access)
		const written = JSON.parse(readFileSync(s.file, 'utf8'))
		expect(written.version).toBe(2)
		expect(written.migrated.from).toEqual(['projects.json', 'project-access.json'])
	})
	it('starts empty with neither file', () => {
		const s = setup()
		expect(s.records().load(legacyOf(s.projectsFile, s.accessFile))).toEqual([])
	})
	it('treats a damaged older file as absent, leaves it where it is and still migrates the other', () => {
		const s = setup()
		writeFileSync(s.projectsFile, '{ not json')
		writeFileSync(s.accessFile, '[1,2')
		expect(readLegacyPaths(s.projectsFile)).toBeUndefined()
		expect(readLegacyAccess(s.accessFile)).toBeUndefined()
		expect(s.records().load(legacyOf(s.projectsFile, s.accessFile))).toEqual([])
		expect(readFileSync(s.projectsFile, 'utf8')).toBe('{ not json')
		// A good projects.json with a damaged access file keeps the projects and grants nothing extra.
		writeFileSync(s.projectsFile, JSON.stringify(['/a']))
		const list = migrateLegacy(legacyOf(s.projectsFile, s.accessFile))
		expect(list.map((item) => item.folders.length)).toEqual([1])
	})
	it('drops repeats and non-text entries', () => {
		expect(migrateLegacy({ paths: ['/a', '/a', 3 as never, ''] }).map((item) => item.name)).toEqual(
			['a'],
		)
	})
})

describe('the record after the migration', () => {
	it('is read as it is on the next start, not migrated again', () => {
		const s = setup()
		writeFileSync(s.projectsFile, JSON.stringify(['/work/site']))
		const first = s.records()
		first.load(legacyOf(s.projectsFile, s.accessFile, { '/work/site': 'id-1' }))
		expect(first.migratedNow).toBe(true)
		// The older file changes afterwards: the record wins.
		writeFileSync(s.projectsFile, JSON.stringify(['/work/site', '/elsewhere']))
		const second = s.records()
		const list = second.load(legacyOf(s.projectsFile, s.accessFile))
		expect(second.migratedNow).toBe(false)
		expect(list.map((item) => item.id)).toEqual(['id-1'])
	})
	it('a folder project an older Namzu removed does not come back, a folderless one stays', () => {
		const s = setup()
		writeFileSync(s.projectsFile, JSON.stringify(['/work/site', '/work/api']))
		const first = s.records()
		first.load(legacyOf(s.projectsFile, s.accessFile, { '/work/site': 'a', '/work/api': 'b' }))
		first.addFolderless({ id: 'f', name: 'Notes', home: s.root })
		// The person downgrades, removes /work/api there (it rewrites projects.json) and upgrades again.
		writeFileSync(s.projectsFile, JSON.stringify(['/work/site']))
		const list = s.records().load(legacyOf(s.projectsFile, s.accessFile))
		expect(list.map((item) => item.id)).toEqual(['a', 'f'])
	})
	it('keeps every record when projects.json is damaged or missing', () => {
		const s = setup()
		writeFileSync(s.projectsFile, JSON.stringify(['/work/site']))
		s.records().load(legacyOf(s.projectsFile, s.accessFile, { '/work/site': 'a' }))
		writeFileSync(s.projectsFile, '{ not json')
		expect(
			s
				.records()
				.load(legacyOf(s.projectsFile, s.accessFile))
				.map((i) => i.id),
		).toEqual(['a'])
	})
	it('a damaged record is moved aside and rebuilt from the older files', () => {
		const s = setup()
		writeFileSync(s.projectsFile, JSON.stringify(['/work/site']))
		writeFileSync(s.file, '{"version":2,"projects":')
		const damaged: boolean[] = []
		const records = new ProjectRecords({ file: s.file, onDamaged: (moved) => damaged.push(moved) })
		const list = records.load(legacyOf(s.projectsFile, s.accessFile))
		expect(damaged).toEqual([true])
		expect(existsSync(`${s.file}.bad`)).toBe(true)
		expect(list.map((item) => workFolderOf(item))).toEqual(['/work/site'])
		expect(JSON.parse(readFileSync(s.file, 'utf8')).projects).toHaveLength(1)
	})
	it('rollback moves the record aside, leaves the older files and migrates again', () => {
		const s = setup()
		writeFileSync(s.projectsFile, JSON.stringify(['/work/site']))
		const first = s.records()
		first.load(legacyOf(s.projectsFile, s.accessFile, { '/work/site': 'id-1' }))
		const folderless = first.addFolderless({ name: 'Ideas', home: s.root })
		expect(rollbackProjectRecords(s.file)).toBe(true)
		expect(existsSync(s.file)).toBe(false)
		expect(readFileSync(s.projectsFile, 'utf8')).toBe(JSON.stringify(['/work/site']))
		expect(rollbackProjectRecords(s.file)).toBe(false)
		const again = s.records()
		const list = again.load(legacyOf(s.projectsFile, s.accessFile))
		expect(again.migratedNow).toBe(true)
		// The folder project is back; the folderless one lives only in the record, and stays in its moved copy.
		expect(list.map((item) => item.name)).toEqual(['site'])
		expect(existsSync(`${s.file}.rolled-back`)).toBe(true)
		expect(readFileSync(`${s.file}.rolled-back`, 'utf8')).toContain(folderless.id)
	})
	it('ignores a record entry that names no folder and no files area', () => {
		const s = setup()
		writeFileSync(
			s.file,
			JSON.stringify({
				version: 2,
				projects: [
					{ id: 'a', name: 'A', folders: [] },
					{ id: 'b', name: 'B', folders: [{ path: '/b', default: true, state: 'active' }] },
					'nope',
				],
			}),
		)
		expect(
			s
				.records()
				.load({})
				.map((item) => item.id),
		).toEqual(['b'])
	})
})

describe('a project with no folder', () => {
	it('is created with no folder and a files area under the home’s project folder', () => {
		const s = setup()
		const records = s.records()
		records.load({})
		const made = records.addFolderless({
			id: '0f4e1b86-aaaa-bbbb-cccc-111122223333',
			name: 'API performance',
			home: s.root,
		})
		expect(made.folders).toEqual([])
		expect(isFolderless(made)).toBe(true)
		expect(made.filesFolder).toBe(
			join(s.root, 'projects', filesSlug('API performance', made.id), 'files'),
		)
		expect(made.filesFolder).toBe(filesFolderFor(s.root, 'API performance', made.id))
		expect(workFolderOf(made)).toBe(made.filesFolder)
		// Not a UUID, so it is never taken for an older project directory.
		expect(filesSlug('API performance', made.id)).toMatch(/^api-performance-[0-9a-f]{8}$/)
		expect(filesSlug('日本語', 'x')).toMatch(/^project-[0-9a-f]{8}$/)
	})
	it('survives a restart, with its name, and is found by its files folder', () => {
		const s = setup()
		const first = s.records()
		first.load({})
		const made = first.addFolderless({ name: 'Ideas', home: s.root })
		first.rename(made.id, 'Ideas 2')
		const second = s.records()
		const list = second.load({})
		expect(list).toHaveLength(1)
		expect(list[0]).toMatchObject({ id: made.id, name: 'Ideas 2', folders: [] })
		expect(second.byFilesFolder(made.filesFolder as string)?.id).toBe(made.id)
	})
	it('keeps folder projects in step with the saved list and never drops a folderless one', () => {
		const s = setup()
		const records = s.records()
		records.load({})
		const ideas = records.addFolderless({ name: 'Ideas', home: s.root })
		records.syncFolderProjects([{ id: 'p1', path: '/work/site', name: 'site' }])
		expect(
			records
				.list()
				.map((item) => item.name)
				.sort(),
		).toEqual(['Ideas', 'site'])
		records.syncFolderProjects([])
		expect(records.list().map((item) => item.id)).toEqual([ideas.id])
		records.remove(ideas.id)
		expect(records.list()).toEqual([])
		expect(s.records().load({})).toEqual([])
	})
})
