/**
 * The look of a new conversation: what stands above the message box, what stands under it, the
 * one-line notices and the way down to the bottom with the first message. Behaviour is in
 * `use-home.ts` and `home-place.ts`.
 */
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react'
import { HomeHeadingName } from './home-heading-name.js'
import { reducedMotion } from './motion-setting.js'
import './home-screen.css'

/** The heading above the box. It keeps its height while the words are not known yet. */
export function HomeHeading({
	id,
	text,
	parts,
}: {
	id: string
	text: string
	parts?: { before: string; name: string; after: string } | undefined
}) {
	return (
		<div className="home-above" data-composer-home>
			<h1 id={id} data-composer-heading className="home-heading">
				{parts ? (
					<>
						{parts.before}
						<HomeHeadingName name={parts.name} />
						{parts.after}
					</>
				) : (
					text
				)}
			</h1>
		</div>
	)
}

/** What stands under the box and its row: the ideas, then the automatic-model sentence. */
export function HomeBelow({
	ideas,
	quiet,
	note,
}: {
	ideas?: ReactNode
	/** Something is written: the ideas step out of sight and keep their room. */
	quiet: boolean
	note?: string | undefined
}) {
	return (
		<div className="home-below" data-composer-home-below>
			{ideas && (
				<div
					className="starter-actions starter-actions-strip home-ideas"
					aria-label="Ideas to get started"
					data-quiet={quiet || undefined}
				>
					{ideas}
				</div>
			)}
			{note && (
				<p className="provider-auto-note" data-slot="provider-auto-note">
					{note}
				</p>
			)}
		</div>
	)
}

/** One quiet line above the box, with at most one thing to do about it. */
export function HomeNotice({
	text,
	action,
	onAction,
}: {
	text: string
	action?: string
	onAction?: () => void
}) {
	return (
		<output className="home-notice composer-column">
			<span>{text}</span>
			{action && onAction && (
				<button type="button" onClick={onAction}>
					{action}
				</button>
			)}
		</output>
	)
}

const TRAVEL = { duration: 200, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
const FADE = { duration: 120, easing: 'cubic-bezier(0.165, 0.84, 0.44, 1)' }

/**
 * The first message: the box, its row and anything docked with it travel straight down to their
 * usual place, while the heading and the ideas fade where they were. Only a send travels; opening a
 * conversation, New, a tab or a picked place change at once. The box stays mounted throughout, so
 * the cursor is not lost.
 */
export function useHomeTravel(
	home: boolean,
	sent: boolean,
	wrap: RefObject<HTMLDivElement | null>,
	dock: RefObject<HTMLDivElement | null>,
): void {
	const last = useRef<{
		home: boolean
		top: number
		leaving: { node: HTMLElement; top: number; height: number }[]
	}>(undefined)
	useLayoutEffect(() => {
		const root = wrap.current
		const stack = dock.current
		const box = stack?.querySelector<HTMLElement>('[data-chat-composer-stack]')
		if (!root || !stack || !box) return
		const origin = root.getBoundingClientRect().top
		const top = box.getBoundingClientRect().top - origin
		const before = last.current
		last.current = {
			home,
			top,
			leaving: home
				? [...root.querySelectorAll<HTMLElement>(':scope > .home-above, :scope > .home-below')].map(
						(node) => ({ node, top: node.offsetTop, height: node.offsetHeight }),
					)
				: [],
		}
		if (!before?.home || home || !sent || reducedMotion(window)?.matches) return
		// Absent where the page has no animations (a test page): the final layout is simply shown.
		if (typeof stack.animate !== 'function') return
		if (before.top !== top)
			stack.animate(
				[{ transform: `translateY(${before.top - top}px)` }, { transform: 'none' }],
				TRAVEL,
			)
		for (const { node, top: at, height } of before.leaving) {
			const ghost = node.cloneNode(true) as HTMLElement
			ghost.removeAttribute('data-composer-home')
			ghost.removeAttribute('data-composer-home-below')
			for (const named of ghost.querySelectorAll('[id], [data-composer-heading]')) {
				named.removeAttribute('id')
				named.removeAttribute('data-composer-heading')
			}
			ghost.setAttribute('aria-hidden', 'true')
			ghost.inert = true
			ghost.classList.add('home-leaving')
			ghost.style.top = `${at}px`
			ghost.style.height = `${height}px`
			root.append(ghost)
			const done = () => ghost.remove()
			void ghost
				.animate([{ opacity: 1 }, { opacity: 0 }], { ...FADE, fill: 'forwards' })
				.finished.then(done, done)
		}
	})
}
