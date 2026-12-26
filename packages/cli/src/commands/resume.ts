/**
 * Picking up a previous conversation from the command line.
 *
 * The store, the reader and the picker all existed; only the entry point was
 * missing, so a conversation you could resume inside the TUI could not be
 * resumed from a script.
 *
 * ## What happens when it cannot be done
 *
 * **It refuses, and names the cause. It never falls back to a new session.**
 *
 * Someone who types `--resume <id>` is asking for THAT conversation. The three
 * available answers are not equally good:
 *
 * - *Start fresh* is the worst. They asked for a specific thing, got a
 *   different thing that is indistinguishable from outside, and nothing
 *   failed — they find out several turns later, having already acted on an
 *   agent that has no idea what they are referring to.
 * - *Resume with whatever survived* is worse still. The agent gets a partial
 *   history and neither it nor the user knows which part is missing, so it acts
 *   confidently on a hole. A half-context is not a degraded context; it is a
 *   different context that lies about being complete.
 * - *Refuse* costs one command and loses nothing.
 *
 * The message names the CAUSE rather than the outcome, because the causes have
 * different next moves — a conversation belonging to another directory is
 * fixed with `--cwd`, and an empty store is not fixed at all. "Cannot resume"
 * alone sends someone hunting through a store that is fine.
 *
 * There is deliberately no way to spell "resume if you can, otherwise start".
 * If that is what you want, run the command with no flag. The absence of a
 * thing must not be spellable as a silent widening of it.
 */

import { type Message, isEntityId } from '@namzu/sdk'

import {
	type PullRequestFilter,
	parsePullRequestFilter,
} from '../integrations/github/pull-request.js'
import {
	type StoredShellRecord,
	passedShellRecordsNote,
	sortShellRecords,
} from '../integrations/sessions/pending-shell.js'
import {
	type CliSessions,
	type RecentConversation,
	conversationDir,
	listRecent,
	loadResumableConversation,
} from '../integrations/sessions/store.js'
import { refuseConversationWithCheckout } from '../integrations/worktrees/conversation-checkout.js'

import { FULL_CONVERSATION_ID, parseConversationId } from './conversation-id.js'

const CONVERSATION_ID = FULL_CONVERSATION_ID
/** A value made only of what an id is made of: hex digits and dashes. */
const ID_SHAPED = /^[0-9a-f-]+$/i
/** The shortest id prefix that is taken as an address. */
export const MIN_ID_PREFIX = 8
const MAX_LISTED_CANDIDATES = 10

export type ConversationRefMatch =
	| { readonly kind: 'one'; readonly id: string }
	| { readonly kind: 'many'; readonly rows: readonly RecentConversation[] }
	| { readonly kind: 'none' }

/**
 * Find the conversations in this folder a short address names: an id prefix of
 * at least eight characters, or an exact title. Never guesses: the caller
 * decides what several matches mean.
 */
export async function findConversationRef(
	sessions: CliSessions,
	value: string,
): Promise<ConversationRefMatch> {
	const wanted = value.trim()
	const prefix = wanted.toLowerCase()
	const byPrefix = ID_SHAPED.test(prefix) && prefix.length >= MIN_ID_PREFIX
	const rows = await listRecent(sessions, 1000)
	const hits = rows.filter((c) => c.title === wanted || (byPrefix && c.id.startsWith(prefix)))
	const only = hits.length === 1 ? hits[0] : undefined
	if (only) return { kind: 'one', id: only.id }
	return hits.length === 0 ? { kind: 'none' } : { kind: 'many', rows: hits }
}

/** Up to ten of the matches, one per line, for a refusal that lists what it would not guess. */
export function describeCandidates(rows: readonly RecentConversation[]): string {
	const lines = rows
		.slice(0, MAX_LISTED_CANDIDATES)
		.map((c) => `  ${c.id}  ${JSON.stringify(c.title)}  last active ${c.updatedAt}`)
	if (rows.length > MAX_LISTED_CANDIDATES)
		lines.push(`  ... and ${rows.length - MAX_LISTED_CANDIDATES} more`)
	return lines.join('\n')
}

/** The refusal for a value that names no conversation: bad shape, or well-formed and absent. */
function unknownRef(value: string, cwd: string): string {
	const wanted = value.trim()
	if (ID_SHAPED.test(wanted) && wanted.length >= MIN_ID_PREFIX)
		return `No conversation with id ${JSON.stringify(wanted)} in ${cwd}`
	try {
		parseConversationId(wanted)
	} catch (error) {
		return (error as Error).message
	}
	return `No conversation with id ${JSON.stringify(wanted)} in ${cwd}`
}

export interface ResumeRequest {
	/** `--continue`: the most recent conversation in this directory. */
	readonly continueLast: boolean
	/** `--resume <id>`: this conversation, and no other. */
	readonly sessionId: string | null
}

export type ResumeOutcome =
	| { readonly kind: 'fresh' }
	| {
			readonly kind: 'resumed'
			readonly sessionId: string
			readonly messages: readonly Message[]
			/** `!` output still waiting to be sent, apart from the messages. Absent when there is none. */
			readonly shell?: readonly StoredShellRecord[]
			/** Said once, when output the conversation went on without was set aside. */
			readonly shellNote?: string
	  }
	| { readonly kind: 'error'; readonly message: string }

/**
 * Resolve what a `--continue` / `--resume` asked for.
 *
 * `cwd` is carried only so a refusal can name the directory it looked in — the
 * most common cause of "no previous session" is standing in the wrong one, and
 * a message that does not say where it looked cannot tell you that.
 */
export async function resolveResume(
	sessions: CliSessions | null,
	request: ResumeRequest,
	cwd: string,
	/** `opening`: the answer only names the conversation to open. */
	options: { readonly opening?: boolean } = {},
): Promise<ResumeOutcome> {
	if (!request.continueLast && !request.sessionId) return { kind: 'fresh' }
	if (request.continueLast && request.sessionId) {
		return {
			kind: 'error',
			message:
				'--continue and --resume ask for different conversations: --continue takes the most recent, --resume takes the one you named. Pass one.',
		}
	}
	const shortAddress = request.sessionId !== null && !CONVERSATION_ID.test(request.sessionId.trim())
	if (!sessions && shortAddress) {
		return { kind: 'error', message: unknownRef(request.sessionId as string, cwd) }
	}
	if (!sessions) {
		return {
			kind: 'error',
			message: `no conversation store in ${cwd} — it could not be opened, so there is nothing to resume`,
		}
	}

	if (request.continueLast) {
		let recent: RecentConversation[]
		try {
			recent = await listRecent(sessions, 50)
		} catch (err) {
			return {
				kind: 'error',
				message: `conversations in ${cwd} cannot be resumed: ${err instanceof Error ? err.message : String(err)}`,
			}
		}
		const latest = recent[0]
		if (!latest) {
			// Its own sentence, because the cause is different from a bad id and
			// so is the fix. Someone with no session here is usually standing in
			// the wrong directory, and `--cwd` is the next thing to try.
			return {
				kind: 'error',
				message: `no previous conversation in ${cwd} — run without --continue to start one, or pass --cwd if you meant a different directory`,
			}
		}
		return await load(sessions, latest.id, cwd, options)
	}

	let wanted = request.sessionId as string
	if (shortAddress && sessions) {
		let match: ConversationRefMatch
		try {
			match = await findConversationRef(sessions, wanted)
		} catch (err) {
			return {
				kind: 'error',
				message: `conversations in ${cwd} cannot be searched: ${err instanceof Error ? err.message : String(err)}`,
			}
		}
		if (match.kind === 'none') return { kind: 'error', message: unknownRef(wanted, cwd) }
		if (match.kind === 'many') {
			return {
				kind: 'error',
				message: `${JSON.stringify(wanted.trim())} matches ${match.rows.length} conversations in ${cwd}; none was resumed. Pass the full id of one:\n${describeCandidates(match.rows)}`,
			}
		}
		wanted = match.id
	} else {
		wanted = wanted.trim().toLowerCase()
	}
	// An exact id is not a request for a row in the recent picker. The previous
	// implementation searched a 50-row list, so the 51st valid conversation was
	// reported missing even though its durable record was intact.
	return await load(sessions, wanted, cwd, options)
}

async function load(
	sessions: CliSessions,
	sessionId: string,
	cwd: string,
	options: { readonly opening?: boolean },
): Promise<ResumeOutcome> {
	if (!isEntityId(sessionId, 'session')) {
		return {
			kind: 'error',
			message: `No conversation with id ${JSON.stringify(sessionId)} in ${cwd}`,
		}
	}
	let messages: readonly Message[]
	try {
		refuseConversationWithCheckout(sessions, sessionId)
		messages = await loadResumableConversation(sessions, sessionId)
	} catch (err) {
		// Reading the transcript failed after the conversation was found. NOT
		// recoverable by carrying on with an empty history: that is the
		// half-context case, and it would look to the user exactly like a
		// session that had been resumed.
		return {
			kind: 'error',
			message: `conversation "${sessionId}" could not be resumed in ${cwd}: ${
				err instanceof Error ? err.message : String(err)
			}`,
		}
	}
	// A conversation that holds only `!` commands is resumable: their output still waits there.
	// Nothing is moved here: a run that only reads the conversation must leave it as it is, and
	// whoever goes on with it sorts the records then. The interactive launch needs them only to
	// decide that an empty conversation can be opened; the opening reads them.
	const dir = conversationDir(sessions, sessionId)
	const sorted =
		options.opening && messages.length > 0
			? undefined
			: sortShellRecords(dir, messages, { move: false })
	const shell = sorted?.waiting ?? []
	const passed = sorted?.passed ?? 0
	if (messages.length === 0 && shell.length === 0) {
		return {
			kind: 'error',
			message: `conversation "${sessionId}" has no messages to resume — its transcript is empty`,
		}
	}
	return {
		kind: 'resumed',
		sessionId,
		messages,
		...(shell.length > 0 ? { shell } : {}),
		...(passed > 0 ? { shellNote: passedShellRecordsNote(dir, passed) } : {}),
	}
}

/** What the interactive launch should do for `--continue` / `--resume [value]`. */
export type TuiResumeOutcome =
	| { readonly kind: 'fresh' }
	| { readonly kind: 'open'; readonly sessionId: string }
	/** Open the `/resume` picker once the screen is ready; `query` pre-filters it. */
	| { readonly kind: 'picker'; readonly query?: string; readonly pr?: PullRequestFilter }
	| { readonly kind: 'error'; readonly message: string }

/**
 * Resolve the interactive `--continue` / `--resume [value]`.
 *
 * The rule: no value opens the picker; a value shaped
 * like a conversation id resumes that conversation or fails; any other value
 * resumes the one conversation whose title it matches exactly or whose id it
 * starts (eight characters at least), and otherwise opens the picker with the
 * value as the search term. With no terminal to answer a picker, several
 * matches are refused with the candidates listed. `--continue` takes the
 * most recent conversation in this project and fails when there is none.
 *
 * Unlike `exec`, the picker is a legitimate answer here: a person is looking
 * at the screen and chooses, so nothing is substituted silently.
 */
export async function resolveTuiResume(
	sessions: CliSessions | null,
	request: {
		readonly continueLast: boolean
		readonly resume: string | true | null
		/** `--from-pr [value]`: the picker, narrowed to conversations linked to a pull request. */
		readonly fromPr?: string | true | null
		/** Whether a person can answer a picker. Defaults to true; an ambiguous value is refused without one. */
		readonly terminal?: boolean
	},
	cwd: string,
): Promise<TuiResumeOutcome> {
	const { continueLast, resume } = request
	if (request.fromPr !== undefined && request.fromPr !== null) {
		if (continueLast || resume !== null) {
			return {
				kind: 'error',
				message:
					'--from-pr lists the conversations linked to a pull request, so it cannot be combined with --continue or --resume. Pass one.',
			}
		}
		const pr = parsePullRequestFilter(request.fromPr)
		if ('error' in pr) return { kind: 'error', message: pr.error }
		return { kind: 'picker', pr }
	}
	if (!continueLast && resume === null) return { kind: 'fresh' }
	if (continueLast && resume !== null) {
		return {
			kind: 'error',
			message:
				'--continue and --resume ask for different conversations: --continue takes the most recent, --resume takes the one you named. Pass one.',
		}
	}
	if (resume === true) return { kind: 'picker' }
	if (continueLast || (resume !== null && CONVERSATION_ID.test(resume.trim()))) {
		let sessionId: string | null = null
		if (typeof resume === 'string') {
			try {
				sessionId = parseConversationId(resume.trim())
			} catch (error) {
				return { kind: 'error', message: (error as Error).message }
			}
		}
		const outcome = await resolveResume(sessions, { continueLast, sessionId }, cwd, {
			opening: true,
		})
		if (outcome.kind === 'resumed') return { kind: 'open', sessionId: outcome.sessionId }
		if (outcome.kind === 'error') return outcome
		return { kind: 'fresh' }
	}
	const term = (resume as string).trim()
	if (term === '') return { kind: 'picker' }
	if (!sessions) return { kind: 'picker', query: term }
	let match: ConversationRefMatch
	try {
		match = await findConversationRef(sessions, term)
	} catch {
		// The picker lists the same conversations and reports its own failure.
		return { kind: 'picker', query: term }
	}
	if (match.kind === 'one') return { kind: 'open', sessionId: match.id }
	if (match.kind === 'many' && request.terminal === false) {
		return {
			kind: 'error',
			message: `${JSON.stringify(term)} matches ${match.rows.length} conversations in ${cwd}; none was resumed. Pass the full id of one:\n${describeCandidates(match.rows)}`,
		}
	}
	return { kind: 'picker', query: term }
}
