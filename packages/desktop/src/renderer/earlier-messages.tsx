import {
	Fragment,
	type ReactNode,
	createContext,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import { type ThreadState, beforeMessage, withWholeText } from '../shared/projection.js'
import type { AttachmentView, DesktopApi } from '../shared/protocol.js'
import { createReaderInput, risesInside, wantsEarlier } from './scroll-follow.js'
import { turnsAreHeldBack } from './transcript-tail.js'
import { Button } from './ui/button.js'
import './conversation-find.css'

type Bridge = Pick<DesktopApi, 'earlierHistory' | 'wholeMessage'>

/** `pages`, oldest first, as they stood before a message; undefined when none of them holds it. */
export function cutPages(
	pages: readonly ThreadState[],
	messageId: string,
): ThreadState[] | undefined {
	const at = pages.findIndex((page) =>
		page.messages.some((message) => message.messageId === messageId),
	)
	const page = pages[at]
	return page ? [...pages.slice(0, at), beforeMessage(page, messageId)] : undefined
}

/** The pages loaded before what a conversation was opened with. */
interface Held {
	/** Where the conversation's own messages started when the first page was read. */
	anchor: number
	/** Where the oldest page starts. */
	start: number
	pages: ThreadState[]
}

export interface EarlierMessagesState {
	pages: readonly ThreadState[]
	/** Saved messages still before what is shown. */
	remaining: number
	loading: boolean
	failed?: string
	/** Reads the page before what is shown; false when nothing came. */
	load: () => Promise<boolean>
	/** Messages, loaded or not, of which only the start is shown. */
	clipped: () => string[]
	showWhole: (messageId: string) => Promise<void>
	/** The whole text of a message cut short, for copying; what is shown stays as it is. */
	readWhole: (messageId: string) => Promise<string>
	/** Drops the pages held of a conversation that was read again from its log. */
	forget: (sessionId: string) => void
	/** Cuts the pages held before a message: a rewind took it and what followed it out. */
	cut: (sessionId: string, messageId: string) => void
}

/**
 * The messages before the ones a conversation was opened with. They are kept apart from the
 * conversation itself, which goes on changing while they stand still.
 */
export function useEarlierMessages({
	api,
	sessionId,
	thread,
	onWhole,
	onNotice,
}: {
	api: Bridge | undefined
	sessionId: string
	thread: ThreadState | undefined
	/** Puts a whole message where the conversation itself holds it. */
	onWhole: (
		sessionId: string,
		messageId: string,
		whole: { text: string; attachments?: AttachmentView[] },
	) => void
	onNotice?: (message: string) => void
}): EarlierMessagesState {
	const [all, setAll] = useState<Record<string, Held>>({})
	const [loading, setLoading] = useState<Record<string, boolean>>({})
	const [failed, setFailed] = useState<Record<string, string>>({})
	const held = useRef(all)
	const flights = useRef(new Map<string, Promise<boolean>>())
	const latest = useRef({ sessionId, thread, onWhole, onNotice })
	latest.current = { sessionId, thread, onWhole, onNotice }

	/** The pages that still join up with what the conversation holds now. */
	const current = useCallback((): Held | undefined => {
		const { sessionId: id, thread: own } = latest.current
		const anchor = own?.historyStart
		if (anchor === undefined) return undefined
		const saved = held.current[id]
		return saved?.anchor === anchor ? saved : { anchor, start: anchor, pages: [] }
	}, [])

	const keep = useCallback((id: string, next: Held) => {
		held.current = { ...held.current, [id]: next }
		setAll(held.current)
	}, [])

	const forget = useCallback((id: string) => {
		const { [id]: _gone, ...rest } = held.current
		held.current = rest
		setAll(rest)
	}, [])

	const cut = useCallback(
		(id: string, messageId: string) => {
			const saved = held.current[id]
			const pages = saved && cutPages(saved.pages, messageId)
			if (saved && pages) keep(id, { ...saved, pages })
		},
		[keep],
	)

	const load = useCallback((): Promise<boolean> => {
		const id = latest.current.sessionId
		const running = flights.current.get(id)
		if (running) return running
		const from = current()
		if (!api?.earlierHistory || !from || from.start <= 0) return Promise.resolve(false)
		setLoading((value) => ({ ...value, [id]: true }))
		setFailed(({ [id]: _failed, ...rest }) => rest)
		const read = api
			.earlierHistory(id, from.start)
			.then((page) => {
				keep(id, { anchor: from.anchor, start: page.start, pages: [page.thread, ...from.pages] })
				return true
			})
			.catch(() => {
				setFailed((value) => ({
					...value,
					[id]: 'Earlier messages could not be loaded. Try again.',
				}))
				return false
			})
			.finally(() => {
				flights.current.delete(id)
				setLoading((value) => ({ ...value, [id]: false }))
			})
		flights.current.set(id, read)
		return read
	}, [api, current, keep])

	const clipped = useCallback((): string[] => {
		const own = latest.current.thread
		const threads = [...(current()?.pages ?? []), ...(own ? [own] : [])]
		return threads.flatMap((page) =>
			page.messages.flatMap((message) =>
				message.clipped && message.messageId ? [message.messageId] : [],
			),
		)
	}, [current])

	const showWhole = useCallback(
		async (messageId: string) => {
			const id = latest.current.sessionId
			if (!api?.wholeMessage) throw new Error('This message cannot be read here.')
			const whole = await api.wholeMessage(id, messageId)
			const saved = held.current[id]
			if (saved)
				keep(id, {
					...saved,
					pages: saved.pages.map((page) =>
						page.messages.some((message) => message.messageId === messageId && message.clipped)
							? {
									...page,
									messages: page.messages.map((message) =>
										message.messageId === messageId && message.clipped
											? withWholeText(message, whole)
											: message,
									),
								}
							: page,
					),
				})
			latest.current.onWhole(id, messageId, whole)
			if (whole.clipped)
				latest.current.onNotice?.('Only the first million characters of this message are shown.')
		},
		[api, keep],
	)

	const readWhole = useCallback(
		async (messageId: string) => {
			if (!api?.wholeMessage) throw new Error('This message cannot be read here.')
			return (await api.wholeMessage(latest.current.sessionId, messageId)).text
		},
		[api],
	)

	const anchor = thread?.historyStart
	const saved = all[sessionId]
	const shown = saved && saved.anchor === anchor ? saved : undefined
	const remaining = api?.earlierHistory ? (shown?.start ?? anchor ?? 0) : 0
	const busy = loading[sessionId] === true
	const problem = failed[sessionId]
	return useMemo(
		() => ({
			pages: shown?.pages ?? [],
			remaining,
			loading: busy,
			...(problem ? { failed: problem } : {}),
			load,
			clipped,
			showWhole,
			readWhole,
			forget,
			cut,
		}),
		[shown, remaining, busy, problem, load, clipped, showWhole, readWhole, forget, cut],
	)
}

/** The nearest element around `node` that scrolls. */
function scrollerOf(node: HTMLElement): HTMLElement | null {
	for (let at = node.parentElement; at; at = at.parentElement)
		if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
	return null
}

const upKeys = ['ArrowUp', 'PageUp', 'Home']

/**
 * Reads the page before when the reader scrolls up near the top of what is loaded. Nothing is read
 * for a scroll the code made, so opening a conversation reads nothing; after a failure it waits for
 * the retry. `end` marks where the loaded pages meet the conversation, inside the scroller.
 */
function useLoadOnTheWayUp(end: { current: HTMLDivElement | null }, earlier: EarlierMessagesState) {
	const latest = useRef(earlier)
	latest.current = earlier
	useEffect(() => {
		const node = end.current
		const scroller = node && scrollerOf(node)
		if (!scroller) return
		const reader = createReaderInput()
		let lastTop = scroller.scrollTop
		const near = () => {
			// Turns already here are still on their way above: nothing more is read for them.
			if (turnsAreHeldBack(scroller)) return
			if (wantsEarlier(latest.current, scroller)) void latest.current.load()
		}
		const onScroll = () => {
			const top = scroller.scrollTop
			const movedUp = top < lastTop
			lastTop = top
			if (movedUp && reader.recent()) near()
		}
		// At the very top, or in a view too short to scroll, only the gesture itself says "up", and
		// only where no box inside the conversation takes it.
		const atTop = (target: EventTarget | null) =>
			scroller.scrollTop <= 0 && !risesInside(target instanceof Element ? target : null, scroller)
		const onWheel = (event: WheelEvent) => {
			reader.touch()
			if (event.deltaY < 0 && atTop(event.target)) near()
		}
		const onTouch = () => reader.touch(1_500)
		const onKey = (event: KeyboardEvent) => {
			const target = event.target
			const inside = target instanceof Node && scroller.contains(target)
			// A key pressed in another pane or a box beside this one says nothing about this scroll.
			if (!inside && target !== document.body) return
			reader.touch()
			if (inside && upKeys.includes(event.key) && atTop(target)) near()
		}
		const onPointerDown = (event: PointerEvent) => {
			if (event.target === scroller) reader.hold()
		}
		const onPointerUp = () => reader.release()
		scroller.addEventListener('scroll', onScroll, { passive: true })
		scroller.addEventListener('wheel', onWheel, { passive: true })
		scroller.addEventListener('touchmove', onTouch, { passive: true })
		scroller.addEventListener('touchend', onTouch, { passive: true })
		scroller.addEventListener('pointerdown', onPointerDown, { passive: true })
		window.addEventListener('keydown', onKey, true)
		window.addEventListener('pointerup', onPointerUp, true)
		window.addEventListener('pointercancel', onPointerUp, true)
		return () => {
			scroller.removeEventListener('scroll', onScroll)
			scroller.removeEventListener('wheel', onWheel)
			scroller.removeEventListener('touchmove', onTouch)
			scroller.removeEventListener('touchend', onTouch)
			scroller.removeEventListener('pointerdown', onPointerDown)
			window.removeEventListener('keydown', onKey, true)
			window.removeEventListener('pointerup', onPointerUp, true)
			window.removeEventListener('pointercancel', onPointerUp, true)
		}
	}, [end])
}

/**
 * The earlier messages, loaded as the reader goes up, above the conversation. What the person
 * was looking at stays where it was when a page arrives above it.
 */
export function EarlierMessages({
	earlier,
	page,
	onMove,
}: {
	earlier: EarlierMessagesState
	/** Draws one page. */
	page: (thread: ThreadState) => ReactNode
	/** The view is about to be moved by code: stop following the newest message. */
	onMove?: () => void
}) {
	const end = useRef<HTMLDivElement>(null)
	useLoadOnTheWayUp(end, earlier)
	const count = useRef(earlier.pages.length)
	const before = useRef<number | undefined>(undefined)
	// Read while the old pages are still the ones in the document.
	if (end.current && earlier.pages.length !== count.current)
		before.current = end.current.getBoundingClientRect().top
	useLayoutEffect(() => {
		count.current = earlier.pages.length
		const node = end.current
		const top = before.current
		before.current = undefined
		if (!node || top === undefined) return
		const scroller = scrollerOf(node)
		if (!scroller) return
		const moved = node.getBoundingClientRect().top - top
		if (!moved) return
		onMove?.()
		scroller.scrollTop += moved
	}, [earlier.pages.length, onMove])
	return (
		<>
			{earlier.remaining > 0 && (
				// Drawn only while it reads and after a failure; otherwise it waits, unseen, for the
				// keyboard and a screen reader, which may never scroll.
				<p
					className="earlier-messages"
					data-quiet={earlier.loading || earlier.failed ? undefined : ''}
				>
					<Button
						type="button"
						variant="ghost-muted"
						size="sm"
						disabled={earlier.loading}
						onClick={() => {
							onMove?.()
							void earlier.load()
						}}
					>
						{earlier.loading ? 'Loading…' : 'Show earlier messages'}
					</Button>
				</p>
			)}
			{earlier.failed && (
				<p className="notice" role="alert">
					{earlier.failed}
				</p>
			)}
			{earlier.pages.map((thread) => (
				<Fragment key={thread.historyStart}>{page(thread)}</Fragment>
			))}
			<div ref={end} />
		</>
	)
}

/** How a message of which only the start is shown reads the rest; null where it cannot. */
export const WholeMessageContext = createContext<((messageId: string) => Promise<void>) | null>(
	null,
)

/** The text of the whole of a cut message; null where it cannot be read. */
export const WholeTextContext = createContext<((messageId: string) => Promise<string>) | null>(null)

export function WholeMessage({ messageId }: { messageId: string }) {
	const show = useContext(WholeMessageContext)
	const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle')
	if (!show) return <p className="notice">Only the start of this message is shown.</p>
	return (
		<p className="whole-message" data-find-skip>
			<Button
				type="button"
				variant="ghost-muted"
				size="xs"
				disabled={state === 'loading'}
				onClick={() => {
					setState('loading')
					show(messageId).then(
						() => setState('idle'),
						() => setState('failed'),
					)
				}}
			>
				{state === 'loading' ? 'Loading…' : 'Show the whole message'}
			</Button>
			{state === 'failed' && (
				<span className="notice" role="alert">
					It could not be read. Try again.
				</span>
			)}
		</p>
	)
}
