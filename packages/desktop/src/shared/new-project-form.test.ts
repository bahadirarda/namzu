import { describe, expect, it } from 'vitest'
import {
	NEW_PROJECT_BRIEF_LIMIT,
	NEW_PROJECT_NAME_LIMIT,
	canCreateProject,
	newProjectBriefProblem,
	newProjectIconFrom,
	newProjectNameProblem,
} from './new-project-form.js'

describe('new project form rules', () => {
	it('says in plain words what is wrong with a name', () => {
		expect(newProjectNameProblem('')).toBe('Give the project a name.')
		expect(newProjectNameProblem('   ')).toBe('Give the project a name.')
		expect(newProjectNameProblem('x'.repeat(NEW_PROJECT_NAME_LIMIT + 1))).toMatch(
			/80 characters or fewer/,
		)
		expect(newProjectNameProblem('a\u0007b')).toMatch(/control characters/)
		expect(newProjectNameProblem('Copenhagen Trip')).toBeUndefined()
		expect(newProjectNameProblem('Işık’ın Çalışması')).toBeUndefined()
	})
	it('keeps Create off until the name is valid, and while a create runs', () => {
		expect(canCreateProject('')).toBe(false)
		expect(canCreateProject('  ')).toBe(false)
		expect(canCreateProject('Trip')).toBe(true)
		expect(canCreateProject('Trip', true)).toBe(false)
	})
	it('limits the instructions text', () => {
		expect(newProjectBriefProblem('x'.repeat(NEW_PROJECT_BRIEF_LIMIT))).toBeUndefined()
		expect(newProjectBriefProblem('x'.repeat(NEW_PROJECT_BRIEF_LIMIT + 1))).toMatch(/2000/)
	})
})

describe('newProjectIconFrom', () => {
	it('keeps a known icon and colour, and reads nothing as no choice', () => {
		expect(newProjectIconFrom({ name: 'rocket', color: 'teal' })).toEqual({
			name: 'rocket',
			color: 'teal',
		})
		expect(newProjectIconFrom(undefined)).toBeUndefined()
		expect(newProjectIconFrom(null)).toBeUndefined()
	})
	it('refuses anything else', () => {
		for (const bad of [
			'bolt',
			[],
			{ name: 'bolt' },
			{ name: 'bolt', color: 'beige' },
			{ color: 'red' },
		])
			expect(() => newProjectIconFrom(bad)).toThrow('Invalid project.')
	})
})
