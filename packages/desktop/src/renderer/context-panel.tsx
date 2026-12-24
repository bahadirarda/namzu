import {
	type ReactElement,
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from 'react'

import type { AutoCompactChoice, ContextDetail, ContextReport } from '../shared/context-protocol.js'
import type { ThreadUsage } from '../shared/projection.js'
import {
	type PanelItem,
	type PanelList,
	type PanelListId,
	type PanelModel,
	type PanelRow,
	type PanelSetting,
	type PanelSummarise,
	contextPanelModel,
} from './context-panel-model.js'
import { type ContextRead, ContextReader } from './context-panel-reader.js'
import { contextRingModel } from './context-ring.js'
import { ChevronDownIcon, ChevronRightIcon } from './icons.js'
import { Button } from './ui/button.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'
import { Select, SelectItem, SelectPopup, SelectTrigger } from './ui/select.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './context-panel.css'

/** What a conversation hands the ring so it can open the panel. */
export interface ContextPanelSource {
	ask: (detail: ContextDetail) => Promise<ContextReport | null>
	/** A shortening is running now. */
	compacting?: boolean
	/** A reply is running or waits for the person, so a pick holds from the reply after it. */
	replying?: boolean
	/** The model the next message goes to; null under Auto, absent where nothing says. */
	route?: { provider: string; model: string } | null
	/**
	 * Keeps the size `model` of `provider` is summarised at; answers with a new report, or null when
	 * nothing was changed (the caller says why). Absent where the app cannot ask for it.
	 */
	setAutoCompact?: (
		provider: string,
		model: string,
		value: AutoCompactChoice,
	) => Promise<ContextReport | null>
	/** Runs what `/compact` runs; absent where the conversation cannot be summarised by hand. */
	summarise?: () => void
}

const ITEMS_SHOWN = 8

function Items({ items }: { items: PanelItem[] }) {
	const [all, setAll] = useState(false)
	const shown = all ? items : items.slice(0, ITEMS_SHOWN)
	return (
		<div className="context-panel-sublist">
			{shown.map((item, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: the same name can appear under two sources
				<div className="context-panel-subrow" key={`${item.name}-${index}`}>
					<span className="context-panel-item">
						<span className="context-panel-name" title={item.name}>
							{item.name}
						</span>{' '}
						{item.note ? <span className="context-panel-note">{item.note}</span> : null}
					</span>
					<span className="context-panel-size">{item.size}</span>
				</div>
			))}
			{items.length > ITEMS_SHOWN && !all ? (
				<button type="button" className="context-panel-more" onClick={() => setAll(true)}>
					Show {items.length - ITEMS_SHOWN} more
				</button>
			) : null}
		</div>
	)
}

function Row({
	row,
	groupStart,
	groupHint,
	onOpen,
}: {
	row: PanelRow
	groupStart?: boolean
	groupHint?: string
	/** Opens the folded list this row names. */
	onOpen?: (id: PanelListId) => void
}) {
	const body = (
		<>
			<span
				className="context-panel-square"
				data-slot-colour={row.slot}
				style={row.slot ? { background: `var(--context-c${row.slot})` } : undefined}
				aria-hidden="true"
			/>
			<span className="context-panel-name">
				<span className="context-panel-word">{row.name}</span>
			</span>
			<span className="context-panel-size">{row.size}</span>
			<span className="context-panel-share">{row.share}</span>
		</>
	)
	const { opens } = row
	if (opens && onOpen)
		return (
			<button
				type="button"
				className="context-panel-row context-panel-row-jump"
				title={row.title}
				data-group-start={groupStart || undefined}
				onClick={() => onOpen(opens)}
			>
				{body}
			</button>
		)
	return (
		<div
			className="context-panel-row"
			data-kind={row.id === 'buffer' ? 'reserve' : row.id === 'free' ? 'free' : undefined}
			data-group-start={groupStart || undefined}
			title={groupHint ? `${groupHint} ${row.title}` : row.title}
		>
			{body}
		</div>
	)
}

function Chevron({ open }: { open: boolean }) {
	return open ? <ChevronDownIcon aria-hidden="true" /> : <ChevronRightIcon aria-hidden="true" />
}

function Server({ server }: { server: NonNullable<PanelList['servers']>[number] }) {
	const [open, setOpen] = useState(false)
	return (
		<div className="context-panel-server">
			<button
				type="button"
				className="context-panel-row context-panel-row-server"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			>
				<Chevron open={open} />
				<span className="context-panel-name" title={server.name}>
					{server.name}
				</span>
				<span className="context-panel-size">
					{server.count} {server.count === 1 ? 'tool' : 'tools'}
				</span>
				<span className="context-panel-size">{server.size}</span>
			</button>
			{open ? <Items items={server.tools} /> : null}
		</div>
	)
}

/** One folded list: its name and how many it holds, then its items once opened. */
function FoldedList({
	list,
	open,
	onToggle,
	register,
}: {
	list: PanelList
	open: boolean
	onToggle: () => void
	register: (element: HTMLDivElement | null) => void
}) {
	return (
		<div className="context-panel-list" ref={register}>
			<button type="button" className="context-panel-group" aria-expanded={open} onClick={onToggle}>
				<Chevron open={open} />
				<span className="context-panel-group-name">{list.name}</span>
				<span className="context-panel-group-count">{list.count}</span>
			</button>
			{!open ? null : list.servers ? (
				list.servers.map((server) => <Server key={server.name} server={server} />)
			) : (
				<Items items={list.items} />
			)}
		</div>
	)
}

/**
 * Which folded lists are open, and the way a row above opens one: it is opened, brought into view
 * and given the focus.
 */
function useFoldedLists() {
	const [open, setOpen] = useState<ReadonlySet<PanelListId>>(() => new Set())
	const [shown, setShown] = useState<{ id: PanelListId }>()
	const elements = useRef(new Map<PanelListId, HTMLDivElement>())
	useEffect(() => {
		const element = shown && elements.current.get(shown.id)
		if (!element) return
		element.scrollIntoView({ block: 'nearest' })
		element.querySelector('button')?.focus({ preventScroll: true })
	}, [shown])
	return {
		open,
		toggle: (id: PanelListId) =>
			setOpen((all) => {
				const next = new Set(all)
				if (!next.delete(id)) next.add(id)
				return next
			}),
		show: (id: PanelListId) => {
			setOpen((all) => new Set(all).add(id))
			setShown({ id })
		},
		register: (id: PanelListId) => (element: HTMLDivElement | null) => {
			if (element) elements.current.set(id, element)
			else elements.current.delete(id)
		},
	}
}

/**
 * "Summarise at", its picker and the line under them. A pick is sent at once; the row shows the old
 * value until the engine answers with the new one.
 */
function SummariseAt({
	setting,
	replying,
	onPick,
}: {
	setting: PanelSetting
	replying: boolean
	onPick: (provider: string, model: string, value: AutoCompactChoice) => void
}) {
	const labelId = useId()
	const valueId = useId()
	const helpId = useId()
	const selected = String(setting.selected)
	return (
		<>
			<div className="context-panel-setting">
				<span id={labelId}>Summarise at</span>
				<Select
					value={selected}
					onValueChange={(next) => {
						const choice = setting.choices.find((item) => String(item.value) === next)
						if (choice && next !== selected)
							onPick(setting.provider, setting.model, choice.value)
					}}
				>
					<SelectTrigger
						variant="ghost"
						size="xs"
						className="context-panel-setting-trigger"
						aria-labelledby={`${labelId} ${valueId}`}
						aria-describedby={helpId}
					>
						<span id={valueId}>{setting.label}</span>
					</SelectTrigger>
					<SelectPopup
						align="end"
						alignItemWithTrigger={false}
						matchTriggerWidth={false}
						className="context-panel-choices"
					>
						{setting.choices.map((choice) => (
							<SelectItem
								key={choice.value}
								value={String(choice.value)}
								disabled={choice.passed === true}
							>
								<span className="context-panel-choice">
									<span>{choice.label}</span>{' '}
									{choice.recommended ? (
										<span className="context-panel-tag">Recommended</span>
									) : null}{' '}
									{choice.passed ? (
										<span className="context-panel-passed">already past</span>
									) : null}
								</span>
							</SelectItem>
						))}
					</SelectPopup>
				</Select>
			</div>
			<p className="context-panel-help" id={helpId}>
				{replying
					? 'Applies from the next reply.'
					: 'A lower size uses less of your limit. Namzu summarises older messages sooner.'}
			</p>
		</>
	)
}

/** Why "Summarise now" cannot be pressed during a reply. */
const AFTER_THE_REPLY = 'Available when this reply ends'

/**
 * How far the automatic summary is, and the button that summarises now. During a reply the button
 * stays in reach of the keyboard and says why it does nothing.
 */
function SummariseNow({
	summarise,
	replying,
	onSummarise,
}: { summarise: PanelSummarise; replying: boolean; onSummarise: () => void }) {
	const hintId = useId()
	const reasonId = useId()
	const describedBy = [summarise.hint ? hintId : undefined, replying ? reasonId : undefined]
		.filter(Boolean)
		.join(' ')
	const button = (
		<Button
			variant="outline"
			size="xs"
			aria-disabled={replying || undefined}
			aria-describedby={describedBy || undefined}
			onClick={() => {
				if (!replying) onSummarise()
			}}
		>
			Summarise now
		</Button>
	)
	return (
		<div className="context-panel-now">
			<span className="context-panel-hint" id={hintId}>
				{summarise.hint}
			</span>
			{replying ? (
				<>
					<Tooltip>
						<TooltipTrigger render={button} />
						<TooltipPopup>{AFTER_THE_REPLY}</TooltipPopup>
					</Tooltip>
					<span className="sr-only" id={reasonId}>
						{AFTER_THE_REPLY}
					</span>
				</>
			) : (
				button
			)}
		</div>
	)
}

/**
 * The panel's content: the head line, the bar and the rows. It has no frame of its own and fills the
 * width it is given, so the popover and the details column hold the same body. What the old notes
 * said is hover text now. Only the column can fold it; in the popover the heading is plain text.
 */
export function ContextPanelView({
	model,
	foldable = true,
	replying = false,
	onPick,
	onSummarise,
}: {
	model: PanelModel
	foldable?: boolean
	replying?: boolean
	/** Absent where a size cannot be picked. */
	onPick?: ((provider: string, model: string, value: AutoCompactChoice) => void) | undefined
	/** Absent where the conversation cannot be summarised by hand. */
	onSummarise?: (() => void) | undefined
}) {
	const [details, setDetails] = useState(true)
	const folded = useFoldedLists()
	return (
		<div className="context-panel" data-tone={model.tone}>
			<div className="context-panel-top">
				<div className="context-panel-head">
					{foldable ? (
						<button
							type="button"
							className="context-panel-header"
							aria-expanded={details}
							title={model.footnote}
							onClick={() => setDetails(!details)}
						>
							<span>Context</span>
							{/* Like every heading of a panel: a chevron only while it is folded. */}
							{!details && <ChevronRightIcon aria-hidden="true" />}
						</button>
					) : (
						<h2 className="context-panel-title" title={model.footnote}>
							Context
						</h2>
					)}
					<span className="context-panel-total">
						{model.estimated ? (
							<span className="context-panel-estimate" title="Estimated by Namzu">
								{model.size.slice(0, 1)}
							</span>
						) : null}
						{model.estimated ? model.size.slice(1) : model.size}
					</span>
					<span className="context-panel-used">
						{model.share.about ? <span className="context-panel-unit">about </span> : null}
						<strong className="context-panel-percent">{model.share.percent}</strong>
						<span className="context-panel-unit"> used</span>
					</span>
				</div>
				<div
					className="context-panel-bar"
					role="img"
					aria-label={model.bar.label}
					title={model.showSentence ? undefined : model.sentence}
				>
					{model.bar.segments.map((segment) => (
						<i
							key={segment.id}
							className={segment.kind === 'reserve' ? 'context-panel-reserve' : undefined}
							style={{
								width: `${segment.width}%`,
								...(segment.slot ? { background: `var(--context-c${segment.slot})` } : {}),
							}}
							title={segment.title}
						/>
					))}
				</div>
			</div>
			{model.showSentence ? (
				<output
					className="context-panel-sentence"
					data-kind={model.compacting ? 'progress' : undefined}
				>
					{model.sentence}
				</output>
			) : null}
			{details ? (
				<>
					{model.setting && onPick ? (
						<SummariseAt setting={model.setting} replying={replying} onPick={onPick} />
					) : null}
					{model.used.map((row) => (
						<Row key={row.id} row={row} onOpen={folded.show} />
					))}
					{model.reserve.map((row, index) => (
						<Row
							key={row.id}
							row={row}
							groupStart={index === 0}
							groupHint={index === 0 ? model.groupHints.reserve : undefined}
						/>
					))}
					{model.deferred.map((row, index) => (
						<div
							className="context-panel-row"
							data-kind="deferred"
							data-group-start={index === 0 || undefined}
							title={index === 0 ? `${model.groupHints.deferred} ${row.title}` : row.title}
							key={row.id}
						>
							<span className="context-panel-square" aria-hidden="true" />
							<span className="context-panel-name">
								{row.name}
								<span className="context-panel-note"> (deferred)</span>
							</span>
							<span className="context-panel-size">{row.size}</span>
							<span className="context-panel-share">
								<span className="sr-only">Not counted</span>
								<span aria-hidden="true">-</span>
							</span>
						</div>
					))}
					{model.lists.length > 0 ? (
						<div className="context-panel-lists">
							{model.lists.map((list) => (
								<FoldedList
									key={list.id}
									list={list}
									open={folded.open.has(list.id)}
									onToggle={() => folded.toggle(list.id)}
									register={folded.register(list.id)}
								/>
							))}
						</div>
					) : null}
					{model.summarise && onSummarise ? (
						<SummariseNow
							summarise={model.summarise}
							replying={replying}
							onSummarise={onSummarise}
						/>
					) : null}
				</>
			) : null}
		</div>
	)
}

/** What has been read, and the way to hand the reader the answer to a change. */
export type ContextPanelRead = ContextRead & { take: (report: ContextReport) => void }

/**
 * Reads the answer while `open`, and again after each usage notice. The reader is rebuilt only when
 * the conversation changes; the latest `ask` is always the one it calls.
 */
export function useContextPanel(
	source: ContextPanelSource | undefined,
	usage: ThreadUsage | undefined,
	open: boolean,
): ContextPanelRead {
	const [read, setRead] = useState<ContextRead>({ loading: false })
	const ask = useRef(source?.ask)
	ask.current = source?.ask
	const reading = open && source !== undefined
	const reader = useMemo(
		() =>
			new ContextReader({
				ask: (detail) => ask.current?.(detail) ?? Promise.resolve(null),
				publish: setRead,
				schedule: (run, ms) => {
					const timer = setTimeout(run, ms)
					return () => clearTimeout(timer)
				},
			}),
		[],
	)
	useEffect(() => {
		if (!reading) return
		reader.open()
		return () => reader.close()
	}, [reading, reader])
	// biome-ignore lint/correctness/useExhaustiveDependencies: each new usage object is a notice
	useEffect(() => {
		if (reading) reader.usageChanged()
	}, [usage, reading, reader])
	const take = useCallback((report: ContextReport) => reader.take(report), [reader])
	return { ...read, take }
}

/** The panel read for one conversation, with no frame: the details column and the popover draw it. */
export function ContextInline({
	read,
	usage,
	source,
	foldable = true,
}: {
	read: ContextRead & { take?: (report: ContextReport) => void }
	usage: ThreadUsage | undefined
	/** What the panel can do for this conversation; without it the panel only reads. */
	source?: ContextPanelSource
	/** The column folds the panel at its heading; the popover does not. */
	foldable?: boolean
}) {
	const compacting = source?.compacting
	const route = source?.route
	const setAutoCompact = source?.setAutoCompact
	const model = useMemo(
		() =>
			read.report ? contextPanelModel({ report: read.report, compacting, route }) : undefined,
		[read.report, compacting, route],
	)
	if (model)
		return (
			<ContextPanelView
				model={model}
				foldable={foldable}
				replying={source?.replying ?? false}
				onSummarise={source?.summarise}
				onPick={
					setAutoCompact
						? (provider, name, value) =>
								void setAutoCompact(provider, name, value).then((report) => {
									if (report) read.take?.(report)
								})
						: undefined
				}
			/>
		)
	// Nothing counted yet: say what the ring knows, plainly.
	const ring = contextRingModel(usage)
	return (
		<div className="context-panel">
			<div className="context-panel-header-static">Context</div>
			{/* Not counted yet is a normal state, not a warning: it reads in the muted note style. */}
			<p className="context-panel-small">
				{read.loading
					? 'Reading…'
					: read.error
						? 'Namzu couldn’t read this just now. Try again in a moment.'
						: 'Namzu hasn’t counted this conversation yet. Send a message and look again.'}
			</p>
			{ring ? <p className="context-panel-small">{ring.lines[0]}</p> : null}
		</div>
	)
}

/**
 * Wraps the ring or the readout so that pressing it opens the panel. `render` is the button
 * itself; it keeps its own look and label.
 */
export function ContextPanelTrigger({
	source,
	usage,
	render,
	children,
	align = 'end',
}: {
	source: ContextPanelSource
	usage: ThreadUsage | undefined
	render: ReactElement
	children: ReactNode
	align?: 'start' | 'center' | 'end'
}) {
	const [open, setOpen] = useState(false)
	const read = useContextPanel(source, usage, open)
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger render={render}>{children}</PopoverTrigger>
			<PopoverPopup side="top" align={align} padding="none" className="context-panel-popup">
				<div className="context-panel-frame">
					<ContextInline read={read} usage={usage} source={source} />
				</div>
			</PopoverPopup>
		</Popover>
	)
}
