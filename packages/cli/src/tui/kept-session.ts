/**
 * What the screen has to do with keeping a conversation running: say what a held one is doing,
 * answer `/background`, and tell when a picked conversation is running elsewhere. The holder's side
 * of it is in `../keep/`.
 */
import { useCallback, useEffect, useRef } from 'react'

import { type Said, keptProgram } from '../keep/program.js'
import type { SaidMessage, SessionChoice } from '../keep/protocol.js'
import { keptRefusal } from '../keep/said.js'
import { PERMISSION_MODE_WORDS } from '../permissions/mode-names.js'
import { isPermissionMode, permissionModeName } from '../permissions/mode.js'

/** How often a held session looks again at what no drawing of its own would tell it. */
const LOOK_AGAIN_MS = 1_000

let others: () => boolean = () => false

/** Told by the screen's host how to ask whether a session opened beside this one is at work. */
export function setOtherWork(working: () => boolean): void {
	others = working
}

/** Whether a session opened from the agents screen of this process is at work: it ends with it. */
export function otherWork(): boolean {
	return others()
}

/** The word the command line takes for the mode the session is in; asking, when it has none. */
export function modeWord(mode: string): string {
	const word = isPermissionMode(mode) ? permissionModeName(mode) : mode
	return PERMISSION_MODE_WORDS.includes(word) ? word : 'prompt'
}

/** What the session runs on now, as starting it again takes it. */
export function choiceOf(facts: {
	readonly mode: string
	readonly auto: boolean
	readonly provider: string | null | undefined
	readonly model: string | null | undefined
	readonly account: string | undefined
	readonly effort: string | undefined
	readonly fast: boolean
	/** The speed in force is the tier above fast. */
	readonly ultrafast?: boolean
	readonly defaultEffort?: boolean
	readonly standardSpeed?: boolean
}): SessionChoice {
	const mode = modeWord(facts.mode)
	if (facts.auto) return { mode, route: 'auto' }
	const { provider, model, account, effort, fast } = facts
	if (!provider || !model) return { mode }
	return {
		mode,
		route: {
			provider,
			model,
			...(account ? { account } : {}),
			...(effort ? { effort } : {}),
			fast,
			...(fast && facts.ultrafast ? { ultrafast: true as const } : {}),
			...(!effort && facts.defaultEffort ? { defaultEffort: true as const } : {}),
			...(!fast && facts.standardSpeed ? { standardSpeed: true as const } : {}),
		},
	}
}

/** What the screen asks the command line to do once it has left. */
export interface KeptHandOff {
	next?:
		| {
				readonly kind: 'background'
				readonly conversationId: string
				readonly choice: SessionChoice
				/** This terminal's background, when the theme follows it: nobody there can be asked. */
				readonly background?: 'light' | 'dark'
		  }
		| { readonly kind: 'attach'; readonly id: string; readonly message?: SaidMessage }
}

export interface ScreenFacts {
	/** Something is on the screen that only the person can answer. */
	readonly asking: boolean
	/** A turn, a queued message, a job, an agent, a workflow or a loop is still going. */
	readonly working: boolean
	readonly name: string | undefined
	readonly conversationId: string | undefined
	readonly choice?: SessionChoice
	/** Whether the whole conversation can be printed again for a terminal that attaches. */
	readonly reprints: boolean
	/** The folder it works in, which is where it is resumed. */
	readonly folder?: string
	/** It could not start. */
	readonly broken?: boolean
}

export function saidOf(facts: ScreenFacts): Said {
	return {
		state: facts.asking ? 'waiting' : facts.working ? 'working' : 'idle',
		reprints: facts.reprints,
		...(facts.folder ? { folder: facts.folder } : {}),
		...(facts.broken ? { broken: true } : {}),
		...(facts.name ? { name: facts.name } : {}),
		...(facts.conversationId ? { conversationId: facts.conversationId } : {}),
		...(facts.choice ? { choice: facts.choice } : {}),
	}
}

/**
 * Tell the holder what the screen is doing, after each draw that changed it. `onJoin` runs when
 * someone comes to look. A process that is not held does nothing here.
 */
export function useKeptSession(facts: () => ScreenFacts, onJoin: () => void): void {
	const last = useRef('')
	const joined = useRef(onJoin)
	joined.current = onJoin
	const latest = useRef(facts)
	latest.current = facts
	const tell = useCallback(() => {
		const program = keptProgram()
		if (!program) return
		const said = saidOf(latest.current())
		const text = JSON.stringify(said)
		if (text === last.current) return
		last.current = text
		program.report(said)
	}, [])
	useEffect(tell)
	// A session beside this one starts and ends its work without this screen being drawn.
	useEffect(() => {
		if (!keptProgram()) return
		const timer = setInterval(tell, LOOK_AGAIN_MS)
		timer.unref?.()
		return () => clearInterval(timer)
	}, [tell])
	useEffect(
		() =>
			keptProgram()?.onViewers((viewers) => {
				if (viewers.joined) joined.current()
			}),
		[],
	)
}

/** How long a new size is waited for before printing at the one the process has. */
const SIZE_WAIT_MS = 250

/**
 * Runs once the stream reports its new size, or shortly after: a size that changed and changed back
 * before it was read reports nothing, and the terminal waiting for the reprint would wait for good.
 */
export function onceSized(
	stream: {
		once(event: 'resize', listener: () => void): unknown
		removeListener(event: 'resize', listener: () => void): unknown
	},
	run: () => void,
): void {
	const sized = (): void => {
		clearTimeout(timer)
		stream.removeListener('resize', sized)
		run()
	}
	const timer = setTimeout(sized, SIZE_WAIT_MS)
	stream.once('resize', sized)
}

export type BackgroundAnswer =
	| { readonly kind: 'say'; readonly text: string }
	/** This session is held already: let the terminal go. */
	| { readonly kind: 'detach' }
	/** Leave, and carry the saved conversation on in a holder. */
	| { readonly kind: 'hand-over'; readonly conversationId: string }

export function answerBackground(facts: {
	readonly setting: boolean | undefined
	readonly held: boolean
	/** Whether the command line that opened this screen can take the conversation over. */
	readonly canHandOver: boolean
	readonly busy: boolean
	/** A card held behind what is in the box. */
	readonly waiting?: boolean
	readonly conversationId: string | undefined
	readonly platform?: NodeJS.Platform
}): BackgroundAnswer {
	const refusal = keptRefusal(facts.setting, facts.platform)
	if (refusal) return { kind: 'say', text: refusal }
	if (facts.held) return { kind: 'detach' }
	const stays = (why: string): BackgroundAnswer => ({ kind: 'say', text: why })
	const cannot = (why: string): BackgroundAnswer => stays(`Can't move to the background. ${why}`)
	// The one launch with nothing to hand over to is one that owes its caller an answer.
	if (!facts.canHandOver) return cannot('This run has to return structured output.')
	if (facts.waiting) return cannot('Namzu is waiting on you. Answer it, then try again.')
	if (facts.busy) return cannot('Work is still running; try again when it has finished.')
	if (!facts.conversationId)
		return stays('Nothing to move to the background yet. Send a message first.')
	return { kind: 'hand-over', conversationId: facts.conversationId }
}

/**
 * Whether picking a conversation that runs elsewhere leaves this screen for it. A held program
 * never does: it would become a viewer inside its own terminal, which nothing could draw again.
 */
export function goesToRunning(facts: {
	readonly held: boolean
	readonly canHandOver: boolean
	readonly busy: boolean
}): boolean {
	return facts.canHandOver && !facts.held && !facts.busy
}

/** The running conversation, other than this one, that holds `conversationId`. */
export async function runningElsewhere(conversationId: string): Promise<string | undefined> {
	if (process.platform === 'win32') return undefined
	try {
		const [{ resolveNamzuHome }, { runningKeptFor }] = await Promise.all([
			import('@namzu/sdk'),
			import('../keep/list.js'),
		])
		const found = (await runningKeptFor(resolveNamzuHome(), conversationId))?.record
		return found && found.id !== keptProgram()?.id ? found.id : undefined
	} catch {
		return undefined
	}
}
