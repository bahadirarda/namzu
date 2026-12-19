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
	clickResult?(result: ScreenClickResult): void
	/** Invalidate pre-effect images without interrupting the completed command. */
	effectObserved?(): void
	current(): boolean
	sameTarget(): boolean
	busy(): boolean
	reviewing(): boolean
	run(task: string, point?: LiveScreenPoint): Promise<void>
	halt(): void
	expired(): void
}

// One explicit two-step goal. Never infer a click from a lookup, an app
// mention, a partial command or a label found in the previous picture.
function navigation(task: string) {
	if (task.length > 200 || /[\p{C}\p{Zl}\p{Zp}]/u.test(task)) return
	const match =
		/^Launch ([\p{L}\p{N}][\p{L}\p{N}-]*(?: [\p{L}\p{N}-]+){0,3})(?:,? then| and) click "(\p{L}[\p{L}\p{M}\p{N} .&()_+’'\u002d…]{0,95})"\.?$/iu.exec(
			task,
		)
	if (!match || match[1].length > 64 || match[2] !== match[2].trim()) return
	if (
		/(?:^|[ -])(?:and|or|not|never|without|instead|if|then|with|the|in|on|from|button|menu|window|tab|file|folder|result|row|item|icon|first|last|next|previous|selected|highlighted|visible|link|document|panel|ve|veya|sonra)(?:$|[ -])/iu.test(
			match[1],
		)
	)
		return
	return { launch: `Launch ${match[1]}.`, label: match[2] }
}

export class LiveScreenSession {
	private located = false
	private click?: Pick<ScreenClickResult, 'sessionId' | 'commandId'>
	private running = false
	private closed = false
	private revision = 0
	private next?: {
		task: string
		afterActivation?: true
		deadline: number
		replace: boolean
		point?: LiveScreenPoint
	}

	constructor(private readonly host: LiveHost) {}

	get working() {
		return this.running && !this.closed
	}

	/** Only one *new* utterance may wait. Never drop a user request to make room. */
	submit(task: string, replace = false, point?: LiveScreenPoint): boolean {
		if (point && !selectionCurrent(point)) return false
		if (this.closed || !this.host.current() || !this.host.sameTarget() || this.host.reviewing())
			return false
		if (this.running) {
			// The task may already have ended while its terminal receipt waits for
			// host idle. Stopping now would discard that receipt, not cancel work.
			if (replace && !this.host.busy()) {
				this.clearPending()
				return false
			}
			const pending = this.next
			if (pending && !replace) {
				const expired =
					performance.now() >= pending.deadline ||
					(pending.point && Date.now() >= pending.point.expiresAt)
				if (pending.replace || !expired) return false
				this.skipQueuedClick(pending.point)
			}
			this.next = {
				task,
				deadline: performance.now() + 4000,
				replace,
				point,
			}
			if (replace) this.host.halt()
			return true
		}
		if (this.next || this.host.busy() || replace) return false
		// The private session already paints dispatch errors. The synchronous
		// return value confirms admission only, never execution.
		const plan = this.host.navigation && !point ? navigation(task) : undefined
		if (plan)
			this.next = {
				task: plan.label,
				afterActivation: true,
				deadline: performance.now() + 4000,
				replace: false,
			}
		void this.begin(plan?.launch ?? task, point).catch(() => undefined)
		return true
	}

	/** A person already approved this exact proposal. Own it for interruption
	 * and completion just like a direct turn, without granting direct mode. */
	async reviewed(task: string, point?: LiveScreenPoint) {
		if (
			this.closed ||
			this.running ||
			this.next ||
			this.host.busy() ||
			this.host.reviewing() ||
			(point && (!this.host.sameTarget() || !selectionCurrent(point)))
		)
			return false
		await this.begin(task, point)
		return true
	}

	private async begin(task: string, point?: LiveScreenPoint) {
		this.running = true
		this.located = !!point
		this.click =
			point?.clickId && !point.following
				? { sessionId: point.screenId, commandId: point.clickId }
				: undefined
		// run() paints running synchronously. Its promise acknowledges dispatch,
		// never completion or success. Only the private host can settle this turn.
		const token = ++this.revision
		try {
			await (point ? this.host.run(task, point) : this.host.run(task))
		} catch (error) {
			if (this.revision === token) this.reset()
			throw error
		}
	}

	/** Called by the host on task completion, including cancellation and failure. */
	settled(outcome: TaskOutcome, activatedApp?: string) {
		if (!this.running || this.host.busy()) return
		const located = this.located
		this.running = false
		this.located = false
		const click = this.click
		this.click = undefined
		const next = this.next
		if ((outcome === 'reported' || outcome === 'activated') && this.host.sameTarget())
			this.host.effectObserved?.()
		// Only the private operator can report a verified effect. A cancelled or
		// uncertain press must never invite an automatic retry by the peer.
		if (click && outcome === 'reported' && this.host.sameTarget())
			this.host.clickResult?.({ ...click, status: 'succeeded' })
		if (!next) return
		// Keep the slot revocable through handoff. A pause, permission prompt
		// or picture gap can still invalidate it before this microtask runs.
		queueMicrotask(() => {
			if (this.closed || this.next !== next) return
			this.next = undefined
			// Activation can change every pixel. A separately spoken request
			// can resolve its target afresh, but never reuse an earlier point.
			const completed =
				outcome === 'reported' || (outcome === 'activated' && !located && !next.point)
			if (next.replace ? outcome !== 'cancelled' : !completed) return this.host.expired()
			if (performance.now() >= next.deadline || (next.point && !selectionCurrent(next.point))) {
				this.skipQueuedClick(next.point)
				return this.host.expired()
			}
			let task = next.task
			if (next.afterActivation) {
				// Never substitute the spoken app alias or parse a model's answer.
				// The CLI resolves the label again in this foreground app alone.
				if (
					outcome !== 'activated' ||
					located ||
					!activatedApp ||
					activatedApp !== activatedApp.trim() ||
					!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(activatedApp)
				)
					return this.host.expired()
				task = `Click "${next.task}" in foreground "${activatedApp}".`
			}
			if (!this.submit(task, false, next.point)) this.host.expired()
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
		this.host.clickResult?.({
			sessionId: point.screenId,
			commandId: point.clickId,
			status: 'skipped',
		})
	}

	clearPending() {
		this.next = undefined
	}

	pictureGap() {
		if (this.located) this.interrupt()
		else if (this.next?.point || this.next?.afterActivation) this.clearPending()
	}

	private reset() {
		this.revision++
		this.located = false
		this.click = undefined
		this.running = false
		this.next = undefined
	}

	interrupt() {
		const owned = this.running
		this.reset()
		if (owned && this.host.busy()) this.host.halt()
	}

	close() {
		this.closed = true
		this.interrupt()
	}
}
