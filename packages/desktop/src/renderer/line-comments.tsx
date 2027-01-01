import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { LineFeedback } from './line-feedback.js'
import {
	COMMENT_LIMIT,
	type LineReference,
	NOTE_LIMIT,
	formatReferenceDraft,
	readReferenceDraft,
	referenceKey,
} from './line-reference.js'
import { movedField } from './moved-field.js'
import { isMaterialPaste } from './paste-ranges.js'
import { Button } from './ui/button.js'
import { useUnsavedWork } from './unsaved-work.js'
import './line-comments.css'

/** Comments on lines: the ones waiting in the draft, and the one being written. */
export interface LineComments {
	/** Whose draft the comments are in. */
	owner: string
	/** The references of the draft that carry a comment. They go with the next send. */
	list: readonly LineReference[]
	/** The lines a comment is being written for. */
	writing?: LineReference
	/** The text of the comment being written, kept while its field is off screen. */
	text: () => string
	start: (reference: LineReference) => void
	type: (text: string) => void
	save: () => void
	cancel: () => void
	remove: (reference: LineReference) => void
	/** The words of one box went to another: a comment being written there goes along. */
	move: (from: string, to: string) => void
	/** Opens the file a comment sits on, at its lines and on its comparison. */
	open: (reference: LineReference) => void
}

export function useLineComments({
	owner,
	draft,
	write,
	open,
	refuse,
}: {
	owner: string
	draft: string
	/** Puts a new draft in the box; false where the box takes no change now. */
	write: (next: (draft: string) => string | undefined) => boolean
	open: (reference: LineReference) => void
	refuse: (reason: string) => void
}): LineComments {
	const list = useMemo(
		() =>
			readReferenceDraft(draft).references.filter(
				// A comment on a passage of a reply is drawn on the reply, not on any lines.
				(reference) => reference.note !== undefined && !reference.quote,
			),
		[draft],
	)
	// One field per draft: a comment half written in one conversation waits there for the person.
	const [fields, setFields] = useState<ReadonlyMap<string, LineReference>>(new Map())
	const writing = fields.get(owner)
	const typed = useRef(new Map<string, string>())
	const [dirty, setDirty] = useState(false)
	useUnsavedWork(dirty, 'A comment on a line')
	const unsaved = () => [...typed.current.values()].some((text) => Boolean(text.trim()))

	const close = () => {
		typed.current.delete(owner)
		setDirty(unsaved())
		setFields((all) => new Map([...all].filter(([key]) => key !== owner)))
	}
	/** True when nothing typed is left behind. */
	const keep = (): boolean => {
		const note = (typed.current.get(owner) ?? '').replace(/\r\n?/g, '\n').trim()
		if (!writing || !note) return true
		return write((before) => {
			const { text, references } = readReferenceDraft(before)
			const key = referenceKey(writing)
			const comment = { ...writing, note }
			const at = references.findIndex((reference) => referenceKey(reference) === key)
			const commented = references.filter((reference) => reference.note !== undefined).length
			if (references[at]?.note === undefined && commented >= COMMENT_LIMIT) {
				refuse(`One message takes ${COMMENT_LIMIT} comments. Send these first.`)
				return
			}
			const next = formatReferenceDraft(
				text,
				at < 0
					? [...references, comment]
					: references.map((item, i) => (i === at ? comment : item)),
			)
			if (next.length > 50_000) {
				refuse('Keep this draft under 50,000 characters.')
				return
			}
			return next
		})
	}
	return {
		owner,
		list,
		writing,
		text: () => typed.current.get(owner) ?? '',
		start: (reference) => {
			// One field at a time: what is in the other one is kept as the comment it is.
			if (!keep()) return
			const key = referenceKey(reference)
			const before = list.find((item) => referenceKey(item) === key)
			typed.current.set(owner, before?.note ?? '')
			setFields((all) => new Map(all).set(owner, reference))
			setDirty(unsaved())
		},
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
			setFields((all) => movedField(all, from, to))
		},
		remove: (reference) => {
			const key = referenceKey(reference)
			write((before) => {
				const { text, references } = readReferenceDraft(before)
				return formatReferenceDraft(
					text,
					references.filter((item) => referenceKey(item) !== key),
				)
			})
		},
		open,
	}
}

const linesOf = ({ start, end }: LineReference) =>
	start === end ? `line ${start}` : `lines ${start}–${end}`

function LineCommentField({
	reference,
	comments,
}: { reference: LineReference; comments: LineComments }) {
	const field = useRef<HTMLTextAreaElement>(null)
	const [text, setText] = useState(comments.text)
	const [pasteRefused, setPasteRefused] = useState(false)
	useEffect(() => {
		const node = field.current
		if (!node) return
		node.focus({ preventScroll: true })
		node.setSelectionRange(node.value.length, node.value.length)
		node.scrollIntoView?.({ block: 'nearest' })
	}, [])
	return (
		<div className="line-comment">
			<textarea
				ref={field}
				className="line-comment-input"
				aria-label={`Comment on ${linesOf(reference)} of ${reference.path}`}
				placeholder="Comment on these lines"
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
					else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) comments.save()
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
				<Button type="button" size="xs" variant="ghost" onClick={comments.cancel}>
					Cancel
				</Button>
				<Button type="button" size="xs" disabled={!text.trim()} onClick={comments.save}>
					{comments.list.some((item) => referenceKey(item) === referenceKey(reference))
						? 'Save comment'
						: 'Add comment'}
				</Button>
			</div>
		</div>
	)
}

/** One comment under its lines: waiting to be sent, or being written. */
export function LineComment({ reference, stale }: { reference: LineReference; stale?: boolean }) {
	const comments = useContext(LineFeedback)?.comments
	if (!comments) return null
	if (comments.writing && referenceKey(comments.writing) === referenceKey(reference))
		return <LineCommentField key={comments.owner} reference={reference} comments={comments} />
	return (
		<div className="line-comment">
			<p className="line-comment-head">
				Your comment on {linesOf(reference)}, not sent yet
				{stale ? '. These lines have changed since.' : ''}
			</p>
			<p className="line-comment-text">{reference.note}</p>
			<div className="line-comment-actions">
				<Button
					type="button"
					size="xs"
					variant="ghost"
					aria-label={`Remove the comment on ${linesOf(reference)}`}
					onClick={() => comments.remove(reference)}
				>
					Remove
				</Button>
				<Button
					type="button"
					size="xs"
					variant="ghost"
					aria-label={`Edit the comment on ${linesOf(reference)}`}
					onClick={() => comments.start(reference)}
				>
					Edit
				</Button>
			</div>
		</div>
	)
}

/** The comments a view shows under its lines, the one being written last so it keeps its place. */
export function shownComments(
	comments: LineComments | undefined,
	here: (reference: LineReference) => boolean,
): LineReference[] {
	if (!comments) return []
	const writing = comments.writing && here(comments.writing) ? comments.writing : undefined
	const key = writing && referenceKey(writing)
	return [
		...comments.list.filter((item) => here(item) && referenceKey(item) !== key),
		...(writing ? [writing] : []),
	]
}
