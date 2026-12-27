import type { LiveInputReply, LiveInputRequest, ScreenResume } from '../shared/control-bar-voice.js'
import type { VoiceHistoryKind } from '../shared/voice-history.js'
import type { TaskOutcome } from './control-session.js'

const KEPT_STEPS = 12
const MAX_WORDS = 600
/** What the person typed is kept whole: a successor goes on with it, and its end can be what limits
 * it. The bar takes no more than this. */
const MAX_TYPED = 4000
const TYPED_EXCERPT = 80
/** How many typed messages before the newest are told, and the most of them together. */
const KEPT_TYPED = 3
/** A command this close before the loss means the work was probably still going. */
const RECENT_MS = 15_000

/** A step to tell of. Typed text arrives in pieces, which are told as one. */
interface Step {
	readonly what: string
	typed?: string
}

function told({ what, typed }: Step): string {
	if (typed === undefined) return what
	const excerpt = line(typed, TYPED_EXCERPT) ?? ''
	const more = [...typed].length > TYPED_EXCERPT ? '…' : ''
	return `typed text ${JSON.stringify(`${excerpt}${more}`)}`
}

/** One line of plain text, cut to at most `max` characters. */
function line(value: unknown, max = MAX_WORDS): string | undefined {
	if (typeof value !== 'string') return
	const clean = value
		.slice(0, max * 4)
		.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
		.replace(/\s+/gu, ' ')
		.trim()
	return clean ? [...clean].slice(0, max).join('') : undefined
}

function describe(
	input: Exclude<LiveInputRequest, { kind: 'text' | 'release' | 'describe' }>,
): string {
	const held = input.modifiers.length ? `${input.modifiers.join('+')}+` : ''
	switch (input.kind) {
		case 'click':
			return `${held}${input.button && input.button !== 'left' ? `${input.button} ` : ''}click`
		case 'scroll':
			return `${held}scroll ${input.dy < 0 ? 'down' : input.dy > 0 ? 'up' : 'sideways'}`
		case 'key':
			return `key ${held}${input.key}`
		case 'hotkey':
			return `system shortcut ${input.name}`
		case 'drag':
			return `${held}drag`
		case 'hold':
			return `${held}hold ${'key' in input ? input.key : `${input.button} button`}`
		case 'move':
			return `${held}drag`
	}
}

/**
 * What a live screen session was asked and is known to have done, for the session that takes over
 * when its connection is lost. Kept in memory only, until voice ends.
 */
export class LiveRecap {
	private title?: string
	/** The person's own typed words, whole, oldest first: a later message may only remark on an
	 * earlier one. Each with the latest task the service had made when it was taken. */
	private requests: { readonly text: string; readonly task: number }[] = []
	/** The service changed its tasks since the last command or typed request seen here. */
	private tracked = false
	/** How often the person had cleared the record when this one was last wiped with it. */
	private since?: number
	/** The last task the session was given, in the live model's words. */
	private lastTask?: string
	private question?: string
	/** Typed words the bar has still to send, by their event. */
	private readonly staged = new Map<
		string,
		{
			readonly text: string
			readonly question?: true
			readonly approval?: true
			readonly since?: number
			/** In the order the bar was to send them. */
			readonly order: number
		}
	>()
	private sent = 0
	/** The order of the typed words the request is of. */
	private requestOrder = 0
	/** The person stopped the work, and has asked for nothing since. */
	private halted = false
	/** How often the record had been cleared when the task that runs began. */
	private taskSince?: number
	/** A task of the live session that runs now. */
	private task?: string
	/** Inputs handed on that have no answer yet. */
	private readonly pending = new Set<Step>()
	private readonly done: Step[] = []
	private readonly unsure: Step[] = []
	private activeAt = Number.NEGATIVE_INFINITY
	private resumedAt?: number
	private unfinished = false

	/** `kept` is told what is worth reading afterwards, as it happens. `cleared` counts how often the
	 * person cleared that record: what was said before a clear is not put back into it, and is not
	 * told to a successor either. `newestTask` is the latest task the service has made. */
	constructor(
		private readonly now: () => number = () => performance.now(),
		private readonly kept?: (kind: VoiceHistoryKind, text: string) => void,
		private readonly cleared?: () => number,
		private readonly newestTask?: () => number,
	) {
		this.since = cleared?.()
	}

	/** The title the live model gave the work it is on. */
	titled(title: unknown): void {
		this.followClear()
		this.title = line(title) ?? this.title
	}

	/** A typed question the session has not answered yet. */
	asked(question: string, record = true): void {
		this.followClear()
		this.question = line(question, MAX_TYPED)
		if (this.question && record) this.kept?.('typed', this.question)
	}

	/** Words the person typed for the live work. */
	requested(text: string, record = true): void {
		this.followClear()
		const words = line(text, MAX_TYPED)
		if (words) {
			this.requests.push({ text: words, task: this.newestTask?.() ?? 0 })
			if (this.requests.length > KEPT_TYPED + 1) this.requests.shift()
			if (record) this.kept?.('typed', words)
		}
		this.touch()
	}

	/** The service changed its tasks: they say what is left of the work seen so far. */
	recorded(): void {
		this.tracked = true
	}

	/** The service marks no task as under way. Words typed before a task it made since are of work
	 * that is over. */
	finished(): void {
		const newest = this.newestTask?.() ?? 0
		this.requests = this.requests.filter((request) => request.task >= newest)
	}

	/** The person stopped the work, and nothing has been asked for or done since. */
	get stoppedByPerson(): boolean {
		return this.halted
	}

	/** Typed words the bar is to send. Until it has, they are nothing a successor goes on with. */
	typing(eventId: string, text: string, question?: true): void {
		this.staged.set(eventId, {
			text,
			since: this.cleared?.(),
			order: ++this.sent,
			...(question ? { question } : {}),
		})
	}

	/** An approval of a blocked action is about to be sent. It is history, never a request that a
	 * successor goes on with: it was said once, of one action. */
	approving(eventId: string, text: string): void {
		this.typing(eventId, text)
		const input = this.staged.get(eventId)
		if (input) this.staged.set(eventId, { ...input, approval: true })
	}

	/** The model said the work is done: a successor does not go on with it. */
	completed(): void {
		this.followClear()
		this.unfinished = false
		this.activeAt = Number.NEGATIVE_INFINITY
		this.resumedAt = undefined
	}

	/** The service took them. Words the person has stopped meanwhile stay stopped. */
	taken(eventId: string): void {
		const input = this.staged.get(eventId)
		if (!input) return
		this.staged.delete(eventId)
		const record = input.since === this.cleared?.()
		if (input.question) {
			this.asked(input.text, record)
			return
		}
		// A receipt that comes late keeps a newer request in its place.
		if (input.approval || input.order < this.requestOrder) {
			const words = line(input.text, MAX_TYPED)
			if (words && record) this.kept?.('typed', words)
			return
		}
		this.requestOrder = input.order
		this.requested(input.text, record)
	}

	/** A typed question was answered, refused or ran out of time. */
	answeredQuestion(eventId: string): void {
		this.staged.delete(eventId)
		this.question = undefined
	}

	taskStarted(task: string): void {
		this.followClear()
		this.task = line(task)
		this.lastTask = this.task ?? this.lastTask
		this.taskSince = this.cleared?.()
		if (this.task) this.kept?.('task', this.task)
		this.touch()
	}

	taskEnded(outcome: TaskOutcome): void {
		this.followClear()
		const task = this.task
		this.task = undefined
		if (!task) return
		const step = { what: `task: ${task}` }
		if (outcome === 'reported') this.keep(this.done, step)
		// Handed over is not done: nobody saw what came of it.
		else if (outcome === 'activated' || outcome === 'delivered') this.keep(this.unsure, step)
		else if (outcome !== 'refused' && outcome !== 'outdated') {
			this.keep(this.unsure, step)
			if (this.taskSince === this.cleared?.()) this.kept?.('unsure', task)
		}
	}

	/** An input is about to be handed on. Returns where to say how it went. */
	sending(input: LiveInputRequest): (status: LiveInputReply['status'], typed?: number) => void {
		this.followClear()
		// Letting go and showing the pointer over something leave nothing to take over.
		if (
			input.kind === 'release' ||
			input.kind === 'describe' ||
			(input.kind === 'move' && input.lease === undefined)
		)
			return () => {}
		const step: Step =
			input.kind === 'text' ? { what: '', typed: input.text } : { what: describe(input) }
		this.pending.add(step)
		this.touch()
		return (status, typed) => {
			// Already settled as unsure when the session was lost.
			if (!this.pending.delete(step) || status === 'refused') return
			// A text stopped partway: what did not go out is not of it, and may follow by itself.
			if (input.kind === 'text' && typed !== undefined) step.typed = input.text.slice(0, typed)
			// Delivered is not done: nobody looked whether the window took it.
			this.keep(this.unsure, step)
			// What was typed for them stays out of what is kept: it can be anything a field takes.
			this.kept?.(
				status === 'sent' ? 'sent' : 'unsure',
				input.kind === 'text' ? 'typed text' : step.what,
			)
		}
	}

	/** A release that is to drop what was dragged is about to be handed on. Returns where to say whether
	 * it did. One that was stopped or lost meanwhile is already told as unsure, and says nothing more. */
	dropping(): (done: boolean) => void {
		this.followClear()
		const step: Step = { what: 'drop at the end of a drag' }
		this.pending.add(step)
		this.touch()
		return (done) => {
			if (this.pending.delete(step) && !done) this.keep(this.unsure, step)
		}
	}

	/** A successor is listening. */
	resumed(): void {
		this.resumedAt = this.now()
	}

	/** The person stopped the work, by Escape or by saying so. Nothing of it is gone on with: what may
	 * have happened stays as history. */
	stopped(): void {
		this.followClear()
		for (const step of this.pending) this.keep(this.unsure, step)
		this.pending.clear()
		if (this.task) this.keep(this.unsure, { what: `task the person stopped: ${this.task}` })
		this.task = undefined
		this.question = undefined
		this.staged.clear()
		// Whole instructions are not handed on to be done after all.
		this.requests = []
		this.lastTask = undefined
		this.unfinished = false
		this.activeAt = Number.NEGATIVE_INFINITY
		this.resumedAt = undefined
		this.halted = true
	}

	/** The service or the session interrupted the work; the person did not stop it. A task that was cut
	 * may have happened in part, and what was asked is not finished. */
	interrupted(): void {
		if (!this.task) return
		this.keep(this.unsure, { what: `task: ${this.task}` })
		this.task = undefined
		this.unfinished = true
		this.resumedAt = undefined
	}

	/** The session was lost: what was under way may or may not have happened. `tasks`: how many the
	 * service's own memory holds as under way, where one is kept here. They say what is unfinished once
	 * the service has recorded what was seen here; before that, and without a memory, how recent the
	 * last command was is what there is to go by. What the person stopped is never unfinished. */
	lose(tasks?: number): void {
		this.followClear()
		// Words the bar has not sent are not part of the work a successor takes over.
		this.staged.clear()
		const now = this.now()
		this.unfinished =
			!this.halted &&
			(this.pending.size > 0 ||
				this.task !== undefined ||
				(tasks ?? 0) > 0 ||
				((tasks === undefined || !this.tracked) &&
					(now - this.activeAt < RECENT_MS ||
						// Lost again, or before it could go on with what it was told.
						(this.unfinished &&
							(this.resumedAt === undefined || now - this.resumedAt < RECENT_MS)))))
		this.resumedAt = undefined
		for (const step of this.pending) this.keep(this.unsure, step)
		this.pending.clear()
		if (this.task) this.keep(this.unsure, { what: `task: ${this.task}` })
		this.task = undefined
	}

	brief(): ScreenResume {
		this.followClear()
		const request = this.requests.at(-1)?.text
		const before: string[] = []
		let room = MAX_TYPED
		for (let index = this.requests.length - 2; index >= 0; index--) {
			const { text } = this.requests[index] as { text: string }
			if (text.length > room) break
			room -= text.length
			before.unshift(text)
		}
		return {
			...(request ? { request } : {}),
			...(before.length ? { before } : {}),
			...(this.lastTask ? { task: this.lastTask } : {}),
			...(this.title ? { title: this.title } : {}),
			...(this.question ? { typed: this.question } : {}),
			...(this.halted ? { stopped: true } : {}),
			done: this.done.map(told),
			unsure: this.unsure.map(told),
			unfinished: this.unfinished && !this.halted,
		}
	}

	/** Forgets what was said and done before the person cleared the record. What runs now is kept. */
	private followClear(): void {
		const generation = this.cleared?.()
		if (generation === this.since) return
		this.since = generation
		this.forget()
	}

	/** Nothing said or done so far is told to a successor any more. */
	forget(): void {
		this.requests = []
		this.title = undefined
		this.lastTask = undefined
		this.question = undefined
		this.done.length = 0
		this.unsure.length = 0
		this.activeAt = Number.NEGATIVE_INFINITY
		this.resumedAt = undefined
		this.unfinished = false
	}

	private keep(list: Step[], step: Step): void {
		const last = list.at(-1)
		if (step.typed !== undefined && last?.typed !== undefined) {
			last.typed = `${last.typed}${step.typed}`.slice(0, MAX_WORDS)
			return
		}
		list.push(step)
		if (list.length > KEPT_STEPS) list.shift()
	}

	private touch(): void {
		this.tracked = false
		this.halted = false
		this.activeAt = this.now()
		this.unfinished = false
		this.resumedAt = undefined
	}
}
