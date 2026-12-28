import { useCallback, useEffect, useRef, useState } from 'react'
import type { EarlierMessagesState } from './earlier-messages.js'
import { reducedMotion } from './motion-setting.js'
import { readingEvent } from './scroll-follow.js'
import {
	jumpToRow,
	ownMessageStep,
	ownMessages,
	replyRow,
	restTop,
	stepFrom,
	underRest,
} from './transcript-jump.js'
import { drawEveryTurn } from './transcript-tail.js'

/** How long a place jumped to stays tinted; transcript-motion.css has the same number. */
const flashMs = 1_200
/** What a screen reader hears of the message a key went to. */
const saidLength = 80

type Wanted =
	| { kind: 'previous' | 'next' }
	| { kind: 'message'; id: string; part?: string }
	| { kind: 'start' }

/**
 * Moves the view by key or by name: between the person's own messages, to a named message, or to the
 * start, reading earlier pages first where the place is in them.
 */
export function useTranscriptJumps({
	owner,
	scroller,
	earlier,
	stopFollowing,
	follow,
	following,
	say,
}: {
	owner: string
	scroller: { current: HTMLDivElement | null }
	earlier: EarlierMessagesState
	stopFollowing: () => void
	/** Whether the view holds to the end: set again, the reader has gone back to it. */
	follow: { current: boolean }
	/** The same, as state. */
	following: boolean
	say: (words: string) => void
}) {
	/** What is being read back to, and how much was still unread when the last page was asked for. */
	const sought = useRef<{ owner: string; wanted: Wanted; left: number } | undefined>(undefined)
	const [asked, setAsked] = useState(0)
	/** The message of the person's that the last step went to. */
	const stepped = useRef<HTMLElement>(undefined)
	const owed = useRef<(() => void) | undefined>(undefined)
	const flash = useRef<{ row: Element; timer: ReturnType<typeof setTimeout> } | undefined>(
		undefined,
	)

	const run = (wanted: Wanted, left: number) => {
		const node = scroller.current
		if (!node || !owner) return
		sought.current = undefined
		const calm = reducedMotion(window)?.matches ?? false
		const readFirst = () => {
			// Reads for as long as each page brings the start nearer, and no longer.
			if (earlier.remaining <= 0 || earlier.failed || earlier.remaining >= left) return false
			sought.current = { owner, wanted, left: earlier.remaining }
			stopFollowing()
			void earlier.load()
			setAsked((count) => count + 1)
			return true
		}
		/** False where the view cannot move: nothing is let go of for a jump that goes nowhere. */
		const go = (row: HTMLElement, smoothAlways?: boolean) => {
			owed.current?.()
			if (Math.abs(restTop(node, row) - node.scrollTop) < 2) return false
			stopFollowing()
			owed.current = jumpToRow(node, row, {
				calm,
				...(smoothAlways ? { smoothAlways } : {}),
				over: () => follow.current,
			})
			return true
		}
		if (wanted.kind === 'start') {
			if (readFirst()) return
			owed.current?.()
			stopFollowing()
			node.dispatchEvent(new CustomEvent(readingEvent, { bubbles: true }))
			node.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' })
			return
		}
		if (wanted.kind === 'message') {
			const row = replyRow(node, wanted)
			if (!row) return void readFirst()
			go(row, true)
			if (flash.current) {
				clearTimeout(flash.current.timer)
				flash.current.row.removeAttribute('data-jumped')
			}
			// Drawn off the row first, so a second jump to the same place tints it again.
			void row.offsetWidth
			row.setAttribute('data-jumped', '')
			flash.current = { row, timer: setTimeout(() => row.removeAttribute('data-jumped'), flashMs) }
			return
		}
		const rows = [...node.querySelectorAll<HTMLElement>(ownMessages)]
		const tops = rows.map((row) => underRest(node, row))
		const last = stepped.current
		const from =
			last && Math.abs(restTop(node, last) - node.scrollTop) < 2 ? rows.indexOf(last) : -1
		const at =
			from < 0 ? ownMessageStep(tops, wanted.kind) : stepFrom(from, rows.length, wanted.kind)
		// Nothing further up is loaded: the page before is read, then the step taken.
		if (wanted.kind === 'previous' && (at === undefined || (tops[at] ?? 0) > 0) && readFirst())
			return
		const row = at === undefined ? undefined : rows[at]
		if (!row) return
		// Where the view cannot move, the step is still taken and said.
		go(row)
		stepped.current = row
		const words = row.querySelector('.message-text, .pal-chat-bubble') ?? row
		say(words.textContent?.trim().slice(0, saidLength) ?? '')
	}
	const latest = useRef(run)
	latest.current = run

	// biome-ignore lint/correctness/useExhaustiveDependencies: a page that arrived, or failed, moves a search on.
	useEffect(() => {
		const want = sought.current
		if (!want || earlier.loading) return
		// Gone elsewhere since, or back to the end by the button or a send: the search is over.
		if (want.owner !== owner || follow.current) {
			sought.current = undefined
			return
		}
		latest.current(want.wanted, want.left)
	}, [asked, earlier.pages.length, earlier.loading, owner])
	/** A jump the person asks for: any turn may be the one it goes to, or the one it counts from. */
	const begin = useCallback(
		(wanted: Wanted) => {
			drawEveryTurn(scroller.current)
			latest.current(wanted, Number.POSITIVE_INFINITY)
		},
		[scroller],
	)
	const cancel = useCallback(() => {
		sought.current = undefined
		owed.current?.()
	}, [])
	// So does the reader's own hand on the conversation while the pages are still coming.
	// biome-ignore lint/correctness/useExhaustiveDependencies: another conversation is another box.
	useEffect(() => {
		const node = scroller.current
		if (!node) return
		const moves = ['wheel', 'touchstart', 'pointerdown', readingEvent]
		for (const type of moves) node.addEventListener(type, cancel, { passive: true })
		return () => {
			for (const type of moves) node.removeEventListener(type, cancel)
		}
	}, [scroller, owner, cancel])
	// The button to the latest message, or a send, says where the view should be instead.
	useEffect(() => {
		if (!following) return
		stepped.current = undefined
		sought.current = undefined
		owed.current?.()
	}, [following])
	useEffect(
		() => () => {
			owed.current?.()
			if (flash.current) clearTimeout(flash.current.timer)
		},
		[],
	)

	return {
		cancel,
		stepOwnMessage: useCallback((kind: 'previous' | 'next') => begin({ kind }), [begin]),
		jumpToMessage: useCallback(
			(id: string, part?: string) => begin({ kind: 'message', id, ...(part ? { part } : {}) }),
			[begin],
		),
		jumpToStart: useCallback(() => begin({ kind: 'start' }), [begin]),
	}
}
