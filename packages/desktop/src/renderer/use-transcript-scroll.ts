import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { messageRows } from './message-rows.js'
import {
	createAutoScrollMark,
	createReaderInput,
	farFromLatest,
	latestThreshold,
	readScroll,
	readingEvent,
	readingRoom,
	readsHere,
	returnsToLatest,
	risesInside,
	topFadeDistance,
	wheelGoesUp,
} from './scroll-follow.js'

/** How long a fling keeps scrolling after the finger lifts and still reads as the reader's. */
const touchCoastMs = 1_500
/** How long after End or Cmd+Down a move down is the reader asking for the newest words. */
const endKeyMs = 1_000
const upKeys = ['ArrowUp', 'PageUp', 'Home']
const scrollKeys = [...upKeys, 'ArrowDown', 'PageDown', 'End', ' ']
/** A line of unseen replies lower than this under the top edge is still ahead of the reader. */
const lineAheadDistance = 48
/** With replies unseen below, the button shows as soon as the end is this far under. */
const unseenBelow = 8
/** Where the line rests under the top edge once the button has gone to it. */
const lineRest = 8
/** Marks the line before the first unseen reply. */
export const unreadLine = '[data-unread-line]'
/** Keys pressed in one of these move a caret, not the conversation. */
const textFields = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
const topFade = '--transcript-top-fade'

/** Whether End on `target` moves a box of its own inside the conversation, not the conversation. */
function scrollsItself(target: Element, scroller: Element): boolean {
	for (let at: Element | null = target; at && at !== scroller; at = at.parentElement)
		if (at.scrollHeight - at.clientHeight > 1 && /auto|scroll/.test(getComputedStyle(at).overflowY))
			return true
	return false
}

/**
 * Keep reading position independent of streaming: follow the newest words until the person moves
 * away from them, and again only when they come back to the end.
 */
export function useTranscriptScroll(
	owner: string,
	transcript: { current: HTMLDivElement | null },
	follow: { current: boolean },
	/** The reader stopped scrolling, or the window is closing: a moment to keep the position. */
	onRest?: () => void,
	/** A reply is being worked on. */
	working = false,
	/** Replies the reader has not seen wait below their line. */
	unread = false,
) {
	const rest = useRef(onRest)
	rest.current = onRest
	const [node, setNode] = useState<HTMLDivElement | null>(null)
	const [away, setAway] = useState(false)
	const [following, setFollowing] = useState(() => follow.current)
	/** The line of unseen replies is under what the reader is looking at. */
	const [lineAhead, setLineAhead] = useState(false)
	const unseen = useRef(unread)
	unseen.current = unread
	const toLine = useRef<(() => boolean) | undefined>(undefined)
	const jump = useRef<(() => void) | undefined>(undefined)
	const pinNowRef = useRef<(() => void) | undefined>(undefined)
	const refresh = useRef<(() => void) | undefined>(undefined)
	/** A reply finished while the reader was above it: the button to it shows sooner. */
	const finishedAway = useRef(false)
	const worked = useRef({ owner, working })
	const ref = useCallback(
		(value: HTMLDivElement | null) => {
			transcript.current = value
			setNode(value)
		},
		[transcript],
	)
	useLayoutEffect(() => {
		if (!node || !owner) {
			setAway(false)
			return
		}
		let current = true
		let frame: number | undefined
		const auto = createAutoScrollMark()
		const reader = createReaderInput()
		let lastTop = node.scrollTop
		let askedForEndUntil = 0
		let lastKey: 'tab' | 'shift-tab' | undefined
		let leftByTab = false
		// The end was let go only by opening a fold, and nothing has moved since: closing one with
		// the newest words above the box takes following up again.
		let heldByFold = false
		let closingFold = false
		// Taken up again as a fold shut: the view rests until something is added under it, so the
		// line that was pressed does not move.
		let restingHeight: number | undefined
		const bottom = () => Math.max(0, node.scrollHeight - node.clientHeight)
		let paintedEnd = bottom()
		// Every scroll the code makes is marked, so its event is not read as the reader leaving the end.
		const pin = () => {
			const top = bottom()
			auto.mark(top)
			node.scrollTop = top
		}
		/** How far the unread line is under the top edge, while it is still ahead. */
		const lineBelow = () => {
			const line = node.querySelector(unreadLine)
			if (!line) return undefined
			const below = line.getBoundingClientRect().top - node.getBoundingClientRect().top
			return below > lineAheadDistance ? below : undefined
		}
		const update = () => {
			if (!current) return
			// How much of the conversation is still under the box's top edge.
			const under = bottom() - node.scrollTop - readingRoom
			if (follow.current || under <= latestThreshold) finishedAway.current = false
			const ahead = !follow.current && unseen.current && lineBelow() !== undefined
			setLineAhead(ahead)
			setFollowing(follow.current)
			setAway(
				!follow.current &&
					under >
						// Kept while replies are unread, the line passed or not: the end is still to be read.
						(unseen.current ? unseenBelow : finishedAway.current ? latestThreshold : farFromLatest),
			)
			node.parentElement?.style.setProperty(
				topFade,
				String(Math.min(1, Math.max(0, node.scrollTop) / topFadeDistance)),
			)
		}
		refresh.current = update
		const onScroll = () => {
			if (!current) return
			const top = node.scrollTop
			const from = lastTop
			lastTop = top
			if (auto.consume(top)) {
				update()
				return
			}
			const end = bottom()
			const wasFollowing = follow.current
			const read = readScroll({
				following: wasFollowing,
				atLatest: returnsToLatest({
					from,
					top,
					end,
					paintedEnd,
					askedForEnd: Date.now() <= askedForEndUntil,
				}),
				movedUp: top < from && end - top > 2,
				fromReader: reader.recent(),
			})
			follow.current = read.follow
			if (top < from && end - top > 2 && reader.recent()) {
				askedForEndUntil = 0
				heldByFold = false
				closingFold = false
			}
			if (wasFollowing && !read.follow) leftByTab = lastKey === 'shift-tab'
			if (read.repin) {
				pin()
				lastTop = node.scrollTop
			}
			update()
		}
		const letGo = () => {
			follow.current = false
			leftByTab = false
			heldByFold = false
			closingFold = false
			restingHeight = undefined
			askedForEndUntil = 0
			update()
		}
		const onWheel = (event: WheelEvent) => {
			reader.touch()
			// A wheel after End or Cmd+Down is a newer wish than the key.
			askedForEndUntil = 0
			const target = event.target instanceof Element ? event.target : null
			// Let go here, not at the scroll event: words landing in between would pin the view again.
			if (wheelGoesUp(event, node.scrollTop) && !risesInside(target, node)) letGo()
		}
		// A drag keeps the reader's mark fresh, and a lifted finger leaves a fling that scrolls on.
		const onTouch = () => reader.touch()
		const onTouchEnd = () => reader.touch(touchCoastMs)
		const onKey = (event: KeyboardEvent) => {
			reader.touch()
			const target = event.target
			if (event.defaultPrevented || !(target instanceof Element)) return
			const up =
				upKeys.includes(event.key) || (event.key === ' ' && event.shiftKey && target === node)
			if (up) {
				if (!target.closest(textFields) && node.scrollTop > 0 && !risesInside(target, node)) letGo()
			} else if (readsHere(target, event.key)) letGo()
		}
		// A key pressed with the focus on no element scrolls the conversation last pressed on, and Tab
		// moves the view to what it focuses, wherever it is pressed from.
		const onWindowKey = (event: KeyboardEvent) => {
			lastKey = event.key !== 'Tab' ? undefined : event.shiftKey ? 'shift-tab' : 'tab'
			if (lastKey === 'shift-tab') reader.touch()
			const target = event.target
			if (!(target instanceof Element)) return
			if (target !== document.body && !node.contains(target)) return
			if (target === document.body && scrollKeys.includes(event.key)) reader.touch()
			if (event.key !== 'End' && !(event.key === 'ArrowDown' && event.metaKey)) return
			if (target.closest(textFields) || scrollsItself(target, node)) return
			askedForEndUntil = Date.now() + endKeyMs
			// Already at the end there is no move to wait for.
			if (bottom() - node.scrollTop <= 1) {
				follow.current = true
				update()
			}
		}
		// Having gone back up with Shift+Tab, Tab down to the newest message takes following up again.
		const onFocus = (event: FocusEvent) => {
			if (!leftByTab || lastKey !== 'tab' || !(event.target instanceof Element)) return
			const rows = node.querySelectorAll(messageRows)
			if (!rows[rows.length - 1]?.contains(event.target)) return
			// Following must not carry what was just focused out of sight.
			const view = node.getBoundingClientRect()
			const room =
				event.target.getBoundingClientRect().top - view.top - Math.min(32, view.height / 20)
			if (room < bottom() - node.scrollTop) return
			leftByTab = false
			follow.current = true
			schedule()
		}
		// Only a press on the scrollbar moves the scroller: a click on a card or a button inside the
		// transcript does not, and a card that closes under it must not read as the reader scrolling.
		// A press on the words of a row moves nothing either, but says they are being read, and a
		// middle press starts the browser's own scrolling.
		const onPointerDown = (event: PointerEvent) => {
			const target = event.target instanceof Element ? event.target : null
			if (
				target === node &&
				event.clientX >= node.getBoundingClientRect().left + node.clientLeft + node.clientWidth
			)
				reader.hold()
			else if (event.button === 1 && !target?.closest('a[href]')) {
				reader.touch()
				letGo()
			} else if (event.button === 0 && target && readsHere(target)) letGo()
		}
		const onPointerUp = () => reader.release()
		// A release on the scrollbar, or outside the window, may send no pointerup: a move with no
		// button down says the press is over.
		const onPointerMove = (event: PointerEvent) => {
			if (event.buttons === 0) reader.release()
		}
		const onScrollEnd = () => {
			if (current) rest.current?.()
		}
		// Opening a fold is a wish to read it: the view stays where it is, whatever lands meanwhile,
		// and the line that was pressed does not move away from the pointer.
		const onDisclosure = (event: Event) => {
			const trigger =
				event.target instanceof Element ? event.target.closest('[aria-expanded]') : null
			// A menu's button opens something over the conversation, not in it.
			if (!trigger || !node.contains(trigger) || trigger.hasAttribute('aria-haspopup')) return
			if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return
			if (trigger.getAttribute('aria-expanded') !== 'false') {
				closingFold = heldByFold
				return
			}
			const held = follow.current || heldByFold
			letGo()
			heldByFold = held
		}
		const settle = () => {
			if (!current) return
			// What is left under the view is only the room kept below the newest words.
			if (closingFold && bottom() - node.scrollTop <= readingRoom) {
				follow.current = true
				heldByFold = false
				closingFold = false
				restingHeight = node.scrollHeight
			}
			if (restingHeight !== undefined && node.scrollHeight <= restingHeight)
				restingHeight = node.scrollHeight
			else {
				restingHeight = undefined
				if (follow.current && Math.abs(node.scrollTop - bottom()) > 0.5) pin()
			}
			paintedEnd = bottom()
			update()
		}
		const schedule = () => {
			if (frame !== undefined) return
			frame = requestAnimationFrame(() => {
				frame = undefined
				settle()
			})
		}
		// A resize is pinned before the frame is painted, so a growing panel never shows a frame
		// that is off the end.
		const observer = new ResizeObserver(settle)
		observer.observe(node)
		if (node.firstElementChild) observer.observe(node.firstElementChild)
		node.addEventListener('scroll', onScroll, { passive: true })
		node.addEventListener('scrollend', onScrollEnd, { passive: true })
		// A window that closes mid-read keeps where the reader was, as it does after a pause.
		const onPageHide = () => rest.current?.()
		window.addEventListener('pagehide', onPageHide)
		node.addEventListener('wheel', onWheel, { passive: true })
		node.addEventListener('touchstart', onTouch, { passive: true })
		node.addEventListener('touchmove', onTouch, { passive: true })
		node.addEventListener('touchend', onTouchEnd, { passive: true })
		node.addEventListener('keydown', onKey)
		window.addEventListener('keydown', onWindowKey, true)
		node.addEventListener('focusin', onFocus)
		node.addEventListener(readingEvent, letGo)
		node.addEventListener('pointerdown', onPointerDown, { passive: true })
		window.addEventListener('pointerup', onPointerUp, true)
		window.addEventListener('pointermove', onPointerMove, true)
		window.addEventListener('pointercancel', onPointerUp, true)
		node.addEventListener('click', onDisclosure, true)
		node.addEventListener('keydown', onDisclosure, true)
		const toLatest = () => {
			if (!current) return
			follow.current = true
			pin()
			lastTop = node.scrollTop
			update()
		}
		jump.current = toLatest
		// The first press goes to where the unseen replies begin, when the end would pass them by.
		const goToLine = () => {
			const below = current && unseen.current ? lineBelow() : undefined
			if (below === undefined) return false
			const top = node.scrollTop + below - lineRest
			// With less than that left, the reader is as good as at the end: the press goes there.
			if (bottom() - top <= latestThreshold) return false
			letGo()
			auto.mark(top)
			node.scrollTop = top
			lastTop = node.scrollTop
			update()
			return true
		}
		toLine.current = goToLine
		const pinNow = () => {
			if (!current) return
			pin()
			lastTop = node.scrollTop
			update()
		}
		pinNowRef.current = pinNow
		update()
		schedule()
		return () => {
			current = false
			observer.disconnect()
			if (frame !== undefined) cancelAnimationFrame(frame)
			node.parentElement?.style.removeProperty(topFade)
			node.removeEventListener('scroll', onScroll)
			node.removeEventListener('scrollend', onScrollEnd)
			window.removeEventListener('pagehide', onPageHide)
			node.removeEventListener('wheel', onWheel)
			node.removeEventListener('touchstart', onTouch)
			node.removeEventListener('touchmove', onTouch)
			node.removeEventListener('touchend', onTouchEnd)
			node.removeEventListener('keydown', onKey)
			window.removeEventListener('keydown', onWindowKey, true)
			node.removeEventListener('focusin', onFocus)
			node.removeEventListener(readingEvent, letGo)
			node.removeEventListener('pointerdown', onPointerDown)
			window.removeEventListener('pointerup', onPointerUp, true)
			window.removeEventListener('pointermove', onPointerMove, true)
			window.removeEventListener('pointercancel', onPointerUp, true)
			node.removeEventListener('click', onDisclosure, true)
			node.removeEventListener('keydown', onDisclosure, true)
			if (jump.current === toLatest) jump.current = undefined
			if (toLine.current === goToLine) toLine.current = undefined
			if (pinNowRef.current === pinNow) pinNowRef.current = undefined
			if (refresh.current === update) refresh.current = undefined
		}
	}, [node, owner, follow])
	// biome-ignore lint/correctness/useExhaustiveDependencies: a change in what is unread is a moment to look again.
	useLayoutEffect(() => {
		const before = worked.current
		worked.current = { owner, working }
		if (before.owner !== owner) finishedAway.current = false
		else if (before.working && !working && !follow.current) finishedAway.current = true
		refresh.current?.()
	}, [owner, working, unread, follow])
	const jumpToLatest = useCallback(() => jump.current?.(), [])
	/** True when the view went to the unread line. */
	const jumpToUnread = useCallback(() => toLine.current?.() === true, [])
	/** Follow from now on and bring the view to the end: the person just sent a message. */
	const pinNow = useCallback(() => pinNowRef.current?.(), [])
	return {
		ref,
		showLatest: Boolean(owner && node && away),
		following,
		lineAhead,
		jumpToUnread,
		jumpToLatest,
		pinNow,
	}
}
