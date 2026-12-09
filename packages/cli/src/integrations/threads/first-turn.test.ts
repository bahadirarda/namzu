import { describe, expect, it } from 'vitest'

import {
	OVERVIEW_FIRST_TURN_PREFIX,
	OVERVIEW_FIRST_TURN_TOOLS,
	overviewFirstTurnGate,
	overviewFirstTurnPrompt,
} from './first-turn.js'

const project = { id: 'p1', name: 'Website' }

describe('who may run the Overview first turn', () => {
	it('an Overview with both settings on, which is the default', () => {
		expect(overviewFirstTurnGate({ enabled: true, firstTurn: undefined, project })).toEqual({
			ok: true,
			project,
		})
		expect(overviewFirstTurnGate({ enabled: true, firstTurn: true, project }).ok).toBe(true)
	})

	it('not when the Overview is off, the first turn is off, or the conversation is no Overview', () => {
		expect(overviewFirstTurnGate({ enabled: false, firstTurn: true, project }).ok).toBe(false)
		expect(overviewFirstTurnGate({ enabled: true, firstTurn: false, project }).ok).toBe(false)
		expect(overviewFirstTurnGate({ enabled: true, firstTurn: true, project: undefined }).ok).toBe(
			false,
		)
		expect(
			overviewFirstTurnGate({ enabled: true, firstTurn: true, project: { id: ' ', name: 'x' } }).ok,
		).toBe(false)
	})
})

describe('what the first turn is told', () => {
	const text = overviewFirstTurnPrompt({ ...project, goal: 'A garden planner.' })

	it('names the project, what they wrote about it and that nobody has typed yet', () => {
		expect(text).toContain('"Website"')
		expect(text).toContain('A garden planner.')
		expect(text).toMatch(/has not typed anything yet/u)
	})

	it('says what to look at, that secrets stay closed, and what to say', () => {
		expect(text).toMatch(/README/u)
		expect(text).toMatch(/\.env/u)
		expect(text).toMatch(/one piece of work or a whole list/u)
		expect(text).toMatch(/instructions/u)
		expect(text).toMatch(/scheduled tasks/u)
		expect(text).toMatch(/up to three/u)
		expect(text).toMatch(/what to start with/u)
		expect(text).toMatch(/empty/u)
	})

	it('describes only what it read, and asks instead of suggesting in an empty folder', () => {
		expect(text).toContain('Describe only what you actually read or listed')
		expect(text).toMatch(/never say what it holds, or that it is empty, from its name/u)
		expect(text).toContain(
			'If the folder is empty, give no starting points and no list: ask only what they want to build.',
		)
	})

	it('says it cannot start a thread, change a file or run a command, and allows one memory note', () => {
		expect(text).toMatch(/no way to start a thread, change a file or run a command/u)
		expect(text).toContain('save_memory')
	})

	it('has a prompt sentinel the person could never type', () => {
		expect(OVERVIEW_FIRST_TURN_PREFIX.startsWith('\u0001')).toBe(true)
	})

	it('offers no tool that starts, edits or runs', () => {
		for (const name of ['start_thread', 'bash', 'write', 'edit', 'agent', 'workflow'])
			expect(OVERVIEW_FIRST_TURN_TOOLS).not.toContain(name)
	})
})
