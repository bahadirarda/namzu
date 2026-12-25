/**
 * Plays the pointer server's rows as gestures, one row per control tick.
 *
 * This follows the Python client's `StepPlayer` and `MousePolicy` (`vla_client/session.py`
 * from line 454, `vla_client/screen.py` from line 61) with one difference that is the point of
 * it: nothing here moves or presses anything. A row only says where Namzu's virtual pointer is
 * and which gesture is due, and the caller sends a gesture through its own guarded input path.
 *
 * Gestures, in display points of the capture rectangle:
 * - a row without a press or a wheel turn moves the virtual pointer only (`move`);
 * - a left press released within the same step is one `click` at the press point;
 * - a wheel turn is a `scroll` of whole lines.
 *
 * A double click, a right click and a held button have no input path yet. A held button is a
 * press still down when its step ends, one that moves before its release (a drag), one held for
 * longer than a click (a long press), or one with a wheel turn while it is down. A step that
 * holds any of them is refused whole when it arrives, before any of its rows plays, and comes
 * back as an `unsupported` stop that ends the step. None of them ever turns into a plain click.
 * A second click soon after an earlier one is the session's to refuse: only it knows when a
 * click was actually sent.
 *
 * Scrolling, from the Dexter source: the row's wheel value counts only from `scroll_threshold`
 * (`screen.py:120`), is multiplied by `scroll_gain` into an accumulator and leaves it in whole
 * ticks (`screen.py:102-103`). The macOS adapter posts those ticks as they are, in LINE units,
 * one wheel (`dexter_adapter_mac/desktop.py:257-259`,
 * `CGEventCreateScrollWheelEvent(None, kCGScrollEventUnitLine, 1, ticks)`), and its tool
 * schema says "Negative scrolls down" (`dexter_mcp/tools.py:165`). So `lines` is positive for
 * up, one per tick. The source defines no pixel factor; a caller whose wheel input takes
 * pixels must convert lines itself.
 */
import type { PlayNumbers, Rect, Row } from './protocol.js'

/**
 * A button counts as down above this (`screen.py:122`, strictly above). The model was trained
 * with it and the server decodes its gestures with it, so the session refuses a server that
 * serves another.
 */
export const BUTTON_THRESHOLD = 0.5

/** A point in global display points, whole numbers as the Python client's `ScreenPoint`. */
export interface DisplayPoint {
	readonly x: number
	readonly y: number
}

export type PointerGesture =
	| { readonly kind: 'move'; readonly at: DisplayPoint }
	| { readonly kind: 'click'; readonly at: DisplayPoint }
	/** Whole wheel lines. Positive is up. */
	| { readonly kind: 'scroll'; readonly at: DisplayPoint; readonly lines: number }

export type UnsupportedGesture = 'double_click' | 'right_click' | 'hold'

export type PlayerStop =
	| {
			readonly kind: 'unsupported'
			readonly gesture: UnsupportedGesture
			readonly at: DisplayPoint
	  }
	/** The model pressed or scrolled outside the view it was given. */
	| { readonly kind: 'outside_view'; readonly at: DisplayPoint }

/** `release`: the step ends with the first button release. `status`: when the model says so. */
export type EndRule = 'release' | 'status'

export interface StepPlayerOptions {
	/** What the server captures, from `view_set`. Rows are fractions of it. */
	readonly capture: Rect
	/** What was asked for. A press or wheel turn outside it ends the step. */
	readonly view: Rect
	/** The server's numbers. The button threshold is always `BUTTON_THRESHOLD`. */
	readonly play: PlayNumbers
	readonly requestStride: number
	readonly endRule: EndRule
	/** Where the virtual pointer is when the step starts. */
	readonly start: DisplayPoint
	/**
	 * The most rows a click keeps the button down. Dexter's CLICK presses one row
	 * (`dexter_model/policy.py:215-237`); a longer press is a long press, not a click.
	 */
	readonly maxPressRows: number
}

/** What a step's rows are, as far as the next request goes. */
export interface PlayedSteps {
	readonly rows: readonly Row[]
	readonly firstFrameId: number
	readonly readFrameId: number
}

interface Step {
	readonly start: number
	readonly source: PlayedSteps
}

function end(step: Step): number {
	return step.start + step.source.rows.length
}

/** Python's `round`, half to even, so a point lands where the Python client puts it. */
function roundHalfEven(value: number): number {
	const floor = Math.floor(value)
	const diff = value - floor
	if (diff > 0.5) return floor + 1
	if (diff < 0.5) return floor
	return floor % 2 === 0 ? floor : floor + 1
}

const clamp01 = (value: number) => Math.min(Math.max(value, 0), 1)

/** `norm_to_screen`, `screen.py:61`. */
export function normToScreen(x: number, y: number, rect: Rect): DisplayPoint {
	const px = roundHalfEven(rect.x + clamp01(x) * rect.w)
	const py = roundHalfEven(rect.y + clamp01(y) * rect.h)
	return { x: Math.min(px, rect.x + rect.w - 1), y: Math.min(py, rect.y + rect.h - 1) }
}

/** `screen_to_norm`, `screen.py:67`. */
export function screenToNorm(point: DisplayPoint, rect: Rect): readonly [number, number] {
	return [clamp01((point.x - rect.x) / rect.w), clamp01((point.y - rect.y) / rect.h)]
}

/** A display point in device pixels, for an input path that takes them. */
export function toDevicePixels(point: DisplayPoint, scale: number): DisplayPoint {
	if (!Number.isFinite(scale) || scale <= 0)
		throw new RangeError('the display scale must be above 0')
	return { x: point.x * scale, y: point.y * scale }
}

/** `presses_twice`, `session.py:470`: a step that presses a button twice is not cut short. */
function pressesTwice(rows: readonly Row[]): boolean {
	for (const column of [2, 3] as const) {
		let before = false
		let presses = 0
		for (const row of rows) {
			const now = row[column] >= BUTTON_THRESHOLD
			if (now && !before) presses++
			before = now
		}
		if (presses >= 2) return true
	}
	return false
}

const same = (a: DisplayPoint, b: DisplayPoint) => a.x === b.x && a.y === b.y

const unsupported = (gesture: UnsupportedGesture, at: DisplayPoint): PlayerStop => ({
	kind: 'unsupported',
	gesture,
	at,
})

export class StepPlayer {
	private steps: Step[] = []
	private lastRequestFrame: number | undefined
	private requested: number[] = []
	private awaitingStep = false
	private requestAfter = 0
	private lastObservedFrame = -1
	private lastTickedFrame = -1
	private ending = false
	private leftDown = false
	private scrollAccumulator = 0
	private unreportedScroll = 0
	private held: readonly [number, number] | undefined
	private pressPoint: DisplayPoint | undefined
	private here: DisplayPoint
	private stopped: PlayerStop | undefined
	private didRelease = false
	/** Where the last queued step ends, so taking a step costs the same however many are queued. */
	private queuedEnd = 0

	constructor(private readonly options: StepPlayerOptions) {
		const { capture, view, requestStride, maxPressRows } = options
		for (const rect of [capture, view])
			if (!(rect.w >= 1 && rect.h >= 1)) throw new RangeError('a rect needs a positive size')
		if (!Number.isSafeInteger(requestStride) || requestStride < 1)
			throw new RangeError('the request stride is a whole number from 1')
		if (!Number.isSafeInteger(maxPressRows) || maxPressRows < 1)
			throw new RangeError('a click holds the button for a whole number of rows from 1')
		this.here = options.start
	}

	/** Where the virtual pointer is now. */
	get position(): DisplayPoint {
		return this.here
	}

	/** The first button release, under the `release` rule. */
	get released(): boolean {
		return this.didRelease
	}

	get stop(): PlayerStop | undefined {
		return this.stopped
	}

	/**
	 * A step arrived at `frame`. It plays after the steps still queued. A step that holds a
	 * gesture without an input path is refused whole, and nothing of it plays.
	 */
	take(source: PlayedSteps, frame: number): { readonly end: number } | PlayerStop {
		const refused = this.refusal(source.rows)
		if (refused) {
			this.stopped = refused
			return refused
		}
		const step: Step = { start: Math.max(frame, this.queuedEnd), source }
		this.steps = this.steps.filter((kept) => end(kept) > frame)
		this.steps.push(step)
		this.queuedEnd = end(step)
		this.awaitingStep = false
		this.requestAfter = this.nextRequest(step)
		return { end: this.queuedEnd }
	}

	/**
	 * The gesture a whole step makes with the buttons, read before any row plays. Every step
	 * starts with both buttons up: a step that would leave one down is refused, so none ever is.
	 * The rows are read as sent, before any dead zone, so a press that wobbles is refused too.
	 */
	private refusal(rows: readonly Row[]): PlayerStop | undefined {
		const { capture, maxPressRows } = this.options
		const at = (row: Row) => normToScreen(row[0], row[1], capture)
		const right = rows.find((row) => row[3] > BUTTON_THRESHOLD)
		if (right) return unsupported('right_click', at(right))
		let pressedAt: DisplayPoint | undefined
		let firstPress: DisplayPoint | undefined
		let presses = 0
		let downRows = 0
		for (const row of rows) {
			if (!(row[2] > BUTTON_THRESHOLD)) {
				pressedAt = undefined
				downRows = 0
				continue
			}
			if (!pressedAt) {
				pressedAt = at(row)
				firstPress ??= pressedAt
				presses++
			}
			downRows++
			const moved = !same(at(row), pressedAt)
			const turnsWheel = this.wanted(row).scroll !== 0
			// A drag, a long press, or a wheel turn with the button down.
			if (moved || downRows > maxPressRows || turnsWheel) return unsupported('hold', pressedAt)
		}
		if (firstPress && presses >= 2) return unsupported('double_click', firstPress)
		if (pressedAt) return unsupported('hold', pressedAt)
		return undefined
	}

	/** `Step.next_request`, `session.py:463`. */
	private nextRequest(step: Step): number {
		const { rows, firstFrameId, readFrameId } = step.source
		if (pressesTwice(rows)) return end(step)
		return step.start + Math.max(1, rows.length - (firstFrameId - readFrameId))
	}

	/** No request after this: the step is ending once its rows have played. */
	endRequests(): void {
		this.ending = true
	}

	/**
	 * The gestures due at `frame`, in order. Frames that were skipped play only their presses
	 * and wheel turns, as in `StepPlayer.tick` (`session.py:528`).
	 */
	tick(frame: number): PointerGesture[] {
		if (frame <= this.lastTickedFrame)
			throw new RangeError(`frame ${frame} is not after the last tick`)
		const gestures: PointerGesture[] = []
		const missedFrom = this.lastTickedFrame + 1
		this.lastTickedFrame = frame
		for (let missed = missedFrom; missed < frame; missed++) {
			const row = this.plan(missed)
			if (row && this.hasInput(row)) this.execute(row, gestures)
			if (this.didRelease || this.stopped) return gestures
		}
		const row = this.plan(frame)
		if (row && !this.stopped) this.execute(row, gestures)
		return gestures
	}

	private plan(frame: number): Row | undefined {
		const step = this.steps.find((s) => s.start <= frame && frame < end(s))
		if (!step) return undefined
		const row = step.source.rows[frame - step.start]
		if (!row) return undefined
		// `CursorExecutor` with the server's dead zone (0 for this model).
		const planned = [row[0], row[1]] as const
		const radius = this.options.play.cursorDeadzone
		if (radius > 0 && this.held) {
			const dx = planned[0] - this.held[0]
			const dy = planned[1] - this.held[1]
			if (dx * dx + dy * dy < radius * radius)
				return [this.held[0], this.held[1], row[2], row[3], row[4]]
		}
		this.held = planned
		return row
	}

	private wanted(row: Row) {
		const { scrollThreshold } = this.options.play
		return {
			left: row[2] > BUTTON_THRESHOLD,
			right: row[3] > BUTTON_THRESHOLD,
			scroll: Math.abs(row[4]) >= scrollThreshold ? row[4] : 0,
		}
	}

	private hasInput(row: Row): boolean {
		const wanted = this.wanted(row)
		return this.leftDown || wanted.left || wanted.right || wanted.scroll !== 0
	}

	private execute(row: Row, gestures: PointerGesture[]): void {
		const wanted = this.wanted(row)
		const { capture, view, play, endRule } = this.options
		if (wanted.right) {
			// Refused when its step arrived; never reached. Kept so no path can press it.
			this.stopped = unsupported('right_click', normToScreen(row[0], row[1], capture))
			return
		}
		const released = this.leftDown && !wanted.left
		const pressed = wanted.left && !this.leftDown
		this.leftDown = wanted.left
		this.scrollAccumulator += wanted.scroll * play.scrollGain
		const ticks = Math.trunc(this.scrollAccumulator)
		this.scrollAccumulator -= ticks
		if (Math.abs(wanted.scroll) > Math.abs(this.unreportedScroll))
			this.unreportedScroll = wanted.scroll
		// A release happens where the press was (`session.py:556-557`).
		const at = released && this.pressPoint ? this.pressPoint : normToScreen(row[0], row[1], capture)
		if (wanted.left || ticks !== 0) {
			const inside =
				at.x >= view.x && at.x < view.x + view.w && at.y >= view.y && at.y < view.y + view.h
			if (!inside) {
				this.stopped = { kind: 'outside_view', at }
				return
			}
		}
		if (!same(at, this.here)) {
			this.here = at
			gestures.push({ kind: 'move', at })
		}
		if (pressed) {
			this.pressPoint = at
			gestures.push({ kind: 'click', at })
		}
		if (ticks !== 0) gestures.push({ kind: 'scroll', at, lines: ticks })
		if (released) {
			this.pressPoint = undefined
			if (endRule === 'release') this.didRelease = true
		}
	}

	/**
	 * The state the server reads for `frame`, and whether this frame asks for the next step
	 * (`StepPlayer.observe` and `request_due`, `session.py:599` and `:621`). The buttons read as
	 * a real mouse would: down on the frame of a press, up from its release.
	 */
	observe(frame: number): { readonly state: Row; readonly request: boolean } {
		if (frame <= this.lastObservedFrame)
			throw new RangeError(`frame ${frame} is not after the last observation`)
		this.lastObservedFrame = frame
		const request = this.requestDue(frame)
		if (request) {
			this.requested.push(frame)
			this.lastRequestFrame = frame
			this.awaitingStep = true
		}
		const [x, y] = screenToNorm(this.here, this.options.capture)
		const scroll = this.unreportedScroll
		this.unreportedScroll = 0
		return { state: [x, y, this.leftDown ? 1 : 0, 0, scroll], request }
	}

	/** A request that could not be sent does not hold the next one back. */
	requestDropped(frame: number): void {
		this.requested = this.requested.filter((f) => f !== frame)
		let latest: number | undefined
		for (const f of this.requested) if (latest === undefined || f > latest) latest = f
		this.lastRequestFrame = latest
		if (!this.requested.some((later) => later > frame)) this.awaitingStep = false
	}

	private requestDue(frame: number): boolean {
		if (this.ending) return false
		if (this.lastRequestFrame === undefined) return true
		return (
			!this.awaitingStep &&
			frame >= this.requestAfter &&
			frame - this.lastRequestFrame >= this.options.requestStride
		)
	}
}
