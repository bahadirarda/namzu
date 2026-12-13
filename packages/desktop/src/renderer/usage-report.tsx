import { useCallback, useEffect, useId, useState } from 'react'
import {
	USAGE_GROUPS,
	USAGE_PERIODS,
	type UsageGroupBy,
	type UsageReport,
} from '../shared/usage-report-protocol.js'
import { Button } from './ui/button.js'
import {
	GROUP_LABELS,
	PERIOD_LABELS,
	type UsageMetric,
	chartModel,
	costCell,
	formatAxis,
	formatShare,
	formatTokens,
	formatUsd,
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
}: {
	label: string
	value: T
	options: readonly { id: T; text: string }[]
	onChange: (id: T) => void
}) {
	return (
		<fieldset className="usage-segmented" aria-label={label}>
			{options.map((option) => (
				<button
					key={String(option.id)}
					type="button"
					aria-pressed={option.id === value}
					data-option={String(option.id)}
					onClick={() => onChange(option.id)}
				>
					{option.text}
				</button>
			))}
		</fieldset>
	)
}

const W = 720
const H = 200
const LEFT = 44
const BOTTOM = 22
const TOP = 8

function Chart({ report, metric }: { report: UsageReport; metric: UsageMetric }) {
	const model = chartModel(report, metric)
	const plotW = W - LEFT
	const plotH = H - BOTTOM - TOP
	const cents = model.ticks.some((tick) => tick % 1 !== 0)
	const slot = plotW / model.bars.length
	const barW = Math.max(2, Math.min(28, slot * 0.7))
	const y = (value: number) => TOP + plotH - (value / model.max) * plotH
	// About six labels along the axis, whatever the number of bars.
	const every = Math.max(1, Math.ceil(model.bars.length / 6))
	return (
		<figure className="usage-chart">
			<svg
				viewBox={`0 0 ${W} ${H}`}
				role="img"
				aria-label={`${metric === 'cost' ? 'Estimated cost' : 'Tokens'} by ${model.bucket} over ${periodSentence(report.window.days)}`}
			>
				{model.ticks.map((tick) => (
					<g key={tick}>
						<line className="usage-grid" x1={LEFT} x2={W} y1={y(tick)} y2={y(tick)} />
						<text className="usage-axis" x={LEFT - 6} y={y(tick) + 4} textAnchor="end">
							{formatAxis(tick, metric, cents)}
						</text>
					</g>
				))}
				{model.bars.map((bar, index) => {
					const x = LEFT + index * slot + (slot - barW) / 2
					let floor = 0
					return (
						<g
							key={bar.date}
							className="usage-bar"
							data-date={bar.date}
							data-partial={bar.partial || undefined}
						>
							<title>
								{`${bar.title}: ${metric === 'cost' ? costCell(bar.figures) : `${formatTokens(bar.figures.tokens)} tokens`}${bar.partial ? ' (some tokens have no known price)' : ''}`}
							</title>
							<rect
								className="usage-hit"
								x={LEFT + index * slot}
								y={TOP}
								width={slot}
								height={plotH}
							/>
							{bar.segments.map((segment) => {
								const top = floor + segment.value
								const rect = (
									<rect
										key={segment.slot}
										className="usage-segment"
										data-slot={segment.slot}
										x={x}
										width={barW}
										y={y(top)}
										height={Math.max(1, y(floor) - y(top))}
										rx={Math.min(3, barW / 2)}
									/>
								)
								floor = top
								return rect
							})}
							{bar.partial && (
								<text
									className="usage-floor"
									x={x + barW / 2}
									y={y(bar.total) - 3}
									textAnchor="middle"
								>
									+
								</text>
							)}
							{index % every === 0 && (
								<text className="usage-axis" x={x + barW / 2} y={H - 6} textAnchor="middle">
									{bar.label}
								</text>
							)}
						</g>
					)
				})}
			</svg>
			{model.legend.length > 0 && (
				<figcaption className="usage-legend">
					{model.legend.map((entry) => (
						<span key={entry.slot}>
							<span className="usage-swatch" data-slot={entry.slot} />
							{entry.name}
						</span>
					))}
					{model.bars.some((bar) => bar.partial) && (
						<span className="usage-floor-note">+ some tokens have no known price</span>
					)}
				</figcaption>
			)}
		</figure>
	)
}

function Totals({ report, metric }: { report: UsageReport; metric: UsageMetric }) {
	const { totals } = report
	const partial = totals.costUsd !== null && totals.unpricedTokens > 0
	return (
		<div className="usage-summary">
			<div className="usage-hero">
				<span className="usage-hero-figure" data-testid="usage-hero">
					{metric === 'cost'
						? totals.costUsd === null
							? totals.tokens === 0
								? '$0.00'
								: 'Price not known'
							: `${partial ? 'At least ' : ''}${formatUsd(totals.costUsd)}`
						: formatTokens(totals.tokens)}
				</span>
				<span className="usage-hero-note">
					{metric === 'cost' ? 'Estimated cost' : 'Tokens'} over{' '}
					{periodSentence(report.window.days)} · {totals.conversations}{' '}
					{totals.conversations === 1 ? 'conversation' : 'conversations'}
				</span>
			</div>
			{metric === 'cost' && totals.unpricedTokens > 0 && (
				<p className="usage-partial" data-testid="usage-partial">
					{totals.costUsd === null
						? 'None of these tokens has a known price, so no cost is shown.'
						: `This total leaves out ${formatTokens(totals.unpricedTokens)} tokens that have no known price. The real figure is higher.`}
				</p>
			)}
			<dl className="usage-parts">
				{(
					[
						['Input', totals.inputTokens],
						['Cache read', totals.cacheReadTokens],
						['Cache write', totals.cacheWriteTokens],
						['Output', totals.outputTokens],
					] as const
				).map(([name, value]) => (
					<div key={name}>
						<dt>{name}</dt>
						<dd>{formatTokens(value)}</dd>
					</div>
				))}
			</dl>
		</div>
	)
}

function Breakdown({
	report,
	metric,
	groupBy,
	onGroup,
}: {
	report: UsageReport
	metric: UsageMetric
	groupBy: UsageGroupBy
	onGroup: (group: UsageGroupBy) => void
}) {
	const rows = groupBy === 'day' ? report.groups : sortedGroups(report.groups, metric)
	return (
		<div className="usage-breakdown">
			<Segmented
				label="Break down by"
				value={groupBy}
				options={USAGE_GROUPS.map((id) => ({ id, text: GROUP_LABELS[id] }))}
				onChange={onGroup}
			/>
			{rows.length === 0 ? (
				<p className="settings-note">Nothing was used in this period.</p>
			) : (
				<table className="usage-table" data-group={groupBy}>
					<thead>
						<tr>
							<th scope="col">{GROUP_LABELS[groupBy]}</th>
							<th scope="col">{metric === 'cost' ? 'Estimated cost' : 'Tokens'}</th>
							<th scope="col">Share</th>
							<th scope="col">{metric === 'cost' ? 'Tokens' : 'Estimated cost'}</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => (
							<tr key={row.key}>
								<th scope="row" title={row.label}>
									<span className="usage-name">{row.label}</span>
									{row.provider !== undefined && (
										<span className="usage-sub">{providerLabel(row.provider)}</span>
									)}
								</th>
								<td data-unknown={(metric === 'cost' && row.costUsd === null) || undefined}>
									{metricCell(row, metric)}
								</td>
								<td>{formatShare(shareOf(row, rows, metric))}</td>
								<td>{metric === 'cost' ? formatTokens(row.tokens) : costCell(row)}</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
		</div>
	)
}

function About({ report }: { report: UsageReport }) {
	const id = useId()
	const [open, setOpen] = useState(false)
	return (
		<div className="usage-about">
			<p className="usage-asof" data-testid="usage-asof">
				{report.pricesAsOf ? `Prices as of ${report.pricesAsOf}. ` : ''}An estimate from list
				prices, not a bill.
			</p>
			<button
				type="button"
				className="usage-disclosure"
				aria-expanded={open}
				aria-controls={id}
				onClick={() => setOpen((was) => !was)}
			>
				About these estimates
			</button>
			{open && (
				<div id={id} className="usage-about-body">
					<p>
						Namzu multiplies the tokens each reply used by the provider’s published list price for
						that model. A subscription, a free allowance or a discount you have is not known to it,
						so what you are charged can be lower or higher.
					</p>
					<p>
						Reasoning tokens are priced as output, the way providers list them. Cached input is
						priced at the cache rate.
					</p>
					<p>
						A model with no published price is counted in tokens and never turned into money. A
						total that leaves some out is marked and is a floor.
					</p>
					{report.unpricedModels.length > 0 ? (
						<>
							<p>These models have no known price:</p>
							<ul data-testid="usage-unpriced">
								{report.unpricedModels.map((m) => (
									<li key={`${m.provider}/${m.model}`}>
										{m.model}
										{m.provider ? ` (${providerLabel(m.provider)})` : ''} · {formatTokens(m.tokens)}{' '}
										tokens
									</li>
								))}
							</ul>
						</>
					) : (
						<p>Every model used in this period has a known price.</p>
					)}
				</div>
			)}
		</div>
	)
}

/** Settings, Usage: what the conversations on this machine cost, from the host's own record. */
export function UsageReportView({ request }: { request: UsageReportRequest }) {
	const [metric, setMetric] = useState<UsageMetric>('cost')
	const [days, setDays] = useState(30)
	const [groupBy, setGroupBy] = useState<UsageGroupBy>('model')
	const [report, setReport] = useState<UsageReport | null | undefined>(undefined)
	const [failed, setFailed] = useState(false)
	const [token, setToken] = useState(0)
	useEffect(() => {
		let current = true
		void token
		request(days, groupBy).then(
			(next) => {
				if (!current) return
				setFailed(next === null)
				if (next) setReport(next)
			},
			() => current && setFailed(true),
		)
		return () => {
			current = false
		}
	}, [request, days, groupBy, token])
	const retry = useCallback(() => setToken((n) => n + 1), [])
	return (
		<section className="usage-report" aria-label="Spend" data-testid="usage-report">
			<div className="usage-report-head">
				<h2 className="settings-section-title">Spend on this machine</h2>
				<div className="usage-controls">
					<Segmented
						label="Measure"
						value={metric}
						options={[
							{ id: 'cost', text: 'Cost' },
							{ id: 'tokens', text: 'Tokens' },
						]}
						onChange={setMetric}
					/>
					<Segmented
						label="Period"
						value={days}
						options={USAGE_PERIODS.map((id) => ({ id, text: PERIOD_LABELS[id] ?? `${id}d` }))}
						onChange={setDays}
					/>
				</div>
			</div>
			{failed && (
				<p className="usage-unavailable">
					<span>Could not read the usage record just now.</span>
					<Button type="button" variant="outline" size="sm" onClick={retry}>
						Try again
					</Button>
				</p>
			)}
			{report === undefined && !failed && <p className="settings-note">Reading your usage…</p>}
			{report &&
				(report.totals.tokens === 0 ? (
					<p className="settings-note" data-testid="usage-empty">
						Nothing has been used in {periodSentence(report.window.days)}.
					</p>
				) : (
					<>
						<Totals report={report} metric={metric} />
						<Chart report={report} metric={metric} />
						<Breakdown report={report} metric={metric} groupBy={groupBy} onGroup={setGroupBy} />
					</>
				))}
			{report && <About report={report} />}
		</section>
	)
}
