import { ChevronDownIcon, ChevronUpIcon, XIcon } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { findRanges, paintMatches, revealRange } from './conversation-find-text.js'
import { Button } from './ui/button.js'
import './conversation-find.css'

/** How long an opening fold takes before the match inside it can be scrolled to. */
const UNFOLD_MS = 260

export interface FindRequest {
	/** Words to start with, as when a search result opens at its match. */
	query: string
	/** Look further back for the words when the messages shown do not hold them. */
	seek: boolean
	/** Raised each time Find is asked for again, or a match is moved to from outside. */
	request: number
	step?: 1 | -1
}

const painted = () =>
	new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))

/**
 * Find in the conversation on screen. It reads what is drawn, so messages that are not loaded yet
 * are asked for, and folds that hold a match are opened, before a match is shown.
 */
export function ConversationFind({
	ask,
	root,
	ready,
	earlier,
	onJump,
	onClose,
}: {
	ask: FindRequest
	/** The scrolling element that holds the conversation. */
	root: () => HTMLElement | null
	/** The messages have been read; before that there is nothing to look through. */
	ready: boolean
	earlier: {
		remaining: number
		loading: boolean
		load: () => Promise<boolean>
		/** Messages of which only the start is shown, and how to read the rest. */
		clipped: () => string[]
		showWhole: (messageId: string) => Promise<void>
	}
	/** The view is about to be moved by code: stop following the newest message. */
	onJump: () => void
	onClose: () => void
}) {
	const [query, setQuery] = useState(ask.query)
	const [shown, setShown] = useState({ at: -1, count: 0 })
	const [seeking, setSeeking] = useState(false)
	const input = useRef<HTMLInputElement>(null)
	const matches = useRef<Range[]>([])
	const at = useRef(-1)
	const owner = useRef({})
	const run = useRef(0)
	const latest = useRef({ query, earlier, root, onJump })
	latest.current = { query, earlier, root, onJump }

	const paint = useCallback(() => {
		paintMatches(owner.current, matches.current, matches.current[at.current])
		setShown({ at: at.current, count: matches.current.length })
	}, [])

	/** Reads the page again, keeping the match the person is on where it still stands. */
	const read = useCallback(() => {
		const node = latest.current.root()
		const held = matches.current[at.current]
		const start = held && { node: held.startContainer, offset: held.startOffset }
		matches.current = node ? findRanges(node, latest.current.query) : []
		const same = start
			? matches.current.findIndex(
					(range) => range.startContainer === start.node && range.startOffset === start.offset,
				)
			: -1
		const last = matches.current.length - 1
		at.current = same >= 0 ? same : last < 0 ? -1 : Math.max(0, Math.min(at.current, last))
		paint()
	}, [paint])

	const reveal = useCallback(() => {
		const node = latest.current.root()
		const range = matches.current[at.current]
		if (!node || !range) return
		latest.current.onJump()
		const scroll = () => {
			const target = range.startContainer.parentElement
			if (!target?.isConnected) return
			target.scrollIntoView({ block: 'center' })
			requestAnimationFrame(() => {
				// A long block can still leave the words outside the view.
				const box = range.getBoundingClientRect()
				const view = node.getBoundingClientRect()
				if (box.height && (box.top < view.top + 40 || box.bottom > view.bottom - view.height / 3))
					node.scrollTop += box.top - view.top - view.height / 3
			})
		}
		if (revealRange(node, range)) window.setTimeout(scroll, UNFOLD_MS)
		else scroll()
	}, [])

	const show = useCallback(
		(index: number) => {
			at.current = index
			paint()
			reveal()
		},
		[paint, reveal],
	)

	/**
	 * Loads earlier messages, and after them the rest of the very long ones, until more matches
	 * than before stand in the page. Goes to the newest of those, or to the first when `first`.
	 */
	const seek = useCallback(
		async (first: boolean) => {
			const turn = ++run.current
			const before = matches.current.length
			const settle = async () => {
				await painted()
				read()
				return matches.current.length - before
			}
			const found = (added: number) => {
				show(first ? 0 : Math.min(added, matches.current.length) - 1)
			}
			setSeeking(true)
			try {
				while (latest.current.earlier.remaining > 0) {
					if (!(await latest.current.earlier.load()) || run.current !== turn) return
					const added = await settle()
					if (run.current !== turn) return
					if (added > 0) return found(added)
				}
				// Which of the matches stand inside one message, by their places in the list.
				const inside = (messageId: string) => {
					const element = latest.current
						.root()
						?.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`)
					return matches.current.flatMap((range, index) =>
						element?.contains(range.startContainer) ? [index] : [],
					)
				}
				for (const messageId of latest.current.earlier.clipped()) {
					const held = inside(messageId).length
					await latest.current.earlier.showWhole(messageId).catch(() => undefined)
					if (run.current !== turn) return
					const added = await settle()
					// The rest of a message follows its start: its new matches come after those it had.
					if (added > 0) {
						const index = inside(messageId)[held]
						return index === undefined ? found(added) : show(index)
					}
				}
			} finally {
				if (run.current === turn) setSeeking(false)
			}
		},
		[read, show],
	)

	// A new set of words starts from what is in view.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when the words or the page change
	useLayoutEffect(() => {
		if (!ready) return
		run.current++
		setSeeking(false)
		at.current = -1
		matches.current = []
		read()
		const node = latest.current.root()
		if (!node || !matches.current.length) return
		const top = node.getBoundingClientRect().top
		const below = matches.current.findIndex((range) => range.getBoundingClientRect().bottom > top)
		show(below < 0 ? matches.current.length - 1 : below)
	}, [query, ready])

	// A search result opens at its match, looking further back when it is not among these.
	const sought = useRef<number | undefined>(undefined)
	useEffect(() => {
		if (!ready || !ask.seek || sought.current === ask.request) return
		sought.current = ask.request
		setQuery(ask.query)
		void painted().then(() => {
			read()
			if (matches.current.length) show(0)
			else void seek(true)
		})
	}, [ready, ask, read, show, seek])

	// The reply being written and a fold that opens both change what there is to find.
	useEffect(() => {
		const node = latest.current.root()
		if (!node || !query.trim()) return
		let timer: number | undefined
		const observer = new MutationObserver(() => {
			window.clearTimeout(timer)
			timer = window.setTimeout(read, 150)
		})
		observer.observe(node, { childList: true, subtree: true, characterData: true })
		return () => {
			window.clearTimeout(timer)
			observer.disconnect()
		}
	}, [query, read])

	useEffect(() => {
		const back = document.activeElement
		return () => {
			run.current++
			paintMatches(owner.current, null)
			if (back instanceof HTMLElement && back.isConnected) back.focus()
		}
	}, [])

	const step = useCallback(
		(direction: 1 | -1) => {
			const count = matches.current.length
			// Past the oldest match, the search goes on into the messages before these, and into
			// what is not shown of a very long one.
			const { remaining, clipped } = latest.current.earlier
			if (direction < 0 && at.current <= 0 && (remaining > 0 || (!count && clipped().length))) {
				void seek(false)
				return
			}
			if (count) show((at.current + direction + count) % count)
		},
		[seek, show],
	)

	// Find asked for again selects the words; Find Next and Find Previous move between matches.
	useEffect(() => {
		if (ask.step) step(ask.step)
		else {
			input.current?.focus()
			input.current?.select()
		}
	}, [ask, step])

	const typed = query.trim()
	const busy = seeking || earlier.loading
	const cut = typed ? earlier.clipped().length > 0 : false
	const unread = Boolean(typed) && (earlier.remaining > 0 || cut)
	const status = !typed
		? ''
		: busy
			? 'Searching…'
			: shown.count
				? `${shown.at + 1} of ${shown.count}`
				: earlier.remaining > 0
					? 'Not in the messages shown'
					: cut
						? 'Not in the text shown'
						: 'No matches'
	return (
		<form
			className="conversation-find"
			aria-label="Find in conversation"
			data-find-skip
			onSubmit={(event) => {
				event.preventDefault()
				step(1)
			}}
			onKeyDown={(event) => {
				if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
					event.preventDefault()
					event.stopPropagation()
					onClose()
				}
			}}
		>
			<input
				ref={input}
				type="search"
				aria-label="Find in conversation"
				placeholder="Find in conversation"
				value={query}
				onChange={(event) => setQuery(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === 'Enter' && event.shiftKey) {
						event.preventDefault()
						step(-1)
					}
				}}
			/>
			<output className="conversation-find-count" aria-live="polite">
				{status}
			</output>
			<Button
				type="button"
				variant="ghost-muted"
				size="icon-xs"
				aria-label="Previous match"
				disabled={busy || (!shown.count && !unread)}
				onClick={() => step(-1)}
			>
				<ChevronUpIcon aria-hidden="true" />
			</Button>
			<Button
				type="submit"
				variant="ghost-muted"
				size="icon-xs"
				aria-label="Next match"
				disabled={!shown.count}
			>
				<ChevronDownIcon aria-hidden="true" />
			</Button>
			{unread && (
				<Button
					type="button"
					variant="ghost-muted"
					size="xs"
					disabled={busy}
					onClick={() => void seek(false)}
				>
					{earlier.remaining > 0 ? 'Search earlier' : 'Search all text'}
				</Button>
			)}
			<Button
				type="button"
				variant="ghost-muted"
				size="icon-xs"
				aria-label="Close find"
				onClick={onClose}
			>
				<XIcon aria-hidden="true" />
			</Button>
		</form>
	)
}
