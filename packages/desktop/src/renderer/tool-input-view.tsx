import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useHighlightedCode } from './chat-code.js'
import { CopyButton } from './copy-button.js'
import { MarkdownContent, MessageLink } from './message.js'
import { humanBytes, looksBinaryText, plainTerminalText } from './tool-output.js'
import type { ConnectorDetail, ToolTranscriptState } from './tool-transcript-presentation.js'
import { emptyOutput } from './tool-view.js'

/** How deep arguments inside arguments are laid out, and how many of them in one call. */
const MAX_DEPTH = 3
const MAX_ROWS = 200
const MAX_NAME = 32
/** Past this a structured answer is shown without colour. */
const MAX_COLOURED_LINES = 2000

/** Arguments whose value is a program: shown as one, under its name. */
const CODE_NAMES = new Set(['command', 'code', 'script'])
const CAPITALS = new Set(['id', 'url', 'api'])

/** `pageId`, `page_id` and `page-id` all read "Page ID"; any other key is shown as it is written. */
export function argumentName(key: string): { text: string; raw: boolean } {
	if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(key)) return { text: key, raw: true }
	const words = key
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
		.split(/[\s_-]+/)
		.filter(Boolean)
		.map((word, index) => {
			const lower = word.toLowerCase()
			if (CAPITALS.has(lower)) return lower.toUpperCase()
			return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower
		})
		.join(' ')
	return {
		text: words.length > MAX_NAME ? `${words.slice(0, MAX_NAME - 1)}…` : words,
		raw: false,
	}
}

const URL_PATTERN = /(https?:\/\/[^\s<>"'`]+)/g

/** Text with its web addresses pressable. */
function linked(text: string): ReactNode {
	const parts = text.split(URL_PATTERN)
	if (parts.length === 1) return text
	return parts.map((part, index) => {
		if (index % 2 === 0) return part
		// The full stop or bracket after an address is the sentence's, not the address's.
		const url = part.replace(/[.,;:!?)\]}]+$/, '')
		return (
			// biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text never reorder.
			<span key={index}>
				<MessageLink href={url}>{url}</MessageLink>
				{part.slice(url.length)}
			</span>
		)
	})
}

const isScalar = (value: unknown) => value === null || typeof value !== 'object'
const isObject = (value: unknown): value is Record<string, unknown> =>
	Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function Arguments({
	value,
	depth,
	left,
}: {
	value: Readonly<Record<string, unknown>>
	depth: number
	/** Rows still allowed in this call. */
	left: { rows: number }
}) {
	return (
		<dl className="tool-arguments">
			{Object.entries(value).map(([key, item]) => {
				if (left.rows <= 0) return null
				left.rows--
				const name = argumentName(key)
				const program = typeof item === 'string' && CODE_NAMES.has(key.toLowerCase())
				return (
					<div className="tool-argument" data-wide={program || undefined} key={key}>
						<dt data-raw={name.raw || undefined}>{name.text}</dt>
						<dd>
							{program ? (
								<pre className="tool-argument-code">{item as string}</pre>
							) : typeof item === 'string' ? (
								linked(item)
							) : isScalar(item) ? (
								<code>{String(item)}</code>
							) : Array.isArray(item) && item.every(isScalar) ? (
								linked(item.map(String).join(', '))
							) : isObject(item) && depth < MAX_DEPTH ? (
								<div className="tool-arguments-nested">
									<Arguments value={item} depth={depth + 1} left={left} />
								</div>
							) : (
								<pre className="tool-argument-code">{JSON.stringify(item, null, 2)}</pre>
							)}
						</dd>
					</div>
				)
			})}
		</dl>
	)
}

/** What Copy gives: the arguments as "Name: value" lines, a blank line, then the answer. */
export function connectorCopyText(detail: ConnectorDetail): string {
	const lines = Object.entries(detail.input ?? {}).map(
		([key, value]) =>
			`${argumentName(key).text}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
	)
	return [lines.join('\n'), plainTerminalText(detail.output ?? '')].filter(Boolean).join('\n\n')
}

/** A string, a mark of structure, or a number or word, of a text already read as JSON. */
const JSON_TOKEN = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g

/**
 * A structured answer, laid out; undefined when the text is not one. Its numbers stay as they were
 * written: reading them into the machine's own would round a long identifier.
 */
export function structured(text: string): string | undefined {
	const trimmed = text.trim()
	if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined
	try {
		JSON.parse(trimmed)
	} catch {
		return undefined
	}
	let out = ''
	let depth = 0
	let previous = ''
	const line = () => `\n${'  '.repeat(depth)}`
	for (const [token] of trimmed.matchAll(JSON_TOKEN)) {
		const opened = previous === '{' || previous === '['
		if (token === '}' || token === ']') {
			depth--
			// An empty one stays on its line.
			out += opened ? token : `${line()}${token}`
		} else {
			if (opened) out += line()
			if (token === ',') out += `,${line()}`
			else if (token === ':') out += ': '
			else out += token.startsWith('"') ? JSON.stringify(JSON.parse(token)) : token
			if (token === '{' || token === '[') depth++
		}
		previous = token
	}
	return out
}

/** Whether a text is written as Markdown: a table, bold, a link, a fence, a heading or a list. */
export function looksLikeMarkdown(text: string): boolean {
	return (
		/^\s*\|?\s*:?-{3,}:?\s*\|/m.test(text) ||
		/\*\*[^*\n]+\*\*/.test(text) ||
		/\[[^\]\n]+\]\([^)\s]+\)/.test(text) ||
		/^```/m.test(text) ||
		/^#{1,6}\s+\S/m.test(text) ||
		(text.match(/^\s*(?:[-*+]|\d{1,3}[.)])\s+\S/gm)?.length ?? 0) >= 2
	)
}

/** Lines laid out in columns, which only a fixed-width face keeps straight. */
function looksAligned(text: string): boolean {
	return text.split('\n').filter((line) => /\S(?: {2,}|\t)\S/.test(line)).length >= 2
}

/** A box that scrolls on its own, reached by keyboard, fading where there is more to see. */
function ScrollBox({
	label,
	className,
	content,
	children,
}: {
	label: string
	className: string
	/** Changes when what is inside does, so the edges are read again. */
	content: unknown
	children: ReactNode
}) {
	const ref = useRef<HTMLDivElement>(null)
	const [edges, setEdges] = useState({ above: false, below: false })
	// biome-ignore lint/correctness/useExhaustiveDependencies: new content has new edges.
	useEffect(() => {
		const node = ref.current
		if (!node) return
		const read = () => {
			const above = node.scrollTop > 1
			const below = node.scrollTop + node.clientHeight < node.scrollHeight - 1
			setEdges((was) => (was.above === above && was.below === below ? was : { above, below }))
		}
		read()
		node.addEventListener('scroll', read, { passive: true })
		const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(read)
		observer?.observe(node)
		if (node.firstElementChild) observer?.observe(node.firstElementChild)
		return () => {
			node.removeEventListener('scroll', read)
			observer?.disconnect()
		}
	}, [content])
	return (
		<div
			ref={ref}
			className={className}
			// biome-ignore lint/a11y/useSemanticElements: a scroll box, not a form's fields.
			role="group"
			// biome-ignore lint/a11y/noNoninteractiveTabindex: a long value is scrolled by keyboard.
			tabIndex={0}
			aria-label={label}
			data-more-above={edges.above || undefined}
			data-more-below={edges.below || undefined}
		>
			{children}
		</div>
	)
}

/** An answer as what it is written as; how a call failed is shown as the words it came in. */
function Answer({ text, failed }: { text: string; failed: boolean }) {
	const json = structured(text)
	const coloured = useHighlightedCode(
		json,
		'json',
		Boolean(json) && (json?.split('\n').length ?? 0) <= MAX_COLOURED_LINES,
	)
	const plain = json ? '' : plainTerminalText(text)
	const binary = !json && looksBinaryText(text)
	return (
		<ScrollBox label="Tool output" className="tool-card-output" content={text}>
			{json ? (
				<pre className="tool-card-code">{coloured ?? json}</pre>
			) : binary ? (
				<p className="tool-note">
					Binary output, {humanBytes(new TextEncoder().encode(text).length)}
				</p>
			) : !failed && looksLikeMarkdown(plain) ? (
				// Markup in an answer is part of the answer, so it is shown rather than left out.
				<MarkdownContent text={plain} settled literalHtml />
			) : (
				<div
					className="tool-card-text"
					data-aligned={(!failed && looksAligned(plain)) || undefined}
				>
					{linked(plain)}
				</div>
			)}
		</ScrollBox>
	)
}

const Heading = ({ children }: { children: ReactNode }) => (
	<h4 className="tool-card-heading">{children}</h4>
)

/**
 * The opened step of a connected server's tool: what it was asked, then what it answered. A call
 * that failed says how first.
 */
export function ConnectorStep({
	detail,
	state,
}: {
	detail: ConnectorDetail
	state: ToolTranscriptState
}) {
	const { input, output } = detail
	const failed = state === 'failed'
	const asked = input && (
		<section>
			<Heading>Input</Heading>
			<ScrollBox label="Tool call input" className="tool-card-input" content={input}>
				<Arguments value={input} depth={1} left={{ rows: MAX_ROWS }} />
			</ScrollBox>
		</section>
	)
	const rule = <div className="tool-card-rule" aria-hidden="true" />
	const copy = failed ? plainTerminalText(output ?? '') : connectorCopyText(detail)
	// With no answer, what to say about that stands where the answer would.
	const answer = detail.inputOnly ? null : output !== undefined ? (
		<Answer text={output} failed={failed} />
	) : (
		<p className="tool-card-note">
			{detail.unsaved ? 'Its output was not saved.' : emptyOutput(state)}
		</p>
	)
	return (
		<div className="tool-card" data-failed={failed || undefined}>
			{failed ? (
				<>
					{answer}
					{asked && answer && rule}
					{asked}
				</>
			) : (
				<>
					{asked}
					{asked && answer && rule}
					{answer && (
						<section>
							{asked && <Heading>Output</Heading>}
							{answer}
						</section>
					)}
				</>
			)}
			{copy && <CopyButton className="tool-card-copy" label="Copy" text={copy} />}
		</div>
	)
}
