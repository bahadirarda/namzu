import { expect, it } from 'vitest'
import {
	jobProjectId,
	jobsInScope,
	normalizeFolder,
	projectIdForFolder,
	runOpeningNotice,
	scopeLabel,
	validScope,
} from './schedule-project.js'

const projects = [
	{ id: 'a', path: '/work/alpha', name: 'Alpha' },
	{ id: 'b', path: 'C:\\Users\\Ada\\Beta', name: 'Beta' },
]
const job = (name: string, folder?: string, workspace?: 'none') => ({
	name,
	...(folder ? { folder } : {}),
	...(workspace ? { workspace } : {}),
})

it('treats a trailing slash and a backslash as the same folder', () => {
	expect(normalizeFolder('/work/alpha/')).toBe('/work/alpha')
	expect(normalizeFolder('C:\\Users\\Ada\\Beta\\')).toBe('c:/users/ada/beta')
	expect(normalizeFolder('/')).toBe('/')
	expect(projectIdForFolder('/work/alpha/', projects)).toBe('a')
})

it('ignores case on a Windows path only', () => {
	expect(projectIdForFolder('c:/users/ada/BETA', projects)).toBe('b')
	expect(projectIdForFolder('/WORK/alpha', projects)).toBeUndefined()
})

it('gives a task with no folder, or the no-folder workspace, no project', () => {
	expect(projectIdForFolder(undefined, projects)).toBeUndefined()
	expect(jobProjectId(job('x', '/work/alpha', 'none'), projects)).toBeUndefined()
	expect(jobProjectId(job('x', '/elsewhere'), projects)).toBeUndefined()
})

it('lists one project’s tasks, the ones with no project, or all', () => {
	const jobs = [
		job('one', '/work/alpha'),
		job('two', '/work/alpha/'),
		job('three', 'C:/Users/Ada/Beta'),
		job('four', '/elsewhere'),
		job('five', undefined, 'none'),
	]
	const names = (list: { name: string }[]) => list.map((item) => item.name)
	expect(names(jobsInScope(jobs, projects, 'all'))).toEqual(['one', 'two', 'three', 'four', 'five'])
	expect(names(jobsInScope(jobs, projects, { projectId: 'a' }))).toEqual(['one', 'two'])
	expect(names(jobsInScope(jobs, projects, { projectId: 'b' }))).toEqual(['three'])
	expect(names(jobsInScope(jobs, projects, 'none'))).toEqual(['four', 'five'])
})

it('falls back to every project when the chosen one is gone, and names each scope', () => {
	expect(validScope({ projectId: 'zzz' }, projects)).toBe('all')
	expect(validScope({ projectId: 'a' }, projects)).toEqual({ projectId: 'a' })
	expect(validScope('none', projects)).toBe('none')
	expect(scopeLabel('all', projects)).toBe('All projects')
	expect(scopeLabel('none', projects)).toBe('No project')
	expect(scopeLabel({ projectId: 'b' }, projects)).toBe('Beta')
})

it('tells nothing when a run opened, and says why plainly when it did not', () => {
	const opened = { kind: 'opened' as const } as unknown as Parameters<typeof runOpeningNotice>[0]
	expect(runOpeningNotice(opened)).toBeUndefined()
	expect(runOpeningNotice({ kind: 'not-a-project', folder: '/work/a' })).toContain(
		'Add that folder as a project',
	)
	for (const kind of ['folder-gone', 'not-found'] as const) {
		const said = runOpeningNotice(kind === 'not-found' ? { kind } : { kind, folder: '/gone' })
		expect(said).toContain('still shown with the task')
		expect(said).not.toContain('Add that folder')
	}
	expect(runOpeningNotice(undefined)).toContain('still shown with the task')
})
