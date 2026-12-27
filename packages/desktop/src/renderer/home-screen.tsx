/**
 * The look of a new conversation: what stands above the message box, what stands under it, the
 * one-line notices and the way down to the bottom with the first message. Behaviour is in
 * `use-home.ts` and `home-place.ts`.
 */
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react'
import { SHORT_PANE } from './composer-two-part.js'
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
			<h1 id={id} data-composer-heading className="home-heading composer-column" dir="auto">
				{parts ? (
					<>
						{parts.before}
						<HomeHeadingName name={parts.name} after={parts.after} />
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
	height: number
	/** The width of the column the box and its row share. */
	width: number
	project: HTMLElement | null
	leaving: { node: HTMLElement; top: number; height: number }[]
}

/** The space above the field and how far a draft may grow. Every number is read from what does not
 * depend on the answer (the notices, what stands under the box, the controls, what is attached), and
 * the heading is decided afresh each time, so nothing this hides or resizes can undo it. */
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
	const surface = box.querySelector<HTMLElement>('[data-chat-composer-main-surface]')
	const body = box.querySelector<HTMLElement>('[data-chat-composer-body]')
	const words = body?.querySelector<HTMLElement>('.composer-input-stack')
	const measure = () => {
		const notices = box.offsetTop
		const boxRect = box.getBoundingClientRect()
		const rootRect = root.getBoundingClientRect()
		// The top bar and any banner are part of the pane the field stands in the middle of, so a
		// banner that comes or goes leaves the field where it is.
		const offset = pane ? rootRect.top - pane.getBoundingClientRect().top : 0
		const height = pane?.clientHeight || root.clientHeight
		if (pane) above.style.setProperty('--home-offset', `${offset}px`)
		above.style.setProperty('--home-notices', `${notices}px`)
		if (surface && body && words && height > 0) {
			// What the box holds besides its words: its own padding, the gap and the controls.
			const frame = surface.offsetHeight - body.offsetHeight
			const under = dock.getBoundingClientRect().bottom - boxRect.bottom
			const most = Math.max(52, Math.min(384, height - offset - 8 - notices - under - frame))
			const held = Math.max(0, body.scrollHeight - words.offsetHeight)
			// The words themselves stop at two fifths of the pane; the box's own inset is 8 of it.
			const text = Math.max(44, Math.min(height * 0.4, most - held) - 8)
			root.style.setProperty('--home-body-max', `${most}px`)
			root.style.setProperty('--home-text-cap', `${text}px`)
		}
		// A short pane takes the smaller heading first; where even that has no room, it stays only as
		// the box's description.
		const compact = height < SHORT_PANE
		above.removeAttribute('data-crowded')
		above.toggleAttribute('data-compact', compact)
		const short = () => {
			if (!heading) return false
			const spaces = getComputedStyle(above)
			return (
				heading.offsetHeight +
					Number.parseFloat(spaces.paddingTop) +
					Number.parseFloat(spaces.paddingBottom) +
					dock.offsetHeight >
				root.clientHeight
			)
		}
		if (!compact && short()) above.setAttribute('data-compact', '')
		above.toggleAttribute('data-crowded', root.clientHeight < 200 || short())
		below.toggleAttribute('data-short', height < SHORT_PANE)
		// A wrapped strip either fits in full or yields to the note. Its measured height stays put.
		below.toggleAttribute('data-tight', options.offsetHeight > below.clientHeight)
		const shown = box.getBoundingClientRect()
		save({
			top: shown.top - rootRect.top,
			height: shown.height,
			width: shown.width,
			project: row.querySelector('.composer-row-project'),
			leaving: [above, below].map((node) => {
				const rect = node.getBoundingClientRect()
				return { node, top: rect.top - rootRect.top, height: rect.height }
			}),
		})
	}
	const observer = new ResizeObserver(measure)
	for (const node of [root, dock, box, row, options]) observer.observe(node)
	// A name wrapping onto a second line can move the field in a short pane.
	if (heading) observer.observe(heading)
	// A bar above the stage that comes, goes or changes its words moves this whole surface at once. The
	// sizes above report it only after the frame's callbacks, and a menu that places itself in between
	// reads the field where it will never be drawn. A change to the page is reported in the same turn.
	const bars = new MutationObserver((changes) => {
		// What a side pane draws is its own affair: a terminal or a page can change many times a second.
		const above = ({ target }: MutationRecord) =>
			!root.contains(target) &&
			!(target instanceof Element ? target : target.parentElement)?.closest('.pane-tile')
		if (changes.some(above)) measure()
	})
	if (pane) bars.observe(pane, { childList: true, characterData: true, subtree: true })
	measure()
	return () => {
		observer.disconnect()
		bars.disconnect()
	}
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

/** The drawing behind the first screen goes away with the heading: it is put, where it stands, into
 * the surface that fades. */
export function takeScene(root: HTMLElement, surface: HTMLElement) {
	const pane = root.closest<HTMLElement>('.workspace')
	const scene = pane?.querySelector<HTMLElement>(':scope > .start-scene')
	if (!pane || !scene) return
	const above = root.getBoundingClientRect().top - pane.getBoundingClientRect().top
	const { offsetWidth: width, offsetHeight: height } = scene
	// Sent while it was still arriving, it fades from where it had got to, not from full strength.
	const { opacity } = getComputedStyle(scene)
	scene.dataset.leaving = ''
	Object.assign(scene.style, {
		opacity,
		top: `${-above}px`,
		left: '0',
		right: 'auto',
		bottom: 'auto',
		width: `${width}px`,
		height: `${height}px`,
	})
	surface.append(scene)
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
 * usual place while the box takes its docked height and width, and the heading and the ideas fade where
 * they were. Only a send travels; opening a conversation, New, a tab or a picked place change at
 * once. The box stays mounted throughout, so the cursor is not lost.
 */
export function useHomeTravel(
	home: boolean,
	sent: boolean,
	wrap: RefObject<HTMLDivElement | null>,
	dock: RefObject<HTMLDivElement | null>,
): void {
	const last = useRef<HomeLayout>(undefined)
	const travel = useRef<Animation[]>([])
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
			for (const animation of travel.current) animation.cancel()
			travel.current = []
			stack.removeAttribute('data-travelling')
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
		const rect = box.getBoundingClientRect()
		const top = rect.top - root.getBoundingClientRect().top
		// The dock is held by its bottom edge: it moves by the change of the box's bottom edge, and
		// the box's height closes on the same curve, so both edges travel to their places.
		const distance = top + rect.height - (before.top + before.height)
		const field = box.querySelector<HTMLElement>('[data-chat-composer-main-surface]')
		const column = box.closest<HTMLElement>('.composer-column')
		const widens = column !== null && before.width !== rect.width
		if (distance !== 0 || before.height !== rect.height || widens) {
			const timing =
				distance < 0
					? { duration: 120, easing: style.getPropertyValue('--ease-snap').trim() }
					: { duration: 200, easing: style.getPropertyValue('--ease-out').trim() }
			// The transcript keeps clear of the dock as it will rest, not as it is in mid-air.
			const stage = root.parentElement
			const settled = `${stack.getBoundingClientRect().height}px`
			stage?.style.setProperty('--composer-height', settled)
			stack.setAttribute('data-travelling', '')
			const moving = stack.animate(
				[{ transform: `translateY(${-distance}px)` }, { transform: 'none' }],
				timing,
			)
			travel.current = [moving]
			if (field && before.height !== rect.height)
				travel.current.push(
					field.animate([{ height: `${before.height}px` }, { height: `${rect.height}px` }], timing),
				)
			// The conversation's column is wider than the first screen's; it stays centred as it opens.
			if (widens)
				travel.current.push(
					column.animate([{ width: `${before.width}px` }, { width: `${rect.width}px` }], timing),
				)
			const landed = () => {
				stack.removeAttribute('data-travelling')
				// Whatever changed on the way (a card arriving) is read now.
				stage?.style.setProperty('--composer-height', `${stack.getBoundingClientRect().height}px`)
			}
			void moving.finished.then(landed, landed)
		}
		// Dissolve the home surface as a whole behind the moving dock, so the
		// first message never paints through a fully visible heading.
		const surface = document.createElement('div')
		surface.className = 'home-leaving'
		surface.inert = true
		surface.setAttribute('aria-hidden', 'true')
		takeScene(root, surface)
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
