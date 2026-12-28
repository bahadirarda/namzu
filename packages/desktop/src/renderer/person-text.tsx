import {
	type ReactNode,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import { flushSync } from 'react-dom'
import { type LiveKind, liveParts } from '../shared/live-file-reference.js'
import { AttachmentSessionContext } from './attachment-picture.js'
import { useHighlightedCode } from './chat-code.js'
import { AttachmentTypeIcon } from './file-panel/file-icons.js'
import { ProjectFilesContext } from './file-panel/project-files.js'
import type { ResolvedRefs } from './file-panel/project-refs.js'
import { FolderIcon } from './icons.js'
import { MessageLink } from './message.js'
import { OutOfSightContext } from './out-of-sight.js'
import { type PersonList, personBlocks, personSpans } from './person-format.js'
import './person-text.css'

/** A message of the person taller than this, in px, is folded until they ask for the rest. */
export const PERSON_TEXT_FOLD_AT = 300

/** A text of two or three lines is balanced, so its last line is not a lone word under a full one. */
export function balancesLines(height: number, lineHeight: number): boolean {
	const lines = Math.round(height / lineHeight)
	return lines === 2 || lines === 3
}

/**
 * The narrowest width, in whole px, that `keeps` accepts, between nothing and the width the text
 * has by itself: balanced lines leave a box wider than any of them, with an empty strip at its end.
 */
export function narrowestWidth(natural: number, keeps: (width: number) => boolean): number {
	let low = 0
	let high = Math.ceil(natural)
	while (high - low > 1) {
		const middle = Math.floor((low + high) / 2)
		if (keeps(middle)) high = middle
		else low = middle
	}
	return high
}

/** Balances a text of two or three lines in its bubble, and draws the bubble no wider than it. */
function fitBalanced(element: HTMLElement) {
	element.style.width = ''
	element.toggleAttribute('data-balanced', false)
	const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
	if (!balancesLines(element.scrollHeight, lineHeight)) return
	element.toggleAttribute('data-balanced', true)
	// Only a bubble is drawn around its words; elsewhere the text keeps the column's width. A chip
	// shortens its own name in a narrow box, so no narrower width is tried around one.
	if (!element.closest('.message-bubble') || element.querySelector('.person-file')) return
	// The laid out width: a rectangle of the page is scaled while the row is still arriving.
	const natural = Number.parseFloat(getComputedStyle(element).width)
	const height = element.scrollHeight
	const keeps = (width: number) => {
		element.style.width = `${width}px`
		return element.scrollHeight <= height && element.scrollWidth <= element.clientWidth
	}
	const narrowest = narrowestWidth(natural, keeps)
	// Never a width that costs the text a line.
	if (!keeps(narrowest)) element.style.width = ''
}

/** Where the host finds a file the message names, to open it; nothing until it has said. */
function useNamedFile(path: string | undefined) {
	const files = useContext(ProjectFilesContext)
	const [found, setFound] = useState<ResolvedRefs>()
	useEffect(() => {
		if (!files || path === undefined) return
		let current = true
		void files.resolve([path]).then((value) => {
			if (current) setFound(value)
		})
		return () => {
			current = false
		}
	}, [files, path])
	const hit = path === undefined ? undefined : found?.get(path)
	if (!files || !hit) return undefined
	return (event: { ctrlKey: boolean; metaKey: boolean }) =>
		files.open(hit.path, hit.line, event.ctrlKey || event.metaKey, hit.root)
}

/**
 * A file or folder the message names, as the small chip the message box showed it as. A file the
 * host finds in the conversation's folders opens when pressed, as one named in a reply does.
 */
function PersonFile({ kind, path }: { kind: LiveKind; path: string }) {
	const open = useNamedFile(kind === 'file' ? path : undefined)
	const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path
	const inside = (
		<>
			{kind === 'folder' ? (
				<FolderIcon aria-hidden="true" />
			) : (
				<AttachmentTypeIcon name={name} kind="text" />
			)}
			<span>{kind === 'folder' ? `${name}/` : name}</span>
		</>
	)
	if (!open)
		return (
			<span className="person-file" title={path}>
				{inside}
			</span>
		)
	return (
		<button type="button" className="person-file" title={path} onClick={open}>
			{inside}
		</button>
	)
}

/** An "@" file in the words: drawn as one, and it opens once the host finds it. */
function PersonMention({ text, path, unsure }: { text: string; path: string; unsure?: true }) {
	const open = useNamedFile(path.endsWith('/') ? undefined : path)
	// A name the host knows no file by stays the words it was.
	if (!open && unsure) return text
	if (!open)
		return (
			<span className="person-mention" title={path}>
				{text}
			</span>
		)
	return (
		<button type="button" className="person-mention" title={path} onClick={open}>
			{text}
		</button>
	)
}

function PersonWords({ text }: { text: string }) {
	return personSpans(text).map((span, index) => {
		const key = `${span.kind}:${index}`
		if (span.kind === 'text') return span.text
		if (span.kind === 'code') return <code key={key}>{span.text}</code>
		if (span.kind === 'file') return <PersonMention key={key} {...span} />
		return (
			<MessageLink key={key} href={span.href}>
				{span.label}
			</MessageLink>
		)
	})
}

/** A fenced block: the code in a box, coloured by the language its fence names. */
function PersonCode({ language, body }: { language: string; body: string }) {
	const coloured = useHighlightedCode(body, language, true)
	const box = useRef<HTMLPreElement>(null)
	// A long block scrolls in its box, and fades at the bottom while there is more below.
	const mark = () => {
		const element = box.current
		if (element)
			element.toggleAttribute(
				'data-more',
				element.scrollHeight - element.scrollTop - element.clientHeight > 1,
			)
	}
	useLayoutEffect(mark)
	return (
		<pre ref={box} className="person-code" onScroll={mark}>
			<code>{coloured ?? body}</code>
		</pre>
	)
}

function PersonListBlock({ list }: { list: PersonList }) {
	const items = list.items.map((item, index) => (
		// biome-ignore lint/suspicious/noArrayIndexKey: a sent message does not change
		<li key={index}>
			<PersonWords text={item.text} />
			{item.children.map((child, at) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: a sent message does not change
				<PersonListBlock key={at} list={child} />
			))}
		</li>
	))
	return list.ordered ? (
		<ol className="person-list" start={list.start === 1 ? undefined : list.start}>
			{items}
		</ol>
	) : (
		<ul className="person-list">{items}</ul>
	)
}

/** One stretch of words with its code, lists and quotes; plain words stay the one run they were. */
function PersonFormatted({ text }: { text: string }) {
	const blocks = useMemo(() => personBlocks(text), [text])
	const only = blocks[0]
	if (blocks.length === 1 && only?.kind === 'text') return <PersonWords text={only.text} />
	return blocks.map((block, index): ReactNode => {
		const key = `${block.kind}:${index}`
		if (block.kind === 'code') return <PersonCode key={key} {...block} />
		if (block.kind === 'list') return <PersonListBlock key={key} list={block.list} />
		if (block.kind === 'text')
			return (
				<div key={key}>
					<PersonWords text={block.text} />
				</div>
			)
		return (
			<blockquote key={key}>
				{block.lines.map((line, at) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a sent message does not change
					<div key={at}>
						<span className="person-quote-mark">{'>'}</span>
						<PersonWords text={line.slice(1)} />
					</div>
				))}
			</blockquote>
		)
	})
}

/** The message's words, and a chip for each file or folder it names; chips in a row share it. */
function PersonContent({ text, plain }: { text: string; plain: boolean }) {
	const blocks = useMemo(() => {
		const out: Array<{ words: string } | { files: { kind: LiveKind; path: string }[] }> = []
		for (const part of liveParts(text)) {
			const last = out.at(-1)
			if ('words' in part) out.push(part)
			else if (last && 'files' in last) last.files.push(part)
			else out.push({ files: [part] })
		}
		return out
	}, [text])
	const words = (value: string) => (plain ? value : <PersonFormatted text={value} />)
	const only = blocks[0]
	if (blocks.length === 1 && only && 'words' in only) return <>{words(only.words)}</>
	return (
		<>
			{blocks.map((block, index) =>
				'words' in block ? (
					// biome-ignore lint/suspicious/noArrayIndexKey: a sent message does not change
					<div key={index}>{words(block.words)}</div>
				) : (
					// biome-ignore lint/suspicious/noArrayIndexKey: a sent message does not change
					<div key={index} className="person-files">
						{block.files.map((file, at) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: the same name may be said twice
							<PersonFile key={at} {...file} />
						))}
					</div>
				),
			)}
		</>
	)
}

/** The long messages the person opened, kept while the app runs; the oldest are let go. */
const opened = new Set<string>()
export const MAX_OPENED = 5000

export function rememberOpened(key: string, open: boolean) {
	opened.delete(key)
	if (!open) return
	opened.add(key)
	if (opened.size > MAX_OPENED) opened.delete(opened.values().next().value as string)
}

export function wasOpened(key: string): boolean {
	return opened.has(key)
}

/**
 * A message just sent has another id once its history is read back, so it is known by its words as
 * well: their length and a hash of them, not the words.
 */
export function wordsKey(session: string, text: string): string {
	let hash = 2166136261
	for (let at = 0; at < text.length; at++) hash = Math.imul(hash ^ text.charCodeAt(at), 16777619)
	return `${session}\0${text.length}\0${hash >>> 0}`
}

/**
 * The person's own words as they typed them. A long message, such as a pasted brief, is folded to a
 * fixed height with "Show more" under it, so it does not push the reply screens away. All of the
 * text stays in the page, for copying and for a screen reader. `plain` keeps words that are not a
 * message of their own, such as the answer to a question, exactly as they are.
 */
export function PersonText({
	text,
	plain = false,
	messageId,
}: {
	text: string
	plain?: boolean
	/** Names the message, so that one opened stays open after the conversation was left. */
	messageId?: string
}) {
	const session = useContext(AttachmentSessionContext)
	const key = messageId ? `${session ?? ''}\0${messageId}` : undefined
	const words = messageId ? wordsKey(session ?? '', text) : undefined
	const body = useRef<HTMLDivElement>(null)
	const id = useId()
	const [long, setLong] = useState(false)
	const unmeasured = useRef(useContext(OutOfSightContext))
	const [open, setOpenHere] = useState(
		() => key !== undefined && (wasOpened(key) || wasOpened(words as string)),
	)
	const setOpen = (value: boolean) => {
		if (key !== undefined) {
			rememberOpened(key, value)
			rememberOpened(words as string, value)
		}
		setOpenHere(value)
	}
	// Measured before the first paint, and again when the column's width moves the line breaks.
	useLayoutEffect(() => {
		const element = body.current
		if (!element || !text) return
		const measure = () => {
			// Judged unfolded: what a fold clips inside would otherwise read as a short text, unfold,
			// and fold again without end.
			const folded = element.getAttribute('data-folded')
			element.removeAttribute('data-folded')
			fitBalanced(element)
			setLong(element.scrollHeight > PERSON_TEXT_FOLD_AT)
			if (folded !== null) element.setAttribute('data-folded', folded)
		}
		if (typeof ResizeObserver === 'undefined') return measure()
		if (!unmeasured.current) measure()
		// The row too: a fitted text keeps its own width when the column grows, the row does not.
		const observer = new ResizeObserver(() => {
			// It says nothing of a turn set aside, so this is the turn's first layout: folded before
			// it is painted, as a text measured from the start is.
			if (unmeasured.current) flushSync(measure)
			else measure()
			unmeasured.current = false
		})
		observer.observe(element)
		const row = element.closest('[data-message-role]')
		if (row) observer.observe(row)
		return () => observer.disconnect()
	}, [text])
	return (
		<>
			<div
				ref={body}
				id={id}
				className="message-text person-text whitespace-pre-wrap type-reading [overflow-wrap:anywhere]"
				data-folded={long && !open ? '' : undefined}
				// What the keyboard reaches inside a folded text must be seen.
				onFocus={long && !open ? () => setOpen(true) : undefined}
			>
				<PersonContent text={text} plain={plain} />
			</div>
			{long && (
				<button
					type="button"
					className="person-text-more"
					aria-expanded={open}
					aria-controls={id}
					onClick={() => setOpen(!open)}
				>
					{open ? 'Show less' : 'Show more'}
				</button>
			)}
		</>
	)
}
