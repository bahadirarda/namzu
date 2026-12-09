import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProjectRecords, projectKindOf } from './project-records.js'

function setup() {
	const root = mkdtempSync(join(tmpdir(), 'namzu-project-kind-'))
	const file = join(root, 'project-records.json')
	return { root, file, records: () => new ProjectRecords({ file }) }
}
const NO_LEGACY = { paths: undefined, access: undefined, idOf: () => undefined }
const stored = (projects: unknown[]) => JSON.stringify({ version: 2, projects })

describe('the kind of a project record', () => {
	it('reads a record with folders and no kind as folder work', () => {
		const s = setup()
		writeFileSync(
			s.file,
			stored([
				{
					id: 'a',
					name: 'site',
					folders: [{ path: '/work/site', default: true, state: 'active' }],
					createdAt: '2026-01-01T00:00:00.000Z',
				},
			]),
		)
		const [record] = s.records().load(NO_LEGACY)
		expect(record && projectKindOf(record)).toBe('folder')
	})
	it('reads a folderless record with no kind as a project', () => {
		const s = setup()
		writeFileSync(
			s.file,
			stored([
				{
					id: 'b',
					name: 'Notes',
					folders: [],
					filesFolder: '/home/x/.namzu/projects/notes-12345678/files',
					createdAt: '2026-01-01T00:00:00.000Z',
				},
			]),
		)
		const [record] = s.records().load(NO_LEGACY)
		expect(record && projectKindOf(record)).toBe('project')
	})
	it('keeps a folderless project a project after it was given folders', () => {
		expect(projectKindOf({ filesFolder: '/f' })).toBe('project')
	})
	it('a stored kind wins over the guess, and an unknown stored value is ignored', () => {
		const s = setup()
		writeFileSync(
			s.file,
			stored([
				{
					id: 'c',
					name: 'Odd',
					kind: 'folder',
					folders: [],
					filesFolder: '/f',
					createdAt: '2026-01-01T00:00:00.000Z',
				},
				{
					id: 'd',
					name: 'Bad',
					kind: 'space',
					folders: [{ path: '/work/x', state: 'active' }],
					createdAt: '2026-01-01T00:00:00.000Z',
				},
			]),
		)
		const [odd, bad] = s.records().load(NO_LEGACY)
		expect(odd && projectKindOf(odd)).toBe('folder')
		expect(bad && projectKindOf(bad)).toBe('folder')
		expect(bad?.kind).toBeUndefined()
	})
	it('writes nothing when it only reads', () => {
		const s = setup()
		const text = stored([
			{
				id: 'a',
				name: 'site',
				folders: [{ path: '/work/site', default: true, state: 'active' }],
				createdAt: '2026-01-01T00:00:00.000Z',
			},
			{
				id: 'b',
				name: 'Notes',
				folders: [],
				filesFolder: '/f',
				createdAt: '2026-01-01T00:00:00.000Z',
			},
		])
		writeFileSync(s.file, text)
		const records = s.records()
		const list = records.load(NO_LEGACY)
		records.get('a')
		expect(list.map((item) => item.kind)).toEqual([undefined, undefined])
		expect(readFileSync(s.file, 'utf8')).toBe(text)
	})
	it('a new project made without a folder writes kind project; folder records are untouched by it', () => {
		const s = setup()
		const records = s.records()
		records.load(NO_LEGACY)
		const made = records.addFolderless({ name: 'Research', home: s.root })
		expect(made.kind).toBe('project')
		const onDisk = JSON.parse(readFileSync(s.file, 'utf8')) as { projects: { kind?: string }[] }
		expect(onDisk.projects[0]?.kind).toBe('project')
		expect(s.records().load(NO_LEGACY)[0]?.kind).toBe('project')
	})
})
