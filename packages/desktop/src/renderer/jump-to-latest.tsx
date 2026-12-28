import { ArrowDown } from 'lucide-react'
import { useEffect, useReducer, useRef, useState } from 'react'
import { Button } from './ui/button.js'
import { WorkMark } from './work-mark.js'

/** How long the button takes to fade, in and out; style.css has the same number. */
const FADE_MS = 200

interface Box {
	top: number
	right: number
	bottom: number
	left: number
}

/** Whether two boxes on screen share any ground. */
export function boxesMeet(a: Box, b: Box): boolean {
	return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/**
 * The way back to the newest words, while the reader is above them. While a reply is being worked
 * on it shows the working mark, so the reader knows there is more coming; the arrow takes its place
 * under the pointer or the keyboard. It steps aside, unseen, from whatever the keyboard has focused
 * under it.
 */
/** What the button says beside its arrow while replies wait below. */
export function newRepliesLabel(count: number): string {
	return count === 1 ? '1 new reply' : `${count} new replies`
}

export function JumpToLatest({
	shown,
	working,
	replies = 0,
	onJump,
}: {
	/** Unseen replies below the reader, counted on the button. */
	replies?: number
	/** The reader is away from the end. */
	shown: boolean
	/** The conversation's turn is running. */
	working: boolean
	onJump: () => void
}) {
	const ref = useRef<HTMLButtonElement>(null)
	const [yields, setYields] = useState(false)
	// It stays drawn, the same button, while it fades out.
	const drawn = useRef(shown)
	if (shown) drawn.current = true
	const [, redraw] = useReducer((count: number) => count + 1, 0)
	useEffect(() => {
		if (shown || !drawn.current) return
		const timer = window.setTimeout(() => {
			drawn.current = false
			redraw()
		}, FADE_MS)
		return () => window.clearTimeout(timer)
	}, [shown])
	useEffect(() => {
		if (!shown) return
		const check = () => {
			const button = ref.current
			const focused = document.activeElement
			setYields(
				Boolean(
					button &&
						focused &&
						focused !== button &&
						focused !== document.body &&
						focused.matches(':focus-visible') &&
						boxesMeet(button.getBoundingClientRect(), focused.getBoundingClientRect()),
				),
			)
		}
		check()
		document.addEventListener('focusin', check)
		document.addEventListener('focusout', check)
		document.addEventListener('scroll', check, true)
		return () => {
			document.removeEventListener('focusin', check)
			document.removeEventListener('focusout', check)
			document.removeEventListener('scroll', check, true)
		}
	}, [shown])
	if (!shown && !drawn.current) return null
	return (
		<Button
			ref={ref}
			className="transcript-latest"
			variant="glass"
			size="icon"
			aria-label={replies ? newRepliesLabel(replies) : 'Jump to latest messages'}
			title="Jump to latest messages"
			data-replies={replies ? '' : undefined}
			data-leaving={shown ? undefined : ''}
			data-working={working ? '' : undefined}
			data-yields={yields ? '' : undefined}
			// On its way out it is neither pressed nor reached with Tab, and unseen it is no Tab stop.
			inert={!shown}
			tabIndex={yields ? -1 : undefined}
			onClick={onJump}
		>
			{working && <WorkMark />}
			<ArrowDown aria-hidden="true" />
			{replies > 0 && <span className="transcript-latest-replies">{newRepliesLabel(replies)}</span>}
		</Button>
	)
}
