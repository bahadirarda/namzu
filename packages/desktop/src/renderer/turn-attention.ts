import { connectorCall } from '../shared/connector-call.js'
import type { ThreadState, TimelineEntry } from '../shared/projection.js'
import { isTaskEntry, isToolLoadEntry } from './plan-row.js'
import {
	type ToolTranscriptPresentation,
	toolTranscriptPresentation,
} from './tool-transcript-presentation.js'

/**
 * The bad news a finished piece of work holds, counted from what its rows say: a command that
 * ended badly, any other action that failed, and an action the engine would not run. A person who declined something is not
 * bad news (it was their answer), so a declined row is in neither count.
 */
export interface TurnAttention {
	failedCommands: number
	/** Failed actions that are not commands: an edit, a read, a web step. */
	failedActions?: number
	notAllowed: number
}

export interface AttentionFlag {
	/** `error` for work that failed; `warn` for work that was refused. */
	tone: 'error' | 'warn'
	text: string
}

type Tool = ThreadState['tools'][string]

/** The path a call was about, from what it asked for first: the same words for the try that failed and the one that worked. */
function targetPath(tool: Tool, presentation: ToolTranscriptPresentation): string | undefined {
	const call = tool.callView
	if (call?.kind === 'diff' && call.path) return call.path
	const asked = call?.kind === 'generic' ? call.facts : undefined
	for (const facts of [asked, tool.facts]) {
		if (facts?.kind === 'read' || facts?.kind === 'write' || facts?.kind === 'edit') {
			if (facts.path) return facts.path
		} else if (facts?.kind === 'failure' && facts.subject) return facts.subject
	}
	return presentation.file?.path
}

/** Words that were cut short or had something hidden in them may stand for two different calls. */
const partial = (text: string) => text.includes('…') || text.includes('[REDACTED')

/**
 * What one action was, so that a later try of it can be known as the same: a command by its whole
 * text, a connected server's tool by all it was asked, anything else by its tool and what it acted
 * on. Nothing to tell it by means nothing later can stand for it.
 */
function actionKey(tool: Tool, presentation: ToolTranscriptPresentation): string | undefined {
	if (presentation.kind === 'command') {
		const asked = tool.callView?.kind === 'generic' ? tool.callView.facts : undefined
		const command = [
			tool.facts?.kind === 'command' ? tool.facts.command : undefined,
			asked?.kind === 'command' ? asked.command : undefined,
			tool.view.kind === 'terminal' ? tool.view.command : undefined,
			tool.callView?.kind === 'terminal' ? tool.callView.command : undefined,
		].find((text) => text?.trim())
		return command && !partial(command) ? JSON.stringify(['command', command.trim()]) : undefined
	}
	// A connected server's label is only one of its arguments, so it tells two calls apart badly:
	// without the arguments nothing does.
	const target = connectorCall(tool.title)
		? tool.input && JSON.stringify(tool.input)
		: (targetPath(tool, presentation) ??
			(tool.callView?.kind === 'generic' ? tool.callView.label.trim() || undefined : undefined))
	return target && !partial(target) ? JSON.stringify([tool.title, target]) : undefined
}

interface TurnWork {
	/** Where each action of the turn last worked. */
	worked: Map<string, number>
	/** Where each call of the turn stands. */
	at: Map<string, number>
}

/** Read once for one turn of one state of the conversation. */
const turnWork = new WeakMap<ThreadState, Map<number, TurnWork>>()

/** A command handed to the background has only started: how it ends is not known here. */
function launched(tool: Tool): boolean {
	const facts =
		tool.facts ?? (tool.callView?.kind === 'generic' ? tool.callView.facts : undefined)
	return facts?.kind === 'command' && facts.background === true
}

function workOf(thread: ThreadState, turn: number): TurnWork {
	let turns = turnWork.get(thread)
	if (!turns) {
		turns = new Map()
		turnWork.set(thread, turns)
	}
	let found = turns.get(turn)
	if (found) return found
	found = { worked: new Map(), at: new Map() }
	for (const [at, entry] of thread.timeline.entries()) {
		if (entry.kind !== 'tool' || entry.turn !== turn) continue
		found.at.set(entry.id, at)
		const tool = thread.tools[entry.id]
		if (tool?.status !== 'completed' || launched(tool)) continue
		const presentation = toolTranscriptPresentation(thread, entry.id)
		if (presentation?.state !== 'completed') continue
		const key = actionKey(tool, presentation)
		if (key) found.worked.set(key, at)
	}
	turns.set(turn, found)
	return found
}

/** A failure the same turn went on to get right: the same action, later, completed. */
function recovered(
	thread: ThreadState,
	entry: Extract<TimelineEntry, { kind: 'tool' }>,
	tool: Tool,
	presentation: ToolTranscriptPresentation,
): boolean {
	const key = actionKey(tool, presentation)
	if (!key) return false
	const work = workOf(thread, entry.turn)
	const worked = work.worked.get(key)
	const at = work.at.get(entry.id)
	return worked !== undefined && at !== undefined && worked > at
}

export function turnAttention(
	thread: ThreadState,
	entries: readonly TimelineEntry[],
): TurnAttention {
	let failedCommands = 0
	let failedActions = 0
	let notAllowed = 0
	// The call that handed the turn to the person (a sign-in page) did not fail: the turn waits for
	// them at it, so it is not counted as failed while the handoff is open. It is the turn's last
	// call, not the last of whichever run is being counted.
	let handedOff: TimelineEntry | undefined
	if (thread.handoff)
		for (const entry of thread.timeline)
			if (entry.kind === 'tool' && entry.turn === thread.turn) handedOff = entry
	for (const entry of entries) {
		if (entry.kind !== 'tool') continue
		if (entry === handedOff) continue
		const tool = thread.tools[entry.id]
		if (!tool) continue
		const facts = tool.facts
		if (
			facts?.kind === 'failure' &&
			(facts.reason === 'blocked' || facts.reason === 'needs_administrator')
		) {
			notAllowed += 1
			continue
		}
		const presentation = toolTranscriptPresentation(thread, entry.id)
		if (presentation?.state !== 'failed') continue
		// Its row still says it failed; the line of the finished work does not.
		if (recovered(thread, entry, tool, presentation)) continue
		if (presentation.kind === 'command') failedCommands += 1
		// The plan's own bookkeeping and a tool being loaded have no row to look for.
		else if (!isTaskEntry(thread, entry) && !isToolLoadEntry(thread, entry)) failedActions += 1
	}
	return { failedCommands, failedActions, notAllowed }
}

/** The header's words for what went wrong, in plain terms; none when nothing did. */
export function attentionFlags(attention: TurnAttention): AttentionFlag[] {
	const flags: AttentionFlag[] = []
	const { failedCommands, failedActions = 0, notAllowed } = attention
	if (failedCommands > 0)
		flags.push({
			tone: 'error',
			text: failedCommands === 1 ? '1 command failed' : `${failedCommands} commands failed`,
		})
	if (failedActions > 0)
		flags.push({
			tone: 'error',
			text: failedActions === 1 ? '1 action failed' : `${failedActions} actions failed`,
		})
	if (notAllowed > 0)
		flags.push({
			tone: 'warn',
			text:
				notAllowed === 1 ? '1 action was not allowed' : `${notAllowed} actions were not allowed`,
		})
	return flags
}
