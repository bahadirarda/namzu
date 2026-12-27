import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renameResilientSync, temporaryPathFor } from '@namzu/sdk'
import {
	PULL_REQUEST_STATES,
	type PullRequestAnswer,
	type PullRequestMarks,
	type PullRequestState,
} from '../shared/pull-request-marks.js'

/** How often the app looks for requests that are due. */
export const PULL_REQUEST_TICK_MS = 20_000
/** An open request is asked about again this often; a finished one seldom. */
export const PULL_REQUEST_OPEN_MS = 60_000
export const PULL_REQUEST_DONE_MS = 30 * 60_000
/** After `gh` was missing or signed out. */
export const PULL_REQUEST_UNAVAILABLE_MS = 5 * 60_000
const BATCH = 20
const LINKS_MAX = 500
const ADDRESS = /^https:\/\/[^\s"'<>]+\/pull\/([1-9]\d{0,9})$/

export interface ConversationPullRequestsHost {
	/** Asks an engine; nothing when none can be asked now. */
	ask(urls: string[]): Promise<PullRequestAnswer | undefined>
	/** The marks are different from the last ones told. */
	changed(marks: PullRequestMarks): void
	/** Whether a window is there to be read. */
	watched(): boolean
	now?(): number
	onError?(error: unknown): void
}

interface Link {
	url: string
	/** The address the engine's list last gave, so a newer one made from the app is not undone. */
	listed?: string
}

interface Known {
	state?: PullRequestState
	checksFailed?: true
	checkedAt: number
}

const record = (value: unknown): Record<string, unknown> =>
	value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {}

/**
 * The pull request each conversation is linked to and how it last stood, kept across restarts. The
 * addresses come from the conversations' own logs (and from a request made in the app); the standing
 * is looked up by address and cached.
 */
export class ConversationPullRequests {
	private readonly links = new Map<string, Link>()
	private readonly known = new Map<string, Known>()
	/** Addresses a conversation changed since they were last asked about. */
	private readonly stale = new Set<string>()
	private told = '{}'
	private running: Promise<void> | undefined
	private again = false
	private blockedUntil = 0

	constructor(
		private readonly file: string,
		private readonly host: ConversationPullRequestsHost,
	) {
		try {
			const saved = record(JSON.parse(readFileSync(file, 'utf8')))
			for (const [id, value] of Object.entries(record(saved.links))) {
				const { url, listed } = record(value)
				if (typeof url !== 'string' || !ADDRESS.test(url)) continue
				this.links.set(id, { url, ...(typeof listed === 'string' ? { listed } : {}) })
			}
			for (const [url, value] of Object.entries(record(saved.known))) {
				const { state, checksFailed, checkedAt } = record(value)
				if (!PULL_REQUEST_STATES.includes(state as PullRequestState)) continue
				this.known.set(url, {
					state: state as PullRequestState,
					...(checksFailed === true ? { checksFailed: true as const } : {}),
					checkedAt: typeof checkedAt === 'number' ? checkedAt : 0,
				})
			}
		} catch {
			// A first run has no file yet; a damaged one is replaced by the next write.
		}
		this.told = JSON.stringify(this.marks())
	}

	marks(): PullRequestMarks {
		const marks: Record<string, PullRequestMarks[string]> = {}
		for (const [id, { url }] of this.links) {
			const known = this.known.get(url)
			const number = ADDRESS.exec(url)?.[1]
			if (!known?.state || !number) continue
			marks[id] = {
				number: Number(number),
				state: known.state,
				...(known.checksFailed ? { checksFailed: true as const } : {}),
			}
		}
		return marks
	}

	/** A request was made or changed by this conversation just now. */
	link(conversationId: string, url: string): void {
		if (!ADDRESS.test(url)) return
		const before = this.links.get(conversationId)
		// Even the same address: what was asked before the change is old.
		const known = this.known.get(url)
		if (known) this.known.set(url, { ...known, checkedAt: 0 })
		this.stale.add(url)
		this.put(conversationId, { ...before, url })
		void this.refresh()
	}

	/** What the engine's conversation list says is linked. */
	listed(rows: readonly { id: string; url: string }[]): void {
		let added = false
		// The list is newest first, and the newest are put last so that they are kept longest.
		for (const { id, url } of [...rows].reverse()) {
			if (!ADDRESS.test(url) || this.links.get(id)?.listed === url) continue
			this.put(id, { url, listed: url })
			added = true
		}
		if (added) void this.refresh()
	}

	/** A moved conversation is the same one under a new id. */
	move(from: string, to: string): void {
		const link = this.links.get(from)
		if (!link) return
		this.links.delete(from)
		this.put(to, link)
	}

	/** Drops these conversations' links, so a request no conversation names is not asked about. */
	forget(ids: readonly string[]): void {
		let dropped = false
		for (const id of ids) dropped = this.links.delete(id) || dropped
		if (dropped) this.settle()
	}

	/** Asks about what is due. One pass at a time; a call during a pass is followed by another. */
	refresh(): Promise<void> {
		if (this.running) {
			this.again = true
			return this.running
		}
		this.running = this.pass()
			.catch((error) => this.host.onError?.(error))
			.finally(() => {
				this.running = undefined
				if (!this.again) return
				this.again = false
				void this.refresh()
			})
		return this.running
	}

	private now(): number {
		return this.host.now?.() ?? Date.now()
	}

	private due(): string[] {
		const now = this.now()
		return [...new Set([...this.links.values()].map((link) => link.url))].filter((url) => {
			const known = this.known.get(url)
			if (!known) return true
			const wait =
				known.state === 'merged' || known.state === 'closed'
					? PULL_REQUEST_DONE_MS
					: PULL_REQUEST_OPEN_MS
			// A clock that went back must not leave a request unasked for ever.
			return now - known.checkedAt >= wait || known.checkedAt > now
		})
	}

	private async pass(): Promise<void> {
		if (!this.host.watched() || this.now() < this.blockedUntil) return
		const due = this.due()
		for (let at = 0; at < due.length; at += BATCH) {
			const asked = due.slice(at, at + BATCH)
			for (const url of asked) this.stale.delete(url)
			const answer = await this.host.ask(asked)
			if (!answer) break
			if (answer.unavailable) {
				// Without `gh` or a sign-in nothing is claimed: the glyphs go, quietly.
				this.known.clear()
				this.blockedUntil = this.now() + PULL_REQUEST_UNAVAILABLE_MS
				this.settle()
				break
			}
			const answered = new Map(answer.results.map((result) => [result.url, result]))
			for (const url of asked) {
				const result = answered.get(url)
				// One that could not be read keeps what was known and waits its turn again.
				const next = answer.signedOut?.includes(url) ? undefined : (result ?? this.known.get(url))
				this.known.set(url, {
					...(next?.state && PULL_REQUEST_STATES.includes(next.state) ? { state: next.state } : {}),
					...(next?.checksFailed ? { checksFailed: true as const } : {}),
					// An answer asked for before a change is shown, and the request is asked about again.
					checkedAt: this.stale.has(url) ? 0 : this.now(),
				})
			}
			this.settle()
		}
	}

	private put(conversationId: string, link: Link): void {
		// Newest last, so the oldest go first when there are too many.
		this.links.delete(conversationId)
		this.links.set(conversationId, link)
		for (const id of this.links.keys()) {
			if (this.links.size <= LINKS_MAX) break
			this.links.delete(id)
		}
		this.settle()
	}

	/** Writes what is known and tells the windows when a row would look different. */
	private settle(): void {
		const urls = new Set([...this.links.values()].map((link) => link.url))
		for (const url of this.known.keys()) if (!urls.has(url)) this.known.delete(url)
		try {
			mkdirSync(dirname(this.file), { recursive: true })
			const temporary = temporaryPathFor(this.file)
			writeFileSync(
				temporary,
				JSON.stringify({
					links: Object.fromEntries(this.links),
					known: Object.fromEntries(this.known),
				}),
				{ mode: 0o600 },
			)
			renameResilientSync(temporary, this.file, { cleanup: true })
		} catch (error) {
			this.host.onError?.(error)
		}
		const marks = this.marks()
		const text = JSON.stringify(marks)
		if (text === this.told) return
		this.told = text
		this.host.changed(marks)
	}
}
