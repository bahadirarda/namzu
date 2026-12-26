import {
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import {
	MATCH_LIMIT,
	centerRange,
	drawnLines,
	findInCode,
	showRange,
	textRange,
} from '../code-find.js'
import { findRanges, paintMatches, revealRange } from '../conversation-find-text.js'
import { GoToLineBar, PaneFindAnchor, PaneFindBar, type Replacing } from '../pane-find-bar.js'
import { useFindSurface } from '../pane-find.js'

const LABEL = 'Find in file'
const statusOf = (query: string, at: number, count: number) =>
	!query ? '' : count ? `${at + 1} of ${count}${count >= MATCH_LIMIT ? '+' : ''}` : 'No results'

/** The bar of one pane's find: what is typed, which match the person is on, and going back. */
function useFindState() {
	const [shown, setShown] = useState(false)
	const [query, setQuery] = useState('')
	const [ask, setAsk] = useState(0)
	const [at, setAt] = useState(-1)
	const back = useRef<HTMLElement | null>(null)
	const open = useCallback(() => {
		setShown((was) => {
			if (!was) {
				const held = document.activeElement
				back.current = held instanceof HTMLElement ? held : null
				setAt(-1)
			}
			return true
		})
		setAsk((value) => value + 1)
	}, [])
	const close = useCallback(() => {
		setShown(false)
		if (back.current?.isConnected) back.current.focus()
	}, [])
	const change = useCallback((value: string) => {
		setAt(-1)
		setQuery(value)
	}, [])
	return { shown, query, change, ask, at, setAt, open, close }
}

interface LineMatch {
	line: number
	start: number
	end: number
}

/** Find and Go to line in a file shown as source. */
export function useSourceFind({
	root,
	text,
	reveal,
}: {
	/** The element the source is drawn in. */
	root: RefObject<HTMLDivElement | null>
	text: string
	/** Brings a line near enough for a long file to draw it. */
	reveal: (line: number) => void
}) {
	const find = useFindState()
	const [going, setGoing] = useState<number>()
	const [gone, setGone] = useState<{ line: number }>()
	const owner = useRef({})
	const wanted = useRef<number | undefined>(undefined)
	const searching = find.shown && find.query !== ''
	const lines = useMemo(() => text.split(/\r\n|\r|\n/), [text])
	const matches = useMemo(() => {
		const found: LineMatch[] = []
		if (!searching) return found
		for (let index = 0; index < lines.length && found.length < MATCH_LIMIT; index++)
			for (const [start, end] of findInCode(
				lines[index] as string,
				find.query,
				MATCH_LIMIT - found.length,
			))
				found.push({ line: index + 1, start, end })
		return found
	}, [lines, find.query, searching])
	const at = find.at < matches.length ? find.at : -1
	const latest = useRef({ matches, at, reveal })
	latest.current = { matches, at, reveal }

	const paint = useCallback(() => {
		const node = root.current
		const { matches, at } = latest.current
		if (!node || !matches.length) return paintMatches(owner.current, null)
		const row = drawnLines(node)
		const ranges: Range[] = []
		let chosen: Range | undefined
		for (const [index, match] of matches.entries()) {
			const element = row(match.line)
			if (!element) continue
			const range = textRange(element, match.start, match.end)
			if (range) ranges.push(range)
			if (index !== at) continue
			chosen = range
			if (wanted.current === index) {
				wanted.current = undefined
				showRange(element, range)
			}
		}
		paintMatches(owner.current, ranges, chosen)
	}, [root])

	const show = useCallback(
		(index: number) => {
			const match = latest.current.matches[index]
			if (!match) return
			wanted.current = index
			find.setAt(index)
			latest.current.reveal(match.line)
		},
		[find.setAt],
	)
	// New words start from what is in view.
	useEffect(() => {
		if (find.at >= 0 || !matches.length) return
		const node = root.current
		const top = node?.closest('.file-panel-main')?.getBoundingClientRect().top ?? 0
		const row = node ? drawnLines(node) : undefined
		const first = matches.findIndex(
			(match) => (row?.(match.line)?.getBoundingClientRect().bottom ?? -1) > top,
		)
		show(Math.max(0, first))
	}, [matches, find.at, show, root])

	// A long file draws its lines as they come into view, inside trees of the viewer's own.
	const active = searching || gone !== undefined
	useEffect(() => {
		const node = root.current
		if (!node || !active) return
		let frame = 0
		const seen = new WeakSet<ShadowRoot>()
		const observer = new MutationObserver(() => later())
		const watch = () => {
			for (const host of [node, ...node.querySelectorAll<HTMLElement>('diffs-container')])
				for (const inside of host.shadowRoot ? [host.shadowRoot] : []) {
					if (seen.has(inside)) continue
					seen.add(inside)
					observer.observe(inside, { childList: true, subtree: true })
				}
		}
		const later = () => {
			cancelAnimationFrame(frame)
			frame = requestAnimationFrame(() => {
				watch()
				paint()
			})
		}
		observer.observe(node, { childList: true, subtree: true })
		later()
		return () => {
			cancelAnimationFrame(frame)
			observer.disconnect()
		}
	}, [active, paint, root])
	// biome-ignore lint/correctness/useExhaustiveDependencies: painted again when the matches move.
	useEffect(() => {
		if (!searching) return paintMatches(owner.current, null)
		const timers = [0, 80, 300].map((after) => window.setTimeout(paint, after))
		return () => {
			for (const timer of timers) window.clearTimeout(timer)
		}
	}, [searching, matches, at, paint])
	useEffect(() => () => paintMatches(owner.current, null), [])

	const step = useCallback(
		(direction: 1 | -1) => {
			const { matches, at } = latest.current
			if (!matches.length) return
			const next = at < 0 ? (direction > 0 ? 0 : matches.length - 1) : at + direction
			show((next + matches.length) % matches.length)
		},
		[show],
	)
	useFindSurface({
		root: () => root.current,
		find: (command) => {
			setGoing(undefined)
			if (command === 'open' || !find.shown) find.open()
			else step(command === 'next' ? 1 : -1)
			return true
		},
		goToLine: () => {
			// With Find open the keys are its own.
			if (find.shown) return false
			setGoing((value) => (value ?? 0) + 1)
			return true
		},
		dismiss: () => {
			if (going !== undefined) {
				setGoing(undefined)
				return true
			}
			if (!find.shown) return false
			find.close()
			return true
		},
	})

	const held = useRef<HTMLElement | null>(null)
	useEffect(() => {
		if (going === 1) {
			const active = document.activeElement
			held.current = active instanceof HTMLElement ? active : null
		}
	}, [going])
	const bar = (
		<PaneFindAnchor>
			{going !== undefined ? (
				<GoToLineBar
					line={gone?.line ?? 1}
					lines={lines.length}
					ask={going}
					onGo={(line) => {
						setGone({ line })
						setGoing(undefined)
						latest.current.reveal(line)
						if (held.current?.isConnected) held.current.focus()
					}}
					onClose={(returning) => {
						setGoing(undefined)
						if (returning && held.current?.isConnected) held.current.focus()
					}}
				/>
			) : find.shown ? (
				<PaneFindBar
					label={LABEL}
					query={find.query}
					onQuery={find.change}
					status={statusOf(find.query, at, matches.length)}
					count={matches.length}
					ask={find.ask}
					onStep={step}
					onClose={find.close}
				/>
			) : null}
		</PaneFindAnchor>
	)
	return { bar, gone }
}

/** Where the character at `at` stands from the top of what a text box holds. */
function topOf(box: HTMLTextAreaElement, at: number): number {
	const mirror = document.createElement('div')
	copyShape(box, mirror)
	mirror.style.visibility = 'hidden'
	const mark = document.createElement('span')
	mark.textContent = '\u200b'
	mirror.append(box.value.slice(0, at), mark)
	box.parentElement?.append(mirror)
	const top = mark.offsetTop
	mirror.remove()
	return top
}

const SHAPE = [
	'font-family',
	'font-size',
	'font-weight',
	'font-style',
	'font-variant-ligatures',
	'letter-spacing',
	'line-height',
	'tab-size',
	'text-indent',
	'text-transform',
	'word-spacing',
	'white-space',
	'overflow-wrap',
	'word-break',
	'direction',
	'padding-top',
	'padding-right',
	'padding-bottom',
	'padding-left',
	'border-top-width',
	'border-right-width',
	'border-bottom-width',
	'border-left-width',
]

/** Gives `mirror` the shape of the text box, so that its words break where the box's do. */
function copyShape(box: HTMLTextAreaElement, mirror: HTMLElement): void {
	const style = getComputedStyle(box)
	for (const name of SHAPE) mirror.style.setProperty(name, style.getPropertyValue(name))
	mirror.className = 'file-editor-marks'
	// The room the box's own scrollbar takes is not room for its words.
	const borders =
		Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.borderRightWidth)
	mirror.style.width = `${box.clientWidth + borders}px`
	mirror.style.height = `${box.offsetHeight}px`
}

function centre(box: HTMLTextAreaElement, at: number): void {
	const top = topOf(box, at)
	if (top < box.scrollTop + 16 || top > box.scrollTop + box.clientHeight - 32)
		box.scrollTop = Math.max(0, top - box.clientHeight / 3)
}

/** Puts `words` in place of [from, to), as typing would, so that Undo takes it back. */
function typeOver(box: HTMLTextAreaElement, from: number, to: number, words: string): void {
	box.focus()
	box.setSelectionRange(from, to)
	if (words) document.execCommand('insertText', false, words)
	else document.execCommand('delete')
}

/** Find, replace and Go to line in a file being edited. */
export function useEditorFind({
	root,
	box,
	value,
	writable,
}: {
	root: RefObject<HTMLElement | null>
	box: RefObject<HTMLTextAreaElement | null>
	/** What the text box holds. */
	value: string
	writable: boolean
}) {
	const find = useFindState()
	const [going, setGoing] = useState<number>()
	const owner = useRef({})
	const mirror = useRef<HTMLDivElement>(null)
	/** After a replacement: the next match is the first one past what was put in. */
	const after = useRef<number | undefined>(undefined)
	const searching = find.shown && find.query !== ''
	const matches = useMemo(
		() => (searching ? findInCode(value, find.query) : []),
		[value, find.query, searching],
	)
	const at = find.at < matches.length ? find.at : -1
	const latest = useRef({ matches, at })
	latest.current = { matches, at }

	const show = useCallback(
		(index: number) => {
			const match = latest.current.matches[index]
			const node = box.current
			if (!match || !node) return
			find.setAt(index)
			node.setSelectionRange(match[0], match[1])
			centre(node, match[0])
		},
		[find.setAt, box],
	)
	// New words start from what is in view; after a replacement, from past it.
	useEffect(() => {
		const node = box.current
		if (!node) return
		const from = after.current
		if (from !== undefined) {
			after.current = undefined
			if (matches.length)
				show(
					Math.max(
						0,
						matches.findIndex((match) => match[0] >= from),
					),
				)
			return
		}
		// The match it stood on was typed away: the last one is current, and the caret stays.
		if (find.at >= matches.length && matches.length) return find.setAt(matches.length - 1)
		if (find.at >= 0 || !matches.length) return
		const start = node.selectionStart
		show(
			Math.max(
				0,
				matches.findIndex((match) => match[0] >= start),
			),
		)
	}, [matches, find.at, find.setAt, show, box])

	const paint = useCallback(() => {
		const node = box.current
		const under = mirror.current
		const words = under?.firstChild
		const { matches, at } = latest.current
		if (!node || !under || !words) return paintMatches(owner.current, null)
		copyShape(node, under)
		under.scrollTop = node.scrollTop
		const range = ([start, end]: [number, number]) => {
			const made = document.createRange()
			made.setStart(words, start)
			made.setEnd(words, end)
			return made
		}
		const ranges = matches.map(range)
		paintMatches(owner.current, ranges, ranges[at])
	}, [box])
	// biome-ignore lint/correctness/useExhaustiveDependencies: painted again when the text moves.
	useEffect(() => {
		if (!searching) return paintMatches(owner.current, null)
		paint()
		const node = box.current
		if (!node) return
		const scrolled = () => {
			if (mirror.current) mirror.current.scrollTop = node.scrollTop
		}
		node.addEventListener('scroll', scrolled)
		const resized = new ResizeObserver(paint)
		resized.observe(node)
		return () => {
			node.removeEventListener('scroll', scrolled)
			resized.disconnect()
		}
	}, [searching, matches, at, value, paint, box])
	useEffect(() => () => paintMatches(owner.current, null), [])

	const step = useCallback(
		(direction: 1 | -1) => {
			const { matches, at } = latest.current
			if (!matches.length) return
			const next = at < 0 ? (direction > 0 ? 0 : matches.length - 1) : at + direction
			show((next + matches.length) % matches.length)
		},
		[show],
	)

	const replace: Replacing | undefined = writable
		? {
				one(words) {
					const node = box.current
					const match = latest.current.matches[latest.current.at]
					if (!node || !match) return step(1)
					const back = document.activeElement as HTMLElement | null
					after.current = match[0] + words.length
					typeOver(node, match[0], match[1], words)
					back?.focus()
				},
				all(words) {
					const node = box.current
					if (!node) return
					const every = findInCode(node.value, find.query, Number.POSITIVE_INFINITY)
					const first = every[0]
					const last = every.at(-1)
					if (!first || !last) return
					// One piece from the first match to the last, so that one Undo takes it all back.
					let middle = ''
					let from = first[0]
					for (const [start, end] of every) {
						middle += node.value.slice(from, start) + words
						from = end
					}
					const back = document.activeElement as HTMLElement | null
					typeOver(node, first[0], last[1], middle)
					back?.focus()
				},
			}
		: undefined

	useFindSurface({
		root: () => root.current,
		find: (command) => {
			setGoing(undefined)
			if (command === 'open' || !find.shown) find.open()
			else step(command === 'next' ? 1 : -1)
			return true
		},
		goToLine: () => {
			// With Find open the keys are its own.
			if (find.shown) return false
			setGoing((value) => (value ?? 0) + 1)
			return true
		},
		dismiss: () => {
			if (going !== undefined) {
				setGoing(undefined)
				return true
			}
			if (!find.shown) return false
			find.close()
			return true
		},
	})

	const caret = box.current?.value.slice(0, box.current.selectionStart).split('\n').length ?? 1
	const bar = (
		<PaneFindAnchor>
			{going !== undefined ? (
				<GoToLineBar
					line={caret}
					lines={value.split('\n').length}
					ask={going}
					onGo={(line, column) => {
						setGoing(undefined)
						const node = box.current
						if (!node) return
						const lines = node.value.split('\n')
						let pos = 0
						for (let index = 0; index < line - 1; index++) pos += (lines[index]?.length ?? 0) + 1
						pos += Math.min(Math.max((column ?? 1) - 1, 0), lines[line - 1]?.length ?? 0)
						node.focus()
						node.setSelectionRange(pos, pos)
						centre(node, pos)
					}}
					onClose={(returning) => {
						setGoing(undefined)
						if (returning) box.current?.focus()
					}}
				/>
			) : find.shown ? (
				<PaneFindBar
					label={LABEL}
					query={find.query}
					onQuery={find.change}
					status={statusOf(find.query, at, matches.length)}
					count={matches.length}
					ask={find.ask}
					onStep={step}
					onClose={find.close}
					replace={replace}
				/>
			) : null}
		</PaneFindAnchor>
	)
	/** The words again, under the box, where the matches can be marked. */
	const marks = searching ? (
		<div ref={mirror} className="file-editor-marks" aria-hidden="true">
			{`${value}\u200b`}
		</div>
	) : null
	return { bar, marks }
}

/** Find in a file shown as a document: what is drawn is what is searched. */
export function useDocumentFind(root: RefObject<HTMLDivElement | null>, text: string) {
	const find = useFindState()
	const owner = useRef({})
	// Kept with the words they were found for: the ranges of the letter before are never gone to.
	const [found, setFound] = useState<{ query: string; ranges: Range[] }>({ query: '', ranges: [] })
	const searching = find.shown && find.query !== ''
	const ranges = useMemo(
		() => (found.query === find.query ? found.ranges : []),
		[found, find.query],
	)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the page is read again when the file changes.
	useEffect(() => {
		const node = root.current
		const query = searching ? find.query : ''
		setFound({ query: find.query, ranges: node && query ? findRanges(node, query) : [] })
	}, [searching, find.query, text, root])
	const at = find.at < ranges.length ? find.at : -1
	const latest = useRef({ ranges, at })
	latest.current = { ranges, at }
	const show = useCallback(
		(index: number) => {
			const node = root.current
			const range = latest.current.ranges[index]
			if (!node || !range) return
			find.setAt(index)
			revealRange(node, range)
			range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
			centerRange(range)
		},
		[find.setAt, root],
	)
	useEffect(() => {
		if (find.at >= 0 || !ranges.length) return
		const top = root.current?.closest('.file-panel-main')?.getBoundingClientRect().top ?? 0
		show(
			Math.max(
				0,
				ranges.findIndex((range) => range.getBoundingClientRect().bottom > top),
			),
		)
	}, [ranges, find.at, show, root])
	useEffect(() => {
		paintMatches(owner.current, searching ? ranges : null, ranges[at])
	}, [searching, ranges, at])
	useEffect(() => () => paintMatches(owner.current, null), [])
	const step = useCallback(
		(direction: 1 | -1) => {
			const { ranges, at } = latest.current
			if (!ranges.length) return
			const next = at < 0 ? (direction > 0 ? 0 : ranges.length - 1) : at + direction
			show((next + ranges.length) % ranges.length)
		},
		[show],
	)
	useFindSurface({
		root: () => root.current,
		find: (command) => {
			if (command === 'open' || !find.shown) find.open()
			else step(command === 'next' ? 1 : -1)
			return true
		},
		dismiss: () => {
			if (!find.shown) return false
			find.close()
			return true
		},
	})
	return (
		<PaneFindAnchor>
			{find.shown ? (
				<PaneFindBar
					label={LABEL}
					query={find.query}
					onQuery={find.change}
					status={statusOf(find.query, at, ranges.length)}
					count={ranges.length}
					ask={find.ask}
					onStep={step}
					onClose={find.close}
				/>
			) : null}
		</PaneFindAnchor>
	)
}

/** A drawn page with a Find of its own: a notebook's cells, or a page out of an archive. */
export function FoundPage({ text, children }: { text: string; children: ReactNode }) {
	const root = useRef<HTMLDivElement>(null)
	const find = useDocumentFind(root, text)
	return (
		<div ref={root}>
			{find}
			{children}
		</div>
	)
}
