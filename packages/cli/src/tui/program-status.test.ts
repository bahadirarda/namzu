import { describe, expect, it } from 'vitest'

import { ModeTracker } from '../keep/modes.js'
import {
	ITERM_STATUS_CLEAR,
	PROGRAM_STATUS_QUERY,
	type ProgramFacts,
	clearSequence,
	createProgramStatus,
	itermStatusSequence,
	personActed,
	programState,
	programStatusAllowed,
	statusSequence,
} from './program-status.js'

const ANSWER = '\u001b]7501;?:states=idle,working,done,blocked,error\u001b\\'
const IDLE: ProgramFacts = { turn: false, background: false, goal: false, away: false }
const report = (state: string, rest = ''): string =>
	`\u001b]7501;state=${state}:app=namzu${rest}\u001b\\`
const CLEAR = '\u001b]7501;state=clear\u001b\\'

/** A terminal: what was written to it, and what its input hands the program. */
function terminal(env: Record<string, string> = {}, isTTY = true) {
	const written: string[] = []
	const input: string[] = []
	const stdin = { read: (): string | null => input.shift() ?? null }
	const status = createProgramStatus()
	status.start({ stdin, write: (text) => written.push(text), env, isTTY })
	const type = (text: string): string | null => {
		input.push(text)
		return stdin.read()
	}
	return {
		status,
		type,
		/** What has been written since the last look. */
		wrote: (): string[] => written.splice(0),
		/** A terminal that reads the sequence: it answers the question. */
		answer: (): void => {
			type(ANSWER)
		},
	}
}

function answering(env: Record<string, string> = {}) {
	const made = terminal(env)
	made.answer()
	made.wrote()
	return made
}

describe('the state', () => {
	it('is what the person is waited for before anything else', () => {
		for (const kind of ['permission', 'question', 'auth'] as const)
			expect(programState({ ...IDLE, turn: true, background: true, ask: kind })).toEqual({
				state: 'blocked',
				kind,
			})
	})

	it('is working for a turn, for work behind it and for a goal that goes on', () => {
		expect(programState({ ...IDLE, turn: true }).state).toBe('working')
		expect(programState({ ...IDLE, background: true, end: { state: 'done' } }).state).toBe(
			'working',
		)
		expect(programState({ ...IDLE, goal: true }).state).toBe('working')
		expect(programState({ ...IDLE, goal: true, end: { state: 'error' } }).state).toBe('error')
	})

	it('is how the turn ended until the person has seen it, and idle for an opened conversation', () => {
		const end = { state: 'done' } as const
		expect(programState(IDLE).state).toBe('idle')
		expect(programState({ ...IDLE, end }).state).toBe('done')
		expect(programState({ ...IDLE, end }, end).state).toBe('idle')
		expect(programState({ ...IDLE, end: { state: 'error' } }, end).state).toBe('error')
	})
})

describe('the bytes', () => {
	it('are the sequence with the state, the program, the wait and the record', () => {
		expect(statusSequence({ state: 'working' })).toBe(report('working'))
		expect(statusSequence({ state: 'blocked', kind: 'permission' }, 'startup/trust')).toBe(
			report('blocked', ':kind=permission:id=startup/trust'),
		)
		expect(clearSequence()).toBe(CLEAR)
		expect(clearSequence('startup/trust')).toBe('\u001b]7501;state=clear:id=startup/trust\u001b\\')
	})

	it('are iTerm2’s own for its tab', () => {
		expect(itermStatusSequence({ state: 'blocked', kind: 'question' })).toBe(
			'\u001b]21337;status=Waiting;indicator=#5f87ff;status-color=;detail=\u0007',
		)
		expect(itermStatusSequence({ state: 'error' })).toContain('status=Idle;indicator=#00d75f')
	})
})

describe('which terminals are asked', () => {
	it('is none that would print the question, nothing that is not a terminal, and none switched off', () => {
		expect(programStatusAllowed({ TERM: 'xterm-256color' }, true)).toBe(true)
		expect(programStatusAllowed({ VTE_VERSION: '7600' }, true)).toBe(true)
		expect(programStatusAllowed({ VTE_VERSION: '5202' }, true)).toBe(false)
		expect(programStatusAllowed({ TERM: 'linux' }, true)).toBe(false)
		expect(programStatusAllowed({ TERM: 'dumb' }, true)).toBe(false)
		expect(programStatusAllowed({ NAMZU_DISABLE_TERMINAL_TITLE: '1' }, true)).toBe(false)
		expect(programStatusAllowed({}, false)).toBe(false)
	})

	it('writes nothing at all to a pipe', () => {
		const pipe = terminal({ TERM_PROGRAM: 'iTerm.app' }, false)
		pipe.status.report({ ...IDLE, turn: true })
		pipe.status.stop()
		expect(pipe.wrote()).toEqual([])
	})
})

describe('a terminal that is told', () => {
	it('is asked first, and told nothing until it answers', () => {
		const silent = terminal()
		expect(silent.wrote()).toEqual([PROGRAM_STATUS_QUERY])
		silent.status.report({ ...IDLE, turn: true })
		silent.status.report({ ...IDLE, ask: 'permission' })
		silent.status.suspended(true)
		silent.status.suspended(false)
		silent.status.stop()
		expect(silent.wrote()).toEqual([])
	})

	it('is told the present state once it answers, and the answer never reaches the box', () => {
		const made = terminal()
		made.wrote()
		made.status.report({ ...IDLE, turn: true })
		expect(made.type(ANSWER)).toBeNull()
		expect(made.wrote()).toEqual([report('working')])
	})

	it('takes an answer that comes in two reads, with the keys around it kept', () => {
		const made = terminal()
		made.wrote()
		expect(made.type(`a${ANSWER.slice(0, 9)}`)).toBe('a')
		expect(made.type(`${ANSWER.slice(9)}b`)).toBe('b')
		expect(made.wrote()).toEqual([report('idle')])
	})

	it('is told each state once, through a turn with a question in it', () => {
		const made = answering()
		made.status.report({ ...IDLE, turn: true })
		made.status.report({ ...IDLE, turn: true })
		made.status.report({ ...IDLE, turn: true, ask: 'question' })
		made.status.report({ ...IDLE, turn: true })
		made.status.report({ ...IDLE, end: { state: 'done' } })
		expect(made.wrote()).toEqual([
			report('working'),
			report('blocked', ':kind=question'),
			report('working'),
			report('done'),
		])
	})

	it('goes back to idle when the person types, and not for focus or a moving mouse', () => {
		const made = answering()
		const facts = { ...IDLE, end: { state: 'error' } as const }
		made.status.report(facts)
		expect(made.wrote()).toEqual([report('error')])
		made.type('\u001b[I')
		made.type('\u001b[<35;10;4M')
		made.type('\u001b[200~\u001b[201~')
		made.type('\u001b[12;1R\u001b[?62;4c')
		expect(made.wrote()).toEqual([])
		expect(made.type('x')).toBe('x')
		expect(made.wrote()).toEqual([report('idle')])
		made.status.report(facts)
		expect(made.wrote()).toEqual([])
	})

	it('counts a click and a paste as the person', () => {
		expect(personActed('\u001b[<0;10;4M')).toBe(true)
		expect(personActed('\u001b[200~words\u001b[201~')).toBe(true)
		expect(personActed('\u001b[<35;10;4M\u001b[O')).toBe(false)
	})

	it('keeps a startup question as a record of its own, cleared when answered', () => {
		const made = answering()
		made.status.report({ ...IDLE, startup: 'trust' })
		expect(made.wrote()).toEqual([report('blocked', ':kind=permission:id=startup/trust')])
		made.status.report(IDLE)
		expect(made.wrote()).toEqual(['\u001b]7501;state=clear:id=startup/trust\u001b\\'])
	})

	it('is cleared while another program or the shell has it, and told again after', () => {
		const made = answering()
		made.status.report({ ...IDLE, turn: true })
		made.wrote()
		made.status.suspended(true)
		expect(made.wrote()).toEqual([CLEAR])
		made.status.suspended(false)
		expect(made.wrote()).toEqual([report('working')])
		made.status.report({ ...IDLE, turn: true, away: true })
		expect(made.wrote()).toEqual([CLEAR])
		made.status.report({ ...IDLE, turn: true })
		expect(made.wrote()).toEqual([report('working')])
	})

	it('is cleared once on the way out, also when the process just ends', () => {
		const made = answering()
		const before = process.listeners('exit').length
		made.status.report({ ...IDLE, turn: true })
		made.wrote()
		made.status.stop()
		expect(made.wrote()).toEqual([CLEAR])
		expect(process.listeners('exit').length).toBe(before - 1)
		made.status.report({ ...IDLE, ask: 'permission' })
		expect(made.wrote()).toEqual([])
	})

	it('asks again when another terminal comes to look, and tells that one the state', () => {
		const made = answering()
		made.status.report({ ...IDLE, ask: 'permission' })
		made.wrote()
		made.status.ask()
		expect(made.wrote()).toEqual([PROGRAM_STATUS_QUERY])
		made.answer()
		expect(made.wrote()).toEqual([report('blocked', ':kind=permission')])
		made.status.stop()
	})

	it('under iTerm2 has its tab told without an answer, outside a multiplexer', () => {
		const iterm = terminal({ TERM_PROGRAM: 'iTerm.app' })
		expect(iterm.wrote()).toEqual([PROGRAM_STATUS_QUERY, itermStatusSequence({ state: 'idle' })])
		iterm.status.stop()
		expect(iterm.wrote()).toEqual([ITERM_STATUS_CLEAR])
		const inside = terminal({ TERM_PROGRAM: 'iTerm.app', TMUX: '/tmp/tmux' })
		expect(inside.wrote()).toEqual([PROGRAM_STATUS_QUERY])
		inside.status.stop()
	})
})

describe('a kept conversation’s terminal', () => {
	it('is given back without a status', () => {
		const modes = new ModeTracker()
		modes.feed(`${PROGRAM_STATUS_QUERY}${report('working')}`)
		modes.feed(itermStatusSequence({ state: 'working' }))
		const restored = modes.restore()
		expect(restored).toContain(CLEAR)
		expect(restored).toContain(ITERM_STATUS_CLEAR)
		expect(modes.restore()).not.toContain('7501')
	})

	it('is left alone where nothing was told, or it was cleared', () => {
		const asked = new ModeTracker()
		asked.feed(PROGRAM_STATUS_QUERY)
		expect(asked.restore()).not.toContain('7501')
		const cleared = new ModeTracker()
		cleared.feed(`${report('done')}${CLEAR}${ITERM_STATUS_CLEAR}`)
		expect(cleared.restore()).not.toMatch(/7501|21337/)
	})
})
