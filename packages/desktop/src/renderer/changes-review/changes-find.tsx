import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { isPicturePath } from '../../shared/picture.js'
import {
	MATCH_LIMIT,
	drawnLines,
	findInCode,
	showInLongText,
	showRange,
	textRange,
} from '../code-find.js'
import { paintMatches } from '../conversation-find-text.js'
import { PaneFindAnchor, PaneFindBar } from '../pane-find-bar.js'
import { useFindSurface } from '../pane-find.js'
import { richDiffVerdict } from './diff-gate.js'
import type { DiffBody } from './diff-pane.js'
import { type DiffRow, type PatchRow, diffRows, patchRows } from './find-model.js'
import { type ReviewFile, unifiedDiff } from './model.js'

interface Match extends DiffRow {
	path: string
	/** Which edit of a file edited more than once. */
	edit?: number
	/** Where its line begins in the plain patch, for a diff too large to be drawn. */
	at?: number
	start: number
	end: number
}

const keyOf = (match: Match) =>
	`${match.path}\n${match.edit ?? ''}\n${match.side}\n${match.line}\n${match.start}`

/** When the viewer draws later than the page says it changed, the matches are painted again. */
const REPAINT_MS = [60, 250, 800]

/**
 * Find over every file of the review, those not read or not drawn yet included: their text is
 * read when the search starts, and a match opens its file and its folded lines.
 */
export function useChangesFind({
	root,
	files,
	bodyOf,
	request,
	whole,
	inFull,
	open,
}: {
	root: RefObject<HTMLDivElement | null>
	files: readonly ReviewFile[]
	bodyOf: (file: ReviewFile) => DiffBody
	request: (file: ReviewFile) => void
	/** The diffs show every line of their files. */
	whole: boolean
	/** Large files the person asked to see in full. */
	inFull: ReadonlySet<string>
	open: (path: string) => void
}) {
	const [shown, setShown] = useState(false)
	const [query, setQuery] = useState('')
	const [asked, setAsked] = useState(0)
	const [ask, setAsk] = useState(0)
	const [current, setCurrent] = useState<string>()
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
	const owner = useRef({})
	/** The match to bring into view as soon as it is drawn. */
	const wanted = useRef<string | undefined>(undefined)
	/** New words: go to their first match once the files above it have been read. */
	const fresh = useRef(false)
	const back = useRef<HTMLElement | null>(null)
	const searching = shown && query !== ''

	// Rows are worked out once per text: a diff is not parsed again for every letter typed.
	const cache = useRef(
		new WeakMap<object, { before: string; after: string; whole: boolean; rows: DiffRow[] }>(),
	)
	const rowsOf = (key: object, before: string, after: string) => {
		const known = cache.current.get(key)
		if (known && known.before === before && known.after === after && known.whole === whole)
			return known.rows
		const rows = diffRows(before, after, whole)
		cache.current.set(key, { before, after, whole, rows })
		return rows
	}
	const patches = useRef(
		new WeakMap<object, { before: string; after: string; patch: string; rows: PatchRow[] }>(),
	)
	const patchedOf = (
		key: object,
		path: string,
		before: string,
		after: string,
		oldPath?: string,
	) => {
		const known = patches.current.get(key)
		if (known && known.before === before && known.after === after) return known
		const patch = unifiedDiff(path, before, after, oldPath)
		const made = { before, after, patch, rows: patchRows(patch) }
		patches.current.set(key, made)
		return made
	}

	const matches: Match[] = []
	let loading = false
	let loadingBefore = false
	let leftOut = false
	let capped = false
	if (searching) {
		for (const file of files) {
			if (file.status === 'binary' || file.binary || file.whitespaceOnly || file.noDiff) continue
			if (isPicturePath(file.path)) continue
			const body = bodyOf(file)
			if (body.state === 'loading') {
				loading = true
				if (!matches.length) loadingBefore = true
				continue
			}
			if (body.state === 'error') {
				leftOut = true
				continue
			}
			if (body.binary || body.picture) continue
			const rich = richDiffVerdict({
				before: body.before,
				after: body.after,
				added: file.added,
				removed: file.removed,
			}).rich
			if (body.truncated || file.cut) leftOut = true
			const parts =
				file.edits && file.edits.length > 1
					? file.edits.map((edit, index) => ({ key: edit, edit: index, ...edit }))
					: [
							{
								key: body,
								edit: undefined,
								before: body.before ?? '',
								after: body.after ?? '',
							},
						]
			let inFile = 0
			let base = 0
			for (const part of parts) {
				// A receipt's body is made again at every draw; its file stays the same.
				const key = part.edit === undefined && file.content ? file : part.key
				let rows: readonly (DiffRow & { at?: number })[]
				if (rich || inFull.has(file.path)) rows = rowsOf(key, part.before, part.after)
				else {
					// Its unchanged lines are not in the patch, so the count says there may be more.
					leftOut = true
					// Too large to be drawn: the plain patch is what stands there, and is searched.
					const oldPath = part.edit === undefined ? file.oldPath : undefined
					const made = patchedOf(key, file.path, part.before, part.after, oldPath)
					const from = base
					rows = from ? made.rows.map((row) => ({ ...row, at: row.at + from })) : made.rows
					base += made.patch.length
				}
				for (const row of rows) {
					for (const [start, end] of findInCode(row.text, query, MATCH_LIMIT - inFile)) {
						matches.push({ ...row, path: file.path, edit: part.edit, start, end })
						inFile++
					}
					if (inFile >= MATCH_LIMIT) break
				}
				// Counted file by file, so a word that fills one file does not hide the next.
				if (inFile >= MATCH_LIMIT) {
					capped = true
					break
				}
			}
		}
	}

	// The text of every file is asked for when the search begins, and again when it was let go.
	useEffect(() => {
		if (!searching) return
		// A picture has no words, and one of a closed file is let go again as soon as it arrives.
		for (const file of files)
			if (file.status !== 'binary' && !file.binary && !isPicturePath(file.path)) request(file)
	})

	const at = current ? matches.findIndex((match) => keyOf(match) === current) : -1
	const latest = useRef({ matches, at, open })
	latest.current = { matches, at, open }

	const paint = useCallback(() => {
		const node = root.current
		const { matches, at } = latest.current
		if (!node || !matches.length) return paintMatches(owner.current, null)
		const byPath = new Map<string, number[]>()
		matches.forEach((match, index) => {
			const list = byPath.get(match.path)
			if (list) list.push(index)
			else byPath.set(match.path, [index])
		})
		const ranges: Range[] = []
		let chosen: Range | undefined
		for (const section of node.querySelectorAll<HTMLElement>('[data-file-section]')) {
			const list = byPath.get(section.dataset.path ?? '')
			if (!list) continue
			const views = new Map<number | undefined, ReturnType<typeof drawnLines>>()
			const plain = section.querySelector<HTMLElement>('pre.changes-plain-patch')
			for (const index of list) {
				const match = matches[index] as Match
				if (plain && match.at !== undefined) {
					const range = textRange(plain, match.at + match.start, match.at + match.end)
					if (!range) continue
					ranges.push(range)
					if (index !== at) continue
					chosen = range
					if (wanted.current === keyOf(match)) {
						wanted.current = undefined
						const stack = node.querySelector<HTMLElement>('.changes-stack')
						if (stack) showInLongText(stack, plain, range)
					}
					continue
				}
				let lines = views.get(match.edit)
				if (!lines) {
					const view =
						match.edit === undefined
							? section
							: section.querySelector<HTMLElement>(`[data-edit="${match.edit + 1}"]`)
					if (!view) continue
					lines = drawnLines(view)
					views.set(match.edit, lines)
				}
				const row = lines(match.line, match.side)
				if (!row) continue
				const range = textRange(row, match.start, match.end)
				if (range) ranges.push(range)
				if (index !== at) continue
				chosen = range
				if (wanted.current === keyOf(match)) {
					wanted.current = undefined
					showRange(row, range)
				}
			}
		}
		paintMatches(owner.current, ranges, chosen)
	}, [root])

	const show = useCallback((index: number) => {
		const match = latest.current.matches[index]
		if (!match) return
		fresh.current = false
		wanted.current = keyOf(match)
		// Asked for again, it is brought back into view also when it was the current one.
		setAsked((value) => value + 1)
		latest.current.open(match.path)
		if (match.folded) setExpanded((paths) => new Set(paths).add(match.path))
		setCurrent(keyOf(match))
	}, [])

	// The first match from where the person is reading, once what stands above it has been read.
	useEffect(() => {
		if (!fresh.current || !matches.length || (loading && loadingBefore)) return
		const top = root.current?.querySelector('.changes-stack')?.getBoundingClientRect().top ?? 0
		const below = new Set(
			[...(root.current?.querySelectorAll<HTMLElement>('[data-file-section]') ?? [])]
				.filter((section) => section.getBoundingClientRect().bottom > top)
				.map((section) => section.dataset.path),
		)
		const first = matches.findIndex((match) => below.has(match.path))
		show(Math.max(0, first))
	})

	// The viewer draws its lines after the page changes, and inside trees of its own.
	useEffect(() => {
		if (!searching) return
		const node = root.current
		if (!node) return
		let frame = 0
		const seen = new WeakSet<ShadowRoot>()
		const later = () => {
			cancelAnimationFrame(frame)
			frame = requestAnimationFrame(() => {
				watch()
				paint()
			})
		}
		const observer = new MutationObserver(later)
		const watch = () => {
			for (const host of node.querySelectorAll('diffs-container')) {
				const inside = host.shadowRoot
				if (!inside || seen.has(inside)) continue
				seen.add(inside)
				observer.observe(inside, { childList: true, subtree: true })
			}
		}
		observer.observe(node, { childList: true, subtree: true })
		later()
		return () => {
			cancelAnimationFrame(frame)
			observer.disconnect()
		}
	}, [searching, paint, root])

	const painted = searching ? `${current ?? ''}|${query}|${matches.length}|${asked}` : ''
	useEffect(() => {
		if (!painted) return paintMatches(owner.current, null)
		const timers = [0, ...REPAINT_MS].map((after) => window.setTimeout(paint, after))
		return () => {
			for (const timer of timers) window.clearTimeout(timer)
		}
	}, [painted, paint])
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

	const openFind = useCallback(() => {
		if (!shown) {
			const held = document.activeElement
			back.current = held instanceof HTMLElement ? held : null
			// What was typed last time is searched again from here.
			fresh.current = true
			setCurrent(undefined)
		}
		setShown(true)
		setAsk((value) => value + 1)
	}, [shown])
	const close = () => {
		setShown(false)
		wanted.current = undefined
		fresh.current = false
		if (back.current?.isConnected) back.current.focus()
	}

	useFindSurface({
		root: () => root.current,
		find: (command) => {
			if (!files.length) return false
			if (command === 'open' || !shown) openFind()
			else step(command === 'next' ? 1 : -1)
			return true
		},
		dismiss: () => {
			if (!shown) return false
			close()
			return true
		},
	})

	const count = matches.length
	const more = loading || leftOut || capped ? '+' : ''
	const status = !searching
		? ''
		: count
			? `${at < 0 ? 0 : at + 1} of ${count}${more}`
			: loading
				? ''
				: leftOut
					? 'No results. Some files could not be searched in full.'
					: 'No results'
	const bar = shown ? (
		<PaneFindAnchor>
			<PaneFindBar
				label="Find in changes"
				query={query}
				onQuery={(value) => {
					fresh.current = true
					wanted.current = undefined
					setCurrent(undefined)
					setQuery(value)
				}}
				status={status}
				count={count}
				ask={ask}
				onStep={step}
				onClose={close}
			/>
		</PaneFindAnchor>
	) : null
	return { bar, open: openFind, expanded }
}
