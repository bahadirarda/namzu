import { plainText } from '../shared/plain-text.js'
import { FINISHED_NOTICE_AFTER_MS } from '../shared/settings-protocol.js'

export type NoticeKind = 'needs-you' | 'finished' | 'failed'

/** What the system is asked to show. Only a single finished reply's opening words come from a conversation. */
export interface NoticePayload {
	/** The project's name, or "Namzu" for several conversations at once. */
	title: string
	/** One of the fixed sentences below, or, for one finished reply, its opening words. */
	body: string
	silent: boolean
}

export interface NoticeSettings {
	/** Only `banner` shows a system notification; `badge` is the icon count, which is not this class's. */
	permission: 'off' | 'badge' | 'banner'
	question: 'off' | 'badge' | 'banner'
	finished: 'off' | 'banner'
	failed: 'off' | 'banner'
	sound: boolean
}

export interface NoticeHost {
	/** The platform can show notifications; when it cannot, the icon badge is all there is. */
	supported(): boolean
	/** Some Namzu window has focus. */
	windowFocused(): boolean
	/**
	 * A focused window has this conversation on screen. A host that cannot tell is left with the
	 * window's focus alone.
	 */
	inView?(conversationId: string): boolean
	/** The screen is locked: what a reply said stays off it. */
	locked?(): boolean
	/** Shows one notification; `onClick` runs when the person clicks it. */
	show(payload: NoticePayload, onClick: () => void): { close(): void } | undefined
	now(): number
	/** Runs `run` after `ms`; returns a cancel. */
	schedule(ms: number, run: () => void): () => void
	/** How long events fold into one notification; defaults to `FOLD_MS`. */
	foldMs?(): number
	/** A turn must run at least this long to be worth a "finished" notification; defaults to `FINISHED_NOTICE_AFTER_MS` (a turn that ran exactly that long counts). */
	finishedAfterMs?(): number
	/** Read on every event: the settings can change while the app runs. */
	settings(): NoticeSettings
	/** The name of the project a conversation belongs to. */
	projectName(conversationId: string): string | undefined
	/**
	 * Focus a window and show that conversation. With an empty id, show the named scheduled task,
	 * or with neither only bring a window forward.
	 */
	open(conversationId: string, task?: string): void
}

/** The only sentences a notification body can hold. */
export const NOTICE_SENTENCES: Record<NoticeKind, string> = {
	'needs-you': 'A conversation needs your answer',
	finished: 'Finished',
	failed: 'Stopped with an error',
}

/** How many characters of a finished reply a notification shows. */
export const PREVIEW_CHARS = 80

/**
 * The opening of a reply as one line for a notification: its Markdown marks are taken away first
 * (so the 80 characters are all words), runs of whitespace (line breaks included) become one space, the text is trimmed, and a reply longer than {@link PREVIEW_CHARS} characters is
 * cut there and ends in an ellipsis. Counted in characters, not code units, so a cut never splits an
 * emoji. A reply with nothing to show (empty, or only whitespace) gives `undefined`.
 */
export function replyPreview(reply: string | undefined): string | undefined {
	const line = reply === undefined ? '' : plainText(reply)
	if (!line) return undefined
	const characters = Array.from(line)
	return characters.length <= PREVIEW_CHARS
		? line
		: `${characters.slice(0, PREVIEW_CHARS).join('').trimEnd()}…`
}

/** Events arriving within this long of the first one are shown as one notification. */
export const FOLD_MS = 3000

/** The same moment when what waits is a thread's own question. */
export const THREAD_NOTICE_SENTENCE = 'A thread needs your answer'

const GROUP_SENTENCES: Record<NoticeKind, (count: number) => string> = {
	'needs-you': (count) => `${count} conversations need your answer`,
	finished: (count) => `${count} conversations finished`,
	failed: (count) => `${count} conversations stopped with an error`,
}

const FALLBACK_TITLE = 'Namzu'

/**
 * A system notification for the three moments that matter while the person is somewhere else: a
 * conversation needs an answer, a turn finished, a turn stopped with an error. A request for an
 * answer is held back only while its own conversation is on screen in a focused window, so one that
 * waits behind another conversation says so. News of a finished or failed turn shows only while no
 * Namzu window is focused. It says the project's name and one fixed sentence, except that one
 * finished reply says its first {@link PREVIEW_CHARS} characters in the sentence's place (never a
 * file name, a command or a tool's output; a turn that ended with no reply text keeps the sentence),
 * shows a conversation at most once per
 * kind (for a request: once until it is answered; otherwise until the person comes back), and folds events that arrive close together into one. It uses
 * the platform's own notification, so the system's do-not-disturb applies. Pure: no Electron, no
 * real clock; the host is injected.
 */
export class SystemNotices {
	private waitingPermission = new Set<string>()
	private waitingQuestion = new Set<string>()
	/** Waiting conversations whose open cards are all their threads'. */
	private askedByThread = new Set<string>()
	private started = new Map<string, number>()
	private previews = new Map<string, string>()
	private batch = new Map<NoticeKind, string[]>()
	private cancelFold: (() => void) | undefined
	private shown = new Set<string>()
	/**
	 * Notifications on screen; `stands` says whether one still tells the person something, and
	 * `words` that it shows a reply's own.
	 */
	private open: { notice: { close(): void }; stands: () => boolean; words?: true }[] = []

	constructor(private readonly host: NoticeHost) {}

	/**
	 * The conversations waiting on the person changed: `permission` for an approval, `question` for
	 * a question. Only a conversation that was not waiting for that before is an event; one that
	 * was already waiting when the window lost focus is not.
	 */
	needsYou(
		permission: readonly string[],
		question: readonly string[] = [],
		threads: readonly string[] = [],
	): void {
		this.askedByThread = new Set(threads)
		const settings = this.host.settings()
		const beforePermission = this.waitingPermission
		const beforeQuestion = this.waitingQuestion
		this.waitingPermission = new Set(permission)
		this.waitingQuestion = new Set(question)
		for (const id of this.waitingPermission)
			if (!beforePermission.has(id) && settings.permission === 'banner') this.raise('needs-you', id)
		for (const id of this.waitingQuestion)
			if (!beforeQuestion.has(id) && settings.question === 'banner') this.raise('needs-you', id)
		// An answered request is over: the next one from that conversation is news again.
		for (const id of new Set([...beforePermission, ...beforeQuestion]))
			if (!this.waits(id)) this.shown.delete(`needs-you:${id}`)
		this.viewed()
	}

	/** A turn began; the clock starts for the "finished" threshold. */
	turnStarted(id: string): void {
		this.started.set(id, this.host.now())
	}

	/**
	 * A turn ended. `outcome` is what the app knows, not what the model said: `finished` for a
	 * normal end, `failed` for an error, `other` for a stop the person asked for. A Pal's turn
	 * is background work and never notifies when it ends. `reply` is the final answer's text, read
	 * only for a finished turn.
	 */
	turnEnded(
		id: string,
		outcome: 'finished' | 'failed' | 'other',
		pal: boolean,
		reply?: string,
	): void {
		const began = this.started.get(id)
		this.started.delete(id)
		if (pal || outcome === 'other') return
		if (outcome === 'finished') {
			if (
				began === undefined ||
				this.host.now() - began < (this.host.finishedAfterMs?.() ?? FINISHED_NOTICE_AFTER_MS)
			)
				return
			const preview = replyPreview(reply)
			if (preview === undefined) this.previews.delete(id)
			else this.previews.set(id, preview)
			this.raise('finished', id)
		} else this.raise('failed', id)
	}

	/**
	 * A scheduled task's run ended or stopped for the person. Shown at once (no folding: each run is
	 * its own news), once per `key`, only while no window has focus, and only at the level the
	 * person chose for that kind of news. Clicking it shows the run's conversation when it has one.
	 */
	scheduledRun(notice: {
		key: string
		kind: NoticeKind
		title: string
		body: string
		sessionId?: string
		/** The scheduled task it is about, shown when there is no conversation to open. */
		task?: string
	}): boolean {
		const settings = this.host.settings()
		const level = () => {
			const now = this.host.settings()
			return notice.kind === 'needs-you'
				? now.permission
				: notice.kind === 'failed'
					? now.failed
					: now.finished
		}
		// A run that asks is held back only while its conversation is on screen.
		const sessionId = notice.sessionId
		const present = (): boolean =>
			notice.kind === 'needs-you' && sessionId ? this.inView(sessionId) : this.host.windowFocused()
		if (level() !== 'banner' || !this.host.supported() || present()) return false
		const key = `scheduled:${notice.key}`
		if (this.shown.has(key)) return false
		this.shown.add(key)
		const shown = this.host.show(
			{ title: notice.title, body: notice.body, silent: !settings.sound },
			() =>
				notice.sessionId
					? this.host.open(notice.sessionId)
					: this.host.open('', ...(notice.task ? [notice.task] : [])),
		)
		if (shown)
			this.open.push({
				notice: shown,
				stands: () =>
					level() === 'banner' &&
					(sessionId ? !this.inView(sessionId) : !this.host.windowFocused()),
			})
		return true
	}

	/** The screen locked: a notification that quotes a reply does not stay on it. */
	screenLocked(): void {
		this.open = this.open.filter((entry) => {
			if (!entry.words) return true
			entry.notice.close()
			return false
		})
	}

	/** A conversation is gone: it keeps nothing here. */
	forget(id: string): void {
		this.waitingPermission.delete(id)
		this.waitingQuestion.delete(id)
		this.started.delete(id)
		this.previews.delete(id)
		for (const kind of Object.keys(NOTICE_SENTENCES) as NoticeKind[])
			this.shown.delete(`${kind}:${id}`)
		this.viewed()
	}

	/**
	 * A window gained focus: the person is back, so news of finished and failed turns waiting to be
	 * shown is moot and may be told again next time. A request for an answer stays until its own
	 * conversation is on screen or it is answered.
	 */
	focused(): void {
		this.batch.delete('finished')
		this.batch.delete('failed')
		this.previews.clear()
		for (const key of this.shown)
			if (!key.startsWith('needs-you:') || !this.waits(key.slice('needs-you:'.length)))
				this.shown.delete(key)
		this.viewed()
	}

	/**
	 * What the windows show, what waits or what the person wants told changed: close what no longer
	 * tells them anything.
	 */
	viewed(): void {
		// A request seen while its notice was still waiting to be shown needs none.
		const queued = this.batch.get('needs-you')
		if (queued)
			this.batch.set(
				'needs-you',
				queued.filter((id) => this.news('needs-you', id)),
			)
		this.open = this.open.filter((entry) => {
			if (entry.stands()) return true
			entry.notice.close()
			return false
		})
	}

	private waits(id: string): boolean {
		return this.waitingPermission.has(id) || this.waitingQuestion.has(id)
	}

	private inView(id: string): boolean {
		return this.host.inView?.(id) ?? this.host.windowFocused()
	}

	/** It waits for an answer of a kind still set to show a banner. */
	private asks(id: string): boolean {
		const { permission, question } = this.host.settings()
		return (
			(permission === 'banner' && this.waitingPermission.has(id)) ||
			(question === 'banner' && this.waitingQuestion.has(id))
		)
	}

	/** Whether there is still a reason to tell the person this. */
	private news(kind: NoticeKind, id: string): boolean {
		return kind === 'needs-you'
			? this.asks(id) && !this.inView(id)
			: !this.host.windowFocused() && this.enabled(kind)
	}

	private enabled(kind: NoticeKind): boolean {
		const settings = this.host.settings()
		// A waiting conversation was already checked against its own level when it arrived.
		return kind === 'needs-you'
			? true
			: (kind === 'failed' ? settings.failed : settings.finished) === 'banner'
	}

	private raise(kind: NoticeKind, id: string): void {
		if (!this.host.supported() || !this.enabled(kind)) return
		if (kind === 'needs-you' ? this.inView(id) : this.host.windowFocused()) return
		const key = `${kind}:${id}`
		if (this.shown.has(key)) return
		const ids = this.batch.get(kind) ?? []
		if (ids.includes(id)) return
		ids.push(id)
		this.batch.set(kind, ids)
		if (!this.cancelFold)
			this.cancelFold = this.host.schedule(this.host.foldMs?.() ?? FOLD_MS, () => this.flush())
	}

	private flush(): void {
		this.cancelFold = undefined
		const batch = [...this.batch.entries()]
		this.batch.clear()
		const silent = !this.host.settings().sound
		for (const [kind, queued] of batch) {
			// The person may have come back, looked or answered while the events were folding.
			const ids = queued.filter((id) => this.news(kind, id))
			for (const id of ids) this.shown.add(`${kind}:${id}`)
			const first = ids[0]
			if (first === undefined) continue
			const single = ids.length === 1
			const words =
				single && kind === 'finished' && !this.host.locked?.()
					? this.previews.get(first)
					: undefined
			const payload: NoticePayload = {
				title: single ? (this.host.projectName(first) ?? FALLBACK_TITLE) : FALLBACK_TITLE,
				body: single
					? (words ??
						(kind === 'needs-you' && this.askedByThread.has(first)
							? THREAD_NOTICE_SENTENCE
							: NOTICE_SENTENCES[kind]))
					: GROUP_SENTENCES[kind](ids.length),
				silent,
			}
			// A click goes to one that still has something to say.
			const notice = this.host.show(payload, () =>
				this.host.open(ids.find((id) => this.news(kind, id)) ?? first),
			)
			if (notice)
				this.open.push({
					notice,
					// News of an ended turn has been seen once the person is back in the app.
					stands: () => ids.some((id) => this.news(kind, id)),
					...(words ? { words: true as const } : {}),
				})
		}
		this.previews.clear()
	}
}
