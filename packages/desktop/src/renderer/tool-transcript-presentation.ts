import type { ToolCallView, ToolFacts, ToolFailureReason } from '@namzu/sdk'
import { connectorCall, connectorInput } from '../shared/connector-call.js'
import { withScratchLabel } from '../shared/conversation-files.js'
import { ASIDE_QUESTION_TOOL, QUESTION_TOOL } from '../shared/conversation-status.js'
import { type ProjectedToolCall, type ThreadState, threadPhase } from '../shared/projection.js'
import { leadingMove, withFolderBeside } from '../shared/shell-folder-label.js'
import { endedJob } from './background-tasks-model.js'
import { receiptCounts, receiptOf } from './changes-totals.js'
import {
	type CommandTense,
	actionTitle,
	commandTitle,
	gitResultTitle,
	namedCommandTitle,
} from './command-title.js'
import { type Decision, decisionReading, isDecisionTool } from './decision-model.js'
import type { ShellCellData } from './shell-cell.js'
import { type StepCode, stepCode } from './step-code.js'
import { type ThreadStep, threadRowLabel, threadStepOf } from './thread-tool-words.js'
import { humanBytes } from './tool-output.js'
import { baseName } from './turn-changes.js'
import { workflowLaunchOf, workflowRowParts } from './workflow-launch.js'

export type ToolTranscriptState =
	| 'waiting'
	| 'running'
	| 'completed'
	| 'failed'
	| 'cancelled'
	| 'interrupted'
	| 'skipped'
	| 'declined'

/** What an action row is about; picks its icon, its label and what a click does. */
export type ActionKind =
	| 'delegate'
	| 'command'
	| 'delegation'
	| 'edit'
	| 'read'
	| 'search'
	| 'web'
	| 'browser'
	| 'page'
	| 'fetch'
	| 'lookup'
	| 'skill'
	| 'workflow'
	| 'image'
	| 'memory'
	| 'thread'
	| 'other'

export interface ActionFile {
	/** The base name drawn in the row. */
	name: string
	/** The path as the tool named it; the receipt's own spelling, so it matches the Changes list. */
	path: string
}

/** One stream of a command's output, as the SDK windowed it: the first lines, the last, and the gap. */
export interface StreamText {
	head: string
	tail?: string
	/** Lines left out between `head` and `tail`. */
	omitted: number
	/** Lines in the whole output. */
	total: number
}

/** What the row opens to. Built from typed fields; the model's wording is never read. */
export type ToolBody =
	/**
	 * A fetched page's answer under its address: `address` is where a page was read from and is a
	 * link; `asked` is the address of an answer that is only a notice.
	 */
	| { kind: 'page'; text: string; address?: string; asked?: string }
	/** Where a web search's sources are. */
	| { kind: 'sources'; sources: NonNullable<ProjectedToolCall['sources']> }
	| { kind: 'notice'; text: string }
	| { kind: 'text'; text: string }
	| {
			kind: 'matches'
			entries: NonNullable<Extract<ToolFacts, { kind: 'search' }>['sample']>
			/** How many the search found, where `entries` holds only the first of them. */
			total?: number
	  }
	| {
			kind: 'streams'
			/** The command when its headline had to cut it short, so the whole line can still be read. */
			command?: string
			stdout?: StreamText
			stderr?: StreamText
	  }

export interface ToolTranscriptPresentation {
	label: string
	kind: ActionKind
	/** A question the person answered or a plan they decided on: the row draws this instead. */
	decision?: Decision
	/** The thread step a thread row is: the step line counts each step in its own words. */
	thread?: ThreadStep
	/** The skill a skill row is about, as a person reads its name. */
	skill?: string
	/** Text before the file name; the row draws `lead` and then the name, so `label` is both. */
	lead?: string
	file?: ActionFile
	/** What the row says before `tail`, for a row with no file name. Equal to `label` without a tail. */
	main?: string
	/** Drawn after the headline, with its own punctuation: ": file not found", " · failed (exit 3)". */
	tail?: string
	/** A command shown as code beside the plain verb when the model gave no description. */
	meta?: string
	/** Where the verb is in `main`, for the row to mute; `null` when none is known; absent: the first word. */
	verb?: { start: number; end: number } | null
	/** Lines added and removed by an edit or a created file. */
	stats?: { added: number; removed: number }
	/** What the row opens to, instead of `detailView`, when the tool reported typed facts. */
	body?: ToolBody
	/** What a finished read or edit opens to; its file name then opens the file. */
	code?: StepCode
	/** What a kept (or not kept) note's row opens to. */
	kept?: MemoryNote
	/** A finished command's preview, drawn under its headline instead of behind a disclosure. */
	shell?: ShellCellData
	operation?: 'created' | 'edited' | 'deleted'
	/** One line shown on hover or focus: the command, or the full search text. */
	tooltip?: string
	/** A subagent row's two parts; `label` is both said together. */
	subagent?: { verb: string; title?: string }
	state: ToolTranscriptState
	statusLabel: string
	quietCompleted?: true
	callDetail?: ToolCallView
	detailView?: ToolCallView
	/** A connected server's tool: what it was asked and what it answered, drawn as one card. */
	connector?: ConnectorDetail
	/** What the person typed when they declined and said what to do instead; the transcript shows it. */
	note?: string
	/** Why the engine would not run this action, in one line the kernel wrote; drawn under the row. */
	reason?: string
	/** The rule's own wording behind `reason`, for a person who wants it; never the headline. */
	reasonDetail?: string
	/**
	 * The whole command of a row that was refused, declined or stopped and has no output to open:
	 * drawn in an expandable block with a copy button, never as a tooltip.
	 */
	blockedCommand?: string
	/** `reason` stays under the row instead of inside what the row opens to. */
	reasonOnRow?: true
	/** The headline already says how the row ended, so no status word is drawn beside it. */
	outcomeSaid?: true
	/** A command handed to the background, worded for its job once that is known. */
	job?: { running: string; finished: string; attempt?: string; command?: string }
}

export interface ConnectorDetail {
	input?: Readonly<Record<string, unknown>>
	/** What it answered, or how it failed. */
	output?: string
	/** A saved call kept no answer: nothing is said about one. */
	unsaved?: true
	/** There is no answer a person reads: the card holds what was asked and nothing else. */
	inputOnly?: true
}

/** The words a connected server's answer came to, when the call ended with any. */
function connectorAnswer(tool: ProjectedToolCall, state: ToolTranscriptState): string | undefined {
	// A call stopped part way may still have answered, and what it answered may say what it did.
	if (state !== 'completed' && state !== 'failed' && state !== 'interrupted') return undefined
	const view = tool.view
	let text: string | undefined
	if (view.kind === 'terminal') text = view.output
	// A label that is not the call's own words is the tool's account of its result.
	else if (
		view.kind === 'generic' &&
		tool.callView &&
		view.presentation !== 'activity' &&
		view.visibility !== 'hidden' &&
		!(tool.callView.kind === 'generic' && tool.callView.label === view.label)
	)
		text = view.label
	// A failed call's text arrives prefixed with the word the model is told.
	if (state !== 'completed') text = text?.replace(/^Error:\s*/, '')
	return text?.trim() ? text : undefined
}

/** The fields that name what a call acted on, the most telling first. */
const ARGUMENT_KEYS = [
	'query',
	'q',
	'search',
	'title',
	'name',
	'path',
	'file_path',
	'filePath',
	'url',
	'uri',
	'pageId',
	'page_id',
	'slug',
	'id',
]
const PATH_KEYS: ReadonlySet<string> = new Set(['path', 'file_path', 'filePath'])

/** What a call was about, short enough for its line, and whole when the line had to shorten it. */
function mainArgument(input: unknown): { text: string; full?: string } | undefined {
	if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined
	for (const key of ARGUMENT_KEYS) {
		const value = (input as Record<string, unknown>)[key]
		const whole =
			typeof value === 'string'
				? firstLine(value)
				: typeof value === 'number' && Number.isFinite(value)
					? String(value)
					: ''
		if (!whole) continue
		const text = clip(PATH_KEYS.has(key) ? baseName(whole) : whole, 60)
		return { text, ...(text === whole ? {} : { full: clip(whole, 200) }) }
	}
	return undefined
}

function connectorDetail(
	tool: ProjectedToolCall,
	state: ToolTranscriptState,
): ConnectorDetail | undefined {
	const input = connectorInput(tool.title, tool.input)
	const output = connectorAnswer(tool, state)
	// A call read back has no record of how it was called, and often none of its answer. One that
	// never ran has no answer to lose.
	const unsaved =
		output === undefined && !tool.callView && (state === 'completed' || state === 'failed')
	if (!input && output === undefined && !unsaved) return undefined
	return {
		...(input ? { input } : {}),
		...(output === undefined ? {} : { output }),
		...(unsaved ? { unsaved: true as const } : {}),
	}
}

/**
 * What a skill step opens to: the skill and the arguments it was asked with and, where it could not
 * be used, what it said. The instructions a loaded skill returns are for the model.
 */
function skillDetail(
	tool: ProjectedToolCall,
	state: ToolTranscriptState,
): ConnectorDetail | undefined {
	const asked: Record<string, unknown> = {}
	if (typeof tool.input === 'object' && tool.input !== null) {
		for (const key of ['name', 'args'] as const) {
			const value = (tool.input as Record<string, unknown>)[key]
			if (typeof value === 'string' && value) asked[key] = value
		}
	}
	const input = Object.keys(asked).length > 0 ? asked : undefined
	const output = state === 'failed' ? connectorAnswer(tool, state) : undefined
	if (output !== undefined) return { ...(input ? { input } : {}), output }
	return input ? { input, inputOnly: true } : undefined
}

const statusLabels: Record<ToolTranscriptState, string> = {
	// One word: what it waits for is on the card.
	waiting: 'Waiting',
	running: 'Running',
	completed: 'Completed',
	failed: 'Failed',
	cancelled: 'Cancelled',
	interrupted: 'Stopped',
	skipped: 'Skipped',
	declined: 'Declined',
}

/** The tense an app-written headline takes: past only once the step did what it says. */
function tenseOf(state: ToolTranscriptState): CommandTense {
	return state === 'completed' ? 'done' : state === 'waiting' ? 'infinitive' : 'running'
}

function childCanceled(tool: ProjectedToolCall): boolean {
	return (
		tool.childStatus === 'canceled' ||
		(tool.facts?.kind === 'delegate' && tool.facts.childStatus === 'canceled')
	)
}

function childFailed(tool: ProjectedToolCall): boolean {
	// A paused helper is headlined as paused, whatever its last run reported.
	if (tool.facts?.kind === 'delegate' && tool.facts.paused) return false
	const status =
		tool.childStatus ?? (tool.facts?.kind === 'delegate' ? tool.facts.childStatus : undefined)
	return status === 'failed' || status === 'rejected'
}

function nonBlank(text?: string): string | undefined {
	return text?.trim() ? text : undefined
}

function caption(view?: ToolCallView): string | undefined {
	const text =
		view?.kind === 'generic'
			? view.label
			: view?.kind === 'diff'
				? nonBlank(view.label) || view.path
				: view?.command
	return (
		text
			?.split(/\r?\n/)
			.find((line) => line.trim())
			?.trim() || undefined
	)
}

function toolState(thread: ThreadState, id: string, tool: ProjectedToolCall): ToolTranscriptState {
	if (tool.historicalStatus === 'skipped') return 'skipped'
	// A call that ended badly after the person pressed Stop is not a failure to count: it was
	// stopped while it ran, and what it was doing may have finished.
	if (tool.stoppedWhileRunning && tool.status === 'failed') return 'interrupted'
	if (childCanceled(tool)) return 'cancelled'
	if (tool.status !== 'pending') {
		// The call that started a helper can end well while the helper did not.
		if (childFailed(tool)) return 'failed'
		if (tool.view.kind === 'generic' && tool.view.outcome === 'cancelled') return 'cancelled'
		// A structured field from the review answer, never a reading of the refusal text.
		if (tool.view.kind === 'generic' && tool.view.declined) return 'declined'
		return tool.status
	}
	const active =
		thread.running &&
		thread.stopReason === undefined &&
		thread.activeToolIds.includes(id) &&
		thread.timeline.some(
			(entry) => entry.kind === 'tool' && entry.id === id && entry.turn === thread.turn,
		)
	if (!active) return 'interrupted'
	// A question or a plan put to the person has no approval of its own: the open request is it.
	return thread.permissions.some((permission) =>
		permission.calls.some((call) => call.id === tool.toolCallId),
	) ||
		(isDecisionTool(tool) && threadPhase(thread) === 'waiting')
		? 'waiting'
		: 'running'
}

/** A command the model did not describe: past once it ran; a failed or stopped one did not. */
function commandLabel(state: ToolTranscriptState): string {
	if (state === 'waiting') return 'Waiting to run a command'
	if (state === 'declined') return 'Declined command'
	return state === 'completed' ? 'Ran a command' : 'Running a command'
}

type Operation = 'created' | 'edited' | 'deleted'

/** A receipt does not say create or delete; an empty side does. */
export function diffOperation(view: { before: string; after: string }): Operation {
	if (!view.before && view.after) return 'created'
	if (view.before && !view.after) return 'deleted'
	return 'edited'
}

function diffLead(operation: Operation, state: ToolTranscriptState): string {
	const done = operation === 'created' ? 'Created' : operation === 'deleted' ? 'Deleted' : 'Edited'
	const prefix: Record<ToolTranscriptState, string> = {
		waiting: 'Waiting to edit',
		running: 'Editing',
		completed: done,
		failed: 'Couldn’t edit',
		cancelled: 'Editing',
		interrupted: 'Editing',
		skipped: 'Skipped edit of',
		declined: 'Declined edit to',
	}
	return prefix[state]
}

function readLead(state: ToolTranscriptState): string {
	const prefix: Record<ToolTranscriptState, string> = {
		waiting: 'Waiting to read',
		running: 'Reading',
		completed: 'Read',
		failed: 'Couldn’t read',
		cancelled: 'Reading',
		interrupted: 'Reading',
		skipped: 'Skipped read of',
		declined: 'Declined read of',
	}
	return prefix[state]
}

function clip(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function firstLine(text: string): string {
	return (
		text
			.split(/\r?\n/)
			.find((line) => line.trim())
			?.trim() ?? ''
	)
}

type Exploration =
	| { kind: 'read'; path: string }
	| { kind: 'grep'; pattern: string; dir: string }
	| { kind: 'glob'; pattern: string; dir: string }

/** The SDK names these in its call label ("Read p", "Search x in d", "Find x in d"); there is no field for them. */
function exploration(tool: ProjectedToolCall): Exploration | undefined {
	// A saved conversation keeps only the final view, which these tools leave as their call label.
	const named = tool.callView ?? tool.view
	const label = named.kind === 'generic' ? firstLine(named.label) : ''
	if (!label) return undefined
	if (tool.title === 'read' && label.startsWith('Read ')) {
		const path = label.slice(5).trim()
		return path ? { kind: 'read', path } : undefined
	}
	const find = tool.title === 'glob' ? 'Find ' : tool.title === 'grep' ? 'Search ' : undefined
	if (!find || !label.startsWith(find)) return undefined
	const rest = label.slice(find.length)
	const at = rest.lastIndexOf(' in ')
	const pattern = at < 0 ? rest : rest.slice(0, at)
	const dir = at < 0 ? '.' : rest.slice(at + 4).trim() || '.'
	return pattern.trim()
		? { kind: tool.title === 'glob' ? 'glob' : 'grep', pattern: pattern.trim(), dir }
		: undefined
}

function searchLead(
	kind: 'grep' | 'glob',
	state: ToolTranscriptState,
	/** A pattern follows the lead, not a folder ("Listed files in this folder"). */
	byPattern = false,
): string {
	const grep: Record<ToolTranscriptState, string> = {
		waiting: 'Waiting to search for',
		running: 'Searching for',
		completed: 'Searched for',
		failed: 'Couldn’t search for',
		cancelled: 'Searching for',
		interrupted: 'Searching for',
		skipped: 'Skipped search for',
		declined: 'Declined search for',
	}
	const glob: Record<ToolTranscriptState, string> = byPattern
		? {
				waiting: 'Waiting to list',
				running: 'Listing',
				completed: 'Listed',
				failed: 'Couldn’t list',
				cancelled: 'Listing',
				interrupted: 'Listing',
				skipped: 'Skipped listing',
				declined: 'Declined listing',
			}
		: {
				waiting: 'Waiting to list files in',
				running: 'Listing files in',
				completed: 'Listed files in',
				failed: 'Couldn’t list files in',
				cancelled: 'Listing files in',
				interrupted: 'Listing files in',
				skipped: 'Skipped listing files in',
				declined: 'Declined listing files in',
			}
	return (kind === 'grep' ? grep : glob)[state]
}

/** The memory tools a conversation can call: what the person sees is a note kept, changed or removed. */
const MEMORY_WRITES = new Set(['save_memory', 'update_memory', 'delete_memory'])

/** "Saved a note: Budget limit", from the tool's own words; without a title, just "Saved a note". */
export function memoryRowLabel(
	title: string,
	state: ToolTranscriptState,
	noteTitle: string | undefined,
): string {
	const verbs: Record<string, [string, string, string]> = {
		save_memory: ['Saved a note', 'Saving a note', 'Couldn’t save a note'],
		update_memory: ['Updated a note', 'Updating a note', 'Couldn’t update a note'],
		delete_memory: ['Removed a note', 'Removing a note', 'Couldn’t remove a note'],
	}
	const [done, doing, failed] = verbs[title] ?? verbs.save_memory!
	const lead = state === 'completed' ? done : state === 'failed' ? failed : doing
	return noteTitle ? `${lead}: ${clip(noteTitle, 80)}` : lead
}

/** What a note's row opens to: the note as it was given and, where it was not kept, why. */
export interface MemoryNote {
	text?: string
	cut?: true
	error?: string
	/** It was to be saved and was not: the row starts open. */
	unsaved?: true
}

function memoryNote(tool: ProjectedToolCall, state: ToolTranscriptState): MemoryNote | undefined {
	if (state !== 'completed' && state !== 'failed') return undefined
	const facts = tool.facts?.kind === 'memory' ? tool.facts : undefined
	// Saved with the note, so a reopened conversation still says why.
	const error =
		state === 'failed' ? (facts?.error ?? connectorAnswer(tool, state))?.trim() : undefined
	if (!facts && !error) return undefined
	return {
		...(facts ? { text: facts.note } : {}),
		...(facts?.truncated ? { cut: true as const } : {}),
		...(error ? { error } : {}),
		...(state === 'failed' && tool.title !== 'delete_memory' ? { unsaved: true as const } : {}),
	}
}

/** The title a memory call carries, in the receipt's quotes (`Memory saved: id — "Title"`) or the call's own title. */
function memoryNoteTitle(tool: ProjectedToolCall): string | undefined {
	for (const view of [tool.view, tool.callView]) {
		if (view?.kind !== 'generic') continue
		const quoted = /"([^"\n]{1,120})"/.exec(view.label)
		if (quoted?.[1]) return quoted[1]
	}
	return undefined
}

/** What a provider's own search or fetch was about, as the engine wrote it on the row. */
function hostedTarget(tool: ProjectedToolCall): string | undefined {
	for (const view of [tool.view, tool.callView]) {
		if (view?.kind !== 'generic') continue
		// " failed" is the engine's ending only on a failed call; a query may end with that word.
		const ending = tool.status === 'failed' ? /(?: · \d+ sources?| failed)$/ : / · \d+ sources?$/
		const target = /^Web (?:search|fetch): (.*)$/.exec(
			firstLine(view.label).replace(ending, ''),
		)?.[1]
		if (target) return target
	}
	return undefined
}

/**
 * The rows of the calls a model or its provider makes by itself. Only a finished one is past: a
 * failed or stopped one keeps the words of the attempt, and its status says how it ended.
 */
function observedActionLabel(
	tool: ProjectedToolCall,
	state: ToolTranscriptState,
): string | undefined {
	const hosted = tool.toolCallId.startsWith('provider-hosted-web-search:')
	const search = hosted && tool.title === 'Web search'
	const fetch = hosted && tool.title === 'Web fetch'
	const earlier = tool.title === 'search_conversation'
	if (!search && !fetch && !earlier) return undefined
	const done = state === 'completed'
	const waiting = state === 'waiting'
	if (earlier)
		return waiting
			? 'Waiting to check earlier messages'
			: done
				? 'Checked earlier messages'
				: 'Checking earlier messages'
	const target = hostedTarget(tool)
	if (search) {
		const words = waiting
			? 'Waiting to search the web'
			: done
				? 'Searched the web'
				: 'Searching the web'
		return target ? `${words} for ${clip(target, 120)}` : words
	}
	const site = siteOf(target) ?? 'a page'
	return waiting ? `Waiting to fetch ${site}` : `${done ? 'Fetched' : 'Fetching'} ${site}`
}

/** The first line of a command, collapsed to one line and cut to what a headline can hold. */
export function shortCommand(command: string, max = 60): string {
	const line = withScratchLabel(firstLine(command)).replace(/\s+/g, ' ')
	return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

function plural(count: number, one: string, many: string): string {
	return `${count.toLocaleString('en')} ${count === 1 ? one : many}`
}

type CommandFacts = Extract<ToolFacts, { kind: 'command' }>

function streamText(window: {
	head: string
	tail?: string
	omittedLines?: number
	totalLines: number
}): StreamText {
	return {
		head: window.head,
		...(window.tail ? { tail: window.tail } : {}),
		omitted: window.omittedLines ?? 0,
		total: window.totalLines,
	}
}

/** What a finished command opens to: its streams, or a plain note when there is nothing to draw. */
function commandBody(
	facts: CommandFacts,
	command: string | undefined,
	shown: string,
): ToolBody | undefined {
	if (facts.binary)
		return {
			kind: 'notice',
			text: `Not text, ${humanBytes(facts.binary.bytes)}. Not shown.`,
		}
	const stdout = facts.stdout && facts.stdout.totalLines > 0 ? streamText(facts.stdout) : undefined
	const stderr = facts.stderr && facts.stderr.totalLines > 0 ? streamText(facts.stderr) : undefined
	if (!stdout && !stderr) return undefined
	const whole = command?.trim()
	const cut = whole !== undefined && whole !== shown
	return {
		kind: 'streams',
		...(cut && whole ? { command: whole } : {}),
		...(stdout ? { stdout } : {}),
		...(stderr ? { stderr } : {}),
	}
}

/** A non-zero exit that is the command's answer ("No matches found"), and not a failure. */
function exitAnswer(facts: CommandFacts): string | undefined {
	return facts.timedOut || facts.signal ? undefined : nonBlank(facts.exitNote)
}

/** How a command that did not succeed ended, in the cell's words. */
function commandStatus(facts: CommandFacts): string | undefined {
	if (facts.background || exitAnswer(facts)) return undefined
	if (facts.timedOut) return 'Timed out'
	if (facts.signal) return 'Stopped before it finished'
	if (facts.exitCode !== undefined && facts.exitCode !== 0)
		return `Didn’t finish (code ${facts.exitCode})`
	return undefined
}

function clippedStream(stream: CommandFacts['stdout']): boolean {
	if (!stream) return false
	const shown = [stream.head, stream.tail].filter(Boolean).join('\n')
	return stream.totalBytes > new TextEncoder().encode(shown).byteLength + 1
}

function commandShell(facts: CommandFacts): ShellCellData {
	const status = commandStatus(facts)
	const stdout = facts.stdout && facts.stdout.totalLines > 0 ? streamText(facts.stdout) : undefined
	const stderr = facts.stderr && facts.stderr.totalLines > 0 ? streamText(facts.stderr) : undefined
	return {
		failed: status !== undefined,
		command: facts.command,
		...(facts.shell === 'powershell' ? { shell: 'powershell' as const } : {}),
		...(facts.exitCode !== undefined && facts.exitCode !== 0 && !facts.exitNote
			? { exitCode: facts.exitCode }
			: {}),
		clipped: clippedStream(facts.stdout) || clippedStream(facts.stderr),
		...(stdout ? { stdout } : {}),
		...(stderr ? { stderr } : {}),
		...(status ? { status } : {}),
		...(exitAnswer(facts) ? { note: exitAnswer(facts) } : {}),
		...(facts.background ? { background: true as const } : {}),
		...(facts.background && facts.jobId ? { jobId: facts.jobId } : {}),
		...(facts.background && facts.timeLimitMs ? { timeLimitMs: facts.timeLimitMs } : {}),
		...(facts.binary ? { notice: `Not text, ${humanBytes(facts.binary.bytes)}. Not shown.` } : {}),
	}
}

const FAILURE_TEXT: Record<ToolFailureReason, string> = {
	not_found: 'file not found',
	permission_denied: 'no permission to open it',
	not_a_file: 'not a file',
	already_exists: 'it already exists',
	blocked: 'not allowed',
	needs_administrator: 'needs administrator rights',
	unknown_tool: 'Namzu couldn’t use that tool',
	timed_out: 'timed out',
	invalid_input: 'The request wasn’t valid for the tool',
	not_read: 'needs to read the file first',
	changed_on_disk: 'changed since Namzu read it',
	text_not_found: 'text not found',
	not_unique: 'text appears more than once',
	invalid_arguments: 'The request wasn’t valid for the tool',
}

function failureLead(kind: ActionKind): string {
	return kind === 'read'
		? 'Couldn’t read'
		: kind === 'edit'
			? 'Couldn’t change'
			: kind === 'search'
				? 'Couldn’t search'
				: 'Couldn’t open'
}

/** The facts the call itself carried, before it ran. */
function callFactsOf(tool: ProjectedToolCall): ToolFacts | undefined {
	const call = tool.callView
	return call?.kind === 'generic' ? call.facts : undefined
}

/** A call's own fields for a call that failed before it ran: it asked for the background, it never got there. */
function notStarted(facts: ToolFacts | undefined): ToolFacts | undefined {
	if (facts?.kind !== 'command' || !facts.background) return facts
	const { background: _background, jobId: _jobId, timeLimitMs: _timeLimitMs, ...rest } = facts
	return rest
}

function pathOfFacts(facts: ToolFacts | undefined): string | undefined {
	return facts && (facts.kind === 'read' || facts.kind === 'write' || facts.kind === 'edit')
		? facts.path
		: undefined
}

/** A folder as a person names it: nothing for the project's own, the name for one given in full. */
function folderName(path: string | undefined): string | undefined {
	if (!path || path === '.' || path === './') return undefined
	const trimmed = path.replace(/[\\/]+$/, '')
	return /^(?:[\\/]|[A-Za-z]:)/.test(trimmed) ? baseName(trimmed) : trimmed
}

export interface FactsRow {
	shell?: ShellCellData
	label: string
	kind: ActionKind
	lead?: string
	file?: ActionFile
	main?: string
	tail?: string
	/** The command beside a plain verb when the model gave no description; drawn as code. */
	meta?: string
	/** See `ToolTranscriptPresentation.verb`. */
	verb?: { start: number; end: number } | null
	tooltip?: string
	body?: ToolBody
	stats?: { added: number; removed: number }
	operation?: 'created' | 'edited' | 'deleted'
	/** Why a refused action did not run; see `ToolTranscriptPresentation.reason`. */
	reason?: string
	reasonDetail?: string
	blockedCommand?: string
	reasonOnRow?: true
	outcomeSaid?: true
	job?: { running: string; finished: string; attempt?: string }
	/** The rules refused it before it ran: shown as declined, never as a failure. */
	refused?: true
}

/** The headline of a command from the command itself and how its call stands. */
function commandRow(
	state: ToolTranscriptState,
	command: string | undefined,
	facts: CommandFacts | undefined,
	/** What the model said the command is for; a finished step is titled with it, as a person would name it. */
	description?: string,
	/** The person pressed Stop while it ran: the headline names it, a note says it may have finished. */
	stopped = false,
): FactsRow {
	// A line that starts by moving into a folder is headed with what it runs, the folder named
	// beside it; the whole line stays in the tooltip and in the opened step.
	const moved = command ? leadingMove(command) : undefined
	const shown = command
		? moved?.folder !== undefined
			? withFolderBeside(shortCommand(moved.rest), moved.folder)
			: shortCommand(command)
		: ''
	const finished = state === 'completed' || state === 'failed'
	// The call that handed a command to the background ended when it started it: only its job says
	// how it went, so the words stay as the model wrote them.
	const background = facts?.background === true
	const succeeded = state === 'completed' && !background && !facts?.exitCode
	// A request waiting for an answer keeps the command, because that is what the person is deciding on.
	const asked = state === 'waiting' || state === 'declined'
	const said = asked ? '' : (description?.replace(/\s+/g, ' ').trim() ?? '')
	// What git did speaks for a command that succeeded; a plain name of our own only where the model
	// gave none.
	const own =
		asked || !command
			? undefined
			: ((succeeded ? gitResultTitle(command) : undefined) ??
				(said || background
					? undefined
					: namedCommandTitle(command, state === 'completed' ? 'done' : 'running')))
	// A step that did not do it keeps the order as written: never the past.
	const tense: CommandTense =
		state === 'running' ? 'running' : state === 'completed' && !background ? 'done' : 'infinitive'
	const titled = said && !own ? commandTitle(said, tense) : undefined
	const named = own ?? (titled ? clip(titled.text, 120) : '')
	const verb = titled
		? titled.verb && titled.verb.start < named.length
			? {
					start: titled.verb.start,
					end: Math.min(titled.verb.end, named.length),
				}
			: null
		: undefined
	// Without a name from the model the headline is a plain verb; the command itself is in the opened
	// step and the tooltip. Only a request waiting for an answer shows it, because that is what is decided on.
	const waitingOn = shown && state === 'waiting'
	const main = named || (waitingOn ? `Waiting to run ${shown}` : commandLabel(state))
	// With no description the command (its folded form) sits beside the plain verb, as code.
	const meta = !named && !waitingOn && shown ? shown : undefined
	// A command that found nothing succeeded, and its line says what it found.
	const answer = state === 'completed' && facts ? exitAnswer(facts) : undefined
	// "Found TODOs · no matches found" would contradict itself: it looked.
	const headed = answer
		? main.replace(/^found /i, (word) => (word.startsWith('F') ? 'Looked for ' : 'looked for '))
		: main
	const tail = answer ? ` · ${answer.charAt(0).toLowerCase()}${answer.slice(1)}` : ''
	const body =
		facts && state !== 'running' && state !== 'waiting'
			? commandBody(facts, command, shown)
			: undefined
	const shell =
		facts && finished ? { ...commandShell(facts), command: facts.command ?? command } : undefined
	const job = background
		? {
				running: said ? clip(commandTitle(said, 'running').text, 120) : 'Running a command',
				finished: said ? clip(commandTitle(said, 'done').text, 120) : 'Ran a command',
				// A job that failed or was stopped is worded as the attempt, like any command.
				...(said ? {} : { attempt: commandLabel('failed') }),
				...(shown ? { command: shown } : {}),
			}
		: undefined
	// A stopped command with nothing else to open still opens to what it was.
	const whole = stopped && !body && !shell ? nonBlank(command)?.trim() : undefined
	return {
		label: `${headed}${tail}`,
		main: headed,
		kind: 'command',
		...(meta ? { meta } : {}),
		...(verb !== undefined
			? { verb: headed === main ? verb : { start: 0, end: 'Looked'.length } }
			: {}),
		...(tail ? { tail } : {}),
		...(command?.trim() ? { tooltip: clip(command.trim(), 1000) } : {}),
		...(body ? { body } : {}),
		...(shell ? { shell } : {}),
		...(job ? { job } : {}),
		// The warning is not something to open a row for: it stays under it.
		...(stopped ? { reason: STOPPED_WHILE_RUNNING, reasonOnRow: true as const } : {}),
		...(whole ? { blockedCommand: whole } : {}),
	}
}

/** Said under a command the person stopped while it ran; it is not counted as a failure. */
export const STOPPED_WHILE_RUNNING = 'Stopped while running. It may have finished.'

/** The hits a search carried, and how many it found where that is more. */
function matchesBody(
	facts: Extract<ToolFacts, { kind: 'search' | 'list' }>,
	entries: NonNullable<Extract<ToolFacts, { kind: 'search' }>['sample']>,
): ToolBody {
	const total = facts.kind === 'search' ? facts.matches : facts.count
	return {
		kind: 'matches',
		entries,
		...(total !== undefined && total > entries.length ? { total } : {}),
	}
}

function searchRow(
	state: ToolTranscriptState,
	facts: Extract<ToolFacts, { kind: 'search' | 'list' }>,
): FactsRow {
	const grep = facts.kind === 'search'
	const lead = searchLead(grep ? 'grep' : 'glob', state, true)
	const folder = folderName(facts.path)
	const subject = clip(facts.pattern, 60)
	const main = `${lead} ${subject}${!grep && folder ? ` in ${folder}` : ''}`
	let found = ''
	if (state === 'completed') {
		if (facts.kind === 'search' && facts.matches !== undefined) {
			found =
				facts.matches === 0
					? 'no matches'
					: `${plural(facts.matches, 'match', 'matches')}${
							facts.filesMatched !== undefined
								? ` in ${plural(facts.filesMatched, 'file', 'files')}`
								: ''
						}`
		} else if (facts.kind === 'list' && facts.count !== undefined) {
			found = facts.count === 0 ? 'no files' : plural(facts.count, 'file', 'files')
		}
		if (found && facts.truncated) found = `${found}, more not shown`
	}
	const tail = found ? ` · ${found}` : ''
	return {
		label: `${main}${tail}`,
		main,
		kind: 'search',
		...(tail ? { tail } : {}),
		...(state === 'completed' && facts.sample?.length
			? { body: matchesBody(facts, facts.sample) }
			: {}),
		tooltip: clip(
			`${grep ? 'Searched for' : 'Listed'} ${facts.pattern} in ${folder ?? 'this folder'}`,
			200,
		),
	}
}

/** How the engine begins the line a person reads for a call auto mode kept from running. */
const AUTO_BLOCKED = 'Blocked by auto mode: '
const AUTO_UNCHECKED = 'Auto mode could not check this action: '

function autoModeRefusal(
	note: string | undefined,
	what: string,
): { main: string; reason: string } | undefined {
	for (const [start, lead] of [
		[AUTO_BLOCKED, 'Auto mode blocked'],
		[AUTO_UNCHECKED, 'Auto mode couldn’t check'],
	] as const) {
		if (!note?.startsWith(start)) continue
		const why = note.slice(start.length)
		return { main: `${lead} ${what}`, reason: `${why.charAt(0).toUpperCase()}${why.slice(1)}` }
	}
}

function failureRow(
	tool: ProjectedToolCall,
	facts: Extract<ToolFacts, { kind: 'failure' }>,
	call: ToolFacts | undefined,
): FactsRow {
	const name = tool.title.toLowerCase()
	const command = COMMAND_TOOLS.has(name) || call?.kind === 'command'
	if (facts.reason === 'unknown_tool') {
		const main = 'Namzu couldn’t use that tool'
		// The tool is named beside it, in words, with what it was asked about.
		const meta = [tool.title.replace(/[_-]+/g, ' ').trim(), mainArgument(tool.input)?.text]
			.filter(Boolean)
			.join(' · ')
		return {
			label: main,
			main,
			kind: 'other',
			verb: null,
			outcomeSaid: true,
			...(meta ? { meta } : {}),
		}
	}
	if (facts.reason === 'blocked' || facts.reason === 'needs_administrator') {
		const what = command ? 'this command' : 'this action'
		const main =
			facts.reason === 'needs_administrator'
				? `Blocked: ${what} needs administrator rights`
				: `Blocked: ${what} isn’t allowed`
		const typed = call?.kind === 'command' ? nonBlank(call.command) : undefined
		const detail = nonBlank(facts.note)?.trim()
		// Auto mode's refusal is named as its own, with why on the row. A rule or a hook is named
		// with its own words when the row is opened; a record that says neither gets a fixed plain
		// sentence, and the wording stays as detail.
		const auto = autoModeRefusal(detail, what)
		const by =
			facts.refusedBy === 'permissions'
				? 'permissions'
				: facts.refusedBy === 'hook'
					? 'a hook'
					: undefined
		const said = by && !auto ? `Blocked by ${by}${detail ? `: ${detail}` : ''}` : undefined
		const reason =
			auto?.reason ??
			said ??
			(facts.reason === 'needs_administrator'
				? 'It needs administrator rights, so it was stopped before it ran.'
				: 'It was stopped before it ran, so nothing changed.')
		// The line names what was refused: the command, the server's tool, or the file.
		const server = connectorCall(tool.title)
		const argument = server ? mainArgument(connectorInput(tool.title, tool.input)) : undefined
		// An edit's path comes with its diff and a write's as the call's label.
		const fileTool = FILE_TOOLS.has(name) || name === 'read'
		const asked =
			tool.callView?.kind === 'diff'
				? tool.callView.path
				: tool.view.kind === 'diff'
					? tool.view.path
					: fileTool
						? caption(tool.callView)
						: undefined
		const subject = facts.subject === tool.title ? undefined : facts.subject
		const path = command ? undefined : (pathOfFacts(call) ?? asked ?? subject)
		const words = namedByWords(tool.title) ? caption(tool.callView) : undefined
		const meta = typed
			? shortCommand(typed)
			: server
				? `${server.server}: ${server.tool}${argument ? ` · ${argument.text}` : ''}`
				: path && (/[\\/.]/.test(path) || (fileTool && !/\s/.test(path)))
					? baseName(path)
					: words && words !== tool.title
						? clip(words, 80)
						: undefined
		return {
			label: auto?.main ?? main,
			main: auto?.main ?? main,
			kind: command ? 'command' : 'other',
			refused: true,
			outcomeSaid: true,
			...(meta ? { meta } : {}),
			...(typed ? { blockedCommand: typed.trim() } : {}),
			reason,
			...(auto ? { reasonOnRow: true as const } : {}),
			...(detail && !said ? { reasonDetail: detail } : {}),
		}
	}
	// A saved call keeps no call facts: the tool's own name still says what kind of step it was.
	const kind: ActionKind =
		call?.kind === 'read' || (!call && name === 'read')
			? 'read'
			: call?.kind === 'search' || call?.kind === 'list' || (!call && /^(?:grep|glob)$/.test(name))
				? 'search'
				: FILE_TOOLS.has(name) || call?.kind === 'edit' || call?.kind === 'write'
					? 'edit'
					: command
						? 'command'
						: 'other'
	const path = facts.subject ?? pathOfFacts(call)
	// An unreadable request says what was wrong when the kernel recorded it, in plain words that
	// blame neither side; otherwise the fixed sentence for the kind of failure stands.
	const requestNote =
		facts.reason === 'invalid_arguments' || facts.reason === 'invalid_input'
			? nonBlank(facts.note)?.trim().replace(/\.+$/, '')
			: undefined
	const tail = `: ${requestNote ?? FAILURE_TEXT[facts.reason]}`
	if (path) {
		const lead = failureLead(kind)
		const file = { name: baseName(path), path }
		return { label: `${lead} ${file.name}${tail}`, kind, lead, file, tail }
	}
	const main = `${failureLead(kind)} it`
	return { label: `${main}${tail}`, main, kind, tail }
}

/**
 * The row for a call whose tool reported typed facts (or whose call said what it was about). Every
 * word comes from a field: the exit code, the path, the count. `undefined` leaves the row to the
 * generic rules, which is what a diff does for the edit and write receipts.
 */
function factsRow(
	tool: ProjectedToolCall,
	state: ToolTranscriptState,
	facts: ToolFacts,
	call: ToolFacts | undefined,
): FactsRow | undefined {
	switch (facts.kind) {
		case 'command': {
			const view = tool.view
			const command =
				nonBlank(facts.command) ||
				(call?.kind === 'command' ? nonBlank(call.command) : undefined) ||
				(view.kind === 'terminal' ? nonBlank(view.command) : undefined)
			const row = commandRow(
				state,
				command,
				facts,
				nonBlank(facts.description) ||
					(call?.kind === 'command' ? nonBlank(call.description) : undefined),
				tool.stoppedWhileRunning === true && tool.status === 'failed',
			)
			const ended = row.shell?.jobId
				? endedJob(row.shell.jobId, tool.jobEnd, tool.title)
				: undefined
			return ended && row.shell ? { ...row, shell: { ...row.shell, ended } } : row
		}
		case 'read': {
			const lead = readLead(state)
			const file = { name: baseName(facts.path), path: facts.path }
			const tail =
				state === 'completed' && facts.binary
					? ` · Binary file${facts.bytes !== undefined ? `, ${humanBytes(facts.bytes)}` : ''}`
					: ''
			return {
				label: `${lead} ${file.name}${tail}`,
				kind: 'read',
				lead,
				file,
				...(tail ? { tail } : {}),
			}
		}
		case 'search':
		case 'list':
			return searchRow(state, facts)
		case 'edit': {
			const path = facts.path ?? pathOfFacts(call)
			if (!path) return undefined
			const cell = state === 'completed' ? facts.cell : undefined
			const lead = cell ? CELL_LEADS[cell.change] : diffLead('edited', state)
			const file = { name: baseName(path), path }
			return {
				label: `${lead} ${file.name}`,
				kind: 'edit',
				lead,
				file,
				operation: 'edited',
				...(facts.added !== undefined || facts.removed !== undefined
					? { stats: { added: facts.added ?? 0, removed: facts.removed ?? 0 } }
					: {}),
			}
		}
		case 'write': {
			const lead = writeLead(facts.operation, state)
			const file = { name: baseName(facts.path), path: facts.path }
			return {
				label: `${lead} ${file.name}`,
				kind: 'edit',
				lead,
				file,
				operation: facts.operation === 'created' ? 'created' : 'edited',
				...(facts.added !== undefined || facts.removed !== undefined
					? { stats: { added: facts.added ?? 0, removed: facts.removed ?? 0 } }
					: {}),
			}
		}
		case 'failure':
			return failureRow(tool, facts, call)
	}
}

/** A notebook change says what happened to a cell, not that the file was edited. */
const CELL_LEADS = {
	replaced: 'Edited a cell in',
	inserted: 'Added a cell to',
	deleted: 'Deleted a cell from',
} as const

function writeLead(
	operation: Extract<ToolFacts, { kind: 'write' }>['operation'],
	state: ToolTranscriptState,
): string {
	if (state !== 'completed') return diffLead('edited', state)
	return operation === 'created'
		? 'Created'
		: operation === 'updated'
			? 'Updated'
			: operation === 'unchanged'
				? 'No changes to'
				: 'Wrote'
}

/** The tool that makes a picture. Its result is a file shared with the person, never a command. */
const IMAGE_TOOL = 'generate_image'

function imageLabel(state: ToolTranscriptState): string {
	const labels: Record<ToolTranscriptState, string> = {
		waiting: 'Waiting to generate an image',
		running: 'Generating an image',
		completed: 'Generated an image',
		failed: 'Couldn’t generate an image',
		cancelled: 'Generating an image',
		interrupted: 'Generating an image',
		skipped: 'Skipped the image',
		declined: 'Declined the image',
	}
	return labels[state]
}

const PAL_MESSAGE_TOOL = 'send_pal_message'
const SKILL_TOOL = 'skill'
const WORKFLOW_TOOL = 'workflow'

/** A call to the `workflow` tool: its own row in the reply, with the run's card under it once it started. */
export function isWorkflowTool(tool: Pick<ProjectedToolCall, 'title'> | undefined): boolean {
	return tool?.title === WORKFLOW_TOOL
}

/**
 * The run a `workflow` call started, from the engine's label for its result; the name from the
 * call's own words (what the model said it is for) before it did. Undefined for another tool.
 */
export function workflowOfTool(
	tool: ProjectedToolCall,
): { runId?: string; name?: string; described?: string } | undefined {
	if (!isWorkflowTool(tool)) return undefined
	// Live, the result is the receipt's own text; the receipt's first line names the run.
	const result =
		tool.view.kind === 'generic'
			? tool.view.label
			: tool.view.kind === 'terminal'
				? firstLine(tool.view.output)
				: undefined
	const launched = workflowLaunchOf(result)
	// A saved conversation keeps the call's words as the result's label.
	const call =
		tool.callView?.kind === 'generic'
			? firstLine(tool.callView.label)
			: tool.view.kind === 'generic'
				? firstLine(tool.view.label)
				: ''
	const described = /^Workflow\((.*)\)$/.exec(call)?.[1]?.trim()
	return {
		...(launched ? { runId: launched.runId, name: launched.name } : {}),
		...(described ? { described } : {}),
	}
}

/**
 * The skill a load call names, or undefined for the call that lists skills. A skill that came
 * with a plugin is named `plugin__skill`; the row says the part a person knows.
 */
export function skillNameOf(tool: ProjectedToolCall): string | undefined {
	if (tool.title !== SKILL_TOOL) return undefined
	const named = tool.callView ?? tool.view
	const label = named.kind === 'generic' ? firstLine(named.label) : ''
	const name = /^Read skill (.+?)(?: \(continued\))?$/.exec(label)?.[1]?.trim()
	return name ? (name.split('__').pop() ?? name) : undefined
}

function skillLabel(name: string, state: ToolTranscriptState): string {
	const labels: Record<ToolTranscriptState, string> = {
		waiting: `Waiting to use the ${name} skill`,
		running: `Using the ${name} skill`,
		completed: `Used the ${name} skill`,
		failed: `Couldn’t use the ${name} skill`,
		cancelled: `Using the ${name} skill`,
		interrupted: `Using the ${name} skill`,
		skipped: `Skipped the ${name} skill`,
		declined: `Declined the ${name} skill`,
	}
	return labels[state]
}

/**
 * Who a message to a Pal was for. The tool authors "Message to <name>" for the call and
 * "Sent to <name>'s inbox" for the receipt, and a saved conversation keeps one of them as
 * its label; no field names the Pal, and a Pal's own `send_pal_message` row carries neither.
 */
export function palMessageName(tool: ProjectedToolCall): string | undefined {
	if (tool.title !== PAL_MESSAGE_TOOL) return undefined
	const named = tool.callView ?? tool.view
	const label = named.kind === 'generic' ? firstLine(named.label) : ''
	const call = /^Message to (.+)$/.exec(label)?.[1]?.trim()
	if (call && call !== 'a Pal') return call
	const receipt = /^Sent to (.+)['’]s inbox$/.exec(label)?.[1]?.trim()
	return receipt || undefined
}

function palMessageLabel(name: string, state: ToolTranscriptState): string {
	const labels: Record<ToolTranscriptState, string> = {
		waiting: `Waiting to message ${name}`,
		running: `Messaging ${name}`,
		completed: `Messaged ${name}`,
		failed: `Couldn’t message ${name}`,
		cancelled: `Messaging ${name}`,
		interrupted: `Messaging ${name}`,
		skipped: `Skipped message to ${name}`,
		declined: `Declined message to ${name}`,
	}
	return labels[state]
}

/** What the row of a question the agent put to the person says, in plain words. */
function questionRowLabel(state: ToolTranscriptState): string {
	const labels: Record<ToolTranscriptState, string> = {
		// The same words as while it is asked; the status beside them says it waits.
		waiting: 'Asking you a question',
		running: 'Asking you a question',
		completed: 'Asked you a question',
		failed: 'Couldn’t ask you a question',
		cancelled: 'Stopped before you answered',
		interrupted: 'Stopped before you answered',
		skipped: 'Skipped the question',
		declined: 'Skipped the question',
	}
	return labels[state]
}

const FILE_TOOLS = new Set(['edit', 'write', 'multiedit'])
type PlainTool = readonly [noun: string, doing: string, done: string]

/** Tools the person never named, in the words a step title uses; an id is never shown. */
const PLAIN_TOOLS: Readonly<Record<string, PlainTool>> = {
	powershell: ['a command', 'Running a command', 'Ran a command'],
	bash: ['a command', 'Running a command', 'Ran a command'],
	shell: ['a command', 'Running a command', 'Ran a command'],
	run_command: ['a command', 'Running a command', 'Ran a command'],
	exec: ['a command', 'Running a command', 'Ran a command'],
	write_stdin: ['sending terminal input', 'Sending terminal input', 'Sent terminal input'],
	run_code: ['running code', 'Running code', 'Ran code'],
	read: ['reading a file', 'Reading a file', 'Read a file'],
	glob: ['listing files', 'Listing files', 'Listed files'],
	grep: ['a search', 'Searching files', 'Searched files'],
	write: ['writing a file', 'Writing a file', 'Wrote a file'],
	edit: ['editing a file', 'Editing a file', 'Edited a file'],
	skill: ['using a skill', 'Using a skill', 'Used a skill'],
	stop_task: [
		'stopping a background task',
		'Stopping a background task',
		'Stopped a background task',
	],
	present_file: ['showing a file', 'Showing a file', 'Showed a file'],
	list_conversations: ['listing conversations', 'Listing conversations', 'Listed conversations'],
	rename_conversation: ['renaming a conversation', 'Renaming conversation', 'Renamed conversation'],
	pin_conversation: ['pinning a conversation', 'Pinning conversation', 'Pinned conversation'],
	archive_conversation: [
		'archiving a conversation',
		'Archiving conversation',
		'Archived conversation',
	],
	unarchive_conversation: [
		'unarchiving a conversation',
		'Unarchiving conversation',
		'Unarchived conversation',
	],
	open_beside: ['opening a pane', 'Opening pane', 'Opened pane'],
	suggest_task: ['suggesting a task', 'Suggesting a task', 'Suggested a task'],
	dismiss_task: ['withdrawing a suggestion', 'Withdrawing a suggestion', 'Withdrew a suggestion'],
	wait_for_job: [
		'waiting for a background task',
		'Waiting for a background task',
		'Waited for a background task',
	],
	job: ['checking a background task', 'Checking a background task', 'Checked a background task'],
	web_fetch: ['fetching a page', 'Fetching a page', 'Fetched a page'],
	open_url: ['opening a page', 'Opening a page in your browser', 'Opened a page in your browser'],
	web_search: ['a web search', 'Searching the web', 'Searched the web'],
	search_conversation: [
		'searching earlier messages',
		'Searching earlier messages',
		'Searched earlier messages',
	],
	read_conversation: [
		'reading earlier messages',
		'Reading earlier messages',
		'Read earlier messages',
	],
	read_past_conversation: [
		'reading an earlier conversation',
		'Reading an earlier conversation',
		'Read an earlier conversation',
	],
	browser: ['using the browser', 'Using the browser', 'Used the browser'],
	computer_use: ['using the screen', 'Using the screen', 'Used the screen'],
	browser_act: ['using the browser', 'Using the browser', 'Used the browser'],
}

/** Named by what they did, not by the label of the call: a card or the app itself shows what. */
const PLAIN_ROW_TOOLS = new Set([
	'suggest_task',
	'dismiss_task',
	'list_conversations',
	'rename_conversation',
	'pin_conversation',
	'archive_conversation',
	'unarchive_conversation',
	'open_beside',
])

const UNDONE = {
	failed: 'Couldn’t finish',
	cancelled: 'Cancelled',
	interrupted: 'Interrupted',
	skipped: 'Skipped',
	declined: 'Declined',
} as const

/** The row of such a call. A pane says which it opened, and pinning whether it unpinned. */
function plainRowLabel(tool: ProjectedToolCall, title: string, state: ToolTranscriptState): string {
	// A row read back from history has its label on the saved view.
	const said = caption(tool.callView) ?? caption(tool.view) ?? ''
	const live = state === 'running' || state === 'waiting'
	// A call that did not go through must not read as done.
	if (!live && state !== 'completed') return `${UNDONE[state]} ${plainToolNoun(title)}`
	if (title === 'open_beside') {
		const what = /^Open (file|changes|terminal)$/.exec(said)?.[1]
		if (what) return `${live ? 'Opening' : 'Opened'} ${what}`
	}
	if (title === 'pin_conversation' && said.startsWith('Unpin '))
		return live ? 'Unpinning conversation' : 'Unpinned conversation'
	return plainToolLabel(title, state)
}

/** A title with a space or a capital is already words a person reads; only an id is replaced. */
function isToolId(title: string): boolean {
	return !/[\s\p{Lu}]/u.test(title)
}

function plainToolNoun(title: string): string {
	if (!isToolId(title)) return title.trim().toLowerCase() || 'that action'
	return PLAIN_TOOLS[title.trim().toLowerCase()]?.[0] ?? 'that action'
}

/** The headline of a call nothing else could name: a plain verb for its state, never the tool's id. */
function plainToolLabel(title: string | undefined, state: ToolTranscriptState): string {
	if (title === undefined) return 'Tool action'
	// Past only for a call that did what it says.
	const live = state !== 'completed'
	if (!isToolId(title)) return title
	const known = PLAIN_TOOLS[title.trim().toLowerCase()]
	if (known) return live ? known[1] : known[2]
	return live ? 'Using a tool' : 'Used a tool'
}

export const COMMAND_TOOLS = new Set(['bash', 'powershell', 'shell', 'run_command', 'exec'])

/**
 * The tools that work with web pages, by what each does. Their results are plain text, which must not
 * make a step read as a command.
 */
const WEB_TOOLS: ReadonlyMap<string, 'browser' | 'page' | 'fetch'> = new Map([
	['browser', 'browser'],
	['browser_act', 'browser'],
	['open_url', 'page'],
	['web_fetch', 'fetch'],
])

/** Looks through the notes kept for this project. Its result is that text, and it is no command. */
const MEMORY_SEARCH_TOOL = 'search_memory'

/** Tools whose caption opens with what they do, and whose result is plain text, not a command's. */
const ACTION_TOOLS: ReadonlySet<string> = new Set(['computer_use', 'present_file'])

/** Reads the screen of the person's shell. Its result is that text, and it is no command. */
const TERMINAL_READ_TOOL = 'read_terminal'

function terminalReadLabel(state: ToolTranscriptState): string {
	const labels: Record<ToolTranscriptState, string> = {
		waiting: 'Reading terminal',
		running: 'Reading terminal',
		completed: 'Read terminal',
		failed: 'Couldn’t read terminal',
		cancelled: 'Stopped reading terminal',
		interrupted: 'Stopped reading terminal',
		skipped: 'Skipped reading terminal',
		declined: 'Declined reading terminal',
	}
	return labels[state]
}

/** The site of a web address as a person names it; nothing for anything else. */
function siteOf(address: string | undefined): string | undefined {
	if (!address || !/^https?:\/\//i.test(address)) return undefined
	try {
		return new URL(address).hostname.replace(/^www\./, '') || undefined
	} catch {
		return undefined
	}
}

/** The row of a page opened in the person's browser, or fetched: what happened to which site. */
function pageRowLabel(
	kind: 'page' | 'fetch',
	state: Exclude<ToolTranscriptState, 'declined'>,
	address: string | undefined,
): string {
	const site = siteOf(address) ?? 'a page'
	const opens = kind === 'page'
	const where = opens ? ' in your browser' : ''
	const doing = `${opens ? 'Opening' : 'Fetching'} ${site}`
	const stopped = `Stopped ${doing.charAt(0).toLowerCase()}${doing.slice(1)}`
	const labels: Record<typeof state, string> = {
		waiting: `Waiting to ${opens ? 'open' : 'fetch'} ${site}`,
		running: `${doing}${where}`,
		completed: `${opens ? 'Opened' : 'Fetched'} ${site}${where}`,
		failed: `Couldn’t ${opens ? 'open' : 'fetch'} ${site}`,
		cancelled: stopped,
		interrupted: stopped,
		skipped: `Skipped ${doing.charAt(0).toLowerCase()}${doing.slice(1)}`,
	}
	return labels[state]
}

/** A refused call of these has no file or command to be named by, only the words it was asked with. */
function namedByWords(tool: string): boolean {
	return (
		WEB_TOOLS.has(tool) ||
		tool === 'computer_use' ||
		tool === 'web_search' ||
		tool === 'grep' ||
		tool === 'glob' ||
		tool === MEMORY_SEARCH_TOOL
	)
}

/**
 * A call the person said No to. The recorded view names its target (a path, a
 * command) and may carry their note; the row says what was declined and the note
 * is drawn under the work block as the person's own words.
 */
function declinedPresentation(tool: ProjectedToolCall): ToolTranscriptPresentation {
	const view = tool.view as Extract<ToolCallView, { kind: 'generic' }>
	const target = nonBlank(firstLine(view.label))
	const name = tool.title.toLowerCase()
	const note = nonBlank(view.declined?.note)
	const palName = palMessageName(tool)
	const server = connectorCall(tool.title)
	const input = connectorInput(tool.title, tool.input)
	const argument = server ? mainArgument(input) : undefined
	let meta: string | undefined
	let blockedCommand: string | undefined
	let label = server
		? `Declined ${server.server}: ${server.tool}${argument ? ` · ${argument.text}` : ''}`
		: palName
			? palMessageLabel(palName, 'declined')
			: `Declined ${plainToolNoun(tool.title)}`
	let kind: ActionKind = 'other'
	let lead: string | undefined
	let file: ActionFile | undefined
	let tooltip: string | undefined
	const sought = exploration(tool)
	const skill = skillNameOf(tool)
	if (skill) {
		kind = 'skill'
		label = skillLabel(skill, 'declined')
	} else if (sought && sought.kind !== 'read') {
		// The verb and what was looked for, as every other state of a search names them.
		kind = 'search'
		label = `${searchLead(sought.kind, 'declined', true)} ${clip(sought.pattern, 80)}`
		tooltip = clip(target ?? sought.pattern, 200)
	} else if (FILE_TOOLS.has(name) && target) {
		kind = 'edit'
		lead = name === 'write' ? 'Declined write to' : 'Declined edit to'
		file = { name: baseName(target), path: target }
		label = `${lead} ${file.name}`
	} else if (name === 'read' && target) {
		kind = 'read'
		lead = 'Declined read of'
		file = { name: baseName(target), path: target }
		label = `${lead} ${file.name}`
	} else if (COMMAND_TOOLS.has(name)) {
		kind = 'command'
		label = commandLabel('declined')
		const call = callFactsOf(tool)
		// The label can be cut short: only the call's own command is whole enough to copy.
		const whole = call?.kind === 'command' ? nonBlank(call.command) : undefined
		if (target) tooltip = clip(target, 200)
		const named = whole ?? target
		// The line names the command; the whole of it opens below.
		if (named) meta = shortCommand(named)
		if (whole) blockedCommand = whole.trim()
	} else if (namedByWords(tool.title) && target && target !== tool.title) {
		// Which click, which page or which search was refused.
		meta = clip(target, 80)
	}
	return {
		label,
		kind,
		// Opening the row says who refused it, and why in the person's words when they gave any.
		reason: note ? `Declined: ${note}` : 'Declined',
		...(meta ? { main: label, meta } : {}),
		...(blockedCommand ? { blockedCommand } : {}),
		...(lead ? { lead } : {}),
		...(file ? { file } : {}),
		...(tooltip ? { tooltip } : {}),
		state: 'declined',
		statusLabel: statusLabels.declined,
		...(note ? { note } : {}),
		...(input ? { connector: { input } } : {}),
	}
}

/** The row for a subagent the conversation started: running, done, or failed, with the task's short name. */
export function delegateRowLabel(
	name: string,
	state: ToolTranscriptState,
	childStatus?: string,
): string {
	const { verb, title } = delegateRowParts(name, state, childStatus)
	return title ? `${verb} ${title}` : verb
}

/** The same row in two parts: the words that say what happened (muted) and the task's short name (normal text). */
export function delegateRowParts(
	name: string,
	state: ToolTranscriptState,
	childStatus?: string,
): { verb: string; title?: string } {
	if (childStatus === 'canceled' || state === 'cancelled' || state === 'interrupted')
		return { verb: 'Stopped subagent', title: name }
	if (state === 'skipped') return { verb: 'Skipped subagent', title: name }
	// The call that started a background agent is done at once; the agent itself is still going.
	if (
		state === 'running' ||
		state === 'waiting' ||
		(state === 'completed' && (childStatus === 'running' || childStatus === 'pending'))
	)
		return { verb: 'Running subagent', title: name }
	if (state === 'failed' || childStatus === 'failed' || childStatus === 'rejected')
		return { verb: 'Failed to run subagent', title: name }
	return { verb: 'Ran subagent', title: name }
}

/**
 * A call that started a subagent, as the transcript reads it: typed facts, a recorded child, or an
 * agent call still going. Such a call is its own row in the reply, not a step inside the work fold.
 */
export function isDelegateTool(
	tool: Pick<ProjectedToolCall, 'facts' | 'childSessionId' | 'title' | 'status'> | undefined,
): boolean {
	if (!tool) return false
	return (
		tool.facts?.kind === 'delegate' ||
		Boolean(tool.childSessionId) ||
		((tool.title === 'Agent' || tool.title === 'create_task') && tool.status === 'pending')
	)
}

/** The row for the conversation writing to one of its subagents. */
export function messagedAgentLabel(state: ToolTranscriptState): string {
	if (state === 'failed') return 'Failed to message agent'
	return state === 'completed' ? 'Messaged agent' : 'Messaging agent'
}

/** Present only admitted tool metadata; never infer outcomes from result text. */
export function toolTranscriptPresentation(
	thread: ThreadState,
	id: string,
): ToolTranscriptPresentation | undefined {
	const tool = thread.tools[id]
	if (!tool) return undefined
	const state = toolState(thread, id, tool)
	if (state === 'declined') return declinedPresentation(tool)
	// A question or a plan reads as what the person decided, whatever the call's status was.
	const decided = decisionReading(thread, id, tool, state)
	if (decided)
		return {
			label: decided.label,
			kind: 'other',
			decision: decided.decision,
			state: decided.state ?? state,
			statusLabel: statusLabels[decided.state ?? state],
		}
	const view = tool.view
	const callCaption = caption(tool.callView)
	const title = nonBlank(tool.title)
	let label = callCaption || caption(view) || plainToolLabel(title, state)
	if (title === 'search_tools' && state !== 'running' && state !== 'waiting')
		label =
			state === 'completed'
				? (view.kind === 'generic' && view.presentation !== 'activity'
						? caption(view)
						: undefined) || 'Loaded tools'
				: 'Tool lookup'
	// The row's words are the call's, which would stay "Reading" once the read is over.
	if (title === 'read_past_conversation')
		label = state === 'failed' ? 'Could not read that conversation' : plainToolLabel(title, state)
	let detailView: ToolCallView | undefined = view
	let kind: ActionKind = 'other'
	let lead: string | undefined
	let file: ActionFile | undefined
	let operation: Operation | undefined
	let tooltip: string | undefined
	let subagent: { verb: string; title?: string } | undefined
	let main: string | undefined
	let tail: string | undefined
	let meta: string | undefined
	let verb: { start: number; end: number } | null | undefined
	let body: ToolBody | undefined
	let shell: ShellCellData | undefined
	let stats: { added: number; removed: number } | undefined
	let reason: string | undefined
	let reasonDetail: string | undefined
	let blockedCommand: string | undefined
	let reasonOnRow = false
	let outcomeSaid = false
	let job: FactsRow['job']
	let connector: ConnectorDetail | undefined
	const server = connectorCall(tool.title)
	let refused = false
	const observed = observedActionLabel(tool, state)
	const explored = exploration(tool)
	const palName = palMessageName(tool)
	const skill = skillNameOf(tool)
	const workflow = workflowOfTool(tool)
	const asked = tool.title === QUESTION_TOOL || tool.title === ASIDE_QUESTION_TOOL
	// What the tool reported as fields; before it finished, what the call was about. A call that
	// failed without reporting anything never started, so it did not go to the background either.
	const call = callFactsOf(tool)
	const facts = tool.facts ?? (state === 'failed' ? notStarted(call) : call)
	// A connected server's failed call keeps its own name and card, which shows what the server
	// said. A refusal keeps the words for it.
	const refusal =
		facts?.kind === 'failure' &&
		(facts.reason === 'blocked' || facts.reason === 'needs_administrator')
	// A call auto mode kept from running says so whatever kind of step it was to be.
	const autoStopped = facts?.kind === 'failure' && autoModeRefusal(facts.note, '') !== undefined
	const unknownTool = facts?.kind === 'failure' && facts.reason === 'unknown_tool'
	const typed =
		(autoStopped ||
			unknownTool ||
			(!palName && !skill && !asked && !observed && view.kind !== 'diff')) &&
		facts &&
		!(server && facts.kind === 'failure' && !refusal && !unknownTool)
			? factsRow(tool, state, facts, call)
			: undefined
	const takeTyped = (row: NonNullable<typeof typed>): void => {
		// The words come from typed fields; the model's receipt is not drawn.
		label = row.label
		kind = row.kind
		lead = row.lead
		file = row.file
		main = row.main
		tail = row.tail
		meta = row.meta
		verb = row.verb
		tooltip = row.tooltip
		body = row.body
		shell = row.shell
		stats = row.stats
		operation = row.operation
		reason = row.reason
		reasonDetail = row.reasonDetail
		blockedCommand = row.blockedCommand
		reasonOnRow = row.reasonOnRow === true
		outcomeSaid = row.outcomeSaid === true
		job = row.job
		refused = row.refused === true
		detailView = undefined
		// What it was asked stays readable under a refusal.
		if (server && refused) connector = connectorDetail(tool, 'declined')
		// A tool that does not exist opens to what it was asked and that there is no such tool.
		if (unknownTool) {
			const input =
				typeof tool.input === 'object' && tool.input && Object.keys(tool.input).length > 0
					? tool.input
					: undefined
			connector = {
				...(input ? { input } : {}),
				output: `Unknown tool “${tool.title}”.`,
			}
		}
	}
	const threadStep = threadStepOf(tool.title)
	if ((autoStopped || unknownTool) && typed) {
		takeTyped(typed)
	} else if (threadStep) {
		// A project chat's thread tools are never "Ran a command": each says what it did to a thread.
		kind = 'thread'
		label = threadRowLabel(threadStep, state)
		detailView = undefined
	} else if (MEMORY_WRITES.has(tool.title)) {
		// A note kept for later is its own row, never "Ran a command": it says what was kept, and opens the notes.
		kind = 'memory'
		label = memoryRowLabel(tool.title, state, memoryNoteTitle(tool))
		detailView = undefined
	} else if (workflow) {
		// The row says what happened to the workflow in two parts; its card, not a receipt, is the detail.
		kind = 'workflow'
		subagent = workflowRowParts(state, workflow.name ?? workflow.described)
		label = subagent.title ? `${subagent.verb} ${subagent.title}` : subagent.verb
		detailView = undefined
	} else if (
		tool.facts?.kind === 'delegate' ||
		tool.childSessionId ||
		((tool.title === 'Agent' || tool.title === 'create_task') && state === 'running')
	) {
		kind = 'delegate'
		const delegated = tool.facts?.kind === 'delegate' ? tool.facts : undefined
		const name = delegated?.description || callCaption || 'agent'
		const status = tool.childStatus ?? delegated?.childStatus
		label = delegateRowLabel(name, state, status)
		subagent = delegateRowParts(name, state, status)
		detailView = undefined
	} else if (tool.title === 'send_message') {
		kind = 'delegation'
		label = messagedAgentLabel(state)
		detailView = undefined
	} else if (palName) {
		// The row names the Pal and says the message reached its inbox, never that it was read.
		label = palMessageLabel(palName, state)
		if (state === 'completed') tooltip = 'Sent to inbox'
		detailView = undefined
	} else if (tool.title === 'Agent') {
		kind = 'delegation'
		// The journal keeps the call's label as a generic view for a completed delegation.
		const savedTask =
			state === 'completed' && view.kind === 'generic' && !tool.detailUnavailable
				? caption(view)
				: undefined
		const task = callCaption || savedTask || 'a task'
		const labels: Record<Exclude<ToolTranscriptState, 'declined'>, string> = {
			waiting: 'Waiting to delegate',
			running: 'Delegating',
			completed: 'Delegated',
			failed: 'Couldn’t delegate',
			cancelled: 'Delegating',
			interrupted: 'Delegating',
			skipped: 'Skipped delegation of',
		}
		label = `${labels[state]} ${task}`
		if (view.kind === 'generic' && view.label.trim() === task) detailView = undefined
	} else if (skill) {
		label = skillLabel(skill, state)
		kind = 'skill'
		detailView = undefined
		connector = skillDetail(tool, state)
	} else if (title !== undefined && PLAIN_ROW_TOOLS.has(title)) {
		label = plainRowLabel(tool, title, state)
		detailView = undefined
	} else if (asked) {
		// The question is on the card; the row says it was asked, never the raw call.
		label = questionRowLabel(state)
		detailView = undefined
	} else if (observed) {
		label = observed
		kind = tool.title === 'search_conversation' ? 'lookup' : 'web'
		// A provider's own search says nothing more than its row until it has finished.
		const hosted = tool.title !== 'search_conversation'
		// A query the line has to cut is still readable whole.
		const target = hosted ? hostedTarget(tool) : undefined
		if (target && target.length > 120) tooltip = clip(target, 200)
		if (view.kind === 'generic' && (!view.label.trim() || (hosted && state !== 'completed')))
			detailView = undefined
		// A finished search that says where its sources are opens to them, each a link.
		if (hosted && state === 'completed' && tool.sources?.length) {
			body = { kind: 'sources', sources: tool.sources }
			detailView = undefined
		}
	} else if (view.kind === 'diff') {
		// The Before/After block is not drawn in the transcript; the Changes panel shows the diff.
		kind = 'edit'
		detailView = undefined
		const path = nonBlank(view.path)
		operation = diffOperation(view)
		const written = tool.facts?.kind === 'write' ? tool.facts.operation : undefined
		lead = written && state === 'completed' ? writeLead(written, state) : diffLead(operation, state)
		const name = path ? baseName(path) : callCaption || title || 'document'
		const authored = path ? undefined : nonBlank(view.label)
		if (path) file = { name, path }
		label = authored ?? `${lead} ${name}`
		if (state === 'completed') {
			// The same count the reply card and the Changes panel read.
			const receipt = receiptOf(tool)
			stats = receipt ? receiptCounts(receipt) : undefined
		}
	} else if (typed) {
		takeTyped(typed)
	} else if (server) {
		// A connected server's step is named for the server and the tool, then for what it acted on.
		const verbWord = state === 'completed' ? 'Used' : 'Using'
		const argument = mainArgument(connectorInput(tool.title, tool.input))
		label = `${verbWord} ${server.server}: ${server.tool}${argument ? ` · ${argument.text}` : ''}`
		tooltip = argument?.full
		detailView = undefined
		connector = connectorDetail(tool, state)
	} else if (tool.title === MEMORY_SEARCH_TOOL) {
		// What was looked for is not a command, and not a line by itself.
		kind = 'other'
		// A saved row without its call has only a stand-in name, which is not what was searched.
		const query = callCaption || (tool.detailUnavailable ? undefined : caption(view))
		label = `${state === 'completed' ? 'Searched' : 'Searching'} notes${query ? `: ${clip(query, 80)}` : ''}`
		if (view.kind === 'terminal' && !view.output.trim()) detailView = undefined
	} else if (WEB_TOOLS.has(tool.title)) {
		const web = WEB_TOOLS.get(tool.title) ?? 'browser'
		kind = web
		// A saved conversation keeps no call: its view then holds the words the call came with, or says
		// the step was skipped. A result is never the row's name.
		const said = callCaption || caption(view)
		if (web === 'browser')
			label = said ? actionTitle(said, tenseOf(state)) : plainToolLabel(title, state)
		else {
			label = pageRowLabel(web, state, said)
			if (siteOf(said)) tooltip = clip(said ?? '', 200)
		}
		// A view that only repeats those words has nothing to open.
		if (
			(view.kind === 'generic' && (!view.label.trim() || view.label.trim() === said)) ||
			(view.kind === 'terminal' && !view.output.trim())
		)
			detailView = undefined
		// A page that was fetched: its answer read as Markdown, under an address that can be followed.
		if (web === 'fetch' && state === 'completed' && view.kind === 'terminal' && detailView) {
			// An answer that is a notice (an HTTP error, a redirect) has no page to link.
			const address = tool.facts?.kind === 'page' ? tool.facts.url : undefined
			const asked = said && /^https?:\/\/\S+$/i.test(said) && !said.endsWith('…') ? said : undefined
			body = {
				kind: 'page',
				text: view.output,
				...(address ? { address } : asked ? { asked } : {}),
			}
			detailView = undefined
		}
	} else if (ACTION_TOOLS.has(tool.title)) {
		// The tool's own caption, in the tense of how the call stands. A saved call keeps that caption
		// as its view's command.
		const said = callCaption || caption(view)
		label = said ? actionTitle(said, tenseOf(state)) : plainToolLabel(title, state)
		if (
			(view.kind === 'generic' &&
				(!view.label.trim() ||
					view.label.trim() === said ||
					(state === 'completed' && view.visibility === 'hidden'))) ||
			(view.kind === 'terminal' && !view.output.trim())
		)
			detailView = undefined
	} else if (tool.title === IMAGE_TOOL) {
		// A picture the agent made: its card carries the picture, so a finished row has nothing to
		// open; a failed one keeps the tool's own words.
		kind = 'image'
		label = imageLabel(state)
		if (state === 'completed') detailView = undefined
	} else if (explored?.kind === 'read') {
		// A conversation saved before tools reported fields: the call's own label is all there is.
		kind = 'read'
		detailView = undefined
		lead = readLead(state)
		file = { name: baseName(explored.path), path: explored.path }
		label = `${lead} ${file.name}`
	} else if (explored) {
		kind = 'search'
		lead = searchLead(explored.kind, state)
		const subject =
			explored.kind === 'grep'
				? explored.pattern
				: explored.dir === '.'
					? 'this folder'
					: explored.dir
		label = `${lead} ${clip(subject, 60)}`
		tooltip = clip(firstLine(callCaption ?? caption(view) ?? ''), 200)
		if (view.kind === 'generic' && view.label.trim() === (callCaption ?? caption(view)))
			detailView = undefined
	} else if (tool.title === TERMINAL_READ_TOOL) {
		// Kept openable to what was read, and counted with the other tools, not the commands.
		label = terminalReadLabel(state)
	} else if (tool.title === 'web_search') {
		// A saved search keeps its query where a command's line goes: it is a search all the same.
		const query =
			callCaption ||
			(view.kind === 'terminal'
				? nonBlank(view.command)
				: tool.detailUnavailable
					? undefined
					: caption(view))
		kind = 'web'
		label = query
			? `${state === 'completed' ? 'Searched' : 'Searching'} the web for ${clip(firstLine(query), 80)}`
			: plainToolLabel(tool.title, state)
		// One that says where its sources are opens to them, each a link, as a provider's own does.
		if (state === 'completed' && tool.facts?.kind === 'search_sources') {
			body = { kind: 'sources', sources: tool.facts.sources }
			detailView = undefined
		}
	} else if (view.kind === 'terminal') {
		const command =
			nonBlank(view.command) ||
			(tool.callView?.kind === 'terminal' ? nonBlank(tool.callView.command) : undefined)
		// A result in plain text is a command only when a command tool made it, or it names one.
		if (command || COMMAND_TOOLS.has(tool.title.toLowerCase())) kind = 'command'
		// Without a command the caption the call came with is the best name there is.
		if (command) {
			const row = commandRow(
				state,
				command,
				undefined,
				undefined,
				tool.stoppedWhileRunning === true && tool.status === 'failed',
			)
			label = row.label
			main = row.main
			meta = row.meta
			verb = row.verb
			tooltip = row.tooltip
			reason = row.reason
			reasonOnRow = row.reasonOnRow === true
			// The command block stands in for a body only when there is no output to show.
			blockedCommand = view.output.trim() ? undefined : row.blockedCommand
		}
	} else {
		// A hidden success suppresses its redundant receipt, never the action row.
		if (view.kind === 'generic' && state === 'completed' && view.visibility === 'hidden')
			detailView = undefined
		else if (
			view.kind === 'generic' &&
			(!view.label.trim() || (!/[\r\n]/.test(view.label) && view.label.trim() === label.trim()))
		)
			detailView = undefined
	}
	// Output a stopped command had already printed stays readable under its command.
	if (
		tool.stoppedWhileRunning === true &&
		!tool.facts &&
		tool.view.kind === 'terminal' &&
		tool.view.output.trim()
	) {
		detailView = tool.view
		blockedCommand = undefined
		shell = undefined
	}
	// A search that failed opens to what it said.
	if (
		state === 'failed' &&
		kind === 'search' &&
		!tool.facts &&
		tool.view.kind === 'terminal' &&
		tool.view.output.trim()
	)
		detailView = tool.view
	// A command with nothing printed has no output to open, whether it finished or failed:
	// a restored row's output is simply not kept, and an empty panel would claim otherwise.
	if (
		state !== 'running' &&
		state !== 'waiting' &&
		detailView?.kind === 'terminal' &&
		!detailView.output.trim()
	)
		detailView = undefined
	// A row restored without its view is only a name: nothing to open, and the tooltip says why.
	if (tool.detailUnavailable) {
		detailView = undefined
		body = undefined
		// What it was asked may have been kept though its answer was not: then the row opens to that.
		if (!connector) tooltip = tooltip ?? 'Details were not saved'
	}
	// A refusal is not a failure: the rules stopped it before it ran, so the row reads as declined.
	const shownState = refused && state === 'failed' ? 'declined' : state
	const statusLabel =
		// A question waits for an answer, not for an approval.
		asked && state === 'waiting'
			? 'Waiting'
			: // The call that started a background command is over; the command may still run.
				shell?.background && state === 'completed'
				? ''
				: state === 'cancelled' && childCanceled(tool)
					? 'Stopped'
					: statusLabels[shownState]
	if (asked && (state === 'cancelled' || state === 'interrupted')) outcomeSaid = true
	// Only a call that did what it says has something to show: a refused or failed one changed nothing.
	const kept = MEMORY_WRITES.has(tool.title) ? memoryNote(tool, state) : undefined
	// A reopened edit keeps its changed lines even where the rest of its record was not saved.
	const code =
		shownState === 'completed' && file && (kind === 'edit' || !tool.detailUnavailable)
			? kind === 'edit' || kind === 'read'
				? stepCode(tool, kind, file.path)
				: undefined
			: undefined
	return {
		label,
		kind,
		...(threadStep ? { thread: threadStep } : {}),
		...(skill ? { skill } : {}),
		...(lead ? { lead } : {}),
		...(file ? { file } : {}),
		...(main !== undefined && (tail || meta || verb !== undefined) ? { main } : {}),
		...(meta ? { meta } : {}),
		...(verb !== undefined ? { verb } : {}),
		...(tail ? { tail } : {}),
		...(stats ? { stats } : {}),
		...(body ? { body } : {}),
		...(code ? { code } : {}),
		...(kept ? { kept } : {}),
		// A command read back from saved history kept no output: its cell says so, not "(No output)".
		// One saved without its call has no call view either.
		...(shell
			? {
					shell:
						(tool.outputNotKept || !tool.callView) &&
						!shell.stdout &&
						!shell.stderr &&
						!shell.background &&
						!shell.notice
							? { ...shell, unsaved: true as const }
							: shell,
				}
			: {}),
		...(reason ? { reason } : {}),
		...(reasonDetail ? { reasonDetail } : {}),
		...(blockedCommand ? { blockedCommand } : {}),
		...(reasonOnRow ? { reasonOnRow: true as const } : {}),
		...(outcomeSaid ? { outcomeSaid: true as const } : {}),
		...(job ? { job } : {}),
		...(operation ? { operation } : {}),
		...(tooltip ? { tooltip } : {}),
		...(subagent ? { subagent } : {}),
		state: shownState,
		statusLabel,
		...(observed && state === 'completed' ? { quietCompleted: true as const } : {}),
		// The title of a provider's own search already says what it was asked.
		...(observed &&
		tool.title === 'search_conversation' &&
		tool.callView?.kind === 'generic' &&
		tool.callView.label.trim()
			? { callDetail: tool.callView }
			: {}),
		...(detailView ? { detailView } : {}),
		...(connector ? { connector } : {}),
	}
}
