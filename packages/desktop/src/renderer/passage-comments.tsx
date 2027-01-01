import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { UNFOLD_MS, revealRange } from './conversation-find-text.js'
import {
	COMMENT_LIMIT,
	type LineReference,
	NOTE_LIMIT,
	formatReferenceDraft,
	quoteReference,
	readReferenceDraft,
	referenceKey,
} from './line-reference.js'
import { movedField } from './moved-field.js'
import { type PassagePlace, passageRange } from './passage-range.js'
import { isMaterialPaste } from './paste-ranges.js'
import { Button } from './ui/button.js'
import { useUnsavedWork } from './unsaved-work.js'
import './line-comments.css'
import './passage-comments.css'

/** Comments on passages of replies: those waiting in the draft, and the one being written. */
export interface PassageComments {
	/** The commented passages of the draft, in the order of their numbers. */
	list: readonly LineReference[]
	/** The passage a comment is being written for. */
	writing?: LineReference
	/** A passage to scroll to; raised each time it is asked for. */
	shown?: { key: string; request: number }
	placeOf: (reference: LineReference) => PassagePlace | undefined
	/**
	 * A comment on a passage just selected, or the one already on that place. `placeAt` finds where
	 * an earlier comment stands when this window did not see it selected.
	 */
	start: (
		passage: string,
		place?: PassagePlace,
		placeAt?: (reference: LineReference) => PassagePlace | undefined,
	) => void
	/** The comment of a passage, from its mark or its chip. */
	open: (reference: LineReference) => void
	text: () => string
	type: (text: string) => void
	save: () => void
	cancel: () => void
	remove: (reference: LineReference) => void
	/** The words of one box went to another: a comment being written there goes along. */
	move: (from: string, to: string) => void
}

export function usePassageComments({
	owner,
	draft,
	write,
	refuse,
}: {
	owner: string
	draft: string
	/** Puts a new draft in the box; false where the box takes no change now. */
	write: (next: (draft: string) => string | undefined) => boolean
	refuse: (reason: string) => void
}): PassageComments {
	const list = useMemo(
		() =>
			readReferenceDraft(draft).references.filter(
				(reference) => reference.quote && reference.note !== undefined,
			),
		[draft],
	)
	// One field per draft, as with comments on lines: a half written one waits for the person.
	const [fields, setFields] = useState<ReadonlyMap<string, LineReference>>(new Map())
	const [shown, setShown] = useState<{ owner: string; key: string; request: number }>()
	const typed = useRef(new Map<string, string>())
	/** What each open field held when it opened, to tell whether there is anything to lose. */
	const opened = useRef(new Map<string, string>())
	/** Where each commented passage was selected, by conversation and words, in their order. */
	const places = useRef(new Map<string, (PassagePlace | undefined)[]>())
	const [dirty, setDirty] = useState(false)
	useUnsavedWork(dirty, 'A comment on a reply')
	const writing = fields.get(owner)
	const noteOf = (reference: LineReference) =>
		list.find((item) => referenceKey(item) === referenceKey(reference))?.note
	const spots = (excerpt: string) => {
		const key = `${owner}\n${excerpt}`
		let all = places.current.get(key)
		if (!all) {
			all = []
			places.current.set(key, all)
		}
		return all
	}
	const changed = () =>
		(typed.current.get(owner) ?? '').trim() !== (opened.current.get(owner) ?? '')
	// A half written comment in any conversation is work that would be lost.
	const unsaved = () =>
		[...typed.current].some(([key, text]) => text.trim() !== (opened.current.get(key) ?? ''))
	const close = () => {
		typed.current.delete(owner)
		opened.current.delete(owner)
		setDirty(unsaved())
		setFields((all) => new Map([...all].filter(([key]) => key !== owner)))
	}
	/** True when nothing typed is left behind. */
	const keep = (): boolean => {
		if (!writing) return true
		const note = (typed.current.get(owner) ?? '').replace(/\r\n?/g, '\n').trim()
		return write((before) => {
			const { text, references } = readReferenceDraft(before)
			const key = referenceKey(writing)
			const comment = { ...writing, note }
			const at = references.findIndex((reference) => referenceKey(reference) === key)
			const commented = references.filter((reference) => reference.note !== undefined).length
			if (at < 0 && commented >= COMMENT_LIMIT) {
				refuse(`One message takes ${COMMENT_LIMIT} comments. Send these first.`)
				return
			}
			const next = formatReferenceDraft(
				text,
				at < 0
					? [
							// The same words quoted without a comment are this comment's passage.
							...references.filter(
								(item) =>
									!(item.quote && item.note === undefined && item.excerpt === writing.excerpt),
							),
							comment,
						]
					: references.map((item, index) => (index === at ? comment : item)),
			)
			if (next.length > 50_000) {
				refuse('Keep this draft under 50,000 characters.')
				return
			}
			return next
		})
	}
	const field = (reference: LineReference) => {
		// The field already open on this passage keeps what is in it.
		if (writing && referenceKey(writing) === referenceKey(reference)) return
		// What is in another field is kept as the comment it is.
		if (writing && changed() && !keep()) return
		const note = noteOf(reference) ?? ''
		typed.current.set(owner, note)
		opened.current.set(owner, note)
		setFields((all) => new Map(all).set(owner, reference))
		setDirty(unsaved())
	}
	return {
		list,
		writing,
		shown: shown?.owner === owner ? shown : undefined,
		placeOf: (reference) => spots(reference.excerpt)[reference.nth ?? 0],
		start: (passage, place, placeAt) => {
			const quote = quoteReference(passage)
			const same = list.filter((item) => item.excerpt === quote.excerpt)
			const known = spots(quote.excerpt)
			// Selected where a comment already stands, it is that comment's field.
			const here = (at: PassagePlace | undefined) =>
				!place ||
				(at?.messageId === place.messageId &&
					at.part === place.part &&
					at.ordinal === place.ordinal)
			const before = same.find((item) => here(known[item.nth ?? 0] ?? placeAt?.(item)))
			let nth = before?.nth ?? same.length
			// A comment not saved yet, on the same words elsewhere, is kept as the one before this.
			const open =
				!before && writing?.quote && writing.excerpt === quote.excerpt && writing.nth === nth
					? writing
					: undefined
			if (open && !here(known[nth]) && changed()) {
				if (!keep()) return
				nth += 1
			}
			const reference = before ?? { ...quote, nth }
			if (place) known[reference.nth ?? 0] = place
			field(reference)
		},
		open: (reference) => {
			field(reference)
			setShown((was) => ({
				owner,
				key: referenceKey(reference),
				request: (was?.request ?? 0) + 1,
			}))
		},
		text: () => typed.current.get(owner) ?? '',
		type: (text) => {
			typed.current.set(owner, text)
			setDirty(unsaved())
		},
		save: () => {
			if (keep()) close()
		},
		cancel: close,
		move: (from, to) => {
			if (!typed.current.has(from)) return
			typed.current = movedField(typed.current, from, to)
			opened.current = movedField(opened.current, from, to)
			setFields((all) => movedField(all, from, to))
		},
		remove: (reference) => {
			const key = referenceKey(reference)
			const removed = write((before) => {
				const { text, references } = readReferenceDraft(before)
				return formatReferenceDraft(
					text,
					references.filter((item) => referenceKey(item) !== key),
				)
			})
			if (!removed) return
			// The ones after it with the same words move up one, the field open on one of them too.
			const gone = reference.nth ?? 0
			spots(reference.excerpt).splice(gone, 1)
			if (writing && referenceKey(writing) === key) close()
			else if (writing?.excerpt === reference.excerpt && (writing.nth ?? 0) > gone)
				setFields((all) => new Map(all).set(owner, { ...writing, nth: (writing.nth ?? 0) - 1 }))
		},
	}
}

interface Spot {
	key: string
	number: number
	top: number
	left: number
}

interface Box {
	top: number
	left: number
	width: number
}

const highlights = new Map<object, Range[]>()
function paint(owner: object, ranges: Range[]) {
	if (typeof CSS === 'undefined' || !('highlights' in CSS)) return
	if (ranges.length) highlights.set(owner, ranges)
	else highlights.delete(owner)
	const all = [...highlights.values()].flat()
	if (all.length) CSS.highlights.set('namzu-passage', new Highlight(...all))
	else CSS.highlights.delete('namzu-passage')
}

/** How wide the field is, where the conversation has room for it. */
const FIELD_WIDTH = 360

function PassageField({
	comments,
	reference,
	box,
}: { comments: PassageComments; reference: LineReference; box: Box }) {
	const root = useRef<HTMLDivElement>(null)
	const field = useRef<HTMLTextAreaElement>(null)
	const [text, setText] = useState(comments.text)
	const [pasteRefused, setPasteRefused] = useState(false)
	const existing = comments.list.find((item) => referenceKey(item) === referenceKey(reference))
	const untouched = text.trim() === (existing?.note ?? '')
	useEffect(() => {
		const node = field.current
		if (!node) return
		node.focus({ preventScroll: true })
		node.setSelectionRange(node.value.length, node.value.length)
		root.current?.scrollIntoView?.({ block: 'nearest' })
	}, [])
	// Pressed elsewhere with nothing to lose, the field goes; with words in it, it stays.
	const latest = useRef({ untouched, cancel: comments.cancel })
	latest.current = { untouched, cancel: comments.cancel }
	useEffect(() => {
		const pressed = (event: PointerEvent) => {
			if (event.target instanceof Node && root.current?.contains(event.target)) return
			if (latest.current.untouched) latest.current.cancel()
		}
		document.addEventListener('pointerdown', pressed, true)
		return () => document.removeEventListener('pointerdown', pressed, true)
	}, [])
	return (
		<div
			ref={root}
			className="line-comment passage-field"
			style={{ top: box.top, left: box.left, width: box.width }}
		>
			<textarea
				ref={field}
				className="line-comment-input"
				aria-label="Note"
				placeholder="Add an optional comment…"
				rows={Math.min(8, Math.max(2, text.split('\n').length))}
				maxLength={NOTE_LIMIT}
				value={text}
				onChange={(event) => {
					setText(event.target.value)
					setPasteRefused(false)
					comments.type(event.target.value)
				}}
				onPaste={(event) => {
					// Long pasted text is marked as not the person's words in the message box, not here.
					if (!isMaterialPaste(event.clipboardData.getData('text/plain'))) return
					event.preventDefault()
					setPasteRefused(true)
				}}
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing) return
					if (event.key === 'Escape') comments.cancel()
					else if (event.key === 'Enter' && !event.shiftKey) comments.save()
					else return
					event.preventDefault()
					event.stopPropagation()
				}}
			/>
			{pasteRefused && (
				<p className="line-comment-note" role="alert">
					Paste long text into the message box, where it stays marked as pasted.
				</p>
			)}
			<div className="line-comment-actions">
				{existing && (
					<Button
						type="button"
						size="xs"
						variant="ghost"
						className="passage-delete"
						onClick={() => comments.remove(reference)}
					>
						Delete comment
					</Button>
				)}
				<Button type="button" size="xs" variant="ghost" onClick={comments.cancel}>
					Cancel
				</Button>
				<Button type="button" size="xs" onClick={comments.save}>
					{existing ? 'Save comment' : 'Add comment'}
				</Button>
			</div>
		</div>
	)
}

/**
 * The numbered marks on the commented passages, and the field of the one being written. It is
 * drawn inside the conversation's content, so it moves with the words as they scroll.
 */
export function PassageLayer({
	comments,
	onJump,
}: {
	comments: PassageComments
	/** The view is about to be moved by code: stop following the newest message. */
	onJump: () => void
}) {
	const layer = useRef<HTMLDivElement>(null)
	const owner = useRef({})
	const [spots, setSpots] = useState<Spot[]>([])
	const [box, setBox] = useState<Box>()
	const latest = useRef({ comments, onJump })
	latest.current = { comments, onJump }
	const sought = useRef<number | undefined>(undefined)

	const place = useCallback(() => {
		const node = layer.current
		const body = node?.parentElement
		if (!node || !body) return
		const { comments } = latest.current
		const origin = node.getBoundingClientRect()
		const ranges: Range[] = []
		const marks: Spot[] = []
		const find = (reference: LineReference) =>
			passageRange(body, reference.excerpt, comments.placeOf(reference), reference.nth)
		comments.list.forEach((reference, index) => {
			const range = find(reference)
			if (!range) return
			ranges.push(range)
			const rects = range.getClientRects()
			const last = rects[rects.length - 1]
			// A passage in a closed fold has no place on screen.
			if (!last) return
			const top = last.top - origin.top
			let left = last.right - origin.left
			// Passages that end at the same place keep a mark each, side by side.
			while (marks.some((mark) => Math.abs(mark.top - top) < 14 && Math.abs(mark.left - left) < 18))
				left += 18
			marks.push({ key: referenceKey(reference), number: index + 1, top, left })
		})
		const writing = comments.writing
		let at: Box | undefined
		if (writing) {
			const range = find(writing)
			const rects = range?.getClientRects()
			const last = rects?.[rects.length - 1]
			const width = Math.min(FIELD_WIDTH, origin.width - 16)
			if (range && last) {
				const first = range.getBoundingClientRect()
				if (!comments.list.some((item) => referenceKey(item) === referenceKey(writing)))
					ranges.push(range)
				at = {
					top: last.bottom - origin.top + 6,
					left: Math.max(8, Math.min(first.left - origin.left, origin.width - width - 8)),
					width,
				}
			} else at = { top: body.scrollHeight - 160, left: 8, width }
		}
		paint(owner.current, ranges)
		setSpots((was) => (JSON.stringify(was) === JSON.stringify(marks) ? was : marks))
		setBox((was) => (JSON.stringify(was) === JSON.stringify(at) ? was : at))
	}, [])

	const marked = comments.list.length > 0 || Boolean(comments.writing)
	// Placed again whenever the comments change, before anything is seen of them.
	useLayoutEffect(() => {
		place()
	})
	useEffect(() => {
		const node = layer.current
		const body = node?.parentElement
		if (!node || !body || !marked) return
		let frame = 0
		const later = () => {
			cancelAnimationFrame(frame)
			frame = requestAnimationFrame(place)
		}
		const changes = new MutationObserver((records) => {
			// Its own marks are not a change of the conversation.
			if (records.some((record) => !node.contains(record.target))) later()
		})
		changes.observe(body, {
			childList: true,
			subtree: true,
			characterData: true,
			attributes: true,
			attributeFilter: ['hidden', 'data-folded', 'open'],
		})
		const sizes = new ResizeObserver(later)
		sizes.observe(body)
		return () => {
			cancelAnimationFrame(frame)
			changes.disconnect()
			sizes.disconnect()
		}
	}, [marked, place])
	useEffect(() => () => paint(owner.current, []), [])

	const shown = comments.shown
	useEffect(() => {
		const body = layer.current?.parentElement
		if (!shown || !body || sought.current === shown.request) return
		sought.current = shown.request
		const { comments } = latest.current
		const reference = comments.list.find((item) => referenceKey(item) === shown.key)
		const range =
			reference && passageRange(body, reference.excerpt, comments.placeOf(reference), reference.nth)
		// Not among the replies on screen: the field alone is shown, where the conversation ends.
		if (!range) return
		// A passage in folded work, as a progress note is when only answers are shown, is opened first.
		const opening = revealRange(body, range)
		if (!opening && !range.getClientRects().length) return
		latest.current.onJump()
		const scroll = () => range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
		if (opening) window.setTimeout(scroll, UNFOLD_MS)
		else scroll()
	}, [shown])

	return (
		<div ref={layer} className="passage-layer" data-find-skip>
			{spots.map((spot) => (
				<button
					key={spot.key}
					type="button"
					className="passage-spot"
					style={{ top: spot.top, left: spot.left }}
					aria-label={`Comment ${spot.number}`}
					onClick={() => {
						const reference = comments.list.find((item) => referenceKey(item) === spot.key)
						if (reference) comments.open(reference)
					}}
				>
					{spot.number}
				</button>
			))}
			{comments.writing && box && (
				<PassageField
					key={referenceKey(comments.writing)}
					comments={comments}
					reference={comments.writing}
					box={box}
				/>
			)}
		</div>
	)
}
