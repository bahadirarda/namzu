import { type ThreadState, type TimelineEntry, isDivider } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import { isDecisionTool } from './decision-model.js'
import { isTaskEntry, isToolLoadEntry } from './plan-row.js'
import { findingsOfTool } from './review-findings-model.js'
import { scheduleCreatedOfTool } from './schedule-review-card-model.js'
import { savedSkillOfTool } from './skill-save-card-model.js'
import { type ThreadStep, threadPhrase } from './thread-tool-words.js'
import { daySeparatorLabel } from './time-format.js'
import {
	type ActionKind,
	type ToolTranscriptState,
	isWorkflowTool,
} from './tool-transcript-presentation.js'
import { baseName } from './turn-changes.js'

export interface TranscriptSegment {
	user: TimelineEntry[]
	/** One run of the model's steps: its actions and thoughts since it last wrote. */
	activity: TimelineEntry[]
	/** What stands on the screen under that run, in order: the messages the model wrote, and cards. */
	answer: TimelineEntry[]
	/** The part of `answer` that closes the reply. The rest are notes written while it worked. */
	closing: TimelineEntry[]
	/** The execution turn this stretch belongs to; a woken turn is merged into the turn before it. */
	turn?: number
}
export interface TranscriptTurn extends TranscriptSegment {
	turn: number
	/** The newest execution turn merged into this group: the one that is live, or ended last. */
	lastTurn: number
	/** A later user input starts a new visible segment in the same execution turn. */
	segments: TranscriptSegment[]
}

export function toolGroupLabel(
	tools: ThreadState['tools'][string][],
	active: boolean,
	states?: ToolTranscriptState[],
): string {
	if (tools.length && tools.every((tool) => tool.title === 'search_conversation')) {
		if (
			states?.some(
				(state) =>
					state === 'failed' ||
					state === 'cancelled' ||
					state === 'interrupted' ||
					state === 'skipped',
			)
		)
			return 'Some earlier-message checks did not finish'
		if (states?.some((state) => state === 'waiting')) return 'Waiting to check earlier messages'
		if (active) return 'Checking earlier messages'
		return 'Checked earlier messages'
	}
	const commands = tools.some(
		(tool) =>
			(tool.view.kind === 'terminal' && tool.view.command?.trim()) ||
			(tool.callView?.kind === 'terminal' && tool.callView.command?.trim()),
	)
	const edits = tools.some((tool) => tool.view.kind === 'diff' && tool.view.path?.trim())
	const names = [edits ? 'File changes' : '', commands ? 'Commands' : ''].filter(Boolean).join(', ')
	if (states?.some((state) => !['running', 'completed'].includes(state))) {
		const counts = new Map<ToolTranscriptState, number>()
		for (const state of states) counts.set(state, (counts.get(state) ?? 0) + 1)
		const summary = [...counts].map(
			([state, count]) =>
				`${counts.size > 1 ? `${count} ` : ''}${state === 'waiting' ? 'waiting for approval' : state}`,
		)
		return `${names || 'Actions'} · ${summary.join(', ')}`
	}
	if (active)
		return (
			[edits ? 'Editing files' : '', commands ? 'Running commands' : '']
				.filter(Boolean)
				.join(', ') || 'Working on actions'
		)
	if (tools.every((tool) => tool.status === 'completed'))
		return (
			[edits ? 'Edited files' : '', commands ? 'Ran commands' : ''].filter(Boolean).join(', ') ||
			'Actions completed'
		)
	return `${names || 'Actions'} · ${tools.some((tool) => tool.status === 'failed') ? 'failed' : 'interrupted'}`
}

/** One action of a run, as far as its summary row needs to know. */
export interface RunAction {
	kind: ActionKind
	/** The thread step of a thread row, so "started 2 threads" and "asked a thread" count apart. */
	thread?: ThreadStep
	/** What it acted on, so two edits of one file count once. */
	subject?: string
	state: ToolTranscriptState
	/** The action made a file that did not exist. */
	created?: boolean
	/** A skill row, so the run's sentence can name it. */
	skill?: string
	/** A command handed to a background job: it ended its turn's wait, not its own work. */
	background?: boolean
	delegationLabel?: string
	/** A completion, not a call: the job or subagent a wake-up reports as finished. */
	finished?: 'command' | 'subagent'
}

type RunCategory =
	| ActionKind
	| 'create'
	| 'write'
	| 'finishedCommand'
	| 'finishedAgent'
	| `thread:${ThreadStep}`

function counted(count: number, one: string, many: (count: number) => string): string {
	return count === 1 ? one : many(count)
}

function isThreadCategory(category: RunCategory): category is `thread:${ThreadStep}` {
	return category.startsWith('thread:')
}

function categoryPhrase(
	category: RunCategory,
	count: number,
	live: boolean,
	skills?: ReadonlySet<string>,
): string {
	if (category === 'thread') return threadPhrase('other', count, live)
	if (isThreadCategory(category))
		return threadPhrase(category.slice('thread:'.length) as ThreadStep, count, live)
	// One skill is named and, once the run is over, two are; more are counted.
	if (category === 'skill' && skills?.size === 1) {
		const [name] = skills
		return live ? `using the ${name} skill` : `used the ${name} skill`
	}
	if (category === 'skill' && skills?.size === 2 && !live) {
		const [name, other] = skills
		return `used the ${name} and ${other} skills`
	}
	const phrase: Record<
		Exclude<RunCategory, 'thread' | `thread:${ThreadStep}`>,
		[string, string, (count: number) => string, (count: number) => string]
	> = {
		delegate: [
			'ran a subagent',
			'running a subagent',
			(n) => `ran ${n} subagents`,
			(n) => `running ${n} subagents`,
		],
		finishedCommand: [
			'finished a background command',
			'finishing a background command',
			(n) => `finished ${n} background commands`,
			(n) => `finishing ${n} background commands`,
		],
		finishedAgent: [
			'finished a subagent',
			'finishing a subagent',
			(n) => `finished ${n} subagents`,
			(n) => `finishing ${n} subagents`,
		],
		workflow: [
			'ran a workflow',
			'starting a workflow',
			(n) => `ran ${n} workflows`,
			(n) => `starting ${n} workflows`,
		],
		create: [
			'created a file',
			'creating a file',
			(n) => `created ${n} files`,
			(n) => `creating ${n} files`,
		],
		write: [
			'wrote 1 file',
			'writing 1 file',
			(n) => `wrote ${n} files`,
			(n) => `writing ${n} files`,
		],
		memory: [
			'saved a note',
			'saving a note',
			(n) => `saved ${n} notes`,
			(n) => `saving ${n} notes`,
		],
		image: [
			'generated an image',
			'generating an image',
			(n) => `generated ${n} images`,
			(n) => `generating ${n} images`,
		],
		skill: ['used a skill', 'using a skill', (n) => `used ${n} skills`, (n) => `using ${n} skills`],
		edit: [
			'edited a file',
			'editing a file',
			(n) => `edited ${n} files`,
			(n) => `editing ${n} files`,
		],
		command: [
			'ran a command',
			'running a command',
			(n) => `ran ${n} commands`,
			(n) => `running ${n} commands`,
		],
		delegation: [
			'delegated a task',
			'delegating a task',
			(n) => `${n} delegated tasks`,
			(n) => `delegating ${n} tasks`,
		],
		read: ['read a file', 'reading a file', (n) => `read ${n} files`, (n) => `reading ${n} files`],
		search: ['searched', 'searching', (n) => `searched ${n} times`, (n) => `searching ${n} times`],
		web: [
			'searched the web',
			'searching the web',
			() => 'searched the web',
			() => 'searching the web',
		],
		browser: [
			'used the browser',
			'using the browser',
			() => 'used the browser',
			() => 'using the browser',
		],
		page: [
			'opened a page in your browser',
			'opening a page in your browser',
			(n) => `opened ${n} pages in your browser`,
			(n) => `opening ${n} pages in your browser`,
		],
		fetch: [
			'fetched a page',
			'fetching a page',
			(n) => `fetched ${n} pages`,
			(n) => `fetching ${n} pages`,
		],
		lookup: [
			'checked earlier messages',
			'checking earlier messages',
			() => 'checked earlier messages',
			() => 'checking earlier messages',
		],
		other: ['used a tool', 'using a tool', (n) => `used ${n} tools`, (n) => `using ${n} tools`],
	}
	const [done, doing, doneMany, doingMany] = phrase[category]
	return live ? counted(count, doing, doingMany) : counted(count, done, doneMany)
}

/** The words for one file, named where a count would stand: "edited config.ts". */
const NAMED_FILE: Partial<Record<RunCategory, [done: string, doing: string]>> = {
	read: ['read', 'reading'],
	edit: ['edited', 'editing'],
	create: ['created', 'creating'],
	write: ['wrote', 'writing'],
}

/** The words for actions the person said No to. */
export function declinedPhrase(count: number): string {
	return count === 1 ? 'declined an action' : `declined ${count} actions`
}

/**
 * The summary of a run of consecutive actions: counted, in the order each kind first appears.
 * "Edited a file, ran 2 commands"; while the run is live, "Editing a file, running 2 commands".
 */
export function actionRunLabel(
	actions: RunAction[],
	live: boolean,
	full = false,
	failures = 0,
): string {
	const subjects = new Map<RunCategory, Set<string>>()
	const counts = new Map<RunCategory, number>()
	let declined = 0
	let skipped = 0
	// The one delegation's own words, from an action that is counted.
	let delegation: string | undefined
	const skillNames = new Set<string>()
	// A finished run names its skills only where every skill call of it went well, and not where the
	// one thing done beside them did not.
	const others = actions.filter((action) => action.kind !== 'skill')
	const unnamed =
		!live &&
		(actions.some((action) => action.kind === 'skill' && action.state !== 'completed') ||
			(others.length === 1 && others[0]?.state !== 'completed'))
	const withSkill = actions.some((action) => action.kind === 'skill' && action.state !== 'declined')
	for (const action of actions) {
		// A declined action did not happen, so it is not counted as an edit or a command.
		if (action.state === 'declined') {
			declined += 1
			continue
		}
		if (action.state === 'skipped') {
			skipped += 1
			continue
		}
		// A command or a subagent that failed did run. Anything else that failed changed and read
		// nothing, so it is not counted as done.
		if (
			action.state === 'failed' &&
			!action.finished &&
			action.kind !== 'command' &&
			action.kind !== 'delegate'
		)
			continue
		// Beside a skill, files it made and changed are one count: "wrote 1 file".
		const category: RunCategory = action.finished
			? action.finished === 'command'
				? 'finishedCommand'
				: 'finishedAgent'
			: action.kind === 'thread'
				? (`thread:${action.thread ?? 'other'}` as const)
				: action.kind === 'edit'
					? withSkill
						? 'write'
						: action.created
							? 'create'
							: 'edit'
					: action.kind
		if (category === 'delegation') delegation ??= action.delegationLabel
		if (category === 'skill' && action.skill) {
			skillNames.add(action.skill)
			counts.set(category, skillNames.size)
		} else if (
			(category === 'edit' ||
				category === 'create' ||
				category === 'write' ||
				category === 'read') &&
			action.subject
		) {
			const seen = subjects.get(category) ?? new Set<string>()
			seen.add(action.subject)
			subjects.set(category, seen)
			counts.set(category, seen.size)
		} else counts.set(category, (counts.get(category) ?? 0) + 1)
	}
	const names = unnamed ? undefined : skillNames
	// Named skills lead the line of a finished run; what else was done follows them.
	const ordered = [...counts]
	if (!live && (names?.size === 1 || names?.size === 2))
		ordered.sort(([a], [b]) => Number(b === 'skill') - Number(a === 'skill'))
	let phrases = ordered.map(([category, count]) => {
		if (category === 'delegation' && count === 1 && delegation)
			return delegation.charAt(0).toLowerCase() + delegation.slice(1)
		const named = NAMED_FILE[category]
		const [only] = subjects.get(category) ?? []
		return named && count === 1 && only
			? `${named[live ? 1 : 0]} ${baseName(only)}`
			: categoryPhrase(category, count, live, names)
	})
	// Up to four kinds of step are all said. Past that the line stays short: the first three, then how
	// many actions the rest were. `full` lists them all.
	if (!full && phrases.length > 4) {
		const rest = ordered.slice(3).reduce((total, [, count]) => total + count, 0)
		phrases = [
			...phrases.slice(0, 3),
			rest === 1 ? 'and 1 more action' : `and ${rest} more actions`,
		]
	}
	// A folded run must not read as all done when some of it failed. The count is the header's own
	// (`turnAttention`), so a label and a header never disagree; it stands in brackets behind what ran.
	if (failures && phrases.length)
		phrases[phrases.length - 1] = `${phrases[phrases.length - 1]} (${failures} failed)`
	if (declined) phrases.push(declinedPhrase(declined))
	if (skipped) phrases.push(skipped === 1 ? 'skipped an action' : `skipped ${skipped} actions`)
	// With nothing that ran to stand behind, the failures are the line.
	if (failures && !counts.size)
		phrases.push(failures === 1 ? '1 action failed' : `${failures} actions failed`)
	const text = phrases.join(', ')
	return text.charAt(0).toUpperCase() + text.slice(1)
}

/** A finished run this long or shorter stays open; a longer one folds to its summary row. */
export const openRunLimit = 5

/**
 * Whether a run is open before the person chooses: while it works, while it is short, or when an
 * action was refused, so the reason is in view.
 */
export function runDefaultOpen(live: boolean, actions: number, refused = false): boolean {
	return live || refused || actions <= openRunLimit
}

/** Which kind names the icon of a run's summary row: an edit wins, else the most common kind. */
export function actionRunKind(actions: RunAction[]): ActionKind {
	if (actions.some((action) => action.kind === 'edit')) return 'edit'
	const counts = new Map<ActionKind, number>()
	for (const action of actions) counts.set(action.kind, (counts.get(action.kind) ?? 0) + 1)
	let best: ActionKind = 'other'
	let most = 0
	// Map keeps first-appearance order, so a tie goes to the earlier kind.
	for (const [kind, count] of counts)
		if (count > most) {
			best = kind
			most = count
		}
	return best
}

/**
 * Entries of one turn split at narration: each run of consecutive actions, and each other entry alone.
 * A thought does not end a run: where thoughts are shown, one between two actions stands in their run,
 * and one before the first action joins the run it leads into.
 */
export function splitActivity(
	entries: TimelineEntry[],
): ({ run: TimelineEntry[] } | { entry: TimelineEntry })[] {
	const parts: ({ run: TimelineEntry[] } | { entry: TimelineEntry })[] = []
	let thoughts: TimelineEntry[] = []
	const alone = () => {
		for (const thought of thoughts) parts.push({ entry: thought })
		thoughts = []
	}
	for (const entry of entries) {
		const last = parts.at(-1)
		if (entry.kind === 'reasoning') {
			if (last && 'run' in last) last.run.push(entry)
			else thoughts.push(entry)
		} else if (entry.kind !== 'tool') {
			alone()
			parts.push({ entry })
		} else if (last && 'run' in last) last.run.push(entry)
		else {
			parts.push({ run: [...thoughts, entry] })
			thoughts = []
		}
	}
	alone()
	return parts
}

/**
 * The messages written while the work went on: tagged as a progress note, or followed by an action
 * before the person spoke again. Keeping the task list and loading a tool are bookkeeping, so a
 * message followed only by those is still the answer.
 */
function progressNotes(
	thread: ThreadState,
	entries: TimelineEntry[],
	/** Whether a thought after a message makes it a note, as an action does. */
	thoughtsFollow = true,
): Set<TimelineEntry> {
	const notes = new Set<TimelineEntry>()
	let followed = false
	for (let index = entries.length - 1; index >= 0; index--) {
		const entry = entries[index] as TimelineEntry
		if (entry.kind === 'message') {
			const message = thread.messages[entry.index]
			if (message?.role === 'user') followed = false
			else if (followed || message?.phase === 'commentary') notes.add(entry)
		} else if (entry.kind === 'reasoning') {
			if (thoughtsFollow && thread.reasoning[entry.id]?.text.trim()) followed = true
		} else if (entry.kind === 'tool') {
			const tool = thread.tools[entry.id]
			// A card stands beside the reply; it does not turn the words before it into a note.
			if (
				tool &&
				!isCardTool(tool) &&
				!isTaskEntry(thread, entry) &&
				!isToolLoadEntry(thread, entry)
			)
				followed = true
		}
	}
	return notes
}

/**
 * A saved skill, a created task or a workflow run is a card the person should see, so it stays out
 * of the folded work, and so does a question or a plan they decided on. A subagent the reply
 * started is not a card: it is one more row of the work.
 */
function isCardTool(tool: ThreadState['tools'][string]): boolean {
	return Boolean(
		isDecisionTool(tool) ||
			savedSkillOfTool(tool) ||
			findingsOfTool(tool) ||
			scheduleCreatedOfTool(tool) ||
			isWorkflowTool(tool),
	)
}

/**
 * A turn as the screen reads it: what the model wrote stays where it wrote it, and each run of its
 * steps between two messages is one group of work.
 */
export function transcriptTurns(
	thread: ThreadState,
	/**
	 * The notes written on the way go into the work they were written in, so only the reply is in
	 * view. The last thing the model wrote in a turn always stays out.
	 */
	{ foldNotes = false }: { foldNotes?: boolean } = {},
): TranscriptTurn[] {
	const groups = new Map<number, TimelineEntry[]>()
	for (const entry of thread.timeline) {
		const entries = groups.get(entry.turn) ?? []
		entries.push(entry)
		groups.set(entry.turn, entries)
	}
	const built = [...groups].map(([turn, entries]) => {
		const notes = progressNotes(thread, entries)
		const folds = foldNotes ? progressNotes(thread, entries, false) : undefined
		if (folds) {
			const said = [...entries]
				.reverse()
				.find(
					(entry) =>
						entry.kind === 'message' &&
						thread.messages[entry.index]?.role === 'assistant' &&
						Boolean(thread.messages[entry.index]?.text.trim()),
				)
			if (said) folds.delete(said)
		}
		// The first call that keeps the task list is where the plan is drawn; the later ones show nothing.
		const planAt = entries.find((entry) => isTaskEntry(thread, entry))
		const segments: TranscriptSegment[] = []
		let user: TimelineEntry[] = []
		let activity: TimelineEntry[] = []
		let answer: TimelineEntry[] = []
		const append = () => {
			if (!user.length && !activity.length && !answer.length) return
			const closing = answer.filter((entry) => !notes.has(entry))
			segments.push({ user, activity, answer, closing, turn })
			user = []
			activity = []
			answer = []
		}
		for (const entry of entries) {
			if (entry.kind === 'message' && thread.messages[entry.index]?.role === 'user') {
				if (activity.length || answer.length) append()
				user.push(entry)
				continue
			}
			if (entry.kind === 'message') {
				const message = thread.messages[entry.index]
				if (!message?.text.trim() && !message?.attachments?.length) continue
				if (folds?.has(entry)) {
					if (answer.length) append()
					activity.push(entry)
				} else answer.push(entry)
				continue
			}
			if (isDivider(entry)) {
				append()
				segments.push({ user: [], activity: [], answer: [entry], closing: [], turn })
				continue
			}
			if (entry.kind === 'tool') {
				const tool = thread.tools[entry.id]
				if (!tool) continue
				if (isCardTool(tool)) {
					append()
					segments.push({ user: [], activity: [], answer: [entry], closing: [entry], turn })
					continue
				}
			} else if (!thread.reasoning[entry.id]?.text.trim() && !thread.reasoning[entry.id]?.kept)
				continue
			// Work that shows under a message starts the next run; a row nobody sees does not split one.
			const unseen =
				isToolLoadEntry(thread, entry) || (isTaskEntry(thread, entry) && entry !== planAt)
			if (answer.length && !unseen) append()
			activity.push(entry)
		}
		append()
		return { turn, segments }
	})
	// A turn the app started because background work ended has no message of the person's: what the
	// model says in it belongs to the reply it follows, so it joins that reply's group. A turn that
	// reports a workflow run keeps its own end line and stays apart.
	const groupsOut: { turn: number; lastTurn: number; segments: TranscriptSegment[] }[] = []
	for (const item of built) {
		const timing = thread.turns[item.turn]
		const previous = groupsOut.at(-1)
		if (
			previous &&
			timing?.wake &&
			!timing.wakeRunId &&
			item.segments.every((segment) => segment.user.length === 0)
		) {
			previous.segments.push(...item.segments)
			previous.lastTurn = item.turn
			continue
		}
		groupsOut.push({ turn: item.turn, lastTurn: item.turn, segments: [...item.segments] })
	}
	return groupsOut.map(({ turn, lastTurn, segments }) => ({
		turn,
		lastTurn,
		segments,
		user: segments.flatMap((segment) => segment.user),
		// The turn as a whole: everything done or noted on the way, and the reply it came to.
		activity: segments.flatMap((segment) => [
			...segment.activity,
			...segment.answer.filter((entry) => !segment.closing.includes(entry)),
		]),
		answer: segments.flatMap((segment) => segment.closing),
		closing: segments.flatMap((segment) => segment.closing),
	}))
}

/** "Thought for 4s", from the times the host recorded; nothing while it runs or when they are unknown. */
export function thoughtLabel(thought: ThreadState['reasoning'][string]): string | undefined {
	const start = thought.startedTime?.at
	const end = thought.endedTime?.at
	if (start === undefined || end === undefined || !Number.isFinite(start) || !Number.isFinite(end))
		return undefined
	const seconds = Math.max(1, Math.round((end - start) / 1000))
	return `Thought for ${elapsedLabel(seconds * 1000)}`
}

export function elapsedLabel(milliseconds: number): string {
	const seconds = Math.max(0, Math.floor(milliseconds / 1000))
	const hours = Math.floor(seconds / 3600)
	const minutes = Math.floor((seconds % 3600) / 60)
	const remainder = seconds % 60
	return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${remainder}s` : `${remainder}s`
}

export function transcriptOutcome(
	reason?: string,
): 'completed' | 'paused' | 'stopped' | 'incomplete' | 'unknown' {
	if (!reason) return 'unknown'
	if (reason === 'end_turn' || reason === 'stop_condition') return 'completed'
	if (reason === 'paused' || reason === 'pause_turn') return 'paused'
	if (reason === 'cancelled' || reason === 'canceled' || reason === 'aborted') return 'stopped'
	return 'incomplete'
}

/**
 * The notice under a finished turn. A failure message already shown for it explains the cause, so
 * only a stop the person asked for adds a line.
 * A turn stopped while an action waited for an answer says that
 * action did not happen, so nobody wonders whether the command ran.
 */
export function turnNotice(thread: ThreadState, closedWhileRunning = false): string | undefined {
	const reason = thread.turns[thread.turn]?.reason ?? thread.stopReason
	// A turn waiting for the person has its card above the box saying what to do; a "Paused." line
	// under it would only repeat that less clearly.
	if (thread.handoff && transcriptOutcome(reason) === 'paused') return undefined
	// The turn's own line already says which model declined; no action was.
	if (reason === 'refused' && thread.turns[thread.turn]?.refusal?.declined) return undefined
	// The window closed under a running reply: that, not the person, is why it stopped. The engine
	// may have written the stop itself ("cancelled"), or, when the host went away before it could,
	// the next start closes the turn as failed ("error"), or the history shows a turn with no end
	// record at all ("interrupted"). Whichever the timing of the exit gave, the closing is the cause,
	// so it is said the same way.
	if (
		closedWhileRunning &&
		(transcriptOutcome(reason) === 'stopped' || reason === 'error' || reason === 'interrupted')
	)
		return 'Stopped because Namzu was closed.'
	const notice = terminalNotice(reason, Boolean(thread.error || thread.retryNotice))
	if (!notice || transcriptOutcome(reason) !== 'stopped') return notice
	const waited = thread.unanswered?.turn === thread.turn ? thread.unanswered.calls : []
	const kinds = new Set(
		waited.map((call) => {
			const name = call.name.toLowerCase()
			if (['bash', 'powershell', 'shell', 'run_command', 'exec'].includes(name)) return 'command'
			if (['edit', 'write', 'multiedit', 'delete', 'delete_file'].includes(name)) return 'change'
			return 'action'
		}),
	)
	if (kinds.size === 0) return notice
	const only = kinds.size === 1 ? [...kinds][0] : undefined
	if (waited.length > 1)
		return `${notice} ${only ? `The ${only}s` : 'The actions'} waiting for your answer were not run.`
	if (only === 'change') return `${notice} The change waiting for your answer was not made.`
	return `${notice} The ${only ?? 'action'} waiting for your answer was not run.`
}

/**
 * The line that stays under an earlier turn with no whole reply: the person went on without it, or
 * the process that was running it was lost. The latest turn says so under the transcript instead.
 */
export function leftNote(thread: ThreadState, turn: number): string | undefined {
	const reason = thread.turns[turn]?.reason
	return turn !== thread.turn && (reason === 'abandoned' || reason === 'interrupted')
		? terminalNotice(reason)
		: undefined
}

/** What Continue sends after the window was closed on a running reply: a new message, not a resume. */
export const CONTINUE_STOPPED_PROMPT = 'Please continue from where you stopped.'

/**
 * One line on what the reply that Namzu's closing cut off did and did not get done, from its own
 * actions. Absent when it took no action, because then there is nothing to say either way.
 */
export function stoppedWorkSummary(thread: ThreadState): string | undefined {
	let finished = 0
	let failed = 0
	let unfinished = 0
	for (const entry of thread.timeline) {
		if (entry.kind !== 'tool' || entry.turn !== thread.turn) continue
		const tool = thread.tools[entry.id]
		if (!tool) continue
		// A question set aside or a plan sent back is the person's choice, not an action that failed.
		if (tool.facts?.kind === 'questions' || tool.facts?.kind === 'plan') continue
		if (tool.status === 'pending' || tool.historicalStatus === 'skipped') unfinished++
		else if (tool.status === 'failed') failed++
		else finished++
	}
	const actions = (count: number) => `${count} ${count === 1 ? 'action' : 'actions'}`
	const done =
		finished && failed
			? `${actions(finished)} finished and ${failed} failed before it stopped`
			: finished
				? `${actions(finished)} finished before it stopped`
				: failed
					? `${actions(failed)} failed before it stopped`
					: undefined
	if (done && unfinished) return `${done}; ${unfinished} did not.`
	if (done) return `${done}.`
	if (unfinished)
		return `${unfinished === 1 ? 'The last action' : actions(unfinished)} did not finish.`
	return undefined
}

/**
 * The line under a reply that did not simply finish. `explained` says a failure message is already
 * shown for it: that message names the cause, so a second line (a "paused" or a limit the person
 * never reached) would only contradict it.
 */
export function terminalNotice(reason?: string, explained = false): string | undefined {
	const outcome = transcriptOutcome(reason)
	if (outcome === 'unknown' || outcome === 'completed') return undefined
	if (explained && outcome !== 'stopped') return undefined
	if (outcome === 'paused') return 'Paused.'
	if (outcome === 'stopped') return 'Stopped.'
	if (reason === 'max_turns' || reason === 'max_iterations')
		return 'Stopped after the most steps allowed for one reply.'
	if (reason === 'token_budget' || reason === 'max_tokens')
		return 'Stopped because this reply reached its size limit.'
	if (reason === 'cost_limit') return 'Stopped at the cost limit that was set.'
	if (reason === 'cost_unmeasurable') return 'Stopped because the cost limit could not be checked.'
	if (reason === 'timeout') return 'This reply timed out.'
	if (reason === 'step_refused') return 'Stopped by a rule you set.'
	if (reason === 'refused') return 'The action was declined.'
	if (reason === 'answer_rejected') return 'The response did not pass the configured review.'
	if (reason === 'plan_rejected') return 'The plan did not pass the configured review.'
	if (
		reason === 'guardrail_blocked' ||
		reason === 'input_guardrail' ||
		reason === 'output_guardrail'
	)
		return 'This reply was blocked by a safety rule that was set up.'
	if (reason === 'structured_output_failed')
		return 'The response did not match the required format.'
	if (reason === 'abandoned') return 'You continued without this reply.'
	if (reason === 'interrupted') return 'This reply was interrupted before it finished.'
	return 'This reply could not finish.'
}

/**
 * How long a finished turn took, from what was actually recorded: host start and end, the
 * durable runtime duration, or the host start and the last time seen in the turn. Never guessed.
 */
export function turnDurationMs(thread: ThreadState, turn: number): number | undefined {
	const timing = thread.turns[turn]
	if (timing?.startedAt !== undefined && timing.endedAt !== undefined)
		return Math.max(0, timing.endedAt - timing.startedAt)
	const recorded = timing?.recordedDurationMs
	if (recorded !== undefined && Number.isFinite(recorded) && recorded >= 0) return recorded
	if (timing?.startedAt === undefined) return undefined
	let last: number | undefined
	for (const entry of thread.timeline) {
		if (entry.turn !== turn) continue
		const time =
			entry.kind === 'message'
				? thread.messages[entry.index]?.time
				: entry.kind === 'tool'
					? (thread.tools[entry.id]?.endedTime ?? thread.tools[entry.id]?.startedTime)
					: (thread.reasoning[entry.id]?.endedTime ?? thread.reasoning[entry.id]?.startedTime)
		if (time && Number.isFinite(time.at) && (last === undefined || time.at > last)) last = time.at
	}
	return last !== undefined && last >= timing.startedAt ? last - timing.startedAt : undefined
}

const SEPARATOR_GAP_MS = 6 * 60 * 60 * 1000

/**
 * Which known times get a date separator before them: the first one, a new calendar day, or a
 * gap of more than six hours. Unknown times (undefined) never produce one and never move the
 * reference point. The result is parallel to the input.
 */
export function dateSeparatorFlags(times: readonly (number | undefined)[]): boolean[] {
	let previous: number | undefined
	return times.map((at) => {
		if (at === undefined || !Number.isFinite(at)) return false
		const show =
			previous === undefined || !sameLocalDay(previous, at) || at - previous > SEPARATOR_GAP_MS
		previous = at
		return show
	})
}

function sameLocalDay(a: number, b: number): boolean {
	const x = new Date(a)
	const y = new Date(b)
	return (
		x.getFullYear() === y.getFullYear() &&
		x.getMonth() === y.getMonth() &&
		x.getDate() === y.getDate()
	)
}

export function dateSeparatorLabel(at: number, locale?: string | string[]): string {
	return daySeparatorLabel(at, locale)
}

/**
 * Whether a run of work is open: the person's saved choice always wins; without one it is open only
 * while `live` asks for it.
 */
export function workBlockOpen(saved: boolean | undefined, live: boolean): boolean {
	return saved ?? live
}

export type ReplyClock =
	| { at: 'answer'; entry: TimelineEntry; time: NonNullable<ChatMessage['time']> }
	| { at: 'turn'; time: NonNullable<ChatMessage['time']> }

function knownTime(time: ChatMessage['time']): time is NonNullable<ChatMessage['time']> {
	return !!time && Number.isFinite(time.at) && time.at >= 0
}

/** When a turn's work ended, as the host recorded it; undefined while it runs or when unrecorded. */
export function turnEndTime(
	thread: ThreadState,
	turn: number,
): NonNullable<ChatMessage['time']> | undefined {
	const timing = thread.turns[turn]
	if (knownTime(timing?.endedTime)) return timing.endedTime
	if (timing?.endedAt !== undefined && knownTime({ at: timing.endedAt, source: 'host' }))
		return { at: timing.endedAt, source: 'host' }
	return undefined
}

/**
 * The one clock a reply shows, at its bottom: the last answer message's time, or, when the reply
 * ends without answer text (stopped, failed, only actions), the time its work ended. Nothing while
 * the reply is still being written, and nothing when no time was ever recorded.
 */
export function replyClock(
	thread: ThreadState,
	group: Pick<TranscriptTurn, 'turn' | 'segments' | 'activity'> & { lastTurn?: number },
	live: boolean,
): ReplyClock | undefined {
	if (live) return undefined
	// A steering message ends the earlier part; only what answers the newest message closes the reply.
	let from = 0
	for (let index = 0; index < group.segments.length; index++)
		if (group.segments[index]?.user.length) from = index
	const answer = group.segments.slice(from).flatMap((segment) => segment.closing)
	for (let index = answer.length - 1; index >= 0; index--) {
		const entry = answer[index]
		const message = entry?.kind === 'message' ? thread.messages[entry.index] : undefined
		if (!entry || !message || message.role !== 'assistant') continue
		if (!message.text.trim() && !message.attachments?.length) continue
		if (knownTime(message.time)) return { at: 'answer', entry, time: message.time }
		break
	}
	const ended = turnEndTime(thread, group.lastTurn ?? group.turn)
	if (ended) return { at: 'turn', time: ended }
	let last: NonNullable<ChatMessage['time']> | undefined
	for (const entry of group.activity) {
		const time =
			entry.kind === 'message'
				? thread.messages[entry.index]?.time
				: entry.kind === 'tool'
					? (thread.tools[entry.id]?.endedTime ?? thread.tools[entry.id]?.startedTime)
					: (thread.reasoning[entry.id]?.endedTime ?? thread.reasoning[entry.id]?.startedTime)
		if (knownTime(time) && (!last || time.at > last.at)) last = time
	}
	return last ? { at: 'turn', time: last } : undefined
}

/** What a run's summary row reads from one action's presentation. */
export function runActionOf(presentation: {
	label?: string
	kind: ActionKind
	file?: { path: string }
	skill?: string
	thread?: ThreadStep
	state: ToolTranscriptState
	operation?: string
	shell?: { background?: boolean }
}): RunAction {
	return {
		kind: presentation.kind,
		...(presentation.thread ? { thread: presentation.thread } : {}),
		...(presentation.kind === 'delegation' ? { delegationLabel: presentation.label } : {}),
		subject: presentation.file?.path,
		...(presentation.skill ? { skill: presentation.skill } : {}),
		state: presentation.state,
		created: presentation.operation === 'created',
		background: presentation.shell?.background === true,
	}
}

/** Under a reply the connection cut in the middle; it promises the rest only once that has begun. */
export function cutOffNote(
	thread: ThreadState,
	entry: Extract<TimelineEntry, { kind: 'message' }>,
): string {
	const again = thread.timeline.some(
		(other) =>
			other.kind === 'message' &&
			other.turn === entry.turn &&
			other.index > entry.index &&
			thread.messages[other.index]?.role === 'assistant',
	)
	return again ? 'This reply was cut off. It starts again below.' : 'This reply was cut off.'
}
