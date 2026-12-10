import { describe, expect, it } from 'vitest'
import { filterProjects, projectRowState, sortProjects, splitByKind } from './project-kind-model.js'

const p = (id: string, name: string, kind?: 'project' | 'folder') => ({
	id,
	name,
	path: `/p/${id}`,
	kind,
})

describe('splitByKind', () => {
	it('puts a record without a kind with the folders', () => {
		const out = splitByKind([p('a', 'A', 'project'), p('b', 'B'), p('c', 'C', 'folder')])
		expect(out.projects.map((x) => x.id)).toEqual(['a'])
		expect(out.folders.map((x) => x.id)).toEqual(['b', 'c'])
	})
	it('answers empty lists for no projects', () => {
		expect(splitByKind([])).toEqual({ projects: [], folders: [] })
	})
})

describe('projectRowState', () => {
	const at = (kind: 'waiting' | 'error' | 'running' | 'unread') => ({
		kind,
		count: 1,
		text: '',
		label: '',
	})
	it('maps what needs the person, what runs and what is new', () => {
		expect(projectRowState(at('waiting'))).toBe('needs-you')
		expect(projectRowState(at('error'))).toBe('needs-you')
		expect(projectRowState(at('running'))).toBe('working')
		expect(projectRowState(at('unread'))).toBe('unread')
		expect(projectRowState(undefined)).toBeUndefined()
	})
})

describe('sortProjects', () => {
	const list = [p('a', 'Beta'), p('b', 'alpha'), p('c', 'Gamma'), p('d', 'alpha')]
	it('orders by recent activity, then name, with pinned first', () => {
		const updated = new Map([
			['a', 5],
			['c', 9],
		])
		expect(sortProjects(list, 'updated', new Set(), updated).map((x) => x.id)).toEqual([
			'c',
			'a',
			'b',
			'd',
		])
		expect(sortProjects(list, 'updated', new Set(['/p/a']), updated).map((x) => x.id)[0]).toBe('a')
	})
	it('orders A to Z, equal names by id, and does not change the input', () => {
		const copy = [...list]
		expect(sortProjects(list, 'name', new Set()).map((x) => x.id)).toEqual(['b', 'd', 'a', 'c'])
		expect(list).toEqual(copy)
	})
})

describe('filterProjects', () => {
	const list = [p('a', 'İstanbul trip'), p('b', 'Isparta'), p('c', 'Ankara')]
	it('returns everything for a blank query', () => {
		expect(filterProjects(list, '  ')).toHaveLength(3)
	})
	it('ignores case and matches Turkish i either way', () => {
		expect(filterProjects(list, 'ANK').map((x) => x.id)).toEqual(['c'])
		expect(filterProjects(list, 'istanbul').map((x) => x.id)).toEqual(['a'])
		expect(filterProjects(list, 'ISPARTA').map((x) => x.id)).toEqual(['b'])
	})
	it('returns nothing for a word nobody has', () => {
		expect(filterProjects(list, 'zzz')).toEqual([])
	})
})
