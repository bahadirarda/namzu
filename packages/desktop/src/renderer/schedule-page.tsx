import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import { Tabs } from '@base-ui/react/tabs'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { DesktopApi } from '../shared/protocol.js'
import type {
	ScheduleHistoryAnswer,
	ScheduleJobDetailAnswer,
	ScheduleJobSummaryAnswer,
} from '../shared/schedule-protocol.js'
import { ConfirmRemovalDialog } from './confirm-removal-dialog.js'
import { MenuPopup } from './customize-parts.js'
import {
	CalendarIcon,
	CircleCheckIcon,
	ClockIcon,
	FilterIcon,
	LightbulbIcon,
	ListChecksIcon,
	MailIcon,
	PencilIcon,
	PlayIcon,
	RadarIcon,
	SearchIcon,
	SortIcon,
	SunriseIcon,
	TrashIcon,
	TriangleAlertIcon,
	XIcon,
} from './icons.js'
import { notify } from './notify.js'
import { plainErrorText } from './plain-error.js'
import {
	type Chip,
	SCHEDULE_FILTERS,
	SCHEDULE_SORTS,
	SCHEDULE_TEMPLATES,
	SERVICE_SWITCH_LABEL,
	type ScheduleFilter,
	type ScheduleSort,
	type ScheduleTemplate,
	controlsFor,
	detailRows,
	extraChips,
	historyRow,
	listView,
	metaLines,
	runFacts,
	runStatus,
	scheduleParts,
	sentence,
	serviceLine,
	statusChip,
} from './schedule-model.js'
import {
	type ConfirmReview,
	confirmScheduleJob,
	reviewScheduleConfirm,
	runScheduleAction,
	setScheduleService,
	useSchedule,
} from './schedule-store.js'
import './schedule-page.css'

type Bridge = Pick<
	DesktopApi,
	| 'scheduleJobs'
	| 'scheduleJob'
	| 'scheduleHistory'
	| 'scheduleService'
	| 'scheduleAction'
	| 'scheduleServiceSet'
	| 'scheduleConfirmReview'
	| 'scheduleConfirm'
>

const TEMPLATE_ICONS = {
	sunrise: SunriseIcon,
	mail: MailIcon,
	calendar: CalendarIcon,
	checks: ListChecksIcon,
	lightbulb: LightbulbIcon,
	radar: RadarIcon,
} as const

export function SchedulePage({
	api,
	onCreateWithNamzu,
	onOpenSession,
	focusName,
	onFocusHandled,
}: {
	api: Bridge
	/** A task to open as soon as the list has it (the "created" card's link). */
	focusName?: string
	onFocusHandled?: () => void
	/** Starts a conversation with the request already in the box, unsent. */
	onCreateWithNamzu: (request?: string) => void
	/** Opens a run's conversation; false when it is not one this window can open. */
	onOpenSession: (sessionId: string, folder: string | undefined) => Promise<boolean>
}) {
	const schedule = useSchedule(api, true)
	const [openId, setOpenId] = useState<string>()
	const [tab, setTab] = useState<'yours' | 'templates'>('yours')
	const [query, setQuery] = useState('')
	const [searching, setSearching] = useState(false)
	const [filter, setFilter] = useState<ScheduleFilter>('all')
	const [sort, setSort] = useState<ScheduleSort>('next-run')
	const [showCompleted, setShowCompleted] = useState(false)
	const [confirming, setConfirming] = useState<ScheduleJobSummaryAnswer>()
	const [removing, setRemoving] = useState<ScheduleJobSummaryAnswer>()
	const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
	const returnTo = useRef<HTMLElement | null>(null)
	const now = new Date()

	const jobs = schedule.jobs?.jobs ?? []
	const open = jobs.find((job) => job.id === openId)
	useEffect(() => {
		if (!focusName || !schedule.loaded) return
		const target = jobs.find((job) => job.name === focusName)
		if (!target) return
		setOpenId(target.id)
		onFocusHandled?.()
	}, [focusName, jobs, schedule.loaded, onFocusHandled])
	// A job that was deleted (here or in a terminal) while its page was open: back to the list.
	useEffect(() => {
		if (openId && schedule.loaded && schedule.jobs && !open) setOpenId(undefined)
	}, [openId, open, schedule.loaded, schedule.jobs])

	const act = async (
		job: ScheduleJobSummaryAnswer,
		action: 'pause' | 'resume' | 'run',
		done: string,
	) => {
		setBusy((all) => new Set(all).add(job.id))
		const result = await runScheduleAction(api, action, job.id)
		setBusy((all) => {
			const next = new Set(all)
			next.delete(job.id)
			return next
		})
		notify(result.ok ? done : result.message, { tone: result.ok ? 'success' : 'warning' })
	}
	const rememberFocus = () => {
		returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
	}
	const useTemplate = (t: ScheduleTemplate) =>
		onCreateWithNamzu(
			`Set up a scheduled task from the “${t.title}” template. It should run ${t.when.charAt(0).toLowerCase()}${t.when.slice(1)} (${t.cron}) and do this: ${t.prompt} Ask me which folder it works in and anything else that is missing, then set it up so I can confirm it.`,
		)
	const edit = (job: ScheduleJobSummaryAnswer) =>
		onCreateWithNamzu(
			`I want to change the scheduled task “${job.name}”. Ask me what should change (its instructions, when it runs or anything else), then update it so I can confirm it again.`,
		)
	const review = (job: ScheduleJobSummaryAnswer) => {
		rememberFocus()
		setConfirming(job)
	}
	const openRun = async (sessionId: string, folder: string | undefined) => {
		const opened = await onOpenSession(sessionId, folder).catch(() => false)
		if (opened) return
		notify(
			'This run’s conversation is kept with the task’s folder, which is not a project in this window. Add that folder as a project to open it.',
			{ tone: 'warning' },
		)
	}

	const view = listView(jobs, { query, filter, sort, showCompleted })
	const service = serviceLine(schedule.service)
	const [serviceBusy, setServiceBusy] = useState(false)
	const flipService = async (enabled: boolean) => {
		setServiceBusy(true)
		const result = await setScheduleService(api, enabled)
		setServiceBusy(false)
		notify(result.message, { tone: result.ok ? 'success' : 'warning' })
	}

	return (
		<main className="schedule-page" aria-label="Scheduled tasks" data-schedule-page>
			<div className="schedule-content" data-schedule-content>
				{open ? (
					<DetailPage
						api={api}
						job={open}
						now={now}
						busy={busy.has(open.id)}
						onBack={() => setOpenId(undefined)}
						onToggle={(job) => {
							const c = controlsFor(job)
							if (c.toggle.action)
								void act(
									job,
									c.toggle.action,
									c.toggle.action === 'pause' ? `${job.name} paused.` : `${job.name} resumed.`,
								)
						}}
						onRun={(job) =>
							void act(
								job,
								'run',
								`${job.name} is queued; it starts as soon as the schedule service picks it up.`,
							)
						}
						onEdit={edit}
						onReview={review}
						onDelete={setRemoving}
						onOpenSession={openRun}
					/>
				) : (
					<>
						<h1 className="schedule-title">Scheduled tasks</h1>
						<div className="schedule-controls" data-audit-row>
							<Tabs.Root
								value={tab}
								onValueChange={(value) => setTab(value as 'yours' | 'templates')}
							>
								<Tabs.List className="customize-tabs" aria-label="Scheduled task views">
									<Tabs.Tab value="yours" className="customize-tab">
										Yours
									</Tabs.Tab>
									<Tabs.Tab value="templates" className="customize-tab">
										Templates
									</Tabs.Tab>
								</Tabs.List>
							</Tabs.Root>
							<div className="schedule-tools" data-audit-row>
								{searching ? (
									<div className="customize-search schedule-search">
										<SearchIcon aria-hidden="true" />
										<input
											type="search"
											aria-label="Search scheduled tasks"
											placeholder="Search"
											value={query}
											// biome-ignore lint/a11y/noAutofocus: the person just pressed the search button
											autoFocus
											onChange={(event) => setQuery(event.target.value)}
											onKeyDown={(event) => {
												if (event.key === 'Escape') {
													setQuery('')
													setSearching(false)
												}
											}}
										/>
										<button
											type="button"
											className="customize-search-clear"
											aria-label="Close search"
											onClick={() => {
												setQuery('')
												setSearching(false)
											}}
										>
											<XIcon />
										</button>
									</div>
								) : (
									<button
										type="button"
										className="schedule-icon-button"
										aria-label="Search"
										onClick={() => setSearching(true)}
									>
										<SearchIcon />
									</button>
								)}
								<Menu.Root>
									<Menu.Trigger
										className="schedule-icon-button"
										aria-label="Filter"
										data-active={filter !== 'all' || undefined}
									>
										<FilterIcon />
									</Menu.Trigger>
									<MenuPopup
										label="Filter"
										items={SCHEDULE_FILTERS.map((item) => ({
											label: item.label,
											checked: filter === item.id,
											onSelect: () => setFilter(item.id),
										}))}
									/>
								</Menu.Root>
								<Menu.Root>
									<Menu.Trigger className="schedule-icon-button" aria-label="Sort">
										<SortIcon />
									</Menu.Trigger>
									<MenuPopup
										label="Sort"
										items={SCHEDULE_SORTS.map((item) => ({
											label: item.label,
											checked: sort === item.id,
											onSelect: () => setSort(item.id),
										}))}
									/>
								</Menu.Root>
								<button
									type="button"
									className="customize-add schedule-new"
									onClick={() => onCreateWithNamzu()}
								>
									New task
								</button>
							</div>
						</div>
						{schedule.error && (
							<p className="schedule-problem" role="alert">
								<TriangleAlertIcon aria-hidden="true" />
								{schedule.error}
							</p>
						)}
						{schedule.jobs?.problems.map((problem) => (
							<p
								className="schedule-problem"
								key={`${problem.id ?? ''}${problem.message}${problem.name ?? ''}`}
							>
								<TriangleAlertIcon aria-hidden="true" />
								{problem.name ? `${problem.name}: ` : ''}
								{problem.message}
							</p>
						))}
						{service && (
							<p className="schedule-service" data-tone={service.tone}>
								<span className="schedule-dot" aria-hidden="true" />
								<span>{service.text}</span>
								<Switch
									on={service.on}
									disabled={serviceBusy}
									label={SERVICE_SWITCH_LABEL}
									title={serviceBusy ? 'Working on it…' : SERVICE_SWITCH_LABEL}
									onChange={() => void flipService(!service.on)}
								/>
							</p>
						)}
						{tab === 'templates' ? (
							<div className="schedule-narrow">
								<TemplateList onUse={useTemplate} />
							</div>
						) : !schedule.loaded ? (
							<p className="schedule-quiet">Reading your scheduled tasks…</p>
						) : jobs.length === 0 ? (
							<Empty onCreate={() => onCreateWithNamzu()} onUse={useTemplate} />
						) : view.rows.length === 0 && view.hidden === 0 ? (
							<p className="schedule-quiet">No task matches.</p>
						) : (
							<>
								<ul className="schedule-cards">
									{view.rows.map((job) => (
										<Card
											key={job.id}
											job={job}
											now={now}
											busy={busy.has(job.id)}
											onOpen={() => setOpenId(job.id)}
											onToggle={() => {
												const c = controlsFor(job)
												if (c.toggle.action)
													void act(
														job,
														c.toggle.action,
														c.toggle.action === 'pause'
															? `${job.name} paused.`
															: `${job.name} resumed.`,
													)
											}}
											onRun={() =>
												void act(
													job,
													'run',
													`${job.name} is queued; it starts as soon as the schedule service picks it up.`,
												)
											}
											onEdit={() => edit(job)}
											onDelete={() => {
												returnTo.current =
													document.activeElement instanceof HTMLElement
														? document.activeElement
														: null
												setRemoving(job)
											}}
										/>
									))}
								</ul>
								{(view.hidden > 0 || showCompleted) && (
									<p className="schedule-foot-note">
										{showCompleted
											? 'Showing completed tasks'
											: `${view.hidden} completed ${view.hidden === 1 ? 'task' : 'tasks'} hidden`}
										<span aria-hidden="true"> · </span>
										<button type="button" onClick={() => setShowCompleted(!showCompleted)}>
											{showCompleted ? 'Hide completed' : 'Show completed'}
										</button>
									</p>
								)}
							</>
						)}
					</>
				)}
			</div>
			{confirming && (
				<ConfirmDialog
					api={api}
					job={confirming}
					returnFocus={() => returnTo.current}
					onClose={() => setConfirming(undefined)}
				/>
			)}
			{removing && (
				<ConfirmRemovalDialog
					title={`Delete “${removing.name}”?`}
					description="The task stops running and is removed. Its run history stays in Sessions."
					actionLabel="Delete"
					pendingLabel="Deleting…"
					returnFocus={() => returnTo.current}
					onClose={() => setRemoving(undefined)}
					onConfirm={async () => {
						const result = await runScheduleAction(api, 'delete', removing.id)
						if (!result.ok) throw new Error(result.message)
						if (openId === removing.id) setOpenId(undefined)
						notify(`${removing.name} deleted.`, { tone: 'success' })
					}}
				/>
			)}
		</main>
	)
}

function ChipView({ chip }: { chip: Chip }) {
	return (
		<span className="schedule-chip" data-tone={chip.tone} title={chip.title}>
			{chip.label}
		</span>
	)
}

function Meta({
	icon,
	children,
	tone,
}: { icon: 'clock' | 'check' | 'alert'; children: ReactNode; tone?: string }) {
	const Icon = icon === 'clock' ? ClockIcon : icon === 'check' ? CircleCheckIcon : TriangleAlertIcon
	return (
		<span className="schedule-meta-item" data-tone={tone}>
			<Icon aria-hidden="true" />
			{children}
		</span>
	)
}

function tileTone(job: ScheduleJobSummaryAnswer): string {
	if (job.activeRun?.status === 'awaiting-approval') return 'warn'
	if (
		job.state === 'held' ||
		(job.state === 'paused' &&
			(job.pausedBy === 'auto-failure-streak' || job.pausedBy === 'auto-event-rate'))
	)
		return 'bad'
	if (job.state === 'active') return 'good'
	return 'plain'
}

function Switch({
	on,
	disabled,
	label,
	title,
	onChange,
}: { on: boolean; disabled: boolean; label: string; title?: string; onChange: () => void }) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={on}
			aria-label={label}
			title={title}
			disabled={disabled}
			className="schedule-switch"
			data-on={on || undefined}
			onClick={onChange}
		/>
	)
}

function Controls({
	job,
	busy,
	onToggle,
	onRun,
	onEdit,
	onDelete,
}: {
	job: ScheduleJobSummaryAnswer
	busy: boolean
	onToggle: () => void
	onRun: () => void
	onEdit: () => void
	onDelete: () => void
}) {
	const c = controlsFor(job)
	return (
		<div className="schedule-controls-cell" data-audit-row>
			{c.runNow.shown && (
				<button
					type="button"
					className="schedule-run"
					disabled={c.runNow.disabled || busy}
					title={c.runNow.why ?? 'Run now'}
					aria-label={`Run ${job.name} now`}
					onClick={onRun}
				>
					<PlayIcon aria-hidden="true" />
					<span className="schedule-run-label">Run now</span>
				</button>
			)}
			<Switch
				on={c.toggle.on}
				disabled={c.toggle.disabled || busy}
				label={c.toggle.on ? `Pause ${job.name}` : `Turn on ${job.name}`}
				title={c.toggle.why}
				onChange={onToggle}
			/>
			<button
				type="button"
				className="schedule-icon-button"
				aria-label={`Edit ${job.name}`}
				onClick={onEdit}
			>
				<PencilIcon />
			</button>
			<button
				type="button"
				className="schedule-icon-button"
				aria-label={`Delete ${job.name}`}
				disabled={busy}
				onClick={onDelete}
			>
				<TrashIcon />
			</button>
		</div>
	)
}

function Card({
	job,
	now,
	busy,
	onOpen,
	onToggle,
	onRun,
	onEdit,
	onDelete,
}: {
	job: ScheduleJobSummaryAnswer
	now: Date
	busy: boolean
	onOpen: () => void
	onToggle: () => void
	onRun: () => void
	onEdit: () => void
	onDelete: () => void
}) {
	const status = statusChip(job)
	return (
		<li className="schedule-card" data-state={job.state}>
			<button
				type="button"
				className="schedule-card-main"
				aria-label={`Open ${job.name}`}
				onClick={onOpen}
			>
				<span className="schedule-tile" data-tone={tileTone(job)} aria-hidden="true">
					{job.activeRun?.status === 'awaiting-approval' || job.state === 'held' ? (
						<TriangleAlertIcon />
					) : (
						<ClockIcon />
					)}
				</span>
				<span className="schedule-card-copy">
					<span className="schedule-card-title" data-audit-row>
						<span className="schedule-card-name">{job.name}</span>
						<ChipView chip={status} />
						{extraChips(job).map((chip) => (
							<ChipView key={chip.label} chip={chip} />
						))}
					</span>
					<span className="schedule-card-line">
						<span className="schedule-card-when">{scheduleParts(job).when}</span>
						{scheduleParts(job).where && (
							<>
								<span aria-hidden="true"> · </span>
								<span className="schedule-card-where">{scheduleParts(job).where}</span>
							</>
						)}
					</span>
					<span className="schedule-card-meta">
						{metaLines(job, now).map((line) => (
							<Meta key={line.text} icon={line.icon} {...(line.tone ? { tone: line.tone } : {})}>
								{line.text}
							</Meta>
						))}
					</span>
				</span>
			</button>
			<Controls
				job={job}
				busy={busy}
				onToggle={onToggle}
				onRun={onRun}
				onEdit={onEdit}
				onDelete={onDelete}
			/>
		</li>
	)
}

function TemplateList({ onUse }: { onUse: (t: ScheduleTemplate) => void }) {
	return (
		<ul className="schedule-templates" aria-label="Templates">
			{SCHEDULE_TEMPLATES.map((t) => {
				const Icon = TEMPLATE_ICONS[t.icon]
				return (
					<li key={t.id}>
						<button type="button" className="schedule-template" onClick={() => onUse(t)}>
							<span className="schedule-tile" aria-hidden="true">
								<Icon />
							</span>
							<span className="schedule-template-copy">
								<span className="schedule-template-title">{t.title}</span>
								<span className="schedule-template-text">{t.description}</span>
								<span className="schedule-template-when">
									<ClockIcon aria-hidden="true" />
									{t.when}
								</span>
							</span>
						</button>
					</li>
				)
			})}
		</ul>
	)
}

function Empty({
	onCreate,
	onUse,
}: { onCreate: () => void; onUse: (t: ScheduleTemplate) => void }) {
	return (
		<div className="schedule-narrow">
			<div className="schedule-empty">
				<ClockIcon className="schedule-stopwatch" aria-hidden="true" />
				<p>No scheduled tasks yet.</p>
				<button type="button" className="schedule-secondary" onClick={onCreate}>
					Create with Namzu
				</button>
			</div>
			<div className="schedule-divider" aria-hidden="true" />
			<TemplateList onUse={onUse} />
		</div>
	)
}

/**
 * Confirming a task is the person's act: the engine words exactly what will run (the preview, a script
 * as it runs, the prompt, what changed since it was last confirmed), and Confirm sends back a token
 * over that text, so a task that changed in between is refused instead of confirmed.
 */
function ConfirmDialog({
	api,
	job,
	onClose,
	returnFocus,
}: {
	api: Bridge
	job: ScheduleJobSummaryAnswer
	onClose: () => void
	returnFocus: () => HTMLElement | null
}) {
	const [shown, setShown] = useState<ConfirmReview>()
	const [working, setWorking] = useState(false)
	const [refusal, setRefusal] = useState<string>()
	const cancel = useRef<HTMLButtonElement>(null)
	useEffect(() => {
		let current = true
		void reviewScheduleConfirm(api, job.id).then((answer) => current && setShown(answer))
		return () => {
			current = false
		}
	}, [api, job.id])
	const confirm = async () => {
		if (!shown?.ok || working) return
		setWorking(true)
		setRefusal(undefined)
		const result = await confirmScheduleJob(api, job.id, shown.token)
		setWorking(false)
		if (result.ok) {
			notify(`${job.name} is confirmed.`, { tone: 'success' })
			onClose()
		} else setRefusal(result.message)
	}
	return (
		<Dialog.Root open onOpenChange={(open) => !open && !working && onClose()}>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className="dialog-popup schedule-howto schedule-review"
						initialFocus={cancel}
						finalFocus={returnFocus}
					>
						<Dialog.Title className="dialog-title">Confirm “{job.name}”?</Dialog.Title>
						<Dialog.Description className="dialog-body">
							This is exactly what the task will do each time it runs. Read it, then confirm.
						</Dialog.Description>
						{!shown ? (
							<p className="schedule-quiet">Reading the task…</p>
						) : shown.ok ? (
							<pre className="schedule-review-text" data-schedule-review>
								{shown.review}
							</pre>
						) : (
							<p className="schedule-problem" role="alert">
								<TriangleAlertIcon aria-hidden="true" />
								{shown.message}
							</p>
						)}
						{refusal && (
							<p className="schedule-problem" role="alert">
								<TriangleAlertIcon aria-hidden="true" />
								{refusal}
							</p>
						)}
						<div className="dialog-actions">
							<button
								ref={cancel}
								type="button"
								className="schedule-secondary"
								disabled={working}
								onClick={onClose}
							>
								Cancel
							</button>
							<button
								type="button"
								className="schedule-primary"
								disabled={!shown?.ok || working}
								onClick={() => void confirm()}
							>
								{working ? 'Confirming…' : 'Confirm'}
							</button>
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

// -- detail

function DetailPage({
	api,
	job,
	now,
	busy,
	onBack,
	onToggle,
	onRun,
	onEdit,
	onReview,
	onDelete,
	onOpenSession,
}: {
	api: Bridge
	job: ScheduleJobSummaryAnswer
	now: Date
	busy: boolean
	onBack: () => void
	onToggle: (job: ScheduleJobSummaryAnswer) => void
	onRun: (job: ScheduleJobSummaryAnswer) => void
	onEdit: (job: ScheduleJobSummaryAnswer) => void
	onReview: (job: ScheduleJobSummaryAnswer) => void
	onDelete: (job: ScheduleJobSummaryAnswer) => void
	onOpenSession: (sessionId: string, folder: string | undefined) => void
}) {
	const [detail, setDetail] = useState<ScheduleJobDetailAnswer>()
	const [history, setHistory] = useState<ScheduleHistoryAnswer>()
	const [failure, setFailure] = useState<string>()
	const [more, setMore] = useState(false)
	// Read again whenever the list reads (a run ended, a pause happened): the list's own fingerprint of the job.
	const fingerprint = JSON.stringify([
		job.state,
		job.lastRun?.runId,
		job.activeRun?.status,
		job.nextFireAt,
	])
	useEffect(() => {
		void fingerprint
		let current = true
		Promise.all([
			api.scheduleJob?.(job.id) ?? Promise.resolve(null),
			api.scheduleHistory?.(job.id, more ? 200 : 25) ?? Promise.resolve(null),
		]).then(
			([one, runs]) => {
				if (!current) return
				setDetail(one?.job)
				setHistory(runs ?? undefined)
				setFailure(undefined)
			},
			(error) => current && setFailure(plainErrorText(error, 'read this task')),
		)
		return () => {
			current = false
		}
	}, [api, job.id, fingerprint, more])
	const back = useRef(onBack)
	back.current = onBack
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
			if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return
			event.preventDefault()
			back.current()
		}
		document.addEventListener('keydown', key)
		return () => document.removeEventListener('keydown', key)
	}, [])

	const status = statusChip(job)
	const runs = useMemo(
		() => (history?.entries ?? []).flatMap((entry) => (entry.kind === 'run' ? [entry] : [])),
		[history],
	)
	const last = runs[0]
	const rows = (history?.entries ?? []).map((entry) => historyRow(entry, now))
	const heldBanner = job.state === 'held'
	return (
		<section className="schedule-detail" aria-label={`${job.name} details`}>
			<button type="button" className="schedule-back" onClick={onBack}>
				<span aria-hidden="true">←</span>
				Scheduled tasks
			</button>
			<header className="schedule-detail-header">
				<div className="schedule-detail-copy">
					<h2>{job.name}</h2>
					<p className="schedule-detail-meta">
						<ChipView chip={status} />
						{extraChips(job).map((chip) => (
							<ChipView key={chip.label} chip={chip} />
						))}
						<span>
							{sentence(job.schedule)}
							{job.nextFireAt && job.state === 'active'
								? ` · ${metaLines(job, now).find((line) => line.text.startsWith('Next run'))?.text ?? ''}`
								: ''}
						</span>
					</p>
				</div>
				<Controls
					job={job}
					busy={busy}
					onToggle={() => onToggle(job)}
					onRun={() => onRun(job)}
					onEdit={() => onEdit(job)}
					onDelete={() => onDelete(job)}
				/>
			</header>
			{(() => {
				const run = controlsFor(job).runNow
				return run.disabled && run.why ? (
					<p className="schedule-run-why" data-schedule-run-why>
						Run now is off: {run.why}
					</p>
				) : null
			})()}
			{(heldBanner || job.state === 'pending-confirmation') && (
				<output className="schedule-banner">
					<TriangleAlertIcon aria-hidden="true" />
					<span className="schedule-banner-text">
						{heldBanner
							? 'A file in the folder that runs code changed. Confirm the task again before it runs.'
							: 'Nobody has confirmed this task yet. Confirm it before it runs.'}
					</span>
					<button type="button" className="schedule-secondary" onClick={() => onReview(job)}>
						Review and confirm
					</button>
				</output>
			)}
			{failure && (
				<p className="schedule-problem" role="alert">
					<TriangleAlertIcon aria-hidden="true" />
					{failure}
				</p>
			)}
			<div className="schedule-columns">
				<div className="schedule-sections">
					<section aria-labelledby="schedule-runs">
						<h3 id="schedule-runs">Runs</h3>
						<div className="schedule-box">
							{last ? (
								<>
									<div className="schedule-run-head" data-audit-row>
										<ChipView chip={runStatus(last.status)} />
										<span className="schedule-run-facts">{runFacts(last, now)}</span>
										{last.sessionId && (
											<button
												type="button"
												className="schedule-secondary"
												onClick={() => last.sessionId && onOpenSession(last.sessionId, job.folder)}
											>
												Open session
											</button>
										)}
									</div>
									{(last.summary ?? last.reason) && (
										<p className="schedule-run-summary">{last.summary ?? last.reason}</p>
									)}
								</>
							) : (
								<p className="schedule-quiet">{history ? 'No run yet.' : 'Reading…'}</p>
							)}
						</div>
					</section>
					<section aria-labelledby="schedule-history">
						<h3 id="schedule-history">History</h3>
						<div className="schedule-box schedule-history">
							{rows.length === 0 ? (
								<p className="schedule-quiet">{history ? 'Nothing recorded yet.' : 'Reading…'}</p>
							) : (
								<ul>
									{rows.map((row) => (
										<li key={row.key} data-audit-row>
											<ChipView chip={row.chip} />
											<span className="schedule-history-text">{row.text}</span>
											<span className="schedule-history-at">{row.at}</span>
										</li>
									))}
								</ul>
							)}
						</div>
						{history && history.more > 0 && !more && (
							<button type="button" className="schedule-link" onClick={() => setMore(true)}>
								Show more
							</button>
						)}
					</section>
					<section aria-labelledby="schedule-instructions">
						<h3 id="schedule-instructions">Instructions</h3>
						<div className="schedule-box">
							{detail ? (
								<>
									<p className="schedule-instructions">
										{detail.prompt ||
											(detail.script ? 'This task runs a script and asks no model.' : '')}
									</p>
									{detail.promptTruncated && <p className="schedule-quiet">Shown in part.</p>}
									<button type="button" className="schedule-secondary" onClick={() => onEdit(job)}>
										Edit instructions
									</button>
								</>
							) : (
								<p className="schedule-quiet">Reading…</p>
							)}
						</div>
					</section>
				</div>
				<aside className="schedule-details" aria-labelledby="schedule-details-title">
					<h3 id="schedule-details-title">Details</h3>
					<div className="schedule-box">
						{detail ? (
							detailRows(detail, now).map((row) => (
								<div className="schedule-fact" key={row.label}>
									<div className="schedule-fact-label">{row.label}</div>
									{row.lines.map((line) => (
										<div
											key={line.text}
											className="schedule-fact-line"
											data-mono={line.mono || undefined}
											data-muted={line.muted || undefined}
										>
											{line.text}
										</div>
									))}
								</div>
							))
						) : (
							<p className="schedule-quiet">Reading…</p>
						)}
					</div>
				</aside>
			</div>
		</section>
	)
}
