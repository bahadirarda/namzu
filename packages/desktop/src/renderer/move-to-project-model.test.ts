import { describe, expect, it } from 'vitest'
import type { ConversationView, ProjectView } from '../shared/protocol.js'
import {
	currentPlace,
	moveChoices,
	noProjectOffered,
	placeName,
	sharedProjectId,
} from './move-to-project-model.js'

const project = (id: string, extra: Partial<ProjectView> = {}): ProjectView => ({
	id,
	name: id.toUpperCase(),
	path: `/work/${id}`,
	trusted: true,
	status: 'ready',
	...extra,
})
const row = (id: string, projectId: string): ConversationView => ({
	id,
	projectId,
	title: id,
	updatedAt: '2026-12-01T00:00:00.000Z',
})
const projects = [
	project('a'),
	project('b'),
	project('chat', { isChat: true }),
	project('pal', { palId: 'p' }),
	project('gone', { missing: true }),
	project('untrusted', { trusted: false }),
	project('slow', { status: 'connecting' }),
]

describe('move picker model', () => {
	it('leaves out the chat workspace, Pals and the project every row is already in', () => {
		const ids = moveChoices(projects, [row('1', 'a')], '').map((item) => item.project.id)
		expect(ids).toEqual(['b', 'gone', 'untrusted', 'slow'])
	})
	it('offers every project when the rows come from different places', () => {
		const ids = moveChoices(projects, [row('1', 'a'), row('2', 'b')], '').map((i) => i.project.id)
		expect(ids).toContain('a')
		expect(ids).toContain('b')
		expect(sharedProjectId([row('1', 'a'), row('2', 'b')])).toBeUndefined()
	})
	it('says why a project cannot be chosen', () => {
		const reasons = Object.fromEntries(
			moveChoices(projects, [row('1', 'a')], '').map((item) => [item.project.id, item.reason]),
		)
		expect(reasons).toEqual({
			b: undefined,
			gone: 'Folder not found',
			untrusted: 'Folder access required',
			slow: 'Connecting…',
		})
	})
	it('filters by name or path without caring about case or accents', () => {
		expect(moveChoices(projects, [row('1', 'a')], ' B ').map((i) => i.project.id)).toEqual(['b'])
		expect(moveChoices(projects, [row('1', 'a')], '/work/sl').map((i) => i.project.id)).toEqual([
			'slow',
		])
	})
	it('offers "Don’t work in a project" unless every row already sits in a chat workspace', () => {
		expect(noProjectOffered(projects, [row('1', 'a')])).toBe(true)
		expect(noProjectOffered(projects, [row('1', 'chat'), row('2', 'a')])).toBe(true)
		expect(noProjectOffered(projects, [row('1', 'chat')])).toBe(false)
	})
	it('names the chat workspace "No project" and the current place for the intro', () => {
		expect(placeName(project('chat', { isChat: true }))).toBe('No project')
		expect(placeName(project('a'))).toBe('A')
		expect(currentPlace(projects, [row('1', 'a')])).toBe('A')
		expect(currentPlace(projects, [row('1', 'a'), row('2', 'b')])).toBeNull()
	})
})
