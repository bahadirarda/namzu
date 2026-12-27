import type { ScreenClickResult } from '../shared/control-bar-voice.js'
import type { TaskOutcome } from './control-session.js'
import { type LiveScreenPoint, selectionCurrent } from './live-screen-point.js'

/**
 * Single owner for work started by a live screen session. No executable payloads
 * or permissions cross from the peer. An authorized turn can only submit a task
 * to the private computer kernel, which re-resolves and reviews each action.
 */
interface LiveHost {
	/** Only the macOS subscription bar supports a verified application handoff. */
	navigation?: boolean
	navigationStage?(stage: 'started' | 'stopped' | 'complete'): void
	outcome?(outcome: TaskOutcome): void
	clickResult?(result: ScreenClickResult): void
	/** Invalidate pre-effect images without interrupting the completed command. */
	effectObserved?(): void
	/** A task sent nothing of what it was to do: what was planned on it having run is not sent.
	 * `askedAt`: when it was accepted, on `performance`'s clock. */
	missed?(askedAt: number): void
	/** The microphone turn of the request now being taken. Typed words are a turn of their own. */
	turn?(): number
	/** When the person last began a request, on `performance`'s clock. A task reaches here later than
	 * it was asked for. */
	begunAt?(): number | undefined
	/** When the person last used the computer, on `performance`'s clock. */
	personAt?(): number
	/** A request that waited for the task at hand is not going to run. */
	dropped?(task: string): void
	current(): boolean
	sameTarget(): boolean
	busy(): boolean
	reviewing(): boolean
	/** Settles once no words of this session's voice are going out. Nothing where none are. */
	textOut?(): Promise<void> | undefined
	run(task: string, point?: LiveScreenPoint): Promise<void>
	halt(): void
	expired(): void
}

/**
 * The text command a task came from, answered once with the task's result, as each
 * command is answered. `inputSent`: an input of the command already went out before its task, such as the press
 * that focused a draft's field. It is then never answered as failed, which would say that nothing ran;
 * a task of it that does not run leaves it unanswered.
 */
export type TextCommand = Pick<ScreenClickResult, 'sessionId' | 'commandId'> & {
	readonly inputSent?: true
}

/** Of a request: when it was accepted and when the person had last begun one, both on `performance`'s
 * clock, and its microphone turn. */
interface Asked {
	readonly at: number
	readonly begunAt: number
	readonly turn?: number
}

/** The host's monotonic clock in seconds, the reference of `computer.wait`. */
export function monotonicSeconds(): number {
	return Number(process.hrtime.bigint()) / 1e9
}

const handoffMs = 4_000
/** An Escape read this soon after a task ended without a result is what ended it: the engine reads the
 * same key itself and can stop the task first. */
const ESCAPE_LATE_MS = 1_500
// A cold app can take longer to enter the foreground than an in-app step.
const launchHandoffMs = 8_000
const navigationMs = 12_000

/** For comparison only. The words of a name are data in any language, never judged. */
function nameKey(text: string) {
	if (text !== text.trim() || text.includes('  ')) return
	return text.normalize('NFKC').replaceAll('İ', 'i').toLowerCase()
}

function foregroundName(app: string | undefined): app is string {
	return (
		typeof app === 'string' &&
		app.length <= 64 &&
		app === app.trim() &&
		/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(app)
	)
}

function foregroundClick(label: string, app: string) {
	return `Click "${label}" in foreground "${app}".`
}

// Parse the entire goal before launching anything. A step retains a
// literal label only, never a point or an element from an earlier view.
function navigation(task: string) {
	if (task.length > 650 || /[\p{C}\p{Zl}\p{Zp}]/u.test(task)) return
	const line = task.replace(/\.$/u, '')
	// The app name is data too. The CLI opens only an app it finds under that name.
	const launch =
		/^Launch ([\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[ -][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*)(,? then| and) (click ".+")$/iu.exec(
			line.replace(/^Open (?:the )?([^"]+) app(?=(?:,? then| and) click ")/iu, 'Launch $1'),
		)
	if (launch && launch[1].split(' ').length > 4) return
	const scoped = /^Click (".+") in foreground "([^"]+)"$/u.exec(line)
	const app = launch?.[1] ?? scoped?.[2]
	if (!foregroundName(app) || !nameKey(app)) return
	const parts = (launch?.[3] ?? `click ${scoped?.[1]}`).split(/(?<="),? then (?=click ")/iu)
	if (parts.length > 5) return
	if (launch && parts.length > 1 && launch[2].toLowerCase() === ' and') return
	const labels: string[] = []
	const seen = new Set<string>()
	for (const part of parts) {
		const label = /^click "(\p{L}[\p{L}\p{M}\p{N} .&()_+’'\u002d…]{0,95})"$/iu.exec(part)?.[1]
		if (!label || label.length > 96) return
		const key = nameKey(label)
		if (!key || seen.has(key)) return
		seen.add(key)
		labels.push(label)
	}
	return { launch: !!launch, app, labels }
}

/** The audio gate must not admit any broader task than the verified step runner. */
export function isNamedNavigation(task: string): boolean {
	return navigation(task) !== undefined
}

/** The review card approves one unchanged task. It cannot authorize a chain
 * of newly resolved controls or attach a previous point to navigation. Where the
 * session may run the chain without a card, one can still ask first (`automatic`). */
export function canReviewNavigation(
	task: string,
	point?: LiveScreenPoint,
	automatic = false,
): boolean {
	const plan = navigation(task)
	return !plan || (!point && (automatic || plan.labels.length === 1))
}

/** Labels are data. Require a lossless round trip through the same policy
 * used by the operator before allowing even the first step. */
export function namedRoute(start: unknown, app: unknown, steps: unknown) {
	if (
		(start !== 'launch' && start !== 'foreground') ||
		typeof app !== 'string' ||
		!foregroundName(app) ||
		!Array.isArray(steps) ||
		!steps.length ||
		steps.length > 5 ||
		!steps.every((name) => typeof name === 'string' && name.length <= 96 && !name.includes('"'))
	)
		return
	const first = start === 'launch' ? `Launch ${app} then click` : 'Click'
	const body = steps.map((label) => `"${label}"`).join(' then click ')
	const task = `${first} ${body}${start === 'foreground' ? ` in foreground "${app}"` : ''}.`
	const checked = navigation(task)
	if (
		checked?.app === app &&
		checked.labels.length === steps.length &&
		checked.labels.every((label, i) => label === steps[i])
	)
		return task
}

/** What the model is told of a task that ended with no result and was not stopped by the person. */
const UNFINISHED =
	'The task did not finish. Some of it may have happened: check the next picture before you do it again.'

interface Navigation {
	/** Absent until a launch has yielded a verified foreground name. */
	app?: string
	remaining: string[]
	deadline: number
	until: number
	/** Answered when the whole route completes, or failed if its first step is refused. */
	command?: TextCommand
	first?: true
}

export class LiveScreenSession {
	private located = false
	private click?: Pick<ScreenClickResult, 'sessionId' | 'commandId'>
	private command?: TextCommand
	/** Of the task at hand. */
	private asked: Asked = { at: 0, begunAt: 0 }
	private running = false
	/** The task is taken but not handed over: words are still going out. */
	private holding = false
	private closed = false
	private revision = 0
	private path?: Navigation
	private next?: {
		task: string
		named?: boolean
		deadline: number
		replace: boolean
		point?: LiveScreenPoint
		command?: TextCommand
		asked: Asked
	}

	/** The engine cancelled the task at hand: nothing that waited for it goes on. */
	private cancelled = false
	private idleWaiters: (() => void)[] = []
	/** The commands of the last task that ended with no result, for an Escape read a moment later. */
	private ended?: { readonly at: number; readonly commandIds: Set<string> }
	private sessionId = ''

	constructor(private readonly host: LiveHost) {}

	get working() {
		return this.running && !this.closed
	}

	/** Settles once no task or click of this session runs. */
	whenIdle(): Promise<void> {
		if (!this.working) return Promise.resolve()
		return new Promise((resolve) => this.idleWaiters.push(resolve))
	}

	private wakeIdle() {
		const waiters = this.idleWaiters
		this.idleWaiters = []
		for (const wake of waiters) wake()
	}

	/** Only one *new* utterance may wait. Never drop a user request to make room. */
	submit(
		task: string,
		replace = false,
		point?: LiveScreenPoint,
		command?: TextCommand,
		/** Earlier than now for one that waited in the slot. */
		asked = this.accepted(),
	): boolean {
		if (point && !selectionCurrent(point)) return false
		if (this.closed || !this.host.current() || !this.host.sameTarget() || this.host.reviewing())
			return false
		const plan = navigation(task)
		if (plan && (point || (!this.host.navigation && plan.labels.length > 1))) return false
		// Nothing of a task still waiting for the words going out has started: a correction takes its
		// place, and that of one queued behind it.
		if (this.holding && replace) {
			const queued = this.next
			this.next = undefined
			if (queued) this.withdraw(queued)
			const held = this.path?.command ?? this.command
			this.finishNavigation(false, true)
			if (this.click) this.tell({ ...this.click, status: 'skipped', code: 'stale_context' })
			if (held) this.never(held)
			const route = plan && this.host.navigation ? plan : undefined
			this.asked = asked
			void this.begin(
				route ? this.start(route, command) : task,
				point,
				route ? undefined : command,
			).catch(() => undefined)
			return true
		}
		if (this.running) {
			// The task may already have ended while its terminal receipt waits for
			// host idle. Stopping now would discard that receipt, not cancel work.
			if (replace && !this.host.busy()) {
				this.clearPending()
				return false
			}
			const pending = this.next
			let expiredPending: typeof pending
			if (pending && !replace) {
				const expired =
					performance.now() >= pending.deadline ||
					(pending.point && Date.now() >= pending.point.expiresAt)
				if (pending.replace || !expired) return false
				expiredPending = pending
			}
			// The continuation occupies the same single slot as a follow-up.
			// A correction withdraws it before asking the host to cancel.
			if (this.path?.remaining.length && !replace && performance.now() < this.path.deadline)
				return false
			if (replace || this.path?.remaining.length) this.finishNavigation(false)
			// What waited in the slot never ran. A correction withdrew it; otherwise its time passed.
			if (expiredPending) this.withdraw(expiredPending)
			else if (pending?.command) this.never(pending.command)
			this.next = {
				task,
				named: !!plan && this.host.navigation,
				deadline: performance.now() + handoffMs,
				replace,
				point,
				...(command ? { command } : {}),
				asked,
			}
			if (replace) this.host.halt()
			return true
		}
		// A correction in the handoff gap cannot cancel completed work, but
		// it can still withdraw the subsequent named step.
		if (replace && this.path) this.clearPending()
		if (this.next || this.path || this.host.busy() || replace) return false
		// The private session already paints dispatch errors. The synchronous
		// return value confirms admission only, never execution.
		const first = plan && this.host.navigation ? this.start(plan, command) : task
		this.asked = asked
		void this.begin(first, point, plan && this.host.navigation ? undefined : command).catch(
			() => undefined,
		)
		return true
	}

	/** A person already approved this exact proposal. Own it for interruption
	 * and completion just like a direct turn, without granting direct mode. */
	async reviewed(task: string, point?: LiveScreenPoint, command?: TextCommand) {
		// An approved route keeps the same verified steps it would take without a card.
		const automatic = this.host.navigation === true && this.host.current()
		const plan = automatic ? navigation(task) : undefined
		if (
			this.closed ||
			this.running ||
			this.next ||
			this.path ||
			!canReviewNavigation(task, point, automatic) ||
			this.host.busy() ||
			this.host.reviewing() ||
			((plan || point) && !this.host.sameTarget()) ||
			(point && !selectionCurrent(point))
		) {
			if (command) this.never(command)
			return false
		}
		this.asked = this.accepted()
		await this.begin(plan ? this.start(plan, command) : task, point, plan ? undefined : command)
		return true
	}

	private accepted(): Asked {
		const at = performance.now()
		return { at, begunAt: this.host.begunAt?.() ?? at, turn: this.host.turn?.() }
	}

	/** Keep the later labels here and return only the first step. */
	private start(plan: NonNullable<ReturnType<typeof navigation>>, command?: TextCommand) {
		const now = performance.now()
		this.path = {
			app: plan.launch ? undefined : plan.app,
			remaining: plan.launch ? plan.labels : plan.labels.slice(1),
			deadline: now + (plan.launch ? launchHandoffMs : handoffMs),
			until: now + navigationMs,
			first: true,
			...(command ? { command } : {}),
		}
		this.stage('started')
		return plan.launch ? `Launch ${plan.app}.` : foregroundClick(plan.labels[0], plan.app)
	}

	private async begin(task: string, point?: LiveScreenPoint, command?: TextCommand) {
		this.ended = undefined
		this.cancelled = false
		this.running = true
		this.located = !!point
		this.command = command
		this.click =
			point?.clickId && !point.following
				? { sessionId: point.screenId, commandId: point.clickId }
				: undefined
		// run() paints running synchronously. Its promise acknowledges dispatch,
		// never completion or success. Only the private host can settle this turn.
		const token = ++this.revision
		// Words still going out are finished first: a task's turn takes the computer over, which would
		// leave them halfway.
		const words = this.host.textOut?.()
		this.holding = !!words
		if (words) {
			await words
			// Stopped, or another task took its place, while it waited.
			if (this.revision !== token) return
			this.holding = false
		}
		try {
			await (point ? this.host.run(task, point) : this.host.run(task))
		} catch (error) {
			if (this.revision === token) {
				this.host.missed?.(this.asked.at)
				this.reset()
			}
			throw error
		}
	}

	/** The engine cancelled the task at hand, as on the Escape it reads itself, before the task's end
	 * is told by `settled`. A stop or a correction of this session's own is not told here. */
	engineStopped() {
		if (this.running) this.cancelled = true
	}

	/** Called by the host on task completion, including cancellation and failure. */
	settled(outcome: TaskOutcome, activatedApp?: string) {
		if (!this.running || this.holding || this.host.busy()) return
		const located = this.located
		this.running = false
		this.located = false
		const click = this.click
		this.click = undefined
		const command = this.command
		this.command = undefined
		this.ended =
			outcome === 'cancelled' || outcome === 'failed' || outcome === 'unverified'
				? { at: performance.now(), commandIds: this.unanswered(click, command) }
				: undefined
		// Said before whoever waits for this task is woken.
		const { asked } = this
		if (outcome === 'refused' || outcome === 'outdated') this.host.missed?.(asked.at)
		// The click's receipt goes out below, before anything waiting for idle runs.
		queueMicrotask(() => this.wakeIdle())
		const next = this.next
		const path = this.path
		const cancelled = this.cancelled
		this.cancelled = false
		try {
			this.host.outcome?.(outcome)
		} catch {
			// Receipt diagnostics cannot suppress verification or the next step.
		}
		const observed = (outcome === 'reported' || outcome === 'activated') && this.host.sameTarget()
		// A task that ran, confirmed or not, may have changed the screen, so every older picture of it is
		// stale. Only one that sent nothing leaves them standing.
		if (outcome !== 'refused' && outcome !== 'outdated' && this.host.sameTarget())
			this.host.effectObserved?.()
		// The peer's receipt says whether its command ran. The next picture shows the
		// effect. A cancelled or uncertain press gets no receipt, so that it never
		// invites an automatic retry.
		const status =
			outcome === 'reported' || outcome === 'delivered'
				? 'succeeded'
				: outcome === 'refused'
					? 'failed'
					: undefined
		if (click && status && this.host.sameTarget()) this.tell({ ...click, status })
		// Held back for the person's own input: nothing went out, and the picture it was aimed on is old.
		const outdated = outcome === 'outdated'
		if (outdated) {
			if (click && this.host.sameTarget())
				this.tell({ ...click, status: 'skipped', code: 'stale_context' })
			if (command) this.never(command)
			if (path?.command) {
				this.never(path.command)
				path.command = undefined
			}
		}
		// The text command is answered the same way, and an app it opened counts as done. A route
		// answers once it completes, or as failed when its very first step was refused.
		const done = status ?? (outcome === 'activated' && !path ? 'succeeded' : undefined)
		// A task the person stopped, as by Escape that the engine read, is interrupted by them. A
		// correction of this session's own is not that.
		const byPerson = cancelled || (outcome === 'cancelled' && !next?.replace)
		if (command && done) this.answer(command, done)
		else if (command && !outdated) this.cut(command, byPerson)
		// What may have run only in part is never said to be unrun.
		if (click && !status && !outdated) {
			if (outcome !== 'activated') this.cut(click, byPerson)
			else if (this.host.sameTarget()) this.tell({ ...click, status: 'succeeded' })
		}
		if (path?.first && outcome === 'refused' && path.command) {
			this.answer(path.command, 'failed')
			path.command = undefined
		}
		if (path && this.path === path) {
			const app = path.app ?? activatedApp
			const verified =
				!cancelled &&
				observed &&
				!located &&
				(path.app ? outcome === 'reported' : outcome === 'activated')
			if (path.remaining.length) {
				// Keep the step withdrawable through the same handoff as a queued
				// utterance. Only a verified launch can supply a new application.
				queueMicrotask(() => {
					if (this.path !== path || this.closed) return
					const now = performance.now()
					if (
						!verified ||
						!foregroundName(app) ||
						now >= path.deadline ||
						!this.host.navigation ||
						!this.host.current() ||
						!this.host.sameTarget() ||
						this.host.reviewing() ||
						this.host.busy()
					) {
						this.finishNavigation(false, false, byPerson)
						return this.host.expired()
					}
					const [label, ...remaining] = path.remaining
					this.path = {
						app,
						remaining,
						until: path.until,
						deadline: Math.min(path.until, now + handoffMs),
						...(path.command ? { command: path.command } : {}),
					}
					void this.begin(foregroundClick(label, app)).catch(() => undefined)
				})
				return
			}
			this.finishNavigation(verified, false, byPerson)
		}
		if (!next) return
		// Keep the slot revocable through handoff. A pause, permission prompt
		// or picture gap can still invalidate it before this microtask runs.
		queueMicrotask(() => {
			if (this.closed || this.next !== next) return
			this.next = undefined
			// Activation can change every pixel, and a refused or outdated task did nothing that was
			// asked. A separately spoken request that points at nothing resolves its target afresh. One
			// of the same turn as a refused task was part of it, and the person's own input, which
			// outdates a task, stops what was asked before it too.
			const goesOn =
				outcome === 'reported' ||
				outcome === 'delivered' ||
				(!next.point &&
					((outcome === 'refused' && next.asked.turn !== asked.turn) ||
						(outcome === 'outdated' && next.asked.begunAt > (this.host.personAt?.() ?? 0)) ||
						(outcome === 'activated' && !path && !located)))
			// It never ran: each of its commands is answered so, and what was planned on it having run,
			// as words for a field it was to click, is not sent.
			const abandon = () => {
				this.withdraw(next)
				this.host.missed?.(next.asked.at)
				this.host.dropped?.(next.task)
				this.host.expired()
			}
			// Stopped, as by Escape that the engine read first: nothing of what waited is asked for again.
			if ((outcome === 'cancelled' || cancelled) && !next.replace) {
				const queued = next.point
				if (queued?.clickId && !queued.following)
					this.cut({ sessionId: queued.screenId, commandId: queued.clickId }, true)
				if (next.command) this.cut(next.command, true)
				return this.host.expired()
			}
			// It was asked for on its own: where it cannot go on, the person is told, not only the model.
			if (next.replace ? outcome !== 'cancelled' : !goesOn) return abandon()
			// Only what points at the screen grows old while the task before it runs. A request that points
			// at nothing keeps its place however long that takes; its deadline only lets a newer one in.
			if (next.point && (performance.now() >= next.deadline || !selectionCurrent(next.point)))
				return abandon()
			if (
				(next.named && !this.host.navigation) ||
				!this.submit(next.task, false, next.point, next.command, next.asked)
			)
				abandon()
		})
	}

	private stage(stage: 'started' | 'stopped' | 'complete') {
		try {
			this.host.navigationStage?.(stage)
		} catch {
			// A diagnostic cannot dispatch, retry or interrupt an operation.
		}
	}

	private finishNavigation(complete: boolean, silent = false, byPerson = false) {
		const path = this.path
		if (!path) return
		this.path = undefined
		this.stage(complete ? 'complete' : 'stopped')
		if (!path.command || silent) return
		if (complete) this.answer(path.command, 'succeeded')
		else this.cut(path.command, byPerson)
	}

	/** A queued request that never started. */
	private withdraw(next: NonNullable<LiveScreenSession['next']>) {
		this.skipQueuedClick(next.point)
		if (next.command) this.never(next.command)
	}

	/** The service took these commands back. A queued task one of them asked for never starts. True
	 * when one of them started the task that runs, which then ends with it. */
	takeBack(commandIds: readonly string[]): boolean {
		const named = (command: Pick<ScreenClickResult, 'commandId'> | undefined) =>
			!!command && commandIds.includes(command.commandId)
		const queued = this.next
		const clickId = queued?.point?.clickId
		if (queued && (named(queued.command) || (!!clickId && commandIds.includes(clickId)))) {
			this.next = undefined
			this.withdraw(queued)
		}
		return this.running && [this.command, this.click, this.path?.command].some(named)
	}

	/** Its task never started. With an input of the command already out, it is not said to be unrun. */
	private never(command: TextCommand) {
		if (command.inputSent) return this.cut(command)
		if (this.closed || !this.host.sameTarget()) return
		const { sessionId, commandId } = command
		this.tell({ sessionId, commandId, status: 'skipped', code: 'stale_context' })
	}

	/** Stopped, or ended with no result: it may have run in part, so it is never said to be unrun.
	 * Interrupted only where the person stopped it; otherwise failed, with what to look at. */
	private cut({ sessionId, commandId }: TextCommand, byPerson = false) {
		if (this.closed || !this.host.sameTarget()) return
		this.tell(
			byPerson
				? { sessionId, commandId, status: 'interrupted', code: 'user_input' }
				: {
						sessionId,
						commandId,
						status: 'failed',
						code: 'execution_failed',
						output: UNFINISHED,
						reason: UNFINISHED,
					},
		)
	}

	/** A command answered here is not answered again by an Escape read a moment later. */
	private tell(result: ScreenClickResult) {
		this.ended?.commandIds.delete(result.commandId)
		this.host.clickResult?.(result)
	}

	/** One result for the text command, only while the same screen is shared. A refused step is
	 * failed with execution_failed: nothing went out, so another way is safe to try. A command one of
	 * whose inputs went out before its task (`inputSent`) is failed too, and says so. Only a step
	 * that ran has a clock. */
	private answer(command: TextCommand, status: 'succeeded' | 'failed') {
		if (this.closed || !this.host.sameTarget()) return
		if (status === 'failed' && command.inputSent) return this.cut(command)
		this.tell({
			sessionId: command.sessionId,
			commandId: command.commandId,
			status,
			...(status === 'failed'
				? { code: 'execution_failed' as const }
				: { timestamp: monotonicSeconds() }),
		})
	}

	/** Only a queued, never dispatched press can be known to have expired.
	 * A missing receipt for an in-flight press is not evidence of a skip. */
	private skipQueuedClick(point?: LiveScreenPoint) {
		if (
			!point?.clickId ||
			point.following ||
			!this.host.current() ||
			!this.host.sameTarget() ||
			this.host.reviewing()
		)
			return
		this.tell({
			sessionId: point.screenId,
			commandId: point.clickId,
			status: 'skipped',
		})
	}

	/** The commands waiting for a result of the task at hand: its own, its route's and the queued one. */
	private unanswered(click = this.click, command = this.command): Set<string> {
		const queued = this.next?.point
		const waiting = [
			click,
			command,
			this.path?.command,
			this.next?.command,
			queued?.clickId && !queued.following
				? { sessionId: queued.screenId, commandId: queued.clickId }
				: undefined,
		]
		const ids = new Set<string>()
		for (const one of waiting) {
			if (!one) continue
			this.sessionId = one.sessionId
			ids.add(one.commandId)
		}
		return ids
	}

	/** The person pressed Escape: what runs or waits here ends at once, and each of its commands is
	 * answered, once, as interrupted by their input. */
	escape() {
		const commandIds = this.unanswered()
		const ended = this.ended
		this.ended = undefined
		if (ended && performance.now() - ended.at <= ESCAPE_LATE_MS)
			for (const commandId of ended.commandIds) commandIds.add(commandId)
		const sessionId = this.sessionId
		// Forgotten before the task is stopped, so that its end answers nothing more.
		this.interrupt(true)
		if (this.closed || !this.host.sameTarget()) return
		for (const commandId of commandIds)
			this.host.clickResult?.({ sessionId, commandId, status: 'interrupted', code: 'user_input' })
	}

	clearPending() {
		const next = this.next
		this.next = undefined
		this.finishNavigation(false)
		if (next) this.withdraw(next)
	}

	pictureGap() {
		if (this.located) this.interrupt()
		else {
			this.finishNavigation(false)
			if (this.next?.point || this.next?.named) this.clearPending()
		}
	}

	/** `silent` when the caller answers the commands itself, or nobody is left to hear. */
	private reset(silent = false, byPerson = false) {
		const { click, command, holding } = this
		this.holding = false
		this.revision++
		this.located = false
		this.click = undefined
		this.command = undefined
		this.running = false
		const next = this.next
		this.next = undefined
		// One that was never handed over did nothing, unless the person stopped it.
		// A later step of a route: its first ones went out.
		const unstarted = holding && !byPerson && (!this.path || this.path.first === true)
		if (!silent) {
			if (unstarted) {
				const own = command ?? this.path?.command
				if (click) this.tell({ ...click, status: 'skipped', code: 'stale_context' })
				if (own) this.never(own)
			} else {
				if (click) this.cut(click, byPerson)
				if (command) this.cut(command, byPerson)
			}
			// The queued one never ran: stopped by the person it is not asked for again, and otherwise
			// it is stale.
			const queued = next?.point
			if (queued?.clickId && !queued.following) {
				const click = { sessionId: queued.screenId, commandId: queued.clickId }
				if (byPerson) this.cut(click, true)
				else if (!this.closed && this.host.sameTarget())
					this.tell({ ...click, status: 'skipped', code: 'stale_context' })
			}
			if (next?.command && byPerson) this.cut(next.command, true)
			else if (next?.command) this.never(next.command)
		}
		this.finishNavigation(false, silent || unstarted, byPerson)
		this.wakeIdle()
	}

	/** `byPerson`: they stopped it, as by Stop or by saying so. */
	interrupt(silent = false, byPerson = false) {
		const owned = this.running
		this.reset(silent, byPerson)
		if (owned && this.host.busy()) this.host.halt()
	}

	close() {
		this.closed = true
		this.interrupt(true)
	}
}
