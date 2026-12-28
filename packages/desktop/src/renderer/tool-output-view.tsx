import { type ReactNode, useContext, useId, useState } from 'react'
import './tool-output.css'
import { ActivityActionsContext, searchMatchTarget } from './activity-actions.js'
import { MarkdownContent, MessageLink } from './message.js'
import { ScrollBox } from './scroll-box.js'
import {
	COLLAPSED_HEAD_LINES,
	COLLAPSED_TAIL_LINES,
	type OutputSpan,
	outputSpans,
	plainTerminalText,
} from './tool-output.js'
import type { StreamText, ToolBody } from './tool-transcript-presentation.js'
import { useTranscriptDetail } from './transcript-detail.js'

/** Colour and weight as the stylesheet names them; a colour the program chose exactly rides inline. */
function spanClass(span: OutputSpan): string | undefined {
	const names = [
		span.fg,
		span.bg,
		span.bold ? 'ansi-bold' : '',
		span.dim ? 'ansi-dim' : '',
		span.italic ? 'ansi-italic' : '',
		span.underline ? 'ansi-underline' : '',
	].filter(Boolean)
	return names.length ? names.join(' ') : undefined
}

/** Terminal text with its colours drawn, as text nodes: nothing here is ever parsed as markup. */
export function OutputText({ text }: { text: string }) {
	return <OutputSpans spans={outputSpans(text)} />
}

export function OutputSpans({ spans }: { spans: readonly OutputSpan[] }) {
	return (
		<>
			{spans.map((span, index) => {
				const className = spanClass(span)
				const style =
					span.fgRgb || span.bgRgb
						? {
								...(span.fgRgb ? { color: `rgb(${span.fgRgb})` } : {}),
								...(span.bgRgb ? { backgroundColor: `rgb(${span.bgRgb})` } : {}),
							}
						: undefined
				return className || style ? (
					// biome-ignore lint/suspicious/noArrayIndexKey: spans are positional and never reordered
					<span key={index} className={className} style={style}>
						{span.text}
					</span>
				) : (
					// biome-ignore lint/suspicious/noArrayIndexKey: spans are positional and never reordered
					<span key={index}>{span.text}</span>
				)
			})}
		</>
	)
}

type Part = { kind: 'text'; text: string } | { kind: 'gap'; lines: number }

function lines(text: string): string[] {
	return text === '' ? [] : text.split('\n')
}

/**
 * What a stream shows before "Show more": its first lines and its last lines, with the number
 * left out between. What it shows after: everything the SDK kept, with the gap it left.
 */
export function streamParts(stream: StreamText): {
	collapsed: Part[]
	expanded: Part[]
	expandable: boolean
	hidden: number
} {
	const head = lines(stream.head)
	const tail = lines(stream.tail ?? '')
	const expanded: Part[] = [{ kind: 'text', text: stream.head }]
	if (stream.omitted > 0) expanded.push({ kind: 'gap', lines: stream.omitted })
	if (stream.tail) expanded.push({ kind: 'text', text: stream.tail })
	const kept = head.length + tail.length
	if (stream.omitted === 0 && kept <= COLLAPSED_HEAD_LINES + COLLAPSED_TAIL_LINES + 1)
		return { collapsed: expanded, expanded, expandable: false, hidden: 0 }
	const first = head.slice(0, COLLAPSED_HEAD_LINES)
	const last = (tail.length ? tail : head).slice(-COLLAPSED_TAIL_LINES)
	const hidden = Math.max(1, stream.total - first.length - last.length)
	return {
		collapsed: [
			{ kind: 'text', text: first.join('\n') },
			{ kind: 'gap', lines: hidden },
			{ kind: 'text', text: last.join('\n') },
		],
		expanded,
		expandable: true,
		hidden,
	}
}

function gapLabel(lines: number): string {
	return `${lines.toLocaleString('en')} ${lines === 1 ? 'line' : 'lines'} not shown`
}

function Parts({ parts }: { parts: Part[] }) {
	return (
		<>
			{parts.map((part, index) =>
				part.kind === 'text' ? (
					// biome-ignore lint/suspicious/noArrayIndexKey: parts are positional and never reordered
					<OutputText key={index} text={`${part.text}${index < parts.length - 1 ? '\n' : ''}`} />
				) : (
					// biome-ignore lint/suspicious/noArrayIndexKey: parts are positional and never reordered
					<span key={index} className="tool-output-gap">
						{`… ${gapLabel(part.lines)} …\n`}
					</span>
				),
			)}
		</>
	)
}

/** One block of output, folded to its first and last lines until the person asks for the rest. */
export function OutputBlock({ stream, label }: { stream: StreamText; label?: string }) {
	const [chosen, setOpen] = useState<boolean>()
	const everything = useTranscriptDetail() === 'everything'
	const open = chosen ?? everything
	const id = useId()
	const parts = streamParts(stream)
	const shown = open ? parts.expanded : parts.collapsed
	return (
		<div className="tool-output-block">
			{label && <p className="tool-output-label">{label}</p>}
			<pre
				className="tool-output"
				// biome-ignore lint/a11y/useSemanticElements: a scroll box, not a form's fields.
				role="group"
				// biome-ignore lint/a11y/noNoninteractiveTabindex: long output is scrolled by keyboard.
				tabIndex={0}
				aria-label="Tool output"
				id={id}
				data-expanded={open ? '' : undefined}
			>
				<Parts parts={shown} />
			</pre>
			{parts.expandable && (
				<button
					type="button"
					className="tool-output-more"
					aria-expanded={open}
					aria-controls={id}
					onClick={() => setOpen(!open)}
				>
					{open ? 'Show less' : 'Show more'}
				</button>
			)}
		</div>
	)
}

/** Plain output text, whole, in a box that scrolls and fades where there is more. */
export function TextBlock({ text }: { text: string }) {
	const whole = text.endsWith('\n') ? text.slice(0, -1) : text
	return (
		<ScrollBox label="Tool output" className="tool-output step-scroll" content={whole}>
			<div>
				<OutputText text={whole} />
			</div>
		</ScrollBox>
	)
}

/** What a row opens to when the tool reported typed facts. */
/** One name or hit that opens its file, or plain words where nothing can be opened. */
function MatchTarget({
	target,
	openFile,
	label,
	children,
}: {
	target: string | undefined
	openFile: ((path: string) => void) | undefined
	/** What it opens, where what is drawn does not say: a hit's line stands under its file's name. */
	label?: string
	children: ReactNode
}) {
	return target && openFile ? (
		<button type="button" aria-label={label} onClick={() => openFile(target)}>
			{children}
		</button>
	) : (
		<span>{children}</span>
	)
}

/**
 * What a search found: under each file its hits, and a listing of files as their names. The total is
 * said where the call carried only the first of them.
 */
function Matches({
	entries,
	total,
	openFile,
}: {
	entries: Extract<ToolBody, { kind: 'matches' }>['entries']
	total?: number
	openFile?: (path: string) => void
}) {
	const files = new Map<string, (typeof entries)[number][]>()
	for (const entry of entries) {
		const hits = files.get(entry.path)
		if (hits) hits.push(entry)
		else files.set(entry.path, [entry])
	}
	const hit = (entry: (typeof entries)[number]) => entry.line !== undefined || Boolean(entry.text)
	const listing = !entries.some(hit)
	return (
		<div className="tool-content">
			<ScrollBox label="Search results" className="step-scroll" content={entries}>
				<ul className="tool-matches" aria-label="Search matches">
					{[...files].map(([path, hits]) => (
						<li key={path}>
							<span className="tool-match-file">
								<MatchTarget target={searchMatchTarget(path)} openFile={openFile}>
									{path}
								</MatchTarget>
							</span>
							{!listing && (
								<>
									{/* A count of part of the hits would read as the file's own. */}
									{total === undefined && <span className="tool-match-count">{hits.length}</span>}
									<ul>
										{hits.filter(hit).map((entry, index) => (
											// biome-ignore lint/suspicious/noArrayIndexKey: repeated hits on one line are positional
											<li key={index}>
												{entry.line === undefined ? (
													<span> {plainTerminalText(entry.text ?? '')}</span>
												) : (
													<MatchTarget
														target={searchMatchTarget(path, entry.line)}
														openFile={openFile}
														label={[
															`${path}, line ${entry.line}`,
															...(entry.text ? [plainTerminalText(entry.text)] : []),
														].join(': ')}
													>
														{entry.line}
														{entry.text && <span> {plainTerminalText(entry.text)}</span>}
													</MatchTarget>
												)}
											</li>
										))}
									</ul>
								</>
							)}
						</li>
					))}
				</ul>
			</ScrollBox>
			{total !== undefined && (
				<p className="tool-note">
					Showing {entries.length} of {total.toLocaleString('en')}.
				</p>
			)}
		</div>
	)
}

/** The host of an address, as the caption beside a source's title. */
function sourceDomain(address: string): string | undefined {
	try {
		return new URL(address).hostname.replace(/^www\./, '')
	} catch {
		return undefined
	}
}

export function ToolBodyView({ body }: { body: ToolBody }) {
	const openFile = useContext(ActivityActionsContext)?.onOpenChangedFile
	if (body.kind === 'page')
		return (
			<div className="tool-content tool-page">
				{body.address && (
					<p className="tool-page-address">
						<MessageLink href={body.address}>{body.address}</MessageLink>
					</p>
				)}
				{body.asked && <p className="tool-page-address">{body.asked}</p>}
				<ScrollBox label="Page answer" className="step-scroll" content={body.text}>
					<MarkdownContent text={plainTerminalText(body.text)} settled literalHtml />
				</ScrollBox>
			</div>
		)
	if (body.kind === 'sources')
		return (
			<div className="tool-content tool-page">
				<ScrollBox label="Search sources" className="step-scroll" content={body.sources}>
					<ul className="tool-sources">
						{body.sources.map((source) => (
							<li key={source.url}>
								<MessageLink href={source.url}>{source.title ?? source.url}</MessageLink>
								{source.title && (
									<span className="tool-source-domain">{sourceDomain(source.url)}</span>
								)}
							</li>
						))}
					</ul>
				</ScrollBox>
			</div>
		)
	if (body.kind === 'matches')
		return <Matches entries={body.entries} total={body.total} openFile={openFile} />
	if (body.kind === 'notice')
		return (
			<div className="tool-content">
				<p className="tool-note">{body.text}</p>
			</div>
		)
	if (body.kind === 'text')
		return (
			<div className="tool-content">
				<TextBlock text={body.text} />
			</div>
		)
	return (
		<div className="tool-content">
			{body.command && <pre className="tool-command">{body.command}</pre>}
			{body.stdout && <OutputBlock stream={body.stdout} />}
			{body.stderr && (
				<OutputBlock stream={body.stderr} {...(body.stdout ? { label: 'Errors' } : {})} />
			)}
		</div>
	)
}

/** The text of an output as one plain string, for a tooltip or a screen reader. */
export function plainOutput(text: string): string {
	return plainTerminalText(text)
}
