import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import { Tabs } from '@base-ui/react/tabs'
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { DesktopApi, ScheduledRunOpening } from '../shared/protocol.js'
import {
	type ScheduleEditSource,
	type ScheduleHistoryAnswer,
	type ScheduleJobDetailAnswer,
	type ScheduleJobSummaryAnswer,
	waitsForAnswer,
} from '../shared/schedule-protocol.js'
import { ConfirmRemovalDialog } from './confirm-removal-dialog.js'
import { GroupedMenuPopup, MenuPopup, MoreMenu } from './customize-parts.js'
import {
	CalendarIcon,
	ChevronDownIcon,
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
	SunriseIcon,
	TimerIcon,
	TrashIcon,
	TriangleAlertIcon,
	XIcon,
} from './icons.js'
import { notify } from './notify.js'
import { plainErrorText } from './plain-error.js'
import { useGivenFolders } from './project-access-store.js'
import { EditDialog } from './schedule-edit.js'
import {
	type Chip,
	FREQUENCIES,
	type Frequency,
	HELD_REASON,
	SCHEDULE_FILTERS,
	SCHEDULE_SORTS,
	SCHEDULE_TEMPLATES,
	type ScheduleFilter,
	type ScheduleSort,
	type ScheduleTemplate,
	WEEKDAYS,
	blockedNotice,
	controlsFor,
	createProblem,
	cronFor,
	detailRows,
	extraChips,
	historyRow,
	listView,
	metaLines,
	needsAttention,
	nextRunAt,
	runButtonLabel,
	runFacts,
	scheduleGroups,
	scheduleParts,
	sentence,
	slugName,
	stamp,
	statusChip,
} from './schedule-model.js'
import {
	ALL_PROJECTS_LABEL,
	NO_PROJECT_LABEL,
	type ProjectScope,
	RUN_RESTORED,
	jobProjectId,
	jobsInScope,
	runOpeningNotice,
	scopeLabel,
	validScope,
} from './schedule-project.js'
import {
	type ConfirmReview,
	confirmScheduleJob,
	createScheduleJob,
	dropScheduleEdit,
	reviewScheduleConfirm,
	runScheduleAction,
	useSchedule,
} from './schedule-store.js'
import './schedule-page.css'
import { ScheduledRunAsk } from './scheduled-run-ask.js'
import { FieldSelect } from './ui/field-select.js'
import { Switch as SharedSwitch } from './ui/switch.js'

type Bridge = Pick<
	DesktopApi,
	| 'scheduleJobs'
	| 'scheduleJob'
	| 'scheduleHistory'
	| 'scheduleService'
	| 'scheduleAction'
	| 'scheduleServiceSet'
	| 'scheduleCreate'
	| 'scheduleConfirmReview'
	| 'scheduleAsk'
	| 'scheduleAnswer'
	| 'scheduleForget'
	| 'scheduleConfirm'
	| 'scheduleEditReview'
	| 'scheduleEditSave'
	| 'scheduleEditDrop'
	| 'pickFolder'
> &
	Partial<Pick<DesktopApi, 'providers'>>

const TEMPLATE_ICONS = {
	sunrise: SunriseIcon,
	mail: MailIcon,
	calendar: CalendarIcon,
	checks: ListChecksIcon,
	lightbulb: LightbulbIcon,
	radar: RadarIcon,
} as const

/** A folder the form can offer: a project of this window. */
export interface ScheduleFolder {
	path: string
	name: string
	/** The project of this folder, used to ask which model services it can use. */
	projectId?: string
}

/** Today as `YYYY-MM-DD` on this computer's clock, the day a one-time task starts on. */
function todayLocal(): string {
	const now = new Date()
	const two = (n: number) => String(n).padStart(2, '0')
	return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}

const SAME_MODEL = ''

export function SchedulePage({
	api,
	folders = [],
	defaultFolder,
	projectId: requestedProject,
	onProjectHandled,
	onCreateWithNamzu,
	onOpenSession,
	focusName,
	onFocusHandled,
}: {
	api: Bridge
	/** The projects of this window; the manual form offers them as the task's folder. */
	folders?: readonly ScheduleFolder[]
	/** The folder the form starts on (the open project), when there is one. */
	defaultFolder?: string
	/** A project whose tasks the page starts on, when something asked for them (a project's Schedules). */
	projectId?: string
	/** Called once the page has taken `projectId`, so a later visit starts on every project. */
	onProjectHandled?: () => void
	/** A task to open as soon as the list has it (the "created" card's link). */
	focusName?: string
	onFocusHandled?: () => void
	/** Starts a conversation with the request already in the box, unsent. */
	onCreateWithNamzu: (request?: string) => void
	/** Opens a run's conversation; false when it is not one this window can open. */
	/** Answers nothing where the person went elsewhere before the run could open. */
	onOpenSession: (
		sessionId: string,
		folder: string | undefined,
	) => Promise<ScheduledRunOpening | undefined>
}) {
	const schedule = useSchedule(api, true)
	const [openId, setOpenId] = useState<string>()
	const [tab, setTab] = useState<'yours' | 'templates'>('yours')
	const [query, setQuery] = useState('')
	const [searching, setSearching] = useState(false)
	const [filter, setFilter] = useState<ScheduleFilter>('all')
	const [sort, setSort] = useState<ScheduleSort>('next-run')
	const given = useGivenFolders(folders.flatMap((item) => item.projectId ?? []))
	const projectRefs = useMemo(
		() =>
			folders.flatMap((item) =>
				item.projectId
					? [
							{
								id: item.projectId,
								path: item.path,
								name: item.name,
								folders: given.get(item.projectId) ?? [],
							},
						]
					: [],
			),
		[folders, given],
	)
	const [scope, setScope] = useState<ProjectScope>(() =>
		requestedProject ? { projectId: requestedProject } : 'all',
	)
	useEffect(() => {
		if (!requestedProject) return
		setScope({ projectId: requestedProject })
		onProjectHandled?.()
	}, [requestedProject, onProjectHandled])
	const activeScope = validScope(scope, projectRefs)
	const scopedProject =
		typeof activeScope === 'object'
			? projectRefs.find((item) => item.id === activeScope.projectId)
			: undefined
	const [showCompleted, setShowCompleted] = useState(false)
	const [confirming, setConfirming] = useState<ScheduleJobSummaryAnswer>()
	const [creating, setCreating] = useState(false)
	// A task just made by the form: its confirmation opens as soon as the list has it.
	const [justCreated, setJustCreated] = useState<string>()
	// That task, until its confirmation is answered: cancelling there takes it away again.
	const [discardable, setDiscardable] = useState<string>()
	const [removing, setRemoving] = useState<ScheduleJobSummaryAnswer>()
	// The task being changed; with a `source` it is a suggested or waiting change being looked at.
	const [editing, setEditing] = useState<{
		job: ScheduleJobSummaryAnswer
		source?: WaitingChange
	}>()
	// Counts closed edits, so an open task page reads itself again.
	const [edited, setEdited] = useState(0)
	const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
	const returnTo = useRef<HTMLElement | null>(null)
	// A card that changes group is drawn anew: the focus follows it to its switch.
	const page = useRef<HTMLElement>(null)
	const follow = useRef<{ id: string; was: string } | undefined>(undefined)
	const now = new Date()

	const jobs = schedule.jobs?.jobs ?? []
	useEffect(() => {
		const next = follow.current
		if (!next || busy.has(next.id)) return
		const job = schedule.jobs?.jobs.find((item) => item.id === next.id)
		if (!job || job.state === next.was) return
		follow.current = undefined
		if (document.activeElement && document.activeElement !== document.body) return
		// A card the filter no longer lists leaves the focus to "New task".
		const card = page.current?.querySelector(`[data-job="${CSS.escape(next.id)}"]`)
		const target = card
			? card.querySelector<HTMLElement>('[role="switch"]')
			: page.current?.querySelector<HTMLElement>('.schedule-new')
		target?.focus()
	}, [busy, schedule.jobs])
	const open = jobs.find((job) => job.id === openId)
	useEffect(() => {
		if (!focusName || !schedule.loaded) return
		const target = jobs.find((job) => job.name === focusName)
		if (!target) return
		setOpenId(target.id)
		onFocusHandled?.()
	}, [focusName, jobs, schedule.loaded, onFocusHandled])
	useEffect(() => {
		if (!justCreated) return
		const made = jobs.find((job) => job.id === justCreated)
		if (!made) return
		setJustCreated(undefined)
		setConfirming(made)
	}, [justCreated, jobs])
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
		if (!result.ok) follow.current = undefined
		setBusy((all) => {
			const next = new Set(all)
			next.delete(job.id)
			return next
		})
		notify(result.ok ? done : result.message, {
			tone: result.ok ? 'success' : 'warning',
		})
	}
	const rememberFocus = () => {
		returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
	}
	// A row's button goes with its task, or moves away from under a filter: "New task" stands in.
	const backTo = () =>
		returnTo.current?.isConnected
			? returnTo.current
			: (page.current?.querySelector<HTMLElement>('.schedule-new') ?? null)
	const useTemplate = (t: ScheduleTemplate) =>
		onCreateWithNamzu(
			`Set up a scheduled task from the “${t.title}” template. It should run ${t.when.charAt(0).toLowerCase()}${t.when.slice(1)} (${t.cron}) and do this: ${t.prompt} Ask me which folder it works in and anything else that is missing, then set it up so I can confirm it.`,
		)
	const review = (job: ScheduleJobSummaryAnswer) => {
		rememberFocus()
		setConfirming(job)
	}
	const askToEdit = (job: ScheduleJobSummaryAnswer) =>
		onCreateWithNamzu(
			`I want to change the scheduled task “${job.name}”. Ask me what should change (its instructions, when it runs or anything else), then update it so I can confirm it again.`,
		)
	const edit = (job: ScheduleJobSummaryAnswer, source?: WaitingChange) => {
		if (!api.scheduleEditReview) return askToEdit(job)
		if (job.state === 'held') {
			notify('Confirm the task as it is first, then edit it.')
			return review(job)
		}
		rememberFocus()
		setEditing({ job, ...(source ? { source } : {}) })
	}
	const openRun = async (sessionId: string, folder: string | undefined) => {
		const opening = await onOpenSession(sessionId, folder).catch(() => null)
		if (opening === undefined) return
		const said = runOpeningNotice(opening ?? undefined)
		if (said) notify(said, { tone: 'warning' })
		else if (opening?.kind === 'opened' && opening.restored) notify(RUN_RESTORED)
	}

	const scopedJobs = jobsInScope(jobs, projectRefs, activeScope)
	const view = listView(scopedJobs, { query, filter, sort, showCompleted })
	const card = (job: ScheduleJobSummaryAnswer) => {
		const projectId = jobProjectId(job, projectRefs)
		// Under one project's filter the task is named by that one, also when its folder is in two.
		const project = scopedProject?.name ?? projectRefs.find((item) => item.id === projectId)?.name
		return (
			<Card
				key={job.id}
				job={job}
				{...(project ? { project } : {})}
				now={now}
				busy={busy.has(job.id)}
				onOpen={() => setOpenId(job.id)}
				onToggle={() => {
					const c = controlsFor(job)
					follow.current = { id: job.id, was: job.state }
					if (c.toggle.action)
						void act(
							job,
							c.toggle.action,
							c.toggle.action === 'pause' ? `${job.name} paused.` : `${job.name} resumed.`,
						)
				}}
				onRun={() => void act(job, 'run', `${job.name} starts shortly.`)}
				onEdit={() => edit(job)}
				onDelete={() => {
					rememberFocus()
					setRemoving(job)
				}}
			/>
		)
	}

	return (
		<main ref={page} className="schedule-page" aria-label="Scheduled tasks" data-schedule-page>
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
						onRun={(job) => void act(job, 'run', `${job.name} starts shortly.`)}
						version={edited}
						onEdit={edit}
						onReview={review}
						onDelete={setRemoving}
						onOpenSession={openRun}
					/>
				) : (
					<>
						<h1 className="schedule-title">Scheduled tasks</h1>
						<p className="schedule-awake">
							Tasks run while this computer is awake. A sleeping computer runs nothing.
						</p>
						<div className="schedule-controls" data-audit-row>
							<Tabs.Root
								value={tab}
								onValueChange={(value) => setTab(value as 'yours' | 'templates')}
							>
								<Tabs.List className="schedule-tabs" aria-label="Scheduled task views">
									<Tabs.Tab value="yours" className="schedule-tab">
										Yours
									</Tabs.Tab>
									<Tabs.Tab value="templates" className="schedule-tab">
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
										aria-label="Search scheduled tasks"
										onClick={() => setSearching(true)}
									>
										<SearchIcon />
									</button>
								)}
								<Menu.Root>
									<Menu.Trigger
										className="schedule-icon-button"
										aria-label="Filter and sort scheduled tasks"
										title={activeScope === 'all' ? undefined : scopeLabel(activeScope, projectRefs)}
										data-active={filter !== 'all' || activeScope !== 'all' || undefined}
									>
										<FilterIcon />
									</Menu.Trigger>
									<GroupedMenuPopup
										label="Filter and sort"
										groups={[
											...(projectRefs.length > 0
												? [
														{
															label: 'Project',
															items: [
																{
																	label: ALL_PROJECTS_LABEL,
																	checked: activeScope === 'all',
																	onSelect: () => setScope('all'),
																},
																...projectRefs.map((item) => ({
																	label: item.name,
																	checked:
																		typeof activeScope === 'object' &&
																		activeScope.projectId === item.id,
																	onSelect: () => setScope({ projectId: item.id }),
																})),
																{
																	label: NO_PROJECT_LABEL,
																	checked: activeScope === 'none',
																	onSelect: () => setScope('none'),
																},
															],
														},
													]
												: []),
											{
												label: 'Status',
												items: SCHEDULE_FILTERS.map((item) => ({
													label: item.label,
													checked: filter === item.id,
													onSelect: () => setFilter(item.id),
												})),
											},
											{
												label: 'Sort by',
												items: SCHEDULE_SORTS.map((item) => ({
													label: item.label,
													checked: sort === item.id,
													onSelect: () => setSort(item.id),
												})),
											},
										]}
									/>
								</Menu.Root>
								<Menu.Root>
									<Menu.Trigger className="customize-add schedule-new">
										New task
										<ChevronDownIcon aria-hidden="true" />
									</Menu.Trigger>
									<MenuPopup
										label="New task"
										items={[
											{
												label: 'Create with Namzu',
												onSelect: () =>
													onCreateWithNamzu(
														scopedProject
															? `Set up a scheduled task that works in the folder ${scopedProject.path}. Ask me what it should do and when it should run, then set it up so I can confirm it.`
															: undefined,
													),
											},
											{
												label: 'Set up manually',
												onSelect: () => setCreating(true),
											},
										]}
									/>
								</Menu.Root>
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
						{tab === 'templates' ? (
							<TemplateList onUse={useTemplate} />
						) : !schedule.loaded ? (
							<p className="schedule-quiet">Reading your scheduled tasks…</p>
						) : jobs.length === 0 ? (
							<Empty onUse={useTemplate} />
						) : scopedJobs.length === 0 ? (
							<div className="schedule-empty" data-schedule-scope-empty>
								<TimerIcon className="schedule-stopwatch" aria-hidden="true" />
								<p>
									{scopedProject
										? 'No scheduled tasks in this project'
										: 'No scheduled tasks without a project'}
								</p>
							</div>
						) : view.rows.length === 0 && view.hidden === 0 ? (
							<p className="schedule-quiet">No task matches.</p>
						) : (
							<>
								{filter === 'all' ? (
									scheduleGroups(view.rows).map((group) => (
										<section key={group.id} aria-labelledby={`schedule-group-${group.id}`}>
											<h2 id={`schedule-group-${group.id}`} className="schedule-group-heading">
												{group.label}
											</h2>
											<ul className="schedule-cards">{group.rows.map(card)}</ul>
										</section>
									))
								) : (
									<ul className="schedule-cards">{view.rows.map(card)}</ul>
								)}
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
			{creating && (
				<CreateDialog
					api={api}
					folders={folders}
					{...(scopedProject
						? { defaultFolder: scopedProject.path, lockFolder: true }
						: defaultFolder
							? { defaultFolder }
							: {})}
					returnFocus={() => returnTo.current}
					onClose={() => setCreating(false)}
					onCreated={(id) => {
						setCreating(false)
						setJustCreated(id)
						setDiscardable(id)
					}}
				/>
			)}
			{confirming && (
				<ConfirmDialog
					api={api}
					job={jobs.find((job) => job.id === confirming.id) ?? confirming}
					discard={confirming.id === discardable}
					returnFocus={backTo}
					onClose={(kept) => {
						setConfirming(undefined)
						setDiscardable(undefined)
						// Cancelled right after the form and removed: its page has nothing left to show.
						if (!kept && confirming.id === discardable && openId === confirming.id)
							setOpenId(undefined)
					}}
				/>
			)}
			{editing && (
				<EditDialog
					api={api}
					job={jobs.find((job) => job.id === editing.job.id) ?? editing.job}
					{...(editing.source ? { source: editing.source } : {})}
					folders={folders}
					returnFocus={backTo}
					onClose={() => {
						setEditing(undefined)
						setEdited((count) => count + 1)
					}}
					onAskNamzu={() => {
						setEditing(undefined)
						askToEdit(editing.job)
					}}
				/>
			)}
			{removing && (
				<ConfirmRemovalDialog
					title={`Delete “${removing.name}”?`}
					description="The task stops running and is removed. The conversations its runs opened are kept."
					actionLabel="Delete"
					pendingLabel="Deleting…"
					returnFocus={backTo}
					onClose={() => setRemoving(undefined)}
					onConfirm={async () => {
						const result = await runScheduleAction(api, 'delete', removing.id)
						if (!result.ok) throw new Error(result.message)
						returnTo.current = null
						if (openId === removing.id) setOpenId(undefined)
						notify(`${removing.name} deleted.`, { tone: 'success' })
					}}
				/>
			)}
		</main>
	)
}

export function ChipView({ chip }: { chip: Chip }) {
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
	if (waitsForAnswer(job)) return 'warn'
	if (needsAttention(job)) return 'bad'
	if (job.state === 'active') return 'good'
	return 'plain'
}

export function Switch({
	on,
	disabled,
	label,
	title,
	onChange,
}: {
	on: boolean
	disabled: boolean
	label: string
	title?: string
	onChange: () => void
}) {
	return (
		<SharedSwitch
			enter
			checked={on}
			disabled={disabled}
			label={label}
			title={title}
			onChange={() => onChange()}
		/>
	)
}

function Controls({
	job,
	busy,
	menu,
	onToggle,
	onRun,
	onEdit,
	onDelete,
}: {
	job: ScheduleJobSummaryAnswer
	busy: boolean
	/** Edit and Delete behind one "..." button, as a row of the list has them. */
	menu?: boolean
	onToggle: () => void
	onRun: () => void
	onEdit: () => void
	onDelete: () => void
}) {
	const c = controlsFor(job)
	const cell = useRef<HTMLDivElement>(null)
	// The menu entry is gone by the time a dialog closes: the focus goes back to the button.
	const fromMenu = (then: () => void) => () => {
		cell.current?.querySelector<HTMLElement>('.customize-more')?.focus()
		then()
	}
	return (
		<div ref={cell} className="schedule-controls-cell" data-audit-row>
			{c.runNow.shown && (
				<button
					type="button"
					className="schedule-run"
					disabled={c.runNow.disabled || busy}
					title={c.runNow.why ?? runButtonLabel(job)}
					aria-label={`Run ${job.name} ${runButtonLabel(job) === 'Run again' ? 'again' : 'now'}`}
					onClick={onRun}
				>
					<PlayIcon aria-hidden="true" />
					<span className="schedule-run-label">{runButtonLabel(job)}</span>
				</button>
			)}
			<Switch
				on={c.toggle.on}
				disabled={c.toggle.disabled || busy}
				label={c.toggle.on ? `Pause ${job.name}` : `Turn on ${job.name}`}
				title={c.toggle.why}
				onChange={onToggle}
			/>
			{menu ? (
				<MoreMenu
					label={`More options for ${job.name}`}
					items={[
						{ label: 'Edit', icon: PencilIcon, onSelect: fromMenu(onEdit) },
						{
							label: 'Delete',
							icon: TrashIcon,
							danger: true,
							disabled: busy,
							onSelect: fromMenu(onDelete),
						},
					]}
				/>
			) : (
				<>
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
				</>
			)}
		</div>
	)
}

function Card({
	job,
	project,
	now,
	busy,
	onOpen,
	onToggle,
	onRun,
	onEdit,
	onDelete,
}: {
	job: ScheduleJobSummaryAnswer
	/** The name of the project the task works in, when it works in one. */
	project?: string
	now: Date
	busy: boolean
	onOpen: () => void
	onToggle: () => void
	onRun: () => void
	onEdit: () => void
	onDelete: () => void
}) {
	const status = statusChip(job)
	const about = useId()
	const { when, where } = scheduleParts(job)
	// A folder that is nobody's project goes by its own name; the whole path is said on hover.
	const place =
		project ??
		(job.folder
			? where
					.replace(/[\\/]+$/, '')
					.split(/[\\/]/)
					.pop()
			: where)
	return (
		<li className="schedule-card" data-state={job.state} data-job={job.id}>
			<button
				type="button"
				className="schedule-card-main"
				aria-label={`Open ${job.name}`}
				aria-describedby={about}
				onClick={onOpen}
			>
				<span className="schedule-tile" data-tone={tileTone(job)} aria-hidden="true">
					{waitsForAnswer(job) || job.state === 'held' ? <TriangleAlertIcon /> : <ClockIcon />}
				</span>
				<span className="schedule-card-copy" id={about}>
					<span className="schedule-card-title" data-audit-row>
						<span className="schedule-card-name">{job.name}</span>
						<ChipView chip={status} />
						{extraChips(job).map((chip) => (
							<ChipView key={chip.label} chip={chip} />
						))}
					</span>
					<span className="schedule-card-line">
						<span className="schedule-card-when">{when}</span>
						{place && (
							<>
								<span aria-hidden="true"> · </span>
								<span className="schedule-card-where" title={job.folder ? where : undefined}>
									{place}
								</span>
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
				menu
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

/** Nothing scheduled yet. "New task" in the page's header makes one; a template starts one here. */
function Empty({ onUse }: { onUse: (t: ScheduleTemplate) => void }) {
	return (
		<div>
			<div className="schedule-empty">
				<TimerIcon className="schedule-stopwatch" aria-hidden="true" />
				<p>No scheduled tasks yet.</p>
			</div>
			<div className="schedule-divider" aria-hidden="true" />
			<TemplateList onUse={onUse} />
		</div>
	)
}

const FOLDER_OTHER = '__other__'

/**
 * "Set up manually": a settings-style dialog, never a form that grows in the page. It builds the same
 * task the terminal's add command does, through the engine, and the task then waits in the usual
 * confirmation dialog, so nothing runs until the person has read what it will do.
 */
export function CreateDialog({
	api,
	folders,
	defaultFolder,
	lockFolder = false,
	onClose,
	onCreated,
	returnFocus,
}: {
	api: Bridge
	folders: readonly ScheduleFolder[]
	defaultFolder?: string
	/** The task belongs to the project of `defaultFolder`: the folder is shown, not chosen. */
	lockFolder?: boolean
	onClose: () => void
	onCreated: (id: string) => void
	returnFocus: () => HTMLElement | null
}) {
	const [name, setName] = useState('')
	const [prompt, setPrompt] = useState('')
	const [frequency, setFrequency] = useState<Frequency>('daily')
	const [time, setTime] = useState('09:00')
	const [weekday, setWeekday] = useState(1)
	const [custom, setCustom] = useState('')
	const [date, setDate] = useState(todayLocal)
	const [model, setModel] = useState(SAME_MODEL)
	const [services, setServices] = useState<readonly { value: string; label: string }[]>([])
	const [folder, setFolder] = useState(
		() => folders.find((item) => item.path === defaultFolder)?.path ?? folders[0]?.path ?? '',
	)
	const [picked, setPicked] = useState<string>()
	const [access, setAccess] = useState<'read-only' | 'edit-in-folder'>('read-only')
	const [working, setWorking] = useState(false)
	const [refusal, setRefusal] = useState<string>()
	const first = useRef<HTMLInputElement>(null)
	const projectId = folders.find((item) => item.path === folder)?.projectId
	useEffect(() => {
		// The model services this computer can use; the row stays hidden when the app cannot say.
		if (!projectId) return
		let current = true
		void api
			.providers?.(projectId)
			.then((view) => {
				if (!current) return
				setServices(
					view.available
						.filter((row) => row.via !== 'free' && row.anonymous !== true)
						.map((row) => ({
							value: `${row.id}/${row.defaultModel}`,
							label: `${row.label} (${row.defaultModel})`,
						})),
				)
			})
			.catch(() => {})
		return () => {
			current = false
		}
	}, [api, projectId])
	const when = cronFor({ frequency, time, weekday, custom, date })
	const problem = createProblem({ name, prompt, folder, when })
	const saved = slugName(name)
	// A model the chosen folder does not offer shows as the default, so it is not sent either.
	const chosenModel = services.some((row) => row.value === model) ? model : SAME_MODEL
	const create = async () => {
		if (problem || working || !when) return
		setWorking(true)
		setRefusal(undefined)
		const result = await createScheduleJob(api, {
			name: saved,
			prompt,
			when,
			folder,
			access,
			...(chosenModel !== SAME_MODEL ? { model: chosenModel } : {}),
		})
		setWorking(false)
		if (result.ok) onCreated(result.id)
		else setRefusal(result.message)
	}
	const chooseFolder = async (value: string) => {
		if (value !== FOLDER_OTHER) return setFolder(value)
		const chosen = await api.pickFolder?.().catch(() => null)
		if (!chosen) return
		setPicked(chosen)
		setFolder(chosen)
	}
	const options = [
		...folders,
		...(picked && !folders.some((item) => item.path === picked)
			? [{ path: picked, name: tidyFolder(picked) }]
			: []),
	]
	return (
		<Dialog.Root open onOpenChange={(open) => !open && !working && onClose()}>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className="dialog-popup schedule-howto schedule-create"
						initialFocus={first}
						finalFocus={returnFocus}
					>
						<Dialog.Title className="dialog-title">New scheduled task</Dialog.Title>
						<Dialog.Description className="dialog-body">
							Say what it should do and when. You read and confirm it before it runs.
						</Dialog.Description>
						<form
							className="schedule-form"
							onSubmit={(event) => {
								event.preventDefault()
								void create()
							}}
						>
							<label className="schedule-field">
								<span>Name</span>
								<input
									ref={first}
									type="text"
									value={name}
									maxLength={64}
									placeholder="Morning briefing"
									onChange={(event) => setName(event.target.value)}
								/>
								{saved && saved !== name && <small>Saved as {saved}</small>}
							</label>
							<label className="schedule-field">
								<span>Instructions</span>
								<textarea
									rows={4}
									value={prompt}
									maxLength={8000}
									placeholder="Write a short briefing of what needs my attention today."
									onChange={(event) => setPrompt(event.target.value)}
								/>
							</label>
							<div className="schedule-field-row">
								<div className="schedule-field">
									<span>Frequency</span>
									<FieldSelect
										label="Frequency"
										value={frequency}
										onChange={(next) => setFrequency(next as Frequency)}
									>
										{FREQUENCIES.map((item) => (
											<option key={item.id} value={item.id}>
												{item.label}
											</option>
										))}
									</FieldSelect>
								</div>
								{frequency === 'once' && (
									<label className="schedule-field">
										<span>Date</span>
										<input
											type="date"
											value={date}
											min={todayLocal()}
											onChange={(event) => setDate(event.target.value)}
										/>
									</label>
								)}
								{frequency === 'weekly' && (
									<div className="schedule-field">
										<span>Day</span>
										<FieldSelect
											label="Day"
											value={weekday}
											onChange={(next) => setWeekday(Number(next))}
										>
											{WEEKDAYS.map((day, index) => (
												<option key={day} value={index}>
													{day}
												</option>
											))}
										</FieldSelect>
									</div>
								)}
								{frequency !== 'hourly' && frequency !== 'custom' && frequency !== 'manual' && (
									<label className="schedule-field">
										<span>Time</span>
										<input
											type="time"
											value={time}
											onChange={(event) => setTime(event.target.value)}
										/>
									</label>
								)}
							</div>
							{frequency === 'custom' && (
								<label className="schedule-field">
									<span>Schedule</span>
									<input
										type="text"
										value={custom}
										placeholder="0 9 * * 1"
										onChange={(event) => setCustom(event.target.value)}
									/>
									<small>Minute, hour, day, month, weekday.</small>
								</label>
							)}
							{lockFolder ? (
								<div className="schedule-field" data-schedule-locked-folder>
									<span>Folder</span>
									<p className="schedule-locked-folder">
										{options.find((item) => item.path === folder)?.name ?? tidyFolder(folder)}
										<small>{tidyFolder(folder) === folder ? '' : folder}</small>
									</p>
								</div>
							) : (
								<div className="schedule-field">
									<span>Folder</span>
									<FieldSelect
										label="Folder"
										value={folder}
										onChange={(next) => void chooseFolder(next)}
									>
										{options.length === 0 && <option value="">No folder yet</option>}
										{options.map((item) => (
											<option key={item.path} value={item.path}>
												{item.name}
											</option>
										))}
										{api.pickFolder && <option value={FOLDER_OTHER}>Choose another folder…</option>}
									</FieldSelect>
								</div>
							)}
							{services.length > 0 && (
								<div className="schedule-field">
									<span>Model</span>
									<FieldSelect
										label="Model"
										value={chosenModel}
										onChange={(next) => setModel(next)}
									>
										<option value={SAME_MODEL}>Same as new conversations</option>
										{services.map((item) => (
											<option key={item.value} value={item.value}>
												{item.label}
											</option>
										))}
									</FieldSelect>
								</div>
							)}
							<div className="schedule-field">
								<span>Files</span>
								<FieldSelect
									label="Files"
									value={access}
									onChange={(next) => setAccess(next as 'read-only' | 'edit-in-folder')}
								>
									<option value="read-only">Read only</option>
									<option value="edit-in-folder">Can change files in the folder</option>
								</FieldSelect>
							</div>
							{refusal && (
								<p className="schedule-problem" role="alert">
									<TriangleAlertIcon aria-hidden="true" />
									{refusal}
								</p>
							)}
							<div className="dialog-actions">
								<button
									type="button"
									className="schedule-secondary"
									disabled={working}
									onClick={onClose}
								>
									Cancel
								</button>
								<button
									type="submit"
									className="schedule-primary"
									disabled={!!problem || working}
									title={problem}
								>
									{working ? 'Creating…' : 'Create'}
								</button>
							</div>
						</form>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

const tidyFolder = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path

/**
 * Confirming a task is the person's act: the engine words exactly what will run (the preview, a script
 * as it runs, the prompt, what changed since it was last confirmed), and Confirm sends back a token
 * over that text, so a task that changed in between is refused instead of confirmed.
 */
export function ConfirmDialog({
	api,
	job,
	discard = false,
	onClose,
	returnFocus,
}: {
	api: Bridge
	job: ScheduleJobSummaryAnswer
	/** The task was just made by the form: cancelling removes it, so nothing is left behind. */
	discard?: boolean
	/** `kept`: the task is still there, confirmed or not removable. */
	onClose: (kept: boolean) => void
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
			notify(result.message || `${job.name} is confirmed.`, {
				tone: 'success',
			})
			onClose(true)
		} else setRefusal(result.message)
	}
	const cancelReview = async () => {
		if (working) return
		if (!discard) return onClose(false)
		// The engine decides: a task confirmed meanwhile, here or in a terminal, is kept.
		setWorking(true)
		const removed = await runScheduleAction(api, 'discard', job.id)
		setWorking(false)
		if (!removed.ok) notify(removed.message, { tone: 'warning' })
		onClose(!removed.ok)
	}
	return (
		<Dialog.Root open onOpenChange={(open) => !open && void cancelReview()}>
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
							{discard ? ' Cancel removes the task again.' : ''}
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
								onClick={() => void cancelReview()}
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

/** What approvals allowed for later runs, each with the button that takes it back. */
function AllowedRules({
	api,
	id,
	allowed,
	onChanged,
}: {
	api: Bridge
	id: string
	allowed: ScheduleJobDetailAnswer['allowed']
	onChanged: () => void
}) {
	const [working, setWorking] = useState<string>()
	const [said, setSaid] = useState<string>()
	const [failure, setFailure] = useState<string>()
	const heading = useRef<HTMLHeadingElement>(null)
	const remove = async (key: string) => {
		setWorking(key)
		setSaid(undefined)
		setFailure(undefined)
		try {
			const reply = await api.scheduleForget?.(id, key)
			if (!reply) setFailure('This version of Namzu cannot remove it from here.')
			else if (reply.ok) setSaid(reply.message)
			else setFailure(reply.message)
		} catch (error) {
			setFailure(plainErrorText(error, 'remove this'))
		}
		setWorking(undefined)
		// The button goes with its row; the keyboard stays in this section.
		heading.current?.focus()
		onChanged()
	}
	if (!allowed?.length && !said && !failure) return null
	return (
		<section aria-labelledby="schedule-allowed">
			<h3 id="schedule-allowed" ref={heading} tabIndex={-1}>
				Allowed for later runs
			</h3>
			{allowed && allowed.length > 0 && (
				<div className="schedule-box schedule-history">
					<ul>
						{allowed.map((rule) => (
							<li key={rule.key}>
								<span className="schedule-allowed-text">{rule.words}</span>
								<button
									type="button"
									className="schedule-secondary"
									aria-label={`Remove: ${rule.words}`}
									disabled={working !== undefined}
									onClick={() => void remove(rule.key)}
								>
									Remove
								</button>
							</li>
						))}
					</ul>
				</div>
			)}
			<output className="schedule-allowed-said">{said ?? ''}</output>
			{failure && (
				<p className="schedule-problem" role="alert">
					<TriangleAlertIcon aria-hidden="true" />
					{failure}
				</p>
			)}
		</section>
	)
}

/** A change somebody else wrote, waiting for the person: a run's suggestion or a held edit. */
type WaitingChange = Exclude<ScheduleEditSource, { changes: unknown }>

const SUGGESTED_FIELDS = {
	prompt: 'instructions',
	when: 'schedule',
	budget: 'limits',
} as const

const NOTE_FROM = {
	cli: 'from the terminal',
	tui: 'from the terminal',
	desktop: 'from you',
	tool: 'from a conversation',
	run: 'from a run',
} as const

/** What waits for an answer: suggestions from runs, and a change held until a run ended. */
function WaitingChanges({
	api,
	job,
	detail,
	now,
	onReview,
	onChanged,
}: {
	api: Bridge
	job: ScheduleJobSummaryAnswer
	detail: ScheduleJobDetailAnswer | undefined
	now: Date
	onReview: (source: WaitingChange) => void
	onChanged: () => void
}) {
	const [working, setWorking] = useState(false)
	const [failure, setFailure] = useState<string>()
	const heading = useRef<HTMLHeadingElement>(null)
	const held = detail?.pendingEdit
	const proposals = detail?.proposals ?? []
	if (!held && proposals.length === 0 && !failure) return null
	const drop = async (source: WaitingChange) => {
		setWorking(true)
		setFailure(undefined)
		const result = await dropScheduleEdit(api, job.id, source)
		setWorking(false)
		if (result.ok) notify(result.message, { tone: 'success' })
		else setFailure(result.message)
		// The button goes with its row; the keyboard stays in this section.
		heading.current?.focus()
		onChanged()
	}
	const rows = [
		...(held
			? [
					{
						key: 'held',
						source: { pending: true } as WaitingChange,
						what: held.stale
							? 'A change written while a run was going. The task has changed since, so it no longer applies.'
							: job.activeRun
								? 'A change is waiting for the run to end.'
								: 'A change written while a run was going is ready.',
						at: stamp(held.stagedAt, now),
						usable: !held.stale && !job.activeRun,
					},
				]
			: []),
		...proposals.map((item) => ({
			key: item.id,
			source: { proposal: item.id } as WaitingChange,
			what: `A run suggests changing the ${item.fields.map((field) => SUGGESTED_FIELDS[field]).join(' and ') || 'task'}: ${item.reason}`,
			at: stamp(item.at, now),
			usable: true,
		})),
	]
	return (
		<section aria-labelledby="schedule-waiting">
			<h3 id="schedule-waiting" ref={heading} tabIndex={-1}>
				Waiting for you
			</h3>
			{rows.length > 0 && (
				<div className="schedule-box schedule-history">
					<ul>
						{rows.map((row) => (
							<li key={row.key}>
								<span className="schedule-allowed-text">
									{row.what}
									<span className="schedule-waiting-at">{row.at}</span>
								</span>
								{row.usable && (
									<button
										type="button"
										className="schedule-secondary"
										aria-label={`Review: ${row.what}`}
										disabled={working}
										onClick={() => onReview(row.source)}
									>
										Review
									</button>
								)}
								<button
									type="button"
									className="schedule-secondary"
									aria-label={`Discard: ${row.what}`}
									disabled={working}
									onClick={() => void drop(row.source)}
								>
									Discard
								</button>
							</li>
						))}
					</ul>
				</div>
			)}
			{failure && (
				<p className="schedule-problem" role="alert">
					<TriangleAlertIcon aria-hidden="true" />
					{failure}
				</p>
			)}
		</section>
	)
}

function DetailPage({
	api,
	job,
	now,
	busy,
	version,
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
	/** Changes when an edit was closed: the page reads the task again. */
	version: number
	onBack: () => void
	onToggle: (job: ScheduleJobSummaryAnswer) => void
	onRun: (job: ScheduleJobSummaryAnswer) => void
	onEdit: (job: ScheduleJobSummaryAnswer, source?: WaitingChange) => void
	onReview: (job: ScheduleJobSummaryAnswer) => void
	onDelete: (job: ScheduleJobSummaryAnswer) => void
	onOpenSession: (sessionId: string, folder: string | undefined) => void
}) {
	const [detail, setDetail] = useState<ScheduleJobDetailAnswer>()
	const [history, setHistory] = useState<ScheduleHistoryAnswer>()
	const [failure, setFailure] = useState<string>()
	const [more, setMore] = useState(false)
	// Counts the changes made from this page that the list's own reading would not show.
	const [changed, setChanged] = useState(0)
	// Read again whenever the list reads (a run ended, a pause happened): the list's own fingerprint of the job.
	const fingerprint = JSON.stringify([
		job.state,
		job.lastRun?.runId,
		job.activeRun?.status,
		job.nextFireAt,
		job.blocked?.kind,
	])
	useEffect(() => {
		void fingerprint
		void changed
		void version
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
	}, [api, job.id, fingerprint, more, changed, version])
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
	const rows = (history?.entries ?? []).map((entry) => ({
		...historyRow(entry, now),
		sessionId: entry.kind === 'run' ? entry.sessionId : undefined,
		// Where that run worked: the task may work somewhere else now.
		folder: entry.kind === 'run' ? (entry.folder ?? job.folder) : job.folder,
	}))
	const heldBanner = job.state === 'held'
	const blocked = blockedNotice(job)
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
							{nextRunAt(job)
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
			{(heldBanner || job.state === 'pending-confirmation') && (
				<output className="schedule-banner">
					<TriangleAlertIcon aria-hidden="true" />
					<span className="schedule-banner-text">
						{heldBanner
							? HELD_REASON
							: 'Nobody has confirmed this task yet. Confirm it before it runs.'}
					</span>
					<button type="button" className="schedule-secondary" onClick={() => onReview(job)}>
						Review and confirm
					</button>
				</output>
			)}
			{blocked && (
				<output className="schedule-banner">
					<TriangleAlertIcon aria-hidden="true" />
					<span className="schedule-banner-text">{blocked.banner}</span>
					{blocked.review && (
						<button type="button" className="schedule-secondary" onClick={() => onReview(job)}>
							Review and confirm
						</button>
					)}
				</output>
			)}
			{failure && (
				<p className="schedule-problem" role="alert">
					<TriangleAlertIcon aria-hidden="true" />
					{failure}
				</p>
			)}
			{job.activeRun?.status === 'awaiting-approval' && (
				<ScheduledRunAsk
					key={job.id}
					api={api}
					job={job}
					takeFocus={false}
					onAnswered={() => setChanged((count) => count + 1)}
				/>
			)}
			<div className="schedule-columns">
				<div className="schedule-sections">
					<WaitingChanges
						key={job.id}
						api={api}
						job={job}
						detail={detail}
						now={now}
						onReview={(source) => onEdit(job, source)}
						onChanged={() => setChanged((count) => count + 1)}
					/>
					<section aria-labelledby="schedule-history">
						<h3 id="schedule-history">History</h3>
						<div className="schedule-box schedule-history">
							{rows.length === 0 ? (
								<p className="schedule-quiet">{history ? 'Nothing recorded yet.' : 'Reading…'}</p>
							) : (
								<ul>
									{rows.map((row) =>
										// The newest run is read here in full: how it ended, what it took and said.
										last && row.key === `run:${last.runId}` ? (
											<li key={row.key} className="schedule-run-latest">
												<div className="schedule-run-head" data-audit-row>
													<ChipView chip={row.chip} />
													<span className="schedule-run-facts">{runFacts(last, now)}</span>
													{last.sessionId && (
														<button
															type="button"
															className="schedule-secondary"
															onClick={() =>
																last.sessionId &&
																onOpenSession(last.sessionId, last.folder ?? job.folder)
															}
														>
															Open conversation
														</button>
													)}
												</div>
												{row.text && <p className="schedule-run-summary">{row.text}</p>}
											</li>
										) : (
											<li key={row.key} data-audit-row>
												<ChipView chip={row.chip} />
												<span className="schedule-history-text">{row.text}</span>
												<span className="schedule-history-at">{row.at}</span>
												{row.sessionId && (
													<button
														type="button"
														className="schedule-link"
														aria-label={`Open the run of ${row.at}`}
														onClick={() =>
															row.sessionId && onOpenSession(row.sessionId, row.folder)
														}
													>
														Open
													</button>
												)}
											</li>
										),
									)}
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
										{detail.prompt ? 'Edit instructions' : 'Edit'}
									</button>
								</>
							) : (
								<p className="schedule-quiet">Reading…</p>
							)}
						</div>
					</section>
					{detail?.notes && (
						<section aria-labelledby="schedule-notes">
							<h3 id="schedule-notes">Notes for the next run</h3>
							<div className="schedule-box schedule-history">
								<ul>
									{detail.notes.map((note) => (
										<li key={note.id}>
											<span className="schedule-allowed-text">
												{note.text}
												<span className="schedule-waiting-at">
													{NOTE_FROM[note.surface]}, {stamp(note.at, now)}
												</span>
											</span>
										</li>
									))}
								</ul>
							</div>
						</section>
					)}
					<AllowedRules
						key={job.id}
						api={api}
						id={job.id}
						allowed={detail?.allowed}
						onChanged={() => setChanged((count) => count + 1)}
					/>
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
