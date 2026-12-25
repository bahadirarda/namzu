import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { LimitsNotification } from '../shared/limits-protocol.js'
import type { ThreadUsage } from '../shared/projection.js'
import type { UsageGroupBy, UsageReport } from '../shared/usage-report-protocol.js'
import { formatSize } from './context-panel-model.js'
import { ContextInline, type ContextPanelSource, useContextPanel } from './context-panel.js'
import { type ContextRingModel, contextRingModel, piePath } from './context-ring.js'
import { ChevronRightIcon, TriangleAlertIcon } from './icons.js'
import { ProviderMark } from './selected-model-icon.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import {
	type LimitRow,
	type LimitTone,
	type UsageLimitsModel,
	usageLimitsModel,
	worseTone,
} from './usage-limits-model.js'
import './usage-limits-popover.css'

/** What the indicator needs to open the usage limits popover; absent where nothing is known. */
export interface UsageLimitsControl {
	view: LimitsNotification | undefined
	/** The provider of this conversation: listed first. */
	currentProvider?: string | undefined
	budgets: Readonly<Record<string, number>>
	onBudget: (provider: string, usd: number | undefined) => void
	/**
	 * Called when the popover or Settings, Usage opens; the host asks a vendor at most once a minute.
	 * Settings waits for what it returns before saying there is nothing to show.
	 */
	onOpen: () => unknown
	/** Settings, Usage: asks every account again now; resolves when the answer is in. */
	onRefresh?: () => Promise<void>
	/** Settings, Usage: opens where a sign-in is made again; absent when it cannot. */
	onSignIn?: () => void
	/** Settings, Usage: what the conversations on this machine cost; absent when the engine cannot say. */
	onReport?: (days: number, groupBy: UsageGroupBy) => Promise<UsageReport | null>
	/** The clock the reset words are read against. */
	now: () => number
	/** Opens Settings at Usage, where every provider's limits are listed; the link is absent when it cannot. */
	onSeeAll?: () => void
}

export function Bar({ fraction, tone }: { fraction: number; tone: LimitTone }) {
	return (
		<span className="limits-bar" data-tone={tone} aria-hidden="true">
			<span style={{ width: `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%` }} />
		</span>
	)
}

/** A tone is always said as well as coloured. */
function toneWord(
	tone: LimitTone,
	reached: string | undefined,
	nearlyFull = 'Almost used up',
): string | undefined {
	if (reached) return reached
	if (tone === 'full') return nearlyFull
	return tone === 'high' ? 'Getting close' : undefined
}

function Share({ percent }: { percent: string }) {
	return (
		<span className="limits-percent">
			{percent}
			<span className="limits-unit"> used</span>
		</span>
	)
}

/**
 * The line under a bar: the tone in words first, then when the window starts anew and how old the
 * reading is. A long line breaks between those, never inside one; after a warning the age takes a
 * line of its own, so no separator is left hanging.
 */
function Foot({
	tone,
	word,
	reset,
	asOf,
}: {
	tone: LimitTone
	word: string | undefined
	reset?: string | undefined
	asOf?: string | undefined
}) {
	if (!word && !reset && !asOf) return null
	return (
		<span className="limits-note">
			{word && (
				<span className="limits-state" data-tone={tone}>
					<TriangleAlertIcon />
					{word}
				</span>
			)}
			{word && reset ? ' · ' : ''}
			{reset && <span className="limits-part">{reset}</span>}
			{/* Before a line of its own the space only keeps the two apart for a reader of the text. */}
			{asOf && (word ? ' ' : reset ? ' · ' : '')}
			{asOf && <span className={word ? 'limits-part limits-age' : 'limits-part'}>{asOf}</span>}
		</span>
	)
}

function PopoverRow({ row }: { row: LimitRow }) {
	if (row.shape === 'window') {
		const word = toneWord(row.tone, row.state === 'Limit reached' ? row.state : undefined)
		return (
			<div className="limits-row" data-row="window" data-tone={row.tone} data-variant="popover">
				<div className="limits-line">
					<span className="limits-label">{row.label}</span>
					<Share percent={row.percent} />
				</div>
				<Bar fraction={row.fraction} tone={row.tone} />
				<Foot tone={row.tone} word={word} reset={row.reset} asOf={row.asOf} />
			</div>
		)
	}
	const full = row.fraction !== undefined && row.fraction >= 1
	const word = toneWord(
		row.tone,
		full ? (row.shape === 'spend' ? 'Budget reached' : 'Limit reached') : undefined,
	)
	return (
		<div className="limits-row" data-row={row.shape} data-tone={row.tone}>
			<div className="limits-line">
				<span className="limits-label">{row.text}</span>
				{row.fraction !== undefined && <Share percent={`${Math.round(row.fraction * 100)}%`} />}
			</div>
			{row.fraction !== undefined && <Bar fraction={row.fraction} tone={row.tone} />}
			<Foot tone={row.tone} word={word} />
		</div>
	)
}

/** One limit row: a window with its percent, reset or start line and bar, or a credit or spend line. */
export function LimitRowView({
	row,
	variant = 'popover',
}: {
	row: LimitRow
	/** `settings` reads "30% used" and is laid out as one line by the Settings page's CSS. */
	variant?: 'popover' | 'settings'
}) {
	if (variant === 'popover') return <PopoverRow row={row} />
	if (row.shape === 'window') {
		const note = [row.resetIn ?? row.reset, row.state, row.asOf].filter(Boolean).join(' · ')
		return (
			<div className="limits-row" data-row="window" data-tone={row.tone} data-variant={variant}>
				<div className="limits-line">
					<span className="limits-label">{row.label}</span>
					<span className="limits-percent">{row.percent} used</span>
				</div>
				{note && (
					<span className="limits-note" data-tone={row.tone}>
						{note}
					</span>
				)}
				<Bar fraction={row.fraction} tone={row.tone} />
			</div>
		)
	}
	return (
		<div className="limits-row" data-row={row.shape} data-tone={row.tone}>
			<div className="limits-line">
				<span className="limits-label">{row.text}</span>
			</div>
			{row.fraction !== undefined && <Bar fraction={row.fraction} tone={row.tone} />}
		</div>
	)
}

export function UsageLimitsPanel({
	model,
	context,
	control,
	breakdown,
}: {
	model: UsageLimitsModel
	context: ContextRingModel | undefined
	control: UsageLimitsControl
	/** The context panel, once the engine has a breakdown; without it one row and a bar say the share. */
	breakdown?: ReactNode
}) {
	return (
		<div className="limits-panel" data-testid="usage-limits">
			{breakdown && (
				<section className="limits-context-panel" aria-label="Context">
					{breakdown}
				</section>
			)}
			{model.sections.length > 0 && (
				<div className="limits-accounts" data-divided={breakdown ? true : undefined}>
					<div className="limits-heading">
						<h2 className="limits-title">Your usage limits</h2>
						{control.onSeeAll && (
							<button type="button" className="limits-link" onClick={control.onSeeAll}>
								See all
								<ChevronRightIcon />
							</button>
						)}
					</div>
					{model.sections.map((section, index) => (
						<section
							key={section.provider}
							className="limits-section"
							data-divided={index > 0 || undefined}
							aria-label={section.title}
						>
							<h3 className="limits-account">
								<ProviderMark provider={section.provider} className="limits-mark" />
								<span className="limits-name">
									{section.label}
									{section.plan && (
										<>
											<span className="sr-only"> ·</span>
											<span className="limits-gap"> </span>
											<span className="limits-plan">{section.plan}</span>
										</>
									)}
								</span>
							</h3>
							{section.rows.map((row) => (
								<LimitRowView key={row.key} row={row} />
							))}
						</section>
					))}
				</div>
			)}
			{!breakdown && context && (
				<section
					className="limits-section"
					data-divided={model.sections.length > 0 || undefined}
					aria-label="Context"
				>
					<div className="limits-row" data-row="context" data-tone={context.tone}>
						<div className="limits-line">
							<span className="limits-label">Context</span>
							<Share percent={`${context.percent}%`} />
						</div>
						<Bar fraction={context.fraction} tone={context.tone} />
						<Foot tone={context.tone} word={toneWord(context.tone, undefined, 'Almost full')} />
					</div>
				</section>
			)}
		</div>
	)
}

/** The tone and share the indicator shows: the worse of the context and the account limits. */
export function indicatorState(
	usage: ThreadUsage | undefined,
	control: UsageLimitsControl | undefined,
):
	| { context: ContextRingModel | undefined; limits: UsageLimitsModel | undefined; tone: LimitTone }
	| undefined {
	const context = contextRingModel(usage)
	const limits = control
		? usageLimitsModel({
				view: control.view,
				currentProvider: control.currentProvider,
				now: control.now(),
				budgets: control.budgets,
			})
		: undefined
	const measured = limits !== undefined && limits.worst !== undefined
	if (!context && !measured) return undefined
	return {
		context,
		limits,
		tone: worseTone(context?.tone ?? 'normal', limits?.tone ?? 'normal'),
	}
}

/**
 * The small indicator beside the model, as a ring or a pie, that opens the usage limits popover.
 * It turns amber at 75 percent of the context or of any account window, and red at 90.
 */
export function UsageIndicator({
	usage,
	control,
	variant,
	panel,
	openRequest = 0,
}: {
	usage: ThreadUsage | undefined
	control: UsageLimitsControl
	variant: 'ring' | 'readout'
	/** Where the breakdown of the context is read; absent when the engine cannot say. */
	panel?: ContextPanelSource | undefined
	/** Raised by one each time `/context` asks for the popover. */
	openRequest?: number
}) {
	const [open, setOpen] = useState(false)
	const read = useContextPanel(panel, usage, open)
	const seenRequest = useRef(openRequest)
	const onOpen = useRef(control.onOpen)
	onOpen.current = control.onOpen
	useEffect(() => {
		if (seenRequest.current === openRequest) return
		seenRequest.current = openRequest
		setOpen(true)
		onOpen.current()
	}, [openRequest])
	const state = indicatorState(usage, control)
	// Nothing to mark: it is drawn only while `/context` holds the panel open, to say so.
	if (!state && !(open && panel)) return null
	const model = usageLimitsModel({
		view: control.view,
		currentProvider: control.currentProvider,
		now: control.now(),
		budgets: control.budgets,
	})
	const fraction = Math.max(state?.context?.fraction ?? 0, model.worst ?? 0)
	const label = [
		state?.context?.label,
		model.worst !== undefined
			? `Usage limits: the most used is ${Math.round(model.worst * 100)}%.`
			: undefined,
	]
		.filter(Boolean)
		.join(' ')
	// A quiet signal instead of a sentence under the composer: the ring's tooltip carries the reset time.
	const note = model.critical
		? `${model.critical.charAt(0).toUpperCase()}${model.critical.slice(1)}`
		: undefined
	// Hover says the conversation's own figures, with the limit's warning under them.
	const used = usage?.contextTokens
	const window = usage?.contextWindowTokens
	const tip = [
		state?.context && used !== undefined && window !== undefined
			? `Context ${formatSize(used)} / ${formatSize(window)} (${state.context.percent}%)`
			: undefined,
		note,
	].filter((line): line is string => line !== undefined)
	// The share beside the pie is the one the pie draws: the account's when it is the fuller.
	const text =
		model.worst !== undefined && model.worst > (state?.context?.fraction ?? 0)
			? `${Math.round(model.worst * 100)}%`
			: (state?.context?.readout ?? '')
	// The panel stands for itself with a breakdown, and where there is no other figure to show.
	const breakdown = panel && (read.report || !state) ? panel : undefined
	return (
		<Popover
			open={open}
			onOpenChange={(next) => {
				setOpen(next)
				if (next) control.onOpen()
			}}
		>
			<Tooltip open={open || tip.length === 0 ? false : undefined}>
				<TooltipTrigger
					render={
						<PopoverTrigger
							render={
								<button
									type="button"
									className={variant === 'ring' ? 'context-ring' : 'context-readout'}
									data-context-ring={state?.tone ?? 'normal'}
									data-usage-indicator=""
									aria-label={`${label}${note ? ` ${note}.` : ''} Usage limits`}
								/>
							}
						/>
					}
				>
					{variant === 'ring' ? (
						<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" focusable="false">
							<circle className="context-ring-track" cx="9" cy="9" r={7} />
							<circle
								className="context-ring-fill"
								cx="9"
								cy="9"
								r={7}
								strokeDasharray={2 * Math.PI * 7}
								strokeDashoffset={2 * Math.PI * 7 * (1 - fraction)}
								transform="rotate(-90 9 9)"
							/>
						</svg>
					) : (
						<>
							<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
								<circle className="context-readout-track" cx="8" cy="8" r="7" />
								{fraction >= 0.999 ? (
									<circle className="context-readout-fill" cx="8" cy="8" r="5.5" />
								) : fraction > 0 ? (
									<path className="context-readout-fill" d={piePath(fraction, 5.5, 8)} />
								) : null}
							</svg>
							<span className="context-readout-text">{text}</span>
						</>
					)}
				</TooltipTrigger>
				<TooltipPopup side="top" align="end">
					{tip.map((line) => (
						<div key={line}>{line}</div>
					))}
				</TooltipPopup>
			</Tooltip>
			<PopoverPopup
				aria-label={breakdown ? 'Context' : 'Your usage limits'}
				align="end"
				side="top"
				padding="none"
				className="limits-popup"
				// Opening it does not move focus into it, which would draw a ring nobody asked for.
				initialFocus={false}
			>
				<UsageLimitsPanel
					model={model}
					context={state?.context}
					breakdown={
						breakdown ? (
							<ContextInline read={read} usage={usage} source={breakdown} foldable={false} />
						) : undefined
					}
					control={{
						...control,
						// Following the link leaves the popover behind it.
						...(control.onSeeAll
							? {
									onSeeAll: () => {
										setOpen(false)
										control.onSeeAll?.()
									},
								}
							: {}),
					}}
				/>
			</PopoverPopup>
		</Popover>
	)
}
