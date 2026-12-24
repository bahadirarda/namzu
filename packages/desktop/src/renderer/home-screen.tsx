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
			<h1 id={id} data-composer-heading className="home-heading" dir="auto">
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
			<div className="home-options composer-column">
				{ideas && (
					<fieldset
						className="starter-actions starter-actions-strip home-ideas"
						aria-label="Ideas to get started"
						data-quiet={quiet || undefined}
						inert={quiet}
					>
						{ideas}
					</fieldset>
				)}
				{note && (
					<p className="provider-auto-note" data-slot="provider-auto-note">
						{note}
					</p>
				)}
			</div>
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
		<output className="home-notice">
			<span dir="auto">{text}</span>
			{action && onAction && (
				<button type="button" onClick={onAction}>
					{action}
				</button>
			)}
		</output>
	)
}

interface HomeLayout {
	top: number
	project: HTMLElement | null
	leaving: { node: HTMLElement; top: number; height: number }[]
}

/** A notice takes space above the field. Only the field and the model card count as growth.
 * Observe their inputs, never the two spaces the calculation sizes. */
function measureHome(
	root: HTMLElement,
	dock: HTMLElement,
	box: HTMLElement,
	save: (layout: HomeLayout) => void,
) {
	const above = root.querySelector<HTMLElement>('.home-above')
	const below = root.querySelector<HTMLElement>('.home-below')
	const options = below?.querySelector<HTMLElement>('.home-options')
	const row = dock.querySelector<HTMLElement>('[data-composer-row]')
	if (!above || !below || !options || !row) return
	const heading = above.querySelector('h1')
	const pane = root.closest('.workspace')
	/** The heading with the space round it, as last shown. */
	let headingRoom = 0
	const measure = () => {
		const notices = box.offsetTop
		const bar = row.offsetHeight
		// Read only while it is shown, so that hiding it cannot undo itself.
		if (heading && !above.hasAttribute('data-crowded')) {
			const spaces = getComputedStyle(above)
			headingRoom =
				heading.offsetHeight +
				Number.parseFloat(spaces.paddingTop) +
				Number.parseFloat(spaces.paddingBottom)
		}
		above.toggleAttribute(
			'data-crowded',
			root.clientHeight < 200 || headingRoom + dock.offsetHeight > root.clientHeight,
		)
		// The top bar and any banner are part of the pane the field stands in the middle of, so a
		// banner that comes or goes leaves the field where it is.
		if (pane) {
			const offset = root.getBoundingClientRect().top - pane.getBoundingClientRect().top
			above.style.setProperty('--home-offset', `${offset}px`)
		}
		above.style.setProperty('--home-notices', `${notices}px`)
		above.style.setProperty('--home-bar', `${bar}px`)
		// A wrapped strip either fits in full or yields to the note. Its measured height stays put.
		below.toggleAttribute('data-tight', options.offsetHeight > below.clientHeight)
		const origin = root.getBoundingClientRect().top
		save({
			top: box.getBoundingClientRect().top - origin,
			project: row.querySelector('.composer-row-project'),
			leaving: [above, below].map((node) => {
				const rect = node.getBoundingClientRect()
				return { node, top: rect.top - origin, height: rect.height }
			}),
		})
	}
	const observer = new ResizeObserver(measure)
	for (const node of [root, dock, box, row, options]) observer.observe(node)
	// A name wrapping onto a second line can move the field in a short pane.
	if (heading) observer.observe(heading)
	measure()
	return () => observer.disconnect()
}

function fadingCopy(node: HTMLElement) {
	const copy = node.cloneNode(true) as HTMLElement
	copy.inert = true
	copy.setAttribute('aria-hidden', 'true')
	copy.removeAttribute('data-composer-home')
	copy.removeAttribute('data-composer-home-below')
	for (const named of copy.querySelectorAll('[id], [data-composer-heading]')) {
		named.removeAttribute('id')
		named.removeAttribute('data-composer-heading')
	}
	return copy
}

/** Creating the first tab can unmount the project picker mid-close. Let an inert copy
 * complete the same exit in the row even when the conversation ID changes. */
function closeProject(dock: HTMLElement, project: HTMLElement) {
	const start = dock.querySelector('.composer-row-start')
	if (!start) return
	const copy = fadingCopy(project)
	copy.setAttribute('data-leaving', '')
	start.prepend(copy)
	const done = () => copy.remove()
	const exit = copy.getAnimations()[0]
	if (exit) void exit.finished.then(done, done)
	else done()
}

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
	const last = useRef<HomeLayout>(undefined)
	const travel = useRef<Animation>(undefined)
	useLayoutEffect(() => {
		const root = wrap.current
		const stack = dock.current
		const before = last.current
		last.current = undefined
		if (!root || !stack || (!home && !before)) return
		const box = stack.querySelector<HTMLElement>('[data-slot="composer-shell"]')
		if (!box) return
		if (home) {
			// New can return to this pane before the previous send has settled.
			travel.current?.cancel()
			travel.current = undefined
			for (const copy of root.querySelectorAll('.home-leaving, .composer-row-project[inert]'))
				copy.remove()
			return measureHome(root, stack, box, (layout) => {
				last.current = layout
			})
		}
		if (!before || !sent || reducedMotion(window)?.matches) return
		// Absent where the page has no animations (a test page): the final layout is simply shown.
		if (typeof stack.animate !== 'function') return
		const style = getComputedStyle(root)
		const fade = { duration: 120, easing: style.getPropertyValue('--ease-out').trim() }
		if (before.project) closeProject(stack, before.project)
		const top = box.getBoundingClientRect().top - root.getBoundingClientRect().top
		const distance = top - before.top
		if (distance > 0) {
			// Match the steady part of the descent to the initial slope of the
			// landing curve. The last quarter of the time covers the last 13%.
			travel.current = stack.animate(
				[
					{ transform: `translateY(${-distance}px)` },
					{
						offset: 0.75,
						transform: `translateY(${-distance * 0.13}px)`,
						easing: style.getPropertyValue('--ease-snap').trim(),
					},
					{ transform: 'none' },
				],
				{ duration: 200 },
			)
		}
		// Dissolve the home surface as a whole behind the moving dock, so the
		// first message never paints through a fully visible heading.
		const surface = document.createElement('div')
		surface.className = 'home-leaving'
		surface.inert = true
		surface.setAttribute('aria-hidden', 'true')
		for (const { node, top: at, height } of before.leaving) {
			const ghost = fadingCopy(node)
			ghost.style.top = `${at}px`
			ghost.style.height = `${height}px`
			surface.append(ghost)
		}
		root.append(surface)
		const done = () => surface.remove()
		void surface
			.animate([{ opacity: 1 }, { opacity: 0 }], { ...fade, fill: 'forwards' })
			.finished.then(done, done)
	}, [home, sent, wrap, dock])
}
