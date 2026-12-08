import { describe, expect, it } from 'vitest'
import { type RunAction, actionRunLabel } from './transcript-layout.js'

/**
 * The header over a turn's steps names them by category, in plain words, and
 * never by tool id or command text. The raw command stays in the opened step.
 */

const act = (kind: RunAction['kind'], subject?: string, state: RunAction['state'] = 'completed') =>
	({ kind, subject, state }) satisfies RunAction

describe('the header over a turn of steps', () => {
	it('counts files read once each, then the other kinds in the order they first appear', () => {
		const actions = [
			act('read', '/p/a.ts'),
			act('read', '/p/b.ts'),
			act('read', '/p/b.ts'),
			act('read', '/p/c.ts'),
			act('search'),
			act('command'),
			act('command'),
		]
		expect(actionRunLabel(actions, false)).toBe('Read 3 files, searched, ran 2 commands')
	})

	it('uses a live verb for each kind while the steps run', () => {
		const actions = [act('read', '/p/a.ts', 'running'), act('command', undefined, 'running')]
		expect(actionRunLabel(actions, true)).toBe('Reading a file, running a command')
		expect(actionRunLabel([act('read', '/p/a.ts'), act('read', '/p/b.ts')], true)).toBe(
			'Reading 2 files',
		)
	})

	it('says a single command as "Ran a command", with no command text in the header', () => {
		expect(actionRunLabel([act('command')], false)).toBe('Ran a command')
	})

	it('falls back to "Used N tools" for steps that have no category of their own', () => {
		expect(actionRunLabel([act('other'), act('other'), act('other')], false)).toBe('Used 3 tools')
		expect(actionRunLabel([act('other')], false)).toBe('Used a tool')
	})

	it('keeps the header short: three categories, then how many more actions', () => {
		const actions = [
			act('read', '/p/a'),
			act('search'),
			act('command'),
			act('web'),
			act('edit', '/p/b'),
		]
		expect(actionRunLabel(actions, false)).toBe(
			'Read a file, searched, ran a command, and 2 more actions',
		)
	})

	it('does not count a declined step as work done', () => {
		expect(actionRunLabel([act('command'), act('command', undefined, 'declined')], false)).toBe(
			'Ran a command, declined an action',
		)
	})
})
