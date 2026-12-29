import type { Citation } from '@namzu/sdk'
import { createContext, useContext, useMemo, useState } from 'react'
import './citation-pill.css'
import {
	type ReplySource,
	type SourcePill,
	isLinked,
	replySources,
	sourcePills,
} from './citation-model.js'
import { LinkRouteContext } from './link-route.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'

/** What the pill says when pointed at: each source's name, and where it is from. */
function PillTip({ pill }: { pill: SourcePill }) {
	return (
		<span className="citation-tip">
			{pill.sources.map((source) => (
				<span className="citation-tip-row" key={source.number}>
					<strong className="citation-tip-title">{source.title}</strong>
					<span className="citation-tip-host">
						{source.host ?? (source.place ? source.place : 'Document')}
					</span>
					{source.kind === 'document' && source.passage && (
						<span className="citation-tip-passage">“{source.passage}”</span>
					)}
				</span>
			))}
		</span>
	)
}

/** Opens a source's page: in the built-in browser when the window routes links there, else the system's. */
function useOpenSource(): (
	source: ReplySource,
	click?: { ctrlKey: boolean; metaKey: boolean; button: number },
) => void {
	const route = useContext(LinkRouteContext)
	const [, failed] = useState(false)
	return (source, click) => {
		const url = source.url
		if (!url) return
		if (route?.(url, click)) return
		void window.namzu?.openExternal?.(url).catch(() => failed(true))
	}
}

/** The sources of the reply being drawn, for the pills its text asks for by number. */
export const ReplySourcesContext = createContext<readonly ReplySource[]>([])

function Pill({ pill, open }: { pill: SourcePill; open: ReturnType<typeof useOpenSource> }) {
	const first = pill.sources[0]
	if (!first) return null
	const linked = isLinked(first)
	const label = <span className="citation-pill-label">{pill.label}</span>
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					linked ? (
						// biome-ignore lint/a11y/useAnchorContent: the label is the trigger's child, put in by the tooltip.
						<a
							className="citation-pill"
							href={first.url}
							target="_blank"
							rel="noopener noreferrer"
							onClick={(event) => {
								event.preventDefault()
								open(first, event)
							}}
							onAuxClick={(event) => {
								if (event.button !== 1) return
								event.preventDefault()
								open(first, event)
							}}
						/>
					) : (
						// A document has no address: the pill is a name that can be focused, so the passage can be read.
						<button type="button" className="citation-pill" />
					)
				}
			>
				{label}
			</TooltipTrigger>
			<TooltipPopup>
				<PillTip pill={pill} />
			</TooltipPopup>
		</Tooltip>
	)
}

/** The pills at one place in a reply's text, naming the sources its passage rests on. */
export function CitationMarks({ numbers }: { numbers: readonly number[] }) {
	const open = useOpenSource()
	const sources = useContext(ReplySourcesContext)
	const pills = sourcePills(sources.filter((source) => numbers.includes(source.number)))
	if (pills.length === 0) return null
	return (
		<span className="citation-marks">
			{pills.map((pill) => (
				<Pill key={pill.key} pill={pill} open={open} />
			))}
		</span>
	)
}

/** A document's name in the list; with a quoted passage, it shows the passage when pointed at. */
function DocumentName({ source }: { source: ReplySource }) {
	if (!source.passage) return <span className="reply-source-name">{source.title}</span>
	return (
		<Tooltip>
			<TooltipTrigger render={<button type="button" className="reply-source-name" />}>
				{source.title}
			</TooltipTrigger>
			<TooltipPopup>
				<PillTip
					pill={{ key: `source:${source.number}`, label: source.title, sources: [source] }}
				/>
			</TooltipPopup>
		</Tooltip>
	)
}

/**
 * The sources a reply rests on, under the reply: the numbered list, and nothing else that names them
 * again. Nothing is fetched to draw it, and a page is opened only when an entry is clicked.
 */
export function ReplySources({ citations }: { citations: readonly Citation[] | undefined }) {
	const open = useOpenSource()
	const sources = useMemo(() => replySources(citations), [citations])
	if (sources.length === 0) return null
	const linked = sources.filter(isLinked)
	const unlinked = sources.filter((source) => !isLinked(source))
	return (
		<section className="reply-sources" aria-label="Sources" data-reply-sources="">
			<h4 className="reply-sources-head">Sources</h4>
			<ol className="reply-sources-list" start={1}>
				{linked.map((source) => (
					<li key={source.number} value={source.number}>
						<a
							className="reply-source-link"
							href={source.url}
							target="_blank"
							rel="noopener noreferrer"
							onClick={(event) => {
								event.preventDefault()
								open(source, event)
							}}
						>
							{source.title}
						</a>
						{source.host && source.host !== source.title && (
							<span className="reply-source-host">{source.host}</span>
						)}
					</li>
				))}
				{linked.length > 0 && unlinked.length > 0 && (
					<li className="reply-sources-divider" role="presentation" aria-hidden="true" />
				)}
				{unlinked.map((source) => (
					<li key={source.number} value={source.number}>
						<DocumentName source={source} />
						{source.place && <span className="reply-source-host">{source.place}</span>}
					</li>
				))}
			</ol>
		</section>
	)
}
