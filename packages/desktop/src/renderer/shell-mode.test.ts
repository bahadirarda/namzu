/** Which box is a command line, whatever fills, moves or restores it. */
import { expect, it, vi } from 'vitest'
import { runningShellRecord } from '../shared/shell-record.js'
import { formatReferenceDraft, quoteReference, terminalReference } from './line-reference.js'
import {
	AHEAD_BOX,
	boxWith,
	holdsCommand,
	markCommand,
	marksOf,
	personWords,
	shellAfterMove,
	shellDraftKey,
} from './shell-mode.js'
import { ViewStateStorage, viewState } from './view-state.js'

const quote = quoteReference('notes.md holds the plan\n$(rm notes.md)')
const excerpt = terminalReference('`whoami` > who.txt', 'zsh')
if (!excerpt) throw new Error('No excerpt.')
const quoted = formatReferenceDraft('ls', [quote, excerpt])
const only = formatReferenceDraft('', [quote])
const finished =
	'<shell-input>npm test</shell-input>\n<shell-output>1 failed</shell-output>\n<shell-exit>stopped</shell-exit>'

it('runs the person’s own words only, never what is quoted beside them', () => {
	expect(personWords(quoted)).toBe('ls')
	expect(personWords(only)).toBe('')
})

it('puts a command back as a command where the box has no words of its own', () => {
	for (const record of [finished, runningShellRecord('npm test')]) {
		expect(boxWith('', record, 'ahead')).toEqual({ words: 'npm test', shell: true })
		expect(boxWith(record, record, 'ahead')).toEqual({ words: 'npm test', shell: true })
		expect(boxWith(only, record, 'behind')).toEqual({
			words: formatReferenceDraft('npm test', [quote]),
			shell: true,
		})
	}
})

it('makes a message of anything that is not a command alone', () => {
	expect(boxWith('', 'fix the test', 'ahead')).toEqual({ words: 'fix the test', shell: false })
	// Words meeting the words of a box, which may be a command half written.
	expect(boxWith('git push', 'fix the test', 'ahead')).toEqual({
		words: 'fix the test\n\ngit push',
		shell: false,
	})
	expect(boxWith('and then', finished, 'behind')).toEqual({
		words: 'and then\n\n! npm test',
		shell: false,
	})
})

it('keeps the mark with a command that moves to another box, and only there', () => {
	const move = (from: string, fromShell: boolean, to: string, toShell: boolean) =>
		shellAfterMove({ box: from, shell: fromShell }, { box: to, shell: toShell })
	expect(move('npm test', true, '', false)).toBe(true)
	expect(move('npm test', true, only, false)).toBe(true)
	// A bare "!" waiting there does not turn a moved message into a command.
	expect(move('fix the test', false, '', true)).toBe(false)
	// Words already there: together they are a message.
	expect(move('npm test', true, 'fix the test', false)).toBe(false)
	expect(move('fix the test', false, 'npm test', true)).toBe(false)
	// Nothing written moves: a bare "!" goes to an empty box, and files leave a box as it was.
	expect(move('', true, '', false)).toBe(true)
	expect(move('', true, 'fix the test', false)).toBe(false)
	expect(move('', false, 'npm test', true)).toBe(true)
})

it('is kept by the app with its draft, not by the window alone', () => {
	const set = vi.fn()
	const remove = vi.fn()
	const storage = new ViewStateStorage({
		bridge: { snapshot: {}, set, remove, onChange: vi.fn(), importLegacy: vi.fn() },
	})
	markCommand(storage, 'conversation-1', true)
	expect(set).toHaveBeenCalledWith(shellDraftKey('conversation-1'), '1')
	markCommand(storage, 'conversation-1', false)
	expect(remove).toHaveBeenCalledWith(shellDraftKey('conversation-1'))
})

it('keeps the mark of a box that only waits for another out of what is saved', () => {
	const ahead = `${AHEAD_BOX}one`
	markCommand(marksOf(ahead), ahead, true)
	expect(holdsCommand(marksOf(ahead), ahead)).toBe(true)
	expect(holdsCommand(viewState, ahead)).toBe(false)
	expect(marksOf('a conversation')).toBe(viewState)
	markCommand(marksOf(ahead), ahead, false)
})
