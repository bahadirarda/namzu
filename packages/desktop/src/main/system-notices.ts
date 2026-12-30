import { type NoticeAsk, noticeAsk } from '../shared/notice-ask.js'
import { plainText } from '../shared/plain-text.js'
import type { PermissionView } from '../shared/protocol.js'
import { FINISHED_NOTICE_AFTER_MS } from '../shared/settings-protocol.js'

export type NoticeKind = 'needs-you' | 'finished' | 'failed'

/** The buttons of a request that can be answered from its notification, in this order. */
export const NOTICE_ACTIONS = ['Allow once', 'Deny'] as const

/**
 * What the system is asked to show. Words from a conversation are a single finished reply's opening,
 * or what a single waiting request asks for, and neither is shown while the screen is locked.
 */
export interface NoticePayload {
	/** The project's name, or "Namzu" for several conversations at once. */
	title: string
	/** A fixed sentence, or the words of one finished reply or one waiting request. */
	body: string
	silent: boolean
	/** Buttons under the notification; absent where it can only be opened. */
	actions?: string[]
}

/** One notification the system is showing. */
export interface Shown {
	close(): void
	/** The person put it away, where the system says so. */
	dismissed?(): boolean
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
	/** The screen is locked: what a reply said or a request asks for stays off it. */
	locked?(): boolean
	/**
	 * Shows one notification; `onClick` runs when the person clicks it, `onAction` when they press
	 * one of its buttons. `left` says the notification had already gone from the screen by then.
	 */
	show(
		payload: NoticePayload,
		onClick: () => void,
		onAction?: (index: number, left: boolean) => void,
	): Shown | undefined
	/** The requests that wait on the person in a conversation, the one its card shows first. */
	requests?(conversationId: string): readonly PermissionView[]
	/** Answers a waiting request the way its card does. */
	answer?(conversationId: string, requestId: string, outcome: 'approve' | 'reject'): void
	/** The agent is driving this computer, and so could press a notification's button itself. */
	computerInUse?(): boolean
	/** The folder a conversation works in: a path inside it is named from there. */
	folder?(conversationId: string): string | undefined
	/** The application's name, as its sentences say it. */
	appName?(): string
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
	 * or with neither only bring a window forward. `folder` is where that task's run worked.
	 */
	open(conversationId: string, task?: string, folder?: string): void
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

/** The one request a notification is about. */
type Asked = NoticeAsk & { requestId: string }

/**
 * A system notification for the three moments that matter while the person is somewhere else: a
 * conversation needs an answer, a turn finished, a turn stopped with an error. A request for an
 * answer is held back only while its own conversation is on screen in a focused window, so one that
 * waits behind another conversation says so. News of a finished or failed turn shows only while no
 * Namzu window is focused. It says the project's name and one sentence. One finished reply says its
 * first {@link PREVIEW_CHARS} characters in the sentence's place (a turn that ended with no reply
 * text keeps the sentence), and one waiting request says what kind of ask it is and, where one line
 * can, what it asks for (see {@link noticeAsk}); a request whose line says the whole of it can be
 * allowed or denied from the notification. It shows a conversation at most once per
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
	/** The request the last notification of each conversation named, on screen or not. */
	private named = new Map<string, string>()
	/**
	 * Notifications on screen; `stands` says whether one still tells the person something, `words`
	 * that it shows a reply's own, `request` which request it is about, and `withoutWords` shows it
	 * again with nothing from the conversation.
	 */
	private open: {
		notice: Shown
		stands: () => boolean
		words?: true
		request?: { conversationId: string; requestId: string }
		withoutWords?: () => void
	}[] = []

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
		// A notification names one request; once that one is answered, one that still waits behind it
		// is news, though the notification may have left the screen with the conversation opened.
		for (const [conversationId, requestId] of this.named) {
			if (this.pending(conversationId, requestId)) continue
			this.named.delete(conversationId)
			this.shown.delete(`needs-you:${conversationId}`)
			if (this.waits(conversationId)) this.raise('needs-you', conversationId)
		}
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
		/** The scheduled task it is about, shown when there is no conversation to open, or it is gone. */
		task?: string
		/** The folder that run worked in. */
		folder?: string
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
			() => this.host.open(notice.sessionId ?? '', notice.task, notice.folder),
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

	/**
	 * The screen locked: a notification that quotes a reply does not stay on it, and one that names
	 * what a request asks for is replaced by one that does not.
	 */
	screenLocked(): void {
		const again: (() => void)[] = []
		this.open = this.open.filter((entry) => {
			if (!entry.words && !entry.withoutWords) return true
			entry.notice.close()
			// One the person put away is not brought back, but its request is still followed, so that
			// the one behind it is news.
			if (entry.withoutWords && entry.notice.dismissed?.()) {
				entry.withoutWords = undefined
				return true
			}
			if (entry.withoutWords) again.push(entry.withoutWords)
			return false
		})
		for (const show of again) show()
	}

	/** A conversation is gone: it keeps nothing here. */
	forget(id: string): void {
		this.waitingPermission.delete(id)
		this.waitingQuestion.delete(id)
		this.started.delete(id)
		this.previews.delete(id)
		this.named.delete(id)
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
		const switchedOff: string[] = []
		this.open = this.open.filter((entry) => {
			if (entry.stands()) return true
			entry.notice.close()
			const about = entry.request
			if (
				about &&
				this.host
					.requests?.(about.conversationId)
					.some((request) => request.id === about.requestId && !this.bannered(request))
			)
				switchedOff.push(about.conversationId)
			return false
		})
		// Its own kind was switched off: what else waits there may still be wanted.
		for (const id of switchedOff) {
			this.shown.delete(`needs-you:${id}`)
			if (this.asks(id)) this.raise('needs-you', id)
		}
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

	/** The first waiting request of a kind still set to show a banner. */
	private asked(conversationId: string): Asked | undefined {
		const request = this.host.requests?.(conversationId).find((entry) => this.bannered(entry))
		if (!request) return undefined
		// One with nothing of its own to say still names its request, so that the next one is news.
		return {
			requestId: request.id,
			...noticeAsk(request, {
				name: this.host.appName?.() ?? FALLBACK_TITLE,
				folder: this.host.folder?.(conversationId),
			}),
		}
	}

	/** The person still wants a banner for a request of this kind. */
	private bannered(request: PermissionView): boolean {
		const { permission, question } = this.host.settings()
		return (request.question ? question : permission) === 'banner'
	}

	private plainSentence(conversationId: string): string {
		return this.askedByThread.has(conversationId)
			? THREAD_NOTICE_SENTENCE
			: NOTICE_SENTENCES['needs-you']
	}

	private pending(conversationId: string, requestId: string): boolean {
		return this.host.requests?.(conversationId).some(({ id }) => id === requestId) ?? false
	}

	/** `locked`: nothing from the conversation, and no button, since there is nothing to read. */
	private showRequest(
		conversationId: string,
		asked: Asked,
		title: string,
		silent: boolean,
		locked: boolean,
	): void {
		const text = locked ? undefined : asked.text
		const buttons =
			text !== undefined &&
			asked.answerable &&
			this.host.answer !== undefined &&
			!this.host.computerInUse?.()
		// Taken back by the app, a yes that still arrives is as late as one that left by itself.
		let withdrawn = false
		const notice = this.host.show(
			{
				title,
				body: text ?? asked.sentence ?? this.plainSentence(conversationId),
				silent,
				...(buttons ? { actions: [...NOTICE_ACTIONS] } : {}),
			},
			() => this.host.open(conversationId),
			buttons
				? (index, left) => this.pressed(conversationId, asked.requestId, index, left || withdrawn)
				: undefined,
		)
		if (!notice) return
		this.named.set(conversationId, asked.requestId)
		this.open.push({
			notice: {
				close: () => {
					withdrawn = true
					notice.close()
				},
				dismissed: () => notice.dismissed?.() === true,
			},
			stands: () =>
				this.news('needs-you', conversationId) &&
				(this.host
					.requests?.(conversationId)
					.some((entry) => entry.id === asked.requestId && this.bannered(entry)) ??
					false),
			request: { conversationId, requestId: asked.requestId },
			...(text === undefined
				? {}
				: {
						withoutWords: () => this.showRequest(conversationId, asked, title, true, true),
					}),
		})
	}

	/**
	 * A button of a notification. A request that no longer waits is left alone, so a late or second
	 * press changes nothing. A yes counts only while the notification was still on the screen, the
	 * screen is unlocked and the agent is not driving it; otherwise it opens the card. A no always
	 * counts.
	 */
	private pressed(conversationId: string, requestId: string, index: number, left: boolean): void {
		if (!this.pending(conversationId, requestId)) return
		const action = NOTICE_ACTIONS[index]
		if (action === 'Deny') this.host.answer?.(conversationId, requestId, 'reject')
		else if (action === 'Allow once') {
			if (left || this.host.locked?.() || this.host.computerInUse?.())
				this.host.open(conversationId)
			else this.host.answer?.(conversationId, requestId, 'approve')
		}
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
			const title = single ? (this.host.projectName(first) ?? FALLBACK_TITLE) : FALLBACK_TITLE
			const asked = single && kind === 'needs-you' ? this.asked(first) : undefined
			if (asked) {
				this.showRequest(first, asked, title, silent, this.host.locked?.() === true)
				continue
			}
			const payload: NoticePayload = {
				title,
				body: single
					? (words ??
						(kind === 'needs-you' && this.askedByThread.has(first)
							? THREAD_NOTICE_SENTENCE
							: NOTICE_SENTENCES[kind]))
					: GROUP_SENTENCES[kind](ids.length),
				silent,
			}
			// The requests a shared banner is raised for, as the banner of one request names its own.
			const asking = new Map<string, string>()
			if (kind === 'needs-you')
				for (const id of ids) {
					const request = this.host.requests?.(id).find((entry) => this.bannered(entry))
					if (request) asking.set(id, request.id)
				}
			// Once those are answered it goes, and what waits behind them is told on its own.
			const still = (id: string) => {
				const requestId = asking.get(id)
				return this.news(kind, id) && (requestId === undefined || this.pending(id, requestId))
			}
			// A click goes to one that still has something to say.
			const notice = this.host.show(payload, () => this.host.open(ids.find(still) ?? first))
			if (!notice) continue
			for (const [id, requestId] of asking) this.named.set(id, requestId)
			this.open.push({
				notice,
				// News of an ended turn has been seen once the person is back in the app.
				stands: () => ids.some(still),
				...(words ? { words: true as const } : {}),
			})
		}
		this.previews.clear()
	}
}
