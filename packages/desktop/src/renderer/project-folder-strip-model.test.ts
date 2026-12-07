import { describe, expect, it } from 'vitest'
import type { ProjectAccessFolder } from '../shared/project-usage-protocol.js'
import {
	NO_FOLDER_CARD_TEXT,
	NO_FOLDER_LABEL,
	folderChip,
	footerPlace,
	showNoFolderCard,
	startLabel,
} from './project-folder-strip-model.js'

const active = (path: string, extra: Partial<ProjectAccessFolder> = {}): ProjectAccessFolder => ({
	path,
	state: 'active',
	...extra,
})
const own = (path: string) => active(path, { own: true, default: true })

describe('the folder chip', () => {
	it('names the folder of a folder project', () => {
		expect(folderChip({ path: '/work/site' })).toEqual({
			label: 'site',
			title: '/work/site',
			empty: false,
		})
		expect(folderChip({ path: '/work/site' }, { folders: [own('/work/site')] }).label).toBe('site')
	})
	it('counts the folders of a project that was given more', () => {
		const chip = folderChip(
			{ path: 'C:\\work\\site' },
			{ folders: [own('C:\\work\\site'), active('/data/a'), active('/data/b')] },
		)
		expect(chip.label).toBe('3 folders')
	})
	it('does not count a folder that was switched off', () => {
		const chip = folderChip(
			{ path: '/work/site' },
			{ folders: [own('/work/site'), { path: '/data/a', state: 'revoked' }] },
		)
		expect(chip.label).toBe('site')
	})
	it('says there is no folder for a project that has none', () => {
		expect(folderChip({ path: '/h/.namzu/projects/x/files', folderless: true })).toEqual({
			label: NO_FOLDER_LABEL,
			empty: true,
		})
	})
	it('names the folder once a folderless project was given one, and counts two or more', () => {
		const project = { path: '/h/.namzu/projects/x/files', folderless: true as const }
		expect(folderChip(project, { folders: [active('/data/notes')] })).toMatchObject({
			label: 'notes',
			empty: false,
		})
		expect(
			folderChip(project, { folders: [active('/data/notes'), active('/data/more')] }),
		).toMatchObject({ label: '2 folders', empty: false })
	})
})

describe('the No folder yet card', () => {
	it('is drawn for a folderless project with no folder, and goes once one is given', () => {
		expect(showNoFolderCard({ folderless: true })).toBe(true)
		expect(showNoFolderCard({ folderless: true }, { folders: [] })).toBe(true)
		expect(showNoFolderCard({ folderless: true }, { folders: [active('/data/notes')] })).toBe(false)
	})
	it('comes back when the only folder is switched off', () => {
		expect(
			showNoFolderCard(
				{ folderless: true },
				{ folders: [{ path: '/data/notes', state: 'revoked' }] },
			),
		).toBe(true)
	})
	it('is never drawn for a folder project', () => {
		expect(showNoFolderCard({})).toBe(false)
	})
	it('does not say again what the chip already says', () => {
		expect(NO_FOLDER_CARD_TEXT).not.toMatch(/No folder yet/i)
	})
})

describe('the composer footer', () => {
	it('says a project with no folder has none, instead of claiming this computer', () => {
		expect(footerPlace({ folderless: true }, undefined, 'This computer')).toBe('No folder')
		expect(footerPlace({ folderless: true }, { folders: [] }, 'This computer')).toBe('No folder')
	})
	it('says where the work runs once a folder is given, and for a folder project', () => {
		expect(footerPlace({ folderless: true }, { folders: [active('/d')] }, 'This computer')).toBe(
			'This computer',
		)
		expect(footerPlace({}, { folders: [] }, 'This computer')).toBe('This computer')
		expect(footerPlace(undefined, undefined, 'This computer')).toBe('This computer')
	})
})

describe('the default folder line', () => {
	it('names the default, or says Namzu asks, or says the project’s files', () => {
		expect(startLabel({ kind: 'folder', path: '/work/api-server' })).toBe('api-server')
		expect(startLabel({ kind: 'ask' })).toBe('Ask every time')
		expect(startLabel({ kind: 'files' })).toBe('Project files')
	})
})
