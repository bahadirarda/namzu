import {
	type RefObject,
	createContext,
	useCallback,
	useContext,
	useEffect,
	useReducer,
	useRef,
	useState,
} from 'react'
import { reducedMotion } from './motion-setting.js'
import {
	type Pace,
	type Run,
	deliverPace,
	flushPace,
	runFadeMs,
	startPace,
	tickPace,
} from './reply-pace.js'

/** How often a streaming reply's text may change what is drawn (Goose's useThrottledStreamingText). */
export const streamingTextInterval = 50

export interface Throttle<T> {
	/** Pass the newest value on now if the interval has passed, otherwise keep it for the end of it. */
	push(value: T): void
	/** Pass the newest value on at once and drop any waiting one. */
	flush(value: T): void
	cancel(): void
}

/** Leading and trailing edge: the first value shows at once, a burst shows its last value when the interval ends. */
export function createThrottle<T>(deliver: (value: T) => void, interval: number): Throttle<T> {
	let last = Number.NEGATIVE_INFINITY
	let waiting: { value: T } | undefined
	let timer: ReturnType<typeof setTimeout> | undefined
	const send = (value: T) => {
		last = Date.now()
		deliver(value)
	}
	const cancel = () => {
		if (timer !== undefined) clearTimeout(timer)
		timer = undefined
		waiting = undefined
	}
	return {
		push(value) {
			const remaining = last + interval - Date.now()
			if (remaining <= 0 && timer === undefined) return send(value)
			waiting = { value }
			if (timer !== undefined) return
			timer = setTimeout(
				() => {
					timer = undefined
					const next = waiting
					waiting = undefined
					if (next) send(next.value)
				},
				Math.max(0, remaining),
			)
		},
		flush(value) {
			cancel()
			send(value)
		},
		cancel,
	}
}

/** A live text that is not paced: at most one change per interval. Once it is not live, the text itself. */
export function useThrottledText(text: string, live: boolean, interval = streamingTextInterval) {
	const [shown, setShown] = useState(text)
	const throttle = useRef<Throttle<string> | undefined>(undefined)
	throttle.current ??= createThrottle(setShown, interval)
	useEffect(() => {
		if (live) throttle.current?.push(text)
		else throttle.current?.flush(text)
	}, [text, live])
	useEffect(() => () => throttle.current?.cancel(), [])
	return live ? shown : text
}

/**
 * Whether a reply drawn now arrived while the person watched: false until the conversation has been
 * drawn once, so stored history and a running reply opened again are not played from their start.
 */
export const ReplyArrivalContext = createContext<{ readonly current: boolean } | null>(null)

/** Whether what `node` ends with is outside the window, so nobody sees it being written. */
function unseen(node: Element | null | undefined): boolean {
	if (!node?.getBoundingClientRect) return false
	const { bottom } = node.getBoundingClientRect()
	const height = node.ownerDocument.defaultView?.innerHeight ?? 0
	return height > 0 && (bottom <= 0 || bottom > height)
}

const pageHidden = () => typeof document !== 'undefined' && document.hidden === true

/** Whether the reader has words of `node` selected. */
function selectedIn(node: Element | null | undefined): boolean {
	const selection = node?.ownerDocument.getSelection?.()
	if (!node || !selection || selection.isCollapsed || !selection.rangeCount) return false
	return selection.getRangeAt(0).intersectsNode(node)
}

/**
 * The text a reply draws. While it is being `writing` it comes in even runs (`reply-pace.ts`) and
 * `runs` names the ones still fading; the moment it stops being written, or the window is hidden,
 * the rest is drawn at once. A live text that is not the one being written changes at most once per
 * `streamingTextInterval`.
 */
export function useReplyText(
	text: string,
	{
		live,
		writing,
		done = false,
		node,
	}: {
		/** The text can still change. */
		live: boolean
		/** This is the newest thing of a running turn. */
		writing: boolean
		/** The model has finished this message, so nothing of it is held back. */
		done?: boolean
		/** Where the text is drawn. */
		node?: RefObject<Element | null>
	},
): { text: string; runs: readonly Run[] | undefined } {
	const arrival = useContext(ReplyArrivalContext)
	const [fresh] = useState(() => arrival?.current === true)
	const throttled = useThrottledText(text, live && !writing)
	const [, redraw] = useReducer((count: number) => count + 1, 0)
	const pace = useRef<Pace | undefined>(undefined)
	const drawn = useRef(false)
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
	// Worked out while drawing, so what follows the reply sees its last run in the same commit.
	const now = Date.now()
	if (writing) {
		pace.current = pace.current
			? deliverPace(pace.current, text, done, now)
			: startPace(text, done, now, fresh && !drawn.current)
		if (pageHidden()) pace.current = flushPace(pace.current, text, now, false)
	} else if (pace.current) pace.current = flushPace(pace.current, text, now, !pageHidden())

	const stop = useCallback(() => {
		if (timer.current !== undefined) clearTimeout(timer.current)
		timer.current = undefined
	}, [])
	// One timer at a time: text arriving faster than the pace must not keep putting a step off.
	const step = useCallback(
		(wait: number) => {
			const take = (after: number) => {
				if (timer.current !== undefined) return
				timer.current = setTimeout(() => {
					timer.current = undefined
					const before = pace.current
					if (!before) return
					const next = tickPace(before, Date.now(), unseen(node?.current))
					pace.current = next.pace
					if (next.pace !== before) redraw()
					else if (next.wait !== undefined) take(next.wait)
				}, after)
			}
			take(wait)
		},
		[node],
	)
	useEffect(() => {
		drawn.current = true
		const state = pace.current
		if (writing && state && state.cursor < state.ceiling) step(25)
		else if (!writing) stop()
	})
	useEffect(() => stop, [stop])
	useEffect(() => {
		if (!writing || typeof document === 'undefined' || !document.addEventListener) return
		const hide = () => {
			const state = pace.current
			if (!document.hidden || !state) return
			stop()
			pace.current = flushPace(state, state.text, Date.now(), false)
			redraw()
		}
		document.addEventListener('visibilitychange', hide)
		return () => document.removeEventListener('visibilitychange', hide)
	}, [writing, stop])
	// A finished reply keeps its spans only until the last of them is full.
	const last = pace.current?.runs.at(-1)?.at
	useEffect(() => {
		if (writing || last === undefined) return
		let timer: ReturnType<typeof setTimeout>
		const clear = () => {
			if (!pace.current) return
			// Drawing the words again without their spans would drop a selection made in them.
			if (selectedIn(node?.current)) {
				timer = setTimeout(clear, runFadeMs)
				return
			}
			pace.current = { ...pace.current, runs: [] }
			redraw()
		}
		timer = setTimeout(clear, Math.max(0, last + runFadeMs - Date.now()))
		return () => clearTimeout(timer)
	}, [writing, last, node])

	const state = pace.current
	if (!state) return { text: live ? throttled : text, runs: undefined }
	const still = typeof window !== 'undefined' && reducedMotion(window)?.matches === true
	return {
		text: state.cursor >= text.length ? text : text.slice(0, state.cursor),
		runs: still || !state.runs.length ? undefined : state.runs,
	}
}
