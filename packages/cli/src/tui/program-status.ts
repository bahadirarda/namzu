/**
 * The terminal is told whether Namzu works, waits for the person or is done, through the status
 * sequence OSC 7501, so a tab or a list of sessions can say it without the window being opened.
 *
 * Nothing is reported to a terminal that has not said it reads the sequence: the first thing
 * written is the question `OSC 7501 ; ?`, and only its answer starts the reports. A terminal that
 * does not know the question ignores it, as it ignores any unknown OSC, and a multiplexer drops
 * it; the ones that print an unknown sequence instead (VTE before 0.54, the Linux console, a
 * `dumb` terminal) are not asked. iTerm2 has a tab status of its own (OSC 21337) and is told it
 * without being asked, outside tmux, screen and Zellij. `NAMZU_DISABLE_TERMINAL_TITLE` turns all
 * of it off, and nothing is written to a stream that is not a terminal.
 *
 * This module is loaded once the first frame is up.
 */

import { terminalTitleEnabled, underMultiplexer } from './terminal-title.js'

/** The question: do you read OSC 7501. A terminal that does answers with the same start. */
export const PROGRAM_STATUS_QUERY = '\u001b]7501;?\u001b\\'

export type StatusWait = 'permission' | 'question' | 'auth'

/** How a turn ended. A new object for each turn, so one already seen is told from the next. */
export interface TurnEnd {
	readonly state: 'done' | 'error'
}

/** What the screen knows that the status is made of. */
export interface ProgramFacts {
	/** A question that stands before the conversation: the folder's trust, or its entries. */
	readonly startup?: 'trust' | 'review' | undefined
	/** What the person is waited for. */
	readonly ask?: StatusWait | undefined
	/** A turn is under way. */
	readonly turn: boolean
	/** Commands, monitors, helper agents or workflows of this conversation still run. */
	readonly background: boolean
	/** An active goal that goes on by itself. */
	readonly goal: boolean
	/** Another program holds the terminal. */
	readonly away: boolean
	/** Absent before the first turn, and after one the person stopped. */
	readonly end?: TurnEnd | undefined
}

export type ProgramState =
	| { readonly state: 'idle' | 'working' | 'done' | 'error' }
	| { readonly state: 'blocked'; readonly kind: StatusWait }

/** `seen` is the end the person has typed or acted since: it is idle again. */
export function programState(facts: ProgramFacts, seen?: TurnEnd): ProgramState {
	if (facts.ask) return { state: 'blocked', kind: facts.ask }
	if (facts.turn || facts.background || (facts.goal && facts.end?.state !== 'error'))
		return { state: 'working' }
	return { state: facts.end && facts.end !== seen ? facts.end.state : 'idle' }
}

export function statusSequence(now: ProgramState, id?: string): string {
	const kind = now.state === 'blocked' ? `:kind=${now.kind}` : ''
	return `\u001b]7501;state=${now.state}:app=namzu${kind}${id ? `:id=${id}` : ''}\u001b\\`
}

/** Without an id, every record this program made. */
export function clearSequence(id?: string): string {
	return `\u001b]7501;state=clear${id ? `:id=${id}` : ''}\u001b\\`
}

export function itermStatusSequence(now: ProgramState): string {
	const [status, colour] =
		now.state === 'working'
			? ['Working', '#ff9500']
			: now.state === 'blocked'
				? ['Waiting', '#5f87ff']
				: ['Idle', '#00d75f']
	return `\u001b]21337;status=${status};indicator=${colour};status-color=;detail=\u0007`
}

export const ITERM_STATUS_CLEAR = '\u001b]21337;status=;indicator=;status-color=;detail=\u0007'

/** Whether this terminal may be asked at all. */
export function programStatusAllowed(
	env: Readonly<Record<string, string | undefined>>,
	isTTY: boolean | undefined,
): boolean {
	if (!terminalTitleEnabled(env, isTTY)) return false
	if (env.TERM === 'dumb' || env.TERM === 'linux') return false
	return !(env.VTE_VERSION && Number(env.VTE_VERSION) < 5400)
}

const isIterm = (env: Readonly<Record<string, string | undefined>>): boolean =>
	(env.TERM_PROGRAM === 'iTerm.app' || env.LC_TERMINAL === 'iTerm2') && !underMultiplexer(env)

// biome-ignore lint/suspicious/noControlCharactersInRegex: the answer is made of escape and bell characters.
const REPLY = /\u001b\]7501;\?[^\u0007\u001b]*(?:\u0007|\u001b\\)/g
/** The start of an answer whose end has not been read; no key is spelt so. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the answer is made of escape characters.
const REPLY_TAIL = /\u001b\]7(?:5(?:0(?:1(?:;(?:\?[^\u0007\u001b]*\u001b?)?)?)?)?)?$/
/** What arrives on the input without the person doing anything (focus, an empty paste, an answer
 * to a question the program asked), and the mouse, whose movement says nothing either. */
const REPORT =
	// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal reports
	/\u001b\[[IO]|\u001b\[200~\u001b\[201~|\u001b\[\d+;\d+R|\u001b\[\?[\d;]*\$?[a-zA-Z]|\u001b\[<(\d+);\d+;\d+[Mm]/g

/** Whether a read holds a key, a paste or a click. A mouse that only moves says nothing. */
export function personActed(read: string): boolean {
	return (
		read.replace(REPORT, (report, button: string | undefined) =>
			button !== undefined && (Number(button) & 32) === 0 ? report : '',
		) !== ''
	)
}

export interface ProgramStatusHost {
	readonly stdin: { read: (...args: never[]) => unknown }
	readonly write: (text: string) => void
	readonly env: Readonly<Record<string, string | undefined>>
	readonly isTTY: boolean | undefined
}

export function createProgramStatus() {
	let host: ProgramStatusHost | undefined
	let detach: (() => void) | undefined
	/** The terminal has answered. */
	let supported = false
	let facts: ProgramFacts = { turn: false, background: false, goal: false, away: false }
	let seen: TurnEnd | undefined
	let suspended = false
	/** What the terminal was last told; empty once cleared. */
	let root = ''
	let tab = ''
	let record: ProgramFacts['startup']

	const write = (text: string): void => {
		try {
			host?.write(text)
		} catch {
			// The terminal is gone.
		}
	}

	/** Write what has changed since the last time. */
	const flush = (): void => {
		if (!host) return
		const hidden = suspended || facts.away
		const now = programState(facts, seen)
		if (isIterm(host.env)) {
			const next = hidden ? '' : itermStatusSequence(now)
			if (next !== tab) write(next || ITERM_STATUS_CLEAR)
			tab = next
		}
		if (!supported) return
		if (hidden) {
			if (root || record) write(clearSequence())
			root = ''
			record = undefined
			return
		}
		if (record && record !== facts.startup) {
			write(clearSequence(`startup/${record}`))
			record = undefined
		}
		const next = statusSequence(now)
		if (next !== root) write(next)
		root = next
		if (facts.startup && !record) {
			record = facts.startup
			write(statusSequence({ state: 'blocked', kind: 'permission' }, `startup/${record}`))
		}
	}

	/** Ask the terminal, again where another one may be looking now. */
	const ask = (): void => {
		if (!host) return
		supported = false
		root = ''
		record = undefined
		write(PROGRAM_STATUS_QUERY)
	}

	const acted = (): void => {
		seen = facts.end
		flush()
	}

	/** Take the answer off the input, and note that the person typed or acted. */
	const listen = (stdin: ProgramStatusHost['stdin']): (() => void) => {
		const original = stdin.read
		let held = ''
		const patched = function patchedRead(this: unknown, ...args: never[]): unknown {
			for (;;) {
				const chunk = original.apply(this, args)
				if (typeof chunk !== 'string') return chunk
				let text = held + chunk
				held = ''
				text = text.replace(REPLY, () => {
					if (!supported) {
						supported = true
						flush()
					}
					return ''
				})
				if (!supported) {
					held = REPLY_TAIL.exec(text)?.[0] ?? ''
					text = text.slice(0, text.length - held.length)
				}
				if (text === '') continue
				if (personActed(text)) acted()
				return text
			}
		}
		stdin.read = patched
		return () => {
			if (stdin.read === patched) stdin.read = original
		}
	}

	const stop = (): void => {
		if (!host) return
		if (root || record) write(clearSequence())
		if (tab) write(ITERM_STATUS_CLEAR)
		root = tab = ''
		record = undefined
		detach?.()
		process.removeListener('exit', stop)
		host = undefined
	}

	return {
		/** Ask the terminal. The answer is read from `stdin`; until it comes nothing is reported. */
		start(next: ProgramStatusHost): void {
			if (host || !programStatusAllowed(next.env, next.isTTY)) return
			host = next
			detach = listen(next.stdin)
			// A crash ends the process through here too.
			process.once('exit', stop)
			ask()
			flush()
		},
		report(next: ProgramFacts): void {
			facts = next
			// A turn under way makes an earlier end old news.
			if (next.turn) seen = next.end
			flush()
		},
		ask,
		/** Ctrl+Z: cleared before the shell has the terminal, told again once it is back. */
		suspended(away: boolean): void {
			suspended = away
			flush()
		},
		/** Cleared, and nothing more is written. */
		stop,
	}
}

export type ProgramStatus = ReturnType<typeof createProgramStatus>

/** The one for this process's terminal. */
export const programStatus: ProgramStatus = createProgramStatus()
