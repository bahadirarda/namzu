/**
 * What a viewer and the holder of a kept conversation say to each other: one JSON object a line
 * over the holder's socket. It is kept to hello, bytes, size and leave, so that two versions of the
 * program rarely differ in it.
 */

export const KEPT_PROTOCOL = 1

/**
 * `view` shows the terminal and sends keys, `probe` asks whether the holder is there, `detach` asks
 * it to let every viewer go, `stop` asks it to end the conversation, `logs` asks for what is on its
 * screen and above it as text, `say` hands the program a message to send as its next turn, and
 * `program` is the held program's own line to its holder.
 */
export type ClientKind = 'view' | 'probe' | 'detach' | 'stop' | 'logs' | 'say' | 'program'

/**
 * A message for a held program. It is never typed into its terminal, where it could answer a card:
 * the program sends it once nothing waits and no turn runs.
 */
export interface SaidMessage {
	/** What was typed. */
	readonly typed?: string
	/** What was piped in: it stays pasted text, so nothing in it is read as a mention or command. */
	readonly piped?: string
}

/** What the held program says it is doing. `idle` means nothing is left that needs the process. */
export type ProgramState = 'working' | 'waiting' | 'idle'

/**
 * What the session runs on now, in the words the command line takes, so that starting it again
 * gives what the person last saw and not what they first typed.
 */
export interface SessionChoice {
	/** The permission mode in force. */
	readonly mode: string
	/** The model in force: `auto` routes each task. Absent while no model is connected. */
	readonly route?:
		| 'auto'
		| {
				readonly provider: string
				readonly model: string
				readonly account?: string
				readonly effort?: string
				readonly fast: boolean
				/** With `fast`: the tier above it. */
				readonly ultrafast?: true
				/** The model's own effort was chosen over a saved one. */
				readonly defaultEffort?: true
				/** Fast mode was switched off over the saved setting. */
				readonly standardSpeed?: true
		  }
}

export interface ProgramReport {
	readonly t: 'report'
	readonly state: ProgramState
	readonly name?: string
	readonly conversationId?: string
	readonly choice?: SessionChoice
	/** Whether the program prints its whole conversation again when asked to. */
	readonly reprints: boolean
	/** The folder it works in now: `/cd` moves it. */
	readonly folder?: string
	/** It could not start: nothing will run until it is started anew. */
	readonly broken?: boolean
}

export interface Hello {
	readonly t: 'hello'
	readonly v: number
	readonly token: string
	readonly kind: ClientKind
	readonly cols?: number
	readonly rows?: number
	/** Whether the viewer wants the lines above the screen too. */
	readonly history?: boolean
}

export type ClientMessage =
	| Hello
	| { readonly t: 'in'; readonly d: string }
	| { readonly t: 'size'; readonly cols: number; readonly rows: number }
	| { readonly t: 'leave' }
	| ({ readonly t: 'say' } & SaidMessage)
	/** The terminal has everything up to `ready` and takes keys from here. */
	| { readonly t: 'seen' }
	/** As `leave`, for a viewer that is only put aside (Ctrl+Z) and comes back: the connection stays. */
	| { readonly t: 'away' }
	| ProgramReport

export type HolderMessage =
	| { readonly t: 'welcome'; readonly v: number; readonly cli: string }
	/** The holder speaks another protocol version. */
	| { readonly t: 'refused'; readonly v: number; readonly cli: string }
	/** The screen as it is now, to be drawn on a cleared terminal. */
	| { readonly t: 'screen'; readonly d: string }
	| { readonly t: 'out'; readonly d: string }
	/** Keys sent from now on reach the program. */
	| { readonly t: 'ready' }
	/** To the program: who is looking. `attached` numbers a viewer that waits for a reprint. */
	| {
			readonly t: 'viewers'
			readonly count: number
			readonly cols: number
			readonly rows: number
			readonly joined: boolean
			readonly attached?: number
	  }
	/** To the program: a message to send. */
	| ({ readonly t: 'say' } & SaidMessage)
	/** The answer to `say`: the holder has it and the program gets it. */
	| { readonly t: 'said' }
	/** The answer to `logs`. */
	| { readonly t: 'text'; readonly d: string }
	/** The viewer is let go; `below` is how many written rows lie under the cursor. */
	| { readonly t: 'bye'; readonly below: number }
	/** `stopped` says the program ended because it was asked to. */
	| {
			readonly t: 'exit'
			readonly code: number
			readonly signal: number
			readonly stopped?: boolean
			/** It was ended for being idle, so it can be started again. */
			readonly retired?: boolean
	  }

export function frame(message: ClientMessage | HolderMessage): string {
	return `${JSON.stringify(message)}\n`
}

/** Joins the pieces a socket delivers into whole lines. */
export class Lines {
	private parts: string[] = []
	private length = 0

	/** The lines completed by `chunk`, or `null` when one runs past `limit`. */
	feed(chunk: string, limit = Number.POSITIVE_INFINITY): string[] | null {
		const done: string[] = []
		let from = 0
		for (let end = chunk.indexOf('\n'); end >= 0; end = chunk.indexOf('\n', from)) {
			this.parts.push(chunk.slice(from, end))
			if (this.length + end - from > limit) return null
			done.push(this.parts.join(''))
			this.parts = []
			this.length = 0
			from = end + 1
		}
		if (from < chunk.length) {
			this.parts.push(chunk.slice(from))
			this.length += chunk.length - from
			if (this.length > limit) return null
		}
		return done
	}
}

/** The message a line holds, or `null` for anything else. */
export function parseMessage<T extends ClientMessage | HolderMessage>(line: string): T | null {
	try {
		const value = JSON.parse(line) as { t?: unknown }
		return typeof value === 'object' && value !== null && typeof value.t === 'string'
			? (value as T)
			: null
	} catch {
		return null
	}
}

/** A terminal's replies to the program's questions; only one of several viewers may give them. */
export const REPORTS =
	// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal sequences
	/\u001b\[\??\d+(?:;\d+)*R|\u001b\[[?>=][\d;]*c|\u001b\[\?\d+u|\u001b\[\?[\d;]*\$y|\u001b\[\d*n|\u001b\[[48];\d+;\d+t|\u001b\]\d+;[^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001bP[^\u001b]*\u001b\\/gu

const PASTE_START = '\u001b[200~'
const PASTE_END = '\u001b[201~'

/**
 * A paste whose beginning was dropped is dropped whole: its rest would otherwise arrive later as
 * keys, and a card reads a `y`, a digit or Return out of them.
 */
export class DroppedPaste {
	private open = false
	/** The end of what was last read, for a marker split between two reads. */
	private tail = ''

	drop(keys: string): void {
		const recent = this.tail + keys
		const start = recent.lastIndexOf(PASTE_START)
		const end = recent.lastIndexOf(PASTE_END)
		if (start >= 0 || end >= 0) this.open = start > end
		this.tail = recent.slice(1 - PASTE_END.length)
	}

	/** What of `keys` is not the rest of a dropped paste; a terminal's replies are not part of one. */
	pass(keys: string): string {
		const recent = this.tail + keys
		const begun = recent.indexOf(PASTE_START)
		if (begun >= 0 && begun < this.tail.length) this.open = true
		if (!this.open) {
			this.tail = ''
			return keys
		}
		const replies = keys.match(REPORTS)?.join('') ?? ''
		const end = recent.indexOf(PASTE_END)
		if (end < 0) {
			this.tail = recent.slice(1 - PASTE_END.length)
			return replies
		}
		this.open = false
		this.tail = ''
		return replies + recent.slice(end + PASTE_END.length).replace(REPORTS, '')
	}
}

/**
 * What the program writes in its own output around printing the conversation again, so that the
 * holder knows exactly which bytes a terminal that attaches is to get. A terminal ignores it.
 */
export function reprintMark(part: 'start' | 'end', seq: number): string {
	return `\u001b]7717;namzu-reprint;${part};${seq}\u0007`
}
