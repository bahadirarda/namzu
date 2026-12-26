import { useEffect, useId, useRef, useState } from 'react'
import type { LimitsUnavailableReason } from '../shared/limits-protocol.js'
import {
	ChevronDownIcon,
	ChevronUpIcon,
	ClockIcon,
	CloudIcon,
	ProviderIcons,
	RefreshIcon,
	ServerIcon,
	TriangleAlertIcon,
} from './icons.js'
import { Row } from './settings-row.js'
import { Button, InlineButton } from './ui/button.js'
import type { LimitRow } from './usage-limits-model.js'
import type { UsageLimitsControl } from './usage-limits-popover.js'
import { UsageReportView } from './usage-report.js'
import {
	type UsageSettingsSection,
	parseBudgetDraft,
	readingFor,
	usageSettingsModel,
} from './usage-settings-model.js'
import './usage-section.css'

function BudgetRow({
	provider,
	current,
	onBudget,
	inputRef,
	onSaved,
}: {
	provider: string
	current: number | undefined
	onBudget: UsageLimitsControl['onBudget']
	inputRef: React.RefObject<HTMLInputElement | null>
	onSaved: () => void
}) {
	const [draft, setDraft] = useState(current === undefined ? '' : String(current))
	// Said once the value is offered or left, not while it is still being typed.
	const [refused, setRefused] = useState(false)
	const errorId = useId()
	useEffect(() => setDraft(current === undefined ? '' : String(current)), [current])
	const parsed = parseBudgetDraft(draft)
	return (
		<div className="usage-budget-row">
			<Row
				id={`usage-budget-${provider}`}
				label="Spending budget"
				description="Compared with estimated spending in US dollars; save it empty to remove it."
			>
				<form
					className="usage-budget"
					data-unsaved={draft !== (current === undefined ? '' : String(current)) || undefined}
					onSubmit={(event) => {
						event.preventDefault()
						if (!parsed.ok) return setRefused(true)
						if (parsed.usd === current) return
						onBudget(provider, parsed.usd)
						onSaved()
					}}
				>
					<label className="settings-config-input" dir="ltr">
						<span className="sr-only">Spending budget in US dollars</span>
						<span aria-hidden="true">$</span>
						<input
							ref={inputRef}
							inputMode="decimal"
							value={draft}
							placeholder="No budget"
							aria-invalid={refused || undefined}
							aria-describedby={refused ? errorId : undefined}
							onChange={(event) => {
								setDraft(event.target.value)
								setRefused(false)
							}}
							onBlur={() => setRefused(!parsed.ok)}
						/>
					</label>
					<Button type="submit" size="sm" disabled={parsed.ok && parsed.usd === current}>
						Save
					</Button>
				</form>
			</Row>
			{refused && (
				<p className="settings-error" role="alert" id={errorId}>
					<bdi>Enter a dollar amount above zero and below $1 billion, or leave it blank.</bdi>
				</p>
			)}
		</div>
	)
}

export function unavailableLine(
	label: string,
	reason: LimitsUnavailableReason,
): { text: string; signIn: boolean } {
	switch (reason) {
		case 'expired':
			return { text: `Your ${label} sign-in has expired.`, signIn: true }
		case 'offline':
			return { text: `Could not reach ${label}. Check your connection and refresh.`, signIn: false }
		case 'unsupported':
			return { text: `${label} does not share usage for this sign-in.`, signIn: false }
		default:
			return { text: `Could not read ${label} usage. Refresh to try again.`, signIn: false }
	}
}

function ProviderMark({ provider }: { provider: string }) {
	const id =
		provider === 'codex' || provider === 'codex-cli'
			? 'openai'
			: provider === 'claude-code'
				? 'anthropic'
				: provider
	const local = id === 'ollama' || id === 'lmstudio' || id === 'm365copilot'
	const Icon = ProviderIcons.get(id) ?? (local ? ServerIcon : CloudIcon)
	return <Icon aria-hidden="true" className="usage-mark" />
}

function Reading({ row, section }: { row: LimitRow; section: UsageSettingsSection }) {
	const { label, note, clock, value, warning, fraction, partial } = readingFor(row, section)
	return (
		<div
			className="usage-reading"
			data-row={row.shape}
			data-tone={row.tone}
			data-variant="settings"
		>
			<div className="usage-limits-label">
				<bdi>{label}</bdi>
				{warning && (
					<span className="usage-warning">
						<TriangleAlertIcon aria-hidden="true" />
						{warning}
					</span>
				)}
			</div>
			{value && (
				<span className="usage-limits-percent">
					<bdi dir="ltr">
						{partial && value.startsWith('≥') ? (
							<>
								<span className="sr-only">At least </span>
								<span aria-hidden="true">≥</span>
								{value.slice(1)}
							</>
						) : (
							value
						)}
						{fraction !== undefined && <span className="usage-used"> used</span>}
					</bdi>
				</span>
			)}
			{(note || fraction !== undefined) && (
				<div className="usage-detail">
					{note && (
						<span className="limits-note">
							<bdi dir="ltr">
								{note}
								{clock && <span className="usage-clock"> · {clock}</span>}
							</bdi>
						</span>
					)}
					{fraction !== undefined && (
						<span className="limits-bar" aria-hidden="true">
							<span style={{ width: `${Math.min(1, fraction) * 100}%` }} />
						</span>
					)}
				</div>
			)}
		</div>
	)
}

function Account({
	section,
	control,
}: {
	section: UsageSettingsSection
	control: UsageLimitsControl
}) {
	const line = section.unavailable && unavailableLine(section.label, section.unavailable)
	const balance = section.rows.find((row) => row.shape === 'credit' && row.fraction === undefined)
	const budgetId = useId()
	const budgetToggle = useRef<HTMLButtonElement>(null)
	const [editing, setEditing] = useState(false)
	const saving = useRef(false)
	const budgetInput = useRef<HTMLInputElement>(null)
	useEffect(() => {
		if (editing) budgetInput.current?.focus()
	}, [editing])
	// biome-ignore lint/correctness/useExhaustiveDependencies: the stored budget changing is the trigger.
	useEffect(() => {
		if (!saving.current) return
		saving.current = false
		setEditing(false)
		budgetToggle.current?.focus()
	}, [section.budget?.usd])
	return (
		<section className="usage-provider" aria-label={section.label}>
			<div className="usage-identity">
				<h3>
					<ProviderMark provider={section.provider} />
					<span>
						<bdi>{section.label}</bdi>
						{section.plan && <span className="usage-plan"> · {section.plan}</span>}
					</span>
				</h3>
				{balance && <Reading row={balance} section={section} />}
				{section.asOf && (
					<span className="usage-age">
						<ClockIcon aria-hidden="true" />
						{section.asOf}
					</span>
				)}
				{section.budget && (
					<InlineButton
						ref={budgetToggle}
						tone="muted"
						className="usage-budget-toggle"
						aria-expanded={editing}
						aria-controls={budgetId}
						onClick={() => setEditing(!editing)}
					>
						{section.budget.usd === undefined ? 'Set a budget' : 'Edit budget'}
						{editing ? (
							<ChevronUpIcon aria-hidden="true" />
						) : (
							<ChevronDownIcon aria-hidden="true" />
						)}
					</InlineButton>
				)}
			</div>
			<div className="usage-rows">
				{section.rows
					.filter((row) => row !== balance)
					.map((row) => (
						<Reading key={row.key} row={row} section={section} />
					))}
				{line && (
					<div className="usage-unavailable" data-reason={section.unavailable}>
						<span>
							<bdi>{line.text}</bdi>
						</span>
						{line.signIn && control.onSignIn && (
							<Button variant="outline" size="sm" onClick={control.onSignIn}>
								Sign in
							</Button>
						)}
					</div>
				)}
				{section.budget && (
					<div id={budgetId} hidden={!editing}>
						<BudgetRow
							key={String(editing)}
							provider={section.budget.provider}
							current={section.budget.usd}
							onBudget={control.onBudget}
							inputRef={budgetInput}
							onSaved={() => {
								saving.current = true
							}}
						/>
					</div>
				)}
			</div>
		</section>
	)
}

function AccountPlaceholders() {
	return (
		<div className="usage-accounts-loading" aria-hidden="true">
			{[0, 1, 2].map((slot) => (
				<div key={slot} className="usage-provider">
					<div className="usage-identity">
						<span className="usage-mark usage-placeholder" />
						<span className="usage-placeholder" />
					</div>
					<div className="usage-rows">
						<div className="usage-reading">
							<span className="usage-limits-label usage-placeholder" />
							<span className="usage-limits-percent usage-placeholder" />
							<div className="usage-detail">
								<span className="limits-note usage-placeholder" />
								<span className="limits-bar" />
							</div>
						</div>
					</div>
				</div>
			))}
		</div>
	)
}

function Accounts({ control, opened }: { control: UsageLimitsControl; opened: boolean }) {
	const [status, setStatus] = useState<'idle' | 'refreshing' | 'complete' | 'failed'>('idle')
	const refreshing = status === 'refreshing'
	const failed = status === 'failed' || (status === 'complete' && !control.view)
	// Keep countdowns current without requesting another reading or redrawing the report.
	const [, tick] = useState(0)
	useEffect(() => {
		const timer = setInterval(() => tick((n) => n + 1), 60_000)
		return () => clearInterval(timer)
	}, [])
	const { sections } = usageSettingsModel({
		view: control.view,
		currentProvider: control.currentProvider,
		now: control.now(),
		budgets: control.budgets,
	})
	async function refresh() {
		if (refreshing) return
		setStatus('refreshing')
		try {
			await control.onRefresh?.()
			setStatus('complete')
		} catch {
			setStatus('failed')
		}
	}

	// The host answers with no reading for some projects; once it has answered, stop waiting.
	const loading = !control.view && !failed && (!opened || refreshing)
	return (
		<div className="usage-accounts">
			<div className="usage-toolbar">
				<h2 className="settings-section-title">Accounts</h2>
				<output className={refreshing ? 'usage-status' : 'sr-only'}>
					{refreshing ? 'Refreshing…' : loading ? 'Reading accounts…' : ''}
				</output>
				{control.onRefresh && (
					<Button
						className="usage-refresh"
						variant="ghost-muted"
						size="sm"
						aria-disabled={refreshing}
						onClick={refresh}
					>
						<RefreshIcon aria-hidden="true" />
						Refresh
					</Button>
				)}
			</div>
			{failed && (
				<p role="alert" className="settings-error">
					Could not refresh accounts. Try again.
				</p>
			)}
			{loading && <AccountPlaceholders />}
			{!loading && sections.length === 0 && (
				<div className="usage-empty">
					<p>
						<bdi>
							Nothing to show yet.{' '}
							{control.view?.providers.length === 0
								? 'Sign in or add an API key to see account usage.'
								: 'Your accounts haven’t reported any limits yet.'}
						</bdi>
					</p>
					{control.onSignIn && (
						<Button variant="outline" size="sm" onClick={control.onSignIn}>
							Manage models
						</Button>
					)}
				</div>
			)}
			<div className="usage-providers" aria-busy={refreshing || loading}>
				{sections.map((section) => (
					<Account key={section.provider} section={section} control={control} />
				))}
			</div>
		</div>
	)
}

export function UsageSection({ control }: { control: UsageLimitsControl | undefined }) {
	const onOpen = control?.onOpen
	const [opened, setOpened] = useState(false)
	// biome-ignore lint/correctness/useExhaustiveDependencies: opening the section is the trigger.
	useEffect(() => {
		const settle = () => setOpened(true)
		Promise.resolve(onOpen?.()).then(settle, settle)
	}, [])
	return (
		<div id="setting-usage-limits" className="usage-section">
			{control?.onReport && (
				<p className="usage-intro">
					<bdi>Account limits and estimated costs on this machine.</bdi>
				</p>
			)}
			{control ? (
				<Accounts control={control} opened={opened} />
			) : (
				<p className="settings-note">Account usage is unavailable.</p>
			)}
			{control?.onReport && <UsageReportView request={control.onReport} />}
		</div>
	)
}
