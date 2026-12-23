import { useEffect, useId, useState } from 'react'
import {
	USAGE_GROUPS,
	USAGE_PERIODS,
	type UsageGroupBy,
	type UsageReport,
} from '../shared/usage-report-protocol.js'
import { ChevronDownIcon, ChevronUpIcon } from './icons.js'
import { middleEllipsis } from './path-display.js'
import { Button, InlineButton } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import {
	GROUP_LABELS,
	PERIOD_LABELS,
	type UsageMetric,
	axisLabels,
	chartModel,
	chartPeak,
	costCell,
	dayLabel,
	formatAxis,
	formatShare,
	formatTokens,
	formatUsd,
	measure,
	metricCell,
	periodSentence,
	providerLabel,
	shareOf,
	sortedGroups,
} from './usage-report-model.js'
import './usage-report.css'

export type UsageReportRequest = (
	days: number,
	groupBy: UsageGroupBy,
) => Promise<UsageReport | null>

function Segmented<T extends string | number>({
	label,
	value,
	options,
	onChange,
	disabled,
}: {
	label: string
	value: T
	options: readonly { id: T; text: string; disabled?: boolean }[]
	onChange: (id: T) => void
	disabled?: boolean
}) {
	return (
		<fieldset className="settings-segmented" aria-label={label} disabled={disabled}>
			{options.map((option) => (
				<button
					className="settings-segment"
					key={option.id}
					type="button"
					aria-pressed={option.id === value}
					disabled={option.disabled}
					data-option={option.id}
					onClick={() => {
						if (option.id !== value) onChange(option.id)
					}}
				>
					{option.text}
				</button>
			))}
		</fieldset>
	)
}

/** Native radios make all dates inspectable with a single tab stop. */
function History({ report, metric }: { report: UsageReport; metric: UsageMetric }) {
	const name = useId()
	const { bars, bucket, legend, max, ticks } = chartModel(report, metric)
	const peak = chartPeak(bars)
	if (!peak) return null
	const marks = axisLabels(bars, bucket)
	const cents = ticks.some((v) => !Number.isInteger(v)) && ticks.every((v) => v === 0 || v >= 0.01)
	const label =
		metric === 'tokens' ? 'Tokens' : report.totals.unpricedTokens ? 'Known cost' : 'Cost'
	return (
		<figure className="usage-chart">
			<figcaption>
				<span>
					{label} by {bucket}
				</span>
				<span dir="ltr">
					Peak · {peak.title} · <bdi>{metricCell(peak.figures, metric)}</bdi>
				</span>
			</figcaption>
			<div className="usage-graph">
				<div
					className="usage-axis"
					aria-hidden="true"
					style={{ gridTemplateRows: `repeat(${ticks.length - 1}, minmax(0, 1fr)) 0` }}
				>
					{ticks.map((tick) => (
						<span key={tick}>
							<bdi dir="ltr">{formatAxis(tick, metric, cents)}</bdi>
						</span>
					))}
				</div>
				<fieldset className="usage-plot">
					<legend className="sr-only">
						{label} by {bucket}
					</legend>
					{bars.map((bar) => {
						const reading = !bar.figures.tokens
							? 'No usage'
							: metric === 'tokens'
								? `${formatTokens(bar.total)} tokens`
								: costCell(bar.figures)
						const detail = bar.segments.map((segment) => {
							const provider = legend.find((entry) => entry.slot === segment.slot)
							const amount =
								metric === 'cost' ? formatUsd(segment.value) : formatTokens(segment.value)
							return `${provider?.name ?? providerLabel(segment.provider)} ${amount}${segment.partial ? '+' : ''}`
						})
						return (
							<div
								className="usage-bar"
								key={bar.date}
								data-date={bar.date}
								data-partial={bar.partial || undefined}
								data-peak={bar === peak || undefined}
							>
								<Tooltip>
									<TooltipTrigger
										delay={0}
										closeOnClick={false}
										render={
											<input
												type="radio"
												name={name}
												value={bar.date}
												defaultChecked={bar === peak}
												aria-label={[`${bar.title}, ${reading}`, ...detail].join(', ')}
											/>
										}
									/>
									<TooltipPopup>
										<div>
											{bar.title} · {reading}
										</div>
										{detail.map((line, index) => (
											<div key={bar.segments[index]?.slot}>{line}</div>
										))}
										{bar.partial && <div>Some tokens have no known price.</div>}
									</TooltipPopup>
								</Tooltip>
								{bar.partial && bar.figures.costUsd === null ? (
									<span className="usage-missing-price" aria-hidden="true">
										?
									</span>
								) : (
									<>
										<span
											className="usage-column"
											aria-hidden="true"
											style={{ height: `${(bar.total / max) * 100}%` }}
										/>
										{bar.partial && (
											<span
												className="usage-floor"
												aria-hidden="true"
												style={{ bottom: `${(bar.total / max) * 100}%` }}
											>
												+
											</span>
										)}
									</>
								)}
							</div>
						)
					})}
				</fieldset>
				<div
					className="usage-dates"
					aria-hidden="true"
					data-bucket={bucket}
					data-sparse={marks.includes(undefined) || undefined}
				>
					{marks.map((text, index) => (
						<span className="usage-tick" key={bars[index]?.date}>
							{text && <bdi>{text}</bdi>}
						</span>
					))}
				</div>
			</div>
		</figure>
	)
}

function Totals({ report, metric }: { report: UsageReport; metric: UsageMetric }) {
	const { totals } = report
	const tokens = metric === 'tokens'
	const partial = !tokens && totals.unpricedTokens > 0
	const amount =
		tokens || totals.costUsd === null ? formatTokens(totals.tokens) : formatUsd(totals.costUsd)
	return (
		<>
			<div className="usage-summary">
				<div className="usage-hero">
					<span className="usage-caption">
						{tokens ? 'Tokens' : 'Estimated cost'} · Last{' '}
						{report.window.days === 365 ? 'year' : `${report.window.days} days`}
					</span>
					<div className="usage-amount">
						<span className="usage-hero-figure" data-testid="usage-hero" dir="ltr">
							{partial && <span>At least </span>}
							{amount}
						</span>
						<span dir="ltr">
							{totals.conversations.toLocaleString('en-US')}{' '}
							{totals.conversations === 1 ? 'conversation' : 'conversations'}
						</span>
					</div>
				</div>
				<dl className="usage-parts" aria-label="Tokens by type">
					{(
						[
							['Input', totals.inputTokens],
							['Cache read', totals.cacheReadTokens],
							['Output', totals.outputTokens],
							['Cache write', totals.cacheWriteTokens],
						] as const
					).map(([name, value]) => (
						<div key={name}>
							<dt>{name}</dt>
							<dd>
								<bdi dir="ltr">{formatTokens(value)}</bdi>
							</dd>
						</div>
					))}
				</dl>
				<History key={`${report.window.days}-${metric}`} report={report} metric={metric} />
			</div>
			{partial && (
				<p className="usage-partial" data-testid="usage-partial">
					<bdi>
						This total leaves out {formatTokens(totals.unpricedTokens)} tokens that have no known
						price.
					</bdi>
				</p>
			)}
		</>
	)
}

const INITIAL_ROWS = 10

function GroupName({ label }: { label: string }) {
	const [open, setOpen] = useState(false)
	const short = middleEllipsis(label, 32)
	if (short === label) return <bdi>{label}</bdi>
	return (
		<InlineButton
			className="usage-long-name"
			aria-expanded={open}
			title={label}
			aria-label={label}
			onClick={() => setOpen(!open)}
		>
			<bdi>{open ? label : short}</bdi>
		</InlineButton>
	)
}

interface UsageResultsProps {
	report: UsageReport
	metric: UsageMetric
	groupBy: UsageGroupBy
	onGroup: (group: UsageGroupBy) => void
}

function Breakdown({ report, metric, groupBy, onGroup }: UsageResultsProps) {
	const [expanded, setExpanded] = useState(false)
	const tableId = useId()
	const noPrices = report.totals.costUsd === null
	const primary = metric
	const secondary = primary === 'cost' ? 'tokens' : 'cost'
	const total = measure(report.totals, primary)
	const rows = report.groupBy === 'day' ? report.groups : sortedGroups(report.groups, primary)
	const visible = expanded ? rows : rows.slice(0, INITIAL_ROWS)
	const shareLabel = primary === 'tokens' ? 'Token share' : 'Cost share'
	const providers = rows.some((row) => row.provider !== undefined)
	const primaryLabel = primary === 'cost' ? 'Cost' : 'Tokens'
	const secondaryLabel = secondary === 'cost' ? 'Cost' : 'Tokens'
	return (
		<div className="usage-breakdown">
			<div className="usage-breakdown-head">
				<h3>Breakdown</h3>
				<fieldset className="usage-groups" aria-label="Break down by">
					{USAGE_GROUPS.map((id) => (
						<InlineButton
							key={id}
							tone={groupBy === id ? 'default' : 'muted'}
							aria-pressed={groupBy === id}
							data-option={id}
							onClick={() => {
								if (id === groupBy) return
								setExpanded(false)
								onGroup(id)
							}}
						>
							{GROUP_LABELS[id]}
						</InlineButton>
					))}
				</fieldset>
			</div>
			{rows.length === 0 ? (
				<p className="settings-note">No breakdown available for this period.</p>
			) : (
				<table id={tableId} className="usage-table" data-group={report.groupBy}>
					<caption className="sr-only">
						Usage by {GROUP_LABELS[report.groupBy].toLowerCase()} over{' '}
						{periodSentence(report.window.days)}
					</caption>
					<thead>
						<tr>
							<th scope="col">{GROUP_LABELS[report.groupBy]}</th>
							{providers && (
								<th scope="col" className="usage-service">
									Provider
								</th>
							)}
							<th scope="col" className="usage-primary" data-cost={primary === 'cost' || undefined}>
								{primaryLabel}
								{!noPrices && <span className="usage-paired">{secondaryLabel}</span>}
							</th>
							{!noPrices && (
								<th
									className="usage-secondary"
									scope="col"
									data-cost={secondary === 'cost' || undefined}
								>
									{secondaryLabel}
								</th>
							)}
							<th scope="col" className="usage-share-label" aria-label={shareLabel}>
								<span className="usage-share-name">{shareLabel}</span>
								<span className="usage-share-short" aria-hidden="true">
									Share
								</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{visible.map((row) => {
							const share = shareOf(row, total, primary)
							const other = metricCell(row, secondary)
							const provider = row.provider === undefined ? undefined : providerLabel(row.provider)
							return (
								<tr key={row.key}>
									<th scope="row">
										<GroupName
											label={
												report.groupBy === 'day' ? dayLabel(row.key, report.window.to) : row.label
											}
										/>
										{provider && <bdi className="usage-sub">{provider}</bdi>}
									</th>
									{providers && (
										<td className="usage-service">{provider && <bdi>{provider}</bdi>}</td>
									)}
									<td
										className="usage-primary"
										data-unknown={(primary === 'cost' && row.costUsd === null) || undefined}
									>
										<bdi dir="ltr">{metricCell(row, primary)}</bdi>
										{!noPrices && (
											<bdi className="usage-paired" dir="ltr">
												{other}
											</bdi>
										)}
									</td>
									{!noPrices && (
										<td
											className="usage-secondary"
											data-unknown={(secondary === 'cost' && row.costUsd === null) || undefined}
										>
											<bdi dir="ltr">{other}</bdi>
										</td>
									)}
									<td>
										<div className="usage-share">
											{share !== null && (
												<span className="usage-share-track" aria-hidden="true">
													<span style={{ width: `${Math.min(100, share)}%` }} />
												</span>
											)}
											<bdi dir="ltr">{formatShare(share)}</bdi>
										</div>
									</td>
								</tr>
							)
						})}
					</tbody>
				</table>
			)}
			{rows.length > INITIAL_ROWS && (
				<Button
					variant="ghost-muted"
					size="sm"
					aria-expanded={expanded}
					aria-controls={tableId}
					onClick={() => setExpanded(!expanded)}
				>
					{expanded ? 'Show fewer' : `Show all ${rows.length} rows`}
					{expanded ? <ChevronUpIcon aria-hidden="true" /> : <ChevronDownIcon aria-hidden="true" />}
				</Button>
			)}
		</div>
	)
}

function About({ report }: { report: UsageReport }) {
	const id = useId()
	const [open, setOpen] = useState(false)
	const noPrices = report.totals.costUsd === null
	return (
		<div className="usage-about">
			{noPrices ? (
				<p>
					<bdi>No prices available for these models.</bdi>
				</p>
			) : (
				<p data-testid="usage-asof">
					<bdi>
						{report.pricesAsOf ? `Prices as of ${report.pricesAsOf}. ` : ''}An estimate from list
						prices, not a bill.
					</bdi>
				</p>
			)}
			<InlineButton
				tone="muted"
				aria-expanded={open}
				aria-controls={id}
				onClick={() => setOpen(!open)}
			>
				{noPrices ? 'About these tokens' : 'About these estimates'}
				{open ? <ChevronUpIcon aria-hidden="true" /> : <ChevronDownIcon aria-hidden="true" />}
			</InlineButton>
			<div id={id} className="usage-about-body" hidden={!open}>
				{!noPrices && (
					<p>
						Namzu uses each model’s list price. Subscriptions, free allowances and discounts can
						change what you pay.
					</p>
				)}
				<p>Reasoning tokens count as output. Cached tokens count toward the total.</p>
				{!noPrices && (
					<p>
						A plus sign means the cost leaves out tokens with no known price. Cost shares use only
						the known cost.
					</p>
				)}
				{report.unpricedModels.length > 0 ? (
					<>
						<p>Tokens with no known price</p>
						<ul data-testid="usage-unpriced">
							{report.unpricedModels.map((m) => (
								<li key={`${m.provider}/${m.model}`}>
									<bdi>{m.model}</bdi>
									{m.provider ? ` (${providerLabel(m.provider)})` : ''} · {formatTokens(m.tokens)}{' '}
									tokens
								</li>
							))}
						</ul>
					</>
				) : !report.totals.unpricedTokens && !noPrices ? (
					<p>Every model used in this period has a known price.</p>
				) : null}
			</div>
		</div>
	)
}

export function UsageResults(props: UsageResultsProps) {
	const { report } = props
	if (report.totals.tokens === 0)
		return (
			<p data-testid="usage-empty">
				<bdi>No usage recorded in {periodSentence(report.window.days)}.</bdi>
			</p>
		)
	const metric = report.totals.costUsd === null ? 'tokens' : props.metric
	return (
		<>
			<Totals report={report} metric={metric} />
			<Breakdown {...props} metric={metric} />
			<About report={report} />
		</>
	)
}

function ReportPlaceholder() {
	return (
		<div className="usage-loading" aria-hidden="true">
			<div className="usage-summary">
				<div className="usage-hero">
					<span className="usage-placeholder" />
					<div className="usage-amount">
						<span className="usage-placeholder" />
						<span className="usage-placeholder" />
					</div>
				</div>
				<div className="usage-parts">
					{[0, 1, 2, 3].map((slot) => (
						<span key={slot} className="usage-placeholder" />
					))}
				</div>
				<div className="usage-chart">
					<div className="usage-placeholder-line">
						<span className="usage-placeholder" />
						<span className="usage-placeholder" />
					</div>
					<div className="usage-graph">
						<span className="usage-plot" />
						<div className="usage-dates">
							<span className="usage-placeholder" />
							<span className="usage-placeholder" />
						</div>
					</div>
				</div>
			</div>
			<div className="usage-breakdown">
				<div className="usage-placeholder-line">
					<span className="usage-placeholder" />
					<span className="usage-placeholder" />
				</div>
				{[0, 1, 2, 3, 4].map((slot) => (
					<div key={slot} className="usage-placeholder-row">
						<span className="usage-placeholder" />
						<span className="usage-placeholder" />
						<span className="usage-placeholder" />
						<span className="usage-placeholder" />
					</div>
				))}
			</div>
		</div>
	)
}

/** Keep the last complete reading in place while a new period or grouping loads. */
export function UsageReportView({ request }: { request: UsageReportRequest }) {
	const [metric, setMetric] = useState<UsageMetric>('cost')
	const [query, setQuery] = useState<{ days: number; groupBy: UsageGroupBy }>({
		days: 30,
		groupBy: 'model',
	})
	const [report, setReport] = useState<UsageReport>()
	const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
	useEffect(() => {
		let current = true
		setStatus('loading')
		request(query.days, query.groupBy).then(
			(next) => {
				if (!current) return
				if (next) setReport(next)
				setStatus(next ? 'ready' : 'failed')
			},
			() => current && setStatus('failed'),
		)
		return () => {
			current = false
		}
	}, [request, query])

	// Keep the failed query for Retry, but label the last successful report with its own filters.
	const { days, groupBy } =
		status === 'failed' && report ? { days: report.window.days, groupBy: report.groupBy } : query
	const empty = report?.totals.tokens === 0
	const noPrices = report?.totals.costUsd === null && !empty
	return (
		<section className="usage-report" aria-label="Usage on this machine" data-testid="usage-report">
			<div className="usage-report-head">
				<h2 className="settings-section-title">On this machine</h2>
				<div className="usage-controls">
					<Segmented
						label="Measure"
						value={noPrices ? 'tokens' : metric}
						disabled={!report || empty}
						options={[
							{ id: 'cost', text: 'Cost', disabled: noPrices },
							{ id: 'tokens', text: 'Tokens' },
						]}
						onChange={setMetric}
					/>
					<Segmented
						label="Period"
						value={days}
						disabled={!report && status === 'loading'}
						options={USAGE_PERIODS.map((id) => ({ id, text: PERIOD_LABELS[id] ?? `${id}d` }))}
						onChange={(next) => {
							setQuery({ days: next, groupBy })
						}}
					/>
				</div>
			</div>
			{status === 'failed' && (
				<div className="usage-report-error">
					<p role="alert">Could not read usage.{report && ' Showing the previous report.'}</p>
					<Button variant="outline" size="sm" onClick={() => setQuery({ ...query })}>
						Try again
					</Button>
				</div>
			)}
			<output className="sr-only">
				{status === 'loading' && (report ? 'Updating usage…' : 'Reading usage…')}
			</output>
			{status === 'loading' && !report && <ReportPlaceholder />}
			{report && (
				<div className="usage-results" aria-busy={status === 'loading'}>
					<UsageResults
						report={report}
						metric={metric}
						groupBy={groupBy}
						onGroup={(next) => setQuery({ days, groupBy: next })}
					/>
				</div>
			)}
		</section>
	)
}
