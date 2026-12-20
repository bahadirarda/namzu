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
	current(): boolean
	sameTarget(): boolean
	busy(): boolean
	reviewing(): boolean
	run(task: string, point?: LiveScreenPoint): Promise<void>
	halt(): void
	expired(): void
}

const handoffMs = 4_000
// A cold app can take longer to enter the foreground than an in-app step.
const launchHandoffMs = 8_000
const navigationMs = 12_000

// Keep qualified targets and consequential controls in the normal task
// path. The CLI still validates and resolves every foreground label.
const reviewWords = new Set(
	[
		'a an the this that it here there current selected highlighted other above below top bottom left right',
		'first second third fourth fifth sixth seventh eighth ninth tenth last next previous visible',
		'in on at with using from or and then if not never without instead again twice please after before',
		'unless when while until once except but',
		'result row file folder icon document panel click press type mouse pointer cursor namzu',
		'delete remove clear erase discard reset trash send submit post publish save share call dial',
		'buy purchase order checkout pay payment transfer subscribe install download upload run execute',
		'confirm approve allow authorize accept agree continue apply yes ok close quit cancel',
		'login logout log signin sign enter return disable enable grant revoke access block report',
		'password passcode pin secret credentials',
		'bu şu o son diğer seçili önceki sonraki ilk ikinci üçüncü dördüncü beşinci',
		've veya ile sonra sakın değil tekrar bas tıkla eğer fare imleç açma açmadan',
		'sil kaldır temizle sıfırla gönder paylaş yayınla yayımla kaydet satın öde aktar abone',
		'yükle indir kur çalıştır onayla izin kabul devam uygula evet tamam kapat iptal giriş çıkış şifre parola',
	].flatMap((line) => line.split(' ')),
)

function plainName(text: string, app: boolean) {
	if (text !== text.trim() || text.includes('  ')) return
	const normal = text.normalize('NFKC').replaceAll('İ', 'i').toLowerCase()
	const words = normal.match(/[\p{L}\p{M}\p{N}]+/gu)
	if (
		!words ||
		words.some(
			(word) => reviewWords.has(word) || /^(?:e\d+|\d+(?:st|nd|rd|th))$|(?:daki|deki)$/u.test(word),
		) ||
		((app || words.length === 1) &&
			words.some((word) => /^(?:button|menu|window|tab|item|link|sekme|düğme|buton)$/u.test(word)))
	)
		return
	return normal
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
	const launch = /^Launch ([\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+)*)(,? then| and) (click ".+")$/iu.exec(
		line.replace(/^Open (?:the )?([^"]+) app(?=(?:,? then| and) click ")/iu, 'Launch $1'),
	)
	if (launch && launch[1].split(' ').length > 4) return
	const scoped = /^Click (".+") in foreground "([^"]+)"$/u.exec(line)
	const app = launch?.[1] ?? scoped?.[2]
	if (!foregroundName(app) || !plainName(app, true)) return
	const parts = (launch?.[3] ?? `click ${scoped?.[1]}`).split(/(?<="),? then (?=click ")/iu)
	if (parts.length > 5) return
	if (launch && parts.length > 1 && launch[2].toLowerCase() === ' and') return
	const labels: string[] = []
	const seen = new Set<string>()
	for (const part of parts) {
		const label = /^click "(\p{L}[\p{L}\p{M}\p{N} .&()_+’'\u002d…]{0,95})"$/iu.exec(part)?.[1]
		if (!label || label.length > 96) return
		const key = plainName(label, false)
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
 * of newly resolved controls or attach a previous point to navigation. */
export function canReviewNavigation(task: string, point?: LiveScreenPoint): boolean {
	const plan = navigation(task)
	return !plan || (!point && plan.labels.length === 1)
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

interface Navigation {
	/** Absent until a launch has yielded a verified foreground name. */
	app?: string
	remaining: string[]
	deadline: number
	until: number
}

export class LiveScreenSession {
	private located = false
	private click?: Pick<ScreenClickResult, 'sessionId' | 'commandId'>
	private running = false
	private closed = false
	private revision = 0
	private path?: Navigation
	private next?: {
		task: string
		named?: boolean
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
		const plan = navigation(task)
		if (plan && (point || (!this.host.navigation && plan.labels.length > 1))) return false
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
			// The continuation occupies the same single slot as a follow-up.
			// A correction withdraws it before asking the host to cancel.
			if (this.path?.remaining.length && !replace && performance.now() < this.path.deadline)
				return false
			if (replace || this.path?.remaining.length) this.finishNavigation(false)
			this.next = {
				task,
				named: !!plan && this.host.navigation,
				deadline: performance.now() + handoffMs,
				replace,
				point,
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
		let first = task
		if (plan && this.host.navigation) {
			const now = performance.now()
			this.path = {
				app: plan.launch ? undefined : plan.app,
				remaining: plan.launch ? plan.labels : plan.labels.slice(1),
				deadline: now + (plan.launch ? launchHandoffMs : handoffMs),
				until: now + navigationMs,
			}
			first = plan.launch ? `Launch ${plan.app}.` : foregroundClick(plan.labels[0], plan.app)
			this.stage('started')
		}
		void this.begin(first, point).catch(() => undefined)
		return true
	}

	/** A person already approved this exact proposal. Own it for interruption
	 * and completion just like a direct turn, without granting direct mode. */
	async reviewed(task: string, point?: LiveScreenPoint) {
		if (
			this.closed ||
			this.running ||
			this.next ||
			this.path ||
			!canReviewNavigation(task, point) ||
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
		const path = this.path
		try {
			this.host.outcome?.(outcome)
		} catch {
			// Receipt diagnostics cannot suppress verification or the next step.
		}
		const observed = (outcome === 'reported' || outcome === 'activated') && this.host.sameTarget()
		// Input that went out, or may have, makes every older picture of the screen stale.
		const sent = outcome === 'delivered' || (located && outcome === 'unverified')
		if (observed || (sent && this.host.sameTarget())) this.host.effectObserved?.()
		// The peer's receipt says whether its command ran. The next picture shows the
		// effect. A cancelled or uncertain press gets no receipt, so that it never
		// invites an automatic retry.
		const status =
			outcome === 'reported' || outcome === 'delivered'
				? 'succeeded'
				: outcome === 'refused'
					? 'failed'
					: undefined
		if (click && status && this.host.sameTarget()) this.host.clickResult?.({ ...click, status })
		if (path && this.path === path) {
			const app = path.app ?? activatedApp
			const verified =
				observed && !located && (path.app ? outcome === 'reported' : outcome === 'activated')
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
						this.finishNavigation(false)
						return this.host.expired()
					}
					const [label, ...remaining] = path.remaining
					this.path = {
						app,
						remaining,
						until: path.until,
						deadline: Math.min(path.until, now + handoffMs),
					}
					void this.begin(foregroundClick(label, app)).catch(() => undefined)
				})
				return
			}
			this.finishNavigation(verified)
		}
		if (!next) return
		// Keep the slot revocable through handoff. A pause, permission prompt
		// or picture gap can still invalidate it before this microtask runs.
		queueMicrotask(() => {
			if (this.closed || this.next !== next) return
			this.next = undefined
			// Activation can change every pixel. A separately spoken request
			// can resolve its target afresh, but never reuse an earlier point.
			const completed =
				outcome === 'reported' ||
				outcome === 'delivered' ||
				(outcome === 'activated' && !path && !located && !next.point)
			// The queued press depended on one that did not happen. It was never sent.
			if (outcome === 'refused' && !next.replace) this.skipQueuedClick(next.point)
			if (next.replace ? outcome !== 'cancelled' : !completed) return this.host.expired()
			if (performance.now() >= next.deadline || (next.point && !selectionCurrent(next.point))) {
				this.skipQueuedClick(next.point)
				return this.host.expired()
			}
			if ((next.named && !this.host.navigation) || !this.submit(next.task, false, next.point))
				this.host.expired()
		})
	}

	private stage(stage: 'started' | 'stopped' | 'complete') {
		try {
			this.host.navigationStage?.(stage)
		} catch {
			// A diagnostic cannot dispatch, retry or interrupt an operation.
		}
	}

	private finishNavigation(complete: boolean) {
		if (!this.path) return
		this.path = undefined
		this.stage(complete ? 'complete' : 'stopped')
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
		this.finishNavigation(false)
	}

	pictureGap() {
		if (this.located) this.interrupt()
		else {
			this.finishNavigation(false)
			if (this.next?.point || this.next?.named) this.clearPending()
		}
	}

	private reset() {
		this.revision++
		this.located = false
		this.click = undefined
		this.running = false
		this.clearPending()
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
