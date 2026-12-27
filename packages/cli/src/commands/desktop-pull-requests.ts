import { homedir } from 'node:os'
import type { SessionEvent } from '@namzu/sdk'
import {
	type PullRequestLink,
	pullRequestOfShellCall,
} from '../integrations/github/pull-request.js'
import type { AgentEvent } from '../tui/agent.js'
import {
	FIELDS_REFUSED,
	type RunCommand,
	classifyFailure,
	rollupChecks,
	runCommand,
} from '../tui/pr-status.js'

/**
 * The desktop's two pull request needs: record which pull request a reply made or changed (the rule
 * the terminal follows), and say how linked pull requests stand, by their address.
 */

/** Told once a conversation's log links a pull request: `{ sessionId, url }`. */
export const PULL_REQUEST_LINK_NOTIFICATION = 'namzu/conversations/pull-request'
/** The app asks how linked requests stand: `{ urls }`, answered with a `PullRequestStatusAnswer`. */
export const PULL_REQUEST_STATUS_METHOD = 'namzu/pull-requests/status'

export interface PullRequestLinksOptions {
	/** Writes the link to the conversation's log; rejects while a turn holds it. */
	readonly save: (sessionId: string, link: PullRequestLink) => Promise<void>
	readonly notify?: (method: string, params: Record<string, unknown>) => void
}

export interface PullRequestLinks {
	/** One event of a conversation's own reply. */
	observe(sessionId: string, event: AgentEvent): void
	/** One event of a reply another engine wrote into the conversation's log. */
	observeEngine(sessionId: string, event: SessionEvent): void
	/** Writes what is waiting; a busy log is tried again at the next call. Never rejects. */
	flush(sessionId: string): Promise<void>
}

/** The names other engines give their shell tool, after the engine's own. */
const ENGINE_SHELLS = new Set(['Bash', 'exec_command'])

/** The script of a `shell -c '...'` line, which is how one engine reports a command. */
function scriptOf(command: string): string {
	return /^\S*sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command)?.[2] ?? command
}

export function createPullRequestLinks(options: PullRequestLinksOptions): PullRequestLinks {
	/** Shell commands still running, by conversation and call. */
	const commands = new Map<string, string>()
	/** The last link found per conversation and not yet written. */
	const waiting = new Map<string, PullRequestLink>()
	/** The waiting links the app has already heard of. */
	const told = new WeakSet<PullRequestLink>()
	const found = (sessionId: string, output?: string, command?: string, isError = false) => {
		const link = pullRequestOfShellCall({ command, output, isError })
		if (link) waiting.set(sessionId, link)
	}
	return {
		observeEngine(sessionId, event) {
			if (event.type !== 'tool_executing' && event.type !== 'tool_completed') return
			const key = `${sessionId}\0${event.toolUseId}`
			if (event.type === 'tool_executing') {
				const shell = ENGINE_SHELLS.has(event.toolName.slice(event.toolName.indexOf(':') + 1))
				const command = (event.input as { command?: unknown } | null)?.command
				if (shell && typeof command === 'string') commands.set(key, scriptOf(command))
				return
			}
			const command = commands.get(key)
			commands.delete(key)
			found(sessionId, event.result, command, event.isError)
		},
		observe(sessionId, event) {
			if (event.kind === 'tool-start') {
				if (event.command) commands.set(`${sessionId}\0${event.toolUseId}`, event.command)
				return
			}
			if (event.kind !== 'tool-end') return
			const key = `${sessionId}\0${event.toolUseId}`
			const command = commands.get(key)
			commands.delete(key)
			if (event.toolName !== 'bash' && event.toolName !== 'powershell') return
			found(sessionId, event.output, command, event.isError)
		},
		async flush(sessionId) {
			const link = waiting.get(sessionId)
			if (!link) return
			// The app hears at once: an engine may keep its log to itself for as long as it is open.
			if (!told.has(link)) {
				told.add(link)
				options.notify?.(PULL_REQUEST_LINK_NOTIFICATION, { sessionId, url: link.url })
			}
			try {
				await options.save(sessionId, link)
			} catch {
				// A turn holds the log; its end calls this again.
				return
			}
			if (waiting.get(sessionId) === link) waiting.delete(sessionId)
		},
	}
}

export type PullRequestState =
	| 'open'
	| 'draft'
	| 'approved'
	| 'changes-requested'
	| 'conflicts'
	| 'merged'
	| 'closed'

export interface PullRequestStatus {
	readonly url: string
	readonly state: PullRequestState
	/** A check of an open request failed. */
	readonly checksFailed?: true
}

export interface PullRequestStatusAnswer {
	/** The requests `gh` could answer for; one it could not is left out. */
	readonly results: readonly PullRequestStatus[]
	/** Requests of a host `gh` has no sign-in for: nothing is claimed about them. */
	readonly signedOut?: readonly string[]
	/** `gh` is missing: nothing is known about any of them. */
	readonly unavailable?: true
}

export const PULL_REQUEST_STATUS_MAX = 20
const PARALLEL = 4
const TIMEOUT_MS = 10_000
const BASIC_FIELDS = 'state,isDraft,reviewDecision'
const FIELDS = `${BASIC_FIELDS},mergeable,statusCheckRollup`
/** A pull request's own address, and nothing that `gh` could read as a flag or another command. */
const ADDRESS =
	/^https:\/\/[A-Za-z0-9][A-Za-z0-9.-]*(?::\d{1,5})?\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9]\d{0,9}$/

export function pullRequestStateOf(value: Record<string, unknown>): PullRequestState | null {
	const state = String(value.state ?? '').toUpperCase()
	if (state === 'MERGED') return 'merged'
	if (state === 'CLOSED') return 'closed'
	if (state !== 'OPEN') return null
	if (value.isDraft === true) return 'draft'
	if (value.reviewDecision === 'CHANGES_REQUESTED') return 'changes-requested'
	if (value.mergeable === 'CONFLICTING') return 'conflicts'
	return value.reviewDecision === 'APPROVED' ? 'approved' : 'open'
}

async function viewByAddress(
	run: RunCommand,
	cwd: string,
	url: string,
): Promise<PullRequestStatus | null> {
	const ask = (fields: string) =>
		run('gh', ['pr', 'view', url, '--json', fields], { cwd, timeoutMs: TIMEOUT_MS })
	let answer: { readonly stdout: string }
	try {
		answer = await ask(FIELDS)
	} catch (error) {
		// A token or host may refuse the check fields; the request's own state is still worth saying.
		const said = String((error as { stderr?: unknown })?.stderr ?? '')
		if (classifyFailure(error) !== 'other' || !FIELDS_REFUSED.test(said)) throw error
		answer = await ask(BASIC_FIELDS)
	}
	const value = JSON.parse(answer.stdout) as Record<string, unknown>
	const state = pullRequestStateOf(value)
	if (!state) return null
	const checked = state === 'open' || state === 'approved'
	return {
		url,
		state,
		...(checked && rollupChecks(value.statusCheckRollup) === 'failing'
			? { checksFailed: true as const }
			: {}),
	}
}

/** Asked from the home directory, so no folder's own settings reach the lookup. */
export async function pullRequestStatuses(
	urls: readonly unknown[],
	run: RunCommand = runCommand,
	cwd: string = homedir(),
): Promise<PullRequestStatusAnswer> {
	const asked = [
		...new Set(urls.filter((url): url is string => typeof url === 'string' && ADDRESS.test(url))),
	].slice(0, PULL_REQUEST_STATUS_MAX)
	const results: PullRequestStatus[] = []
	/** Hosts `gh` has no sign-in for: their other requests would only fail the same way. */
	const signedOut = new Set<string>()
	const refused: string[] = []
	let missing = false
	for (let at = 0; at < asked.length && !missing; at += PARALLEL) {
		const settled = await Promise.all(
			asked.slice(at, at + PARALLEL).map(async (url) => {
				const host = new URL(url).host
				if (signedOut.has(host)) {
					refused.push(url)
					return null
				}
				try {
					return await viewByAddress(run, cwd, url)
				} catch (error) {
					const kind = classifyFailure(error)
					if (kind === 'missing') missing = true
					if (kind === 'signed-out') {
						signedOut.add(host)
						refused.push(url)
					}
					return null
				}
			}),
		)
		for (const status of settled) if (status) results.push(status)
	}
	// Without `gh` nothing is known about any of them.
	if (missing) return { results: [], unavailable: true }
	return { results, ...(refused.length > 0 ? { signedOut: refused } : {}) }
}
