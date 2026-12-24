import { describe, expect, it } from 'vitest'
import {
	homeGreeting,
	homeStarters,
	newProjectFailure,
	projectHomeHeading,
	projectHomeHeadingParts,
} from './project-home.js'

describe('projectHomeHeading', () => {
	it('names the project on its home', () => {
		expect(projectHomeHeading({ name: 'New project' })).toBe('What’s next in New project?')
	})
	// Commit 01c7bce0: with no project to name, a new conversation greets by the local clock.
	it('greets for chats, Pal workspaces and no project', () => {
		const morning = new Date(2026, 0, 15, 9)
		for (const project of [{ name: 'x', isChat: true }, { name: 'x', palId: 'p' }, undefined])
			expect(projectHomeHeading(project, morning)).toBe('Good morning')
	})
	it('greets by the hour, each part of the day from its first minute', () => {
		const at = (hour: number, minute = 0) => homeGreeting(new Date(2026, 0, 15, hour, minute))
		expect([at(4, 59), at(5), at(11, 59), at(12), at(17, 59)]).toEqual([
			'Working late?',
			'Good morning',
			'Good morning',
			'Good afternoon',
			'Good afternoon',
		])
		expect([at(18), at(22, 59), at(23), at(0)]).toEqual([
			'Good evening',
			'Good evening',
			'Working late?',
			'Working late?',
		])
	})
})

describe('projectHomeHeadingParts', () => {
	it('splits the project heading around the name and says the same sentence', () => {
		const project = { name: 'çağrı-işleme' }
		const parts = projectHomeHeadingParts(project)
		expect(parts).toEqual({
			before: 'What’s next in ',
			name: 'çağrı-işleme',
			after: '?',
		})
		expect(`${parts?.before}${parts?.name}${parts?.after}`).toBe(projectHomeHeading(project))
	})
	it('has no parts where the heading names no project', () => {
		expect(projectHomeHeadingParts({ name: 'x', isChat: true })).toBeUndefined()
		expect(projectHomeHeadingParts({ name: 'x', palId: 'p' })).toBeUndefined()
		expect(projectHomeHeadingParts(undefined)).toBeUndefined()
	})
})

describe('newProjectFailure', () => {
	it('says what failed in plain words and keeps no wrapper, code or class name', () => {
		const wrapped = new Error(
			"Error invoking remote method 'namzu:createProject': Error: EACCES: denied",
		)
		expect(newProjectFailure(wrapped).message).toBe(
			'Namzu isn’t allowed to open that. Check its permissions, then try again.',
		)
		expect(newProjectFailure('plain').message).toBe('Couldn’t create the new project. Try again.')
	})
	it('drops the invoke wrapper from a disconnected-engine failure', () => {
		const wrapped = new Error(
			"Error invoking remote method 'namzu:createProject': Error: cli-disconnected",
		)
		const message = newProjectFailure(wrapped).message
		expect(message).not.toMatch(/Error invoking/)
	})
	it('lets a sentence the product wrote through', () => {
		expect(newProjectFailure(new Error('Restart the desktop app, then try again.')).message).toBe(
			'Restart the desktop app, then try again.',
		)
	})
})

describe('homeStarters', () => {
	it('offers file-based ideas only where there is a project', () => {
		expect(homeStarters({})[0]).toBe('Explore this project')
		for (const none of [undefined, { isChat: true as const }, { palId: 'p' }])
			for (const label of homeStarters(none)) expect(label).not.toMatch(/project|change/i)
	})
	it('offers ideas that fit a folder with nothing in it yet', () => {
		expect(homeStarters({ emptyFolder: true })).toEqual([
			'Plan a project',
			'Create a first file',
			'Describe what you want to build',
		])
		for (const label of homeStarters({ emptyFolder: true }))
			expect(label).not.toMatch(/explore|review/i)
	})
})

describe('homeStarters for a project with no folder', () => {
	it('offers work that needs no code, not exploring a folder', () => {
		expect(homeStarters({ folderless: true })).toEqual([
			'Research a topic',
			'Draft a document',
			'Plan a task',
		])
		expect(homeStarters({})[0]).toBe('Explore this project')
	})
})
