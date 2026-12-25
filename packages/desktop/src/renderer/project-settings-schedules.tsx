import { useEffect, useState } from 'react'
import type { ProjectView } from '../shared/protocol.js'
import type { ScheduleJobSummaryAnswer } from '../shared/schedule-protocol.js'
import { notify } from './notify.js'
import { useGivenFolders } from './project-access-store.js'
import { ProjectGroup } from './project-settings-group.js'
import type { ProjectSectionProps } from './project-settings-sections.js'
import { blockedNotice, controlsFor, scheduleParts, statusChip } from './schedule-model.js'
import { OPEN_SCHEDULED_EVENT } from './schedule-open.js'
import { ChipView, ConfirmDialog, CreateDialog, Switch } from './schedule-page.js'
import { jobsInScope } from './schedule-project.js'
import { refreshSchedule, runScheduleAction, useSchedule } from './schedule-store.js'
import { Button } from './ui/button.js'

export const SCHEDULES_ERROR = 'Couldn’t load scheduled tasks. Try again.'

/** Project settings, Schedules: the scheduled tasks that work in this project's folders. */
export function ProjectSettingsSchedules({ projectId, close }: ProjectSectionProps) {
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const schedule = useSchedule(api, true)
	const [projects, setProjects] = useState<readonly ProjectView[]>()
	const [creating, setCreating] = useState(false)
	const [justCreated, setJustCreated] = useState<string>()
	const [confirming, setConfirming] = useState<ScheduleJobSummaryAnswer>()
	const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
	useEffect(() => {
		let current = true
		void api
			?.projects()
			.then((list) => current && setProjects(list.filter((item) => !item.palId)))
			.catch(() => current && setProjects([]))
		return () => {
			current = false
		}
	}, [api])
	const given = useGivenFolders((projects ?? []).map((item) => item.id))
	const refs = (projects ?? []).map((item) => ({
		id: item.id,
		path: item.path,
		name: item.name,
		folders: given.get(item.id) ?? [],
	}))
	const project = refs.find((item) => item.id === projectId)
	const jobs = jobsInScope(schedule.jobs?.jobs ?? [], refs, { projectId })

	const openPage = (name?: string) => {
		close()
		window.dispatchEvent(new CustomEvent(OPEN_SCHEDULED_EVENT, { detail: { name, projectId } }))
	}
	// A task just made here is confirmed here, as soon as the list has it; confirmed, its page opens.
	useEffect(() => {
		if (!justCreated) return
		const made = schedule.jobs?.jobs.find((job) => job.id === justCreated)
		if (!made) return
		setJustCreated(undefined)
		setConfirming(made)
	})
	const act = async (job: ScheduleJobSummaryAnswer, action: 'pause' | 'resume' | 'run') => {
		setBusy((all) => new Set(all).add(job.id))
		const result = await runScheduleAction(api, action, job.id)
		setBusy((all) => {
			const next = new Set(all)
			next.delete(job.id)
			return next
		})
		notify(
			result.ok
				? action === 'pause'
					? `${job.name} paused.`
					: action === 'resume'
						? `${job.name} resumed.`
						: `${job.name} is queued and starts shortly.`
				: result.message,
			{ tone: result.ok ? 'success' : 'warning' },
		)
	}

	return (
		<div className="project-schedules" data-project-schedules>
			<ProjectGroup
				id="ps-tasks"
				title="Scheduled tasks"
				description="Tasks that run on a schedule in this project’s folders."
				action={
					project && schedule.supported !== false ? (
						<Button type="button" size="sm" variant="outline" onClick={() => setCreating(true)}>
							New scheduled task
						</Button>
					) : undefined
				}
			>
				{schedule.supported === false ? (
					<p className="settings-empty">
						Scheduled tasks are not available in this version of Namzu.
					</p>
				) : schedule.error && !schedule.jobs ? (
					<p className="project-schedules-error" role="alert">
						{SCHEDULES_ERROR}{' '}
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => void refreshSchedule(api)}
						>
							Retry
						</Button>
					</p>
				) : !schedule.loaded || projects === undefined ? (
					<p className="settings-empty">Reading scheduled tasks…</p>
				) : jobs.length === 0 ? (
					<p className="settings-empty" data-project-schedules-empty>
						No scheduled tasks in this project
					</p>
				) : (
					<ul className="project-schedules-list" aria-label="Scheduled tasks in this project">
						{jobs.map((job) => {
							const controls = controlsFor(job)
							const parts = scheduleParts(job)
							const blocked = blockedNotice(job)
							return (
								<li key={job.id} className="project-schedules-row" data-state={job.state}>
									<button
										type="button"
										className="project-schedules-main"
										aria-label={`Open ${job.name}`}
										onClick={() => openPage(job.name)}
									>
										<span className="project-schedules-name">{job.name}</span>
										<ChipView chip={statusChip(job)} />
										{blocked && <ChipView chip={blocked.chip} />}
										<span className="project-schedules-when">{parts.when}</span>
									</button>
									<div className="project-schedules-controls">
										{controls.runNow.shown && (
											<Button
												type="button"
												size="sm"
												variant="outline"
												disabled={controls.runNow.disabled || busy.has(job.id)}
												title={controls.runNow.why ?? 'Run now'}
												aria-label={`Run ${job.name} now`}
												onClick={() => void act(job, 'run')}
											>
												Run now
											</Button>
										)}
										<Switch
											on={controls.toggle.on}
											disabled={controls.toggle.disabled || busy.has(job.id)}
											label={controls.toggle.on ? `Pause ${job.name}` : `Turn on ${job.name}`}
											title={controls.toggle.why}
											onChange={() => {
												if (controls.toggle.action) void act(job, controls.toggle.action)
											}}
										/>
									</div>
								</li>
							)
						})}
					</ul>
				)}
				{jobs.length > 0 && (
					<p className="project-schedules-foot">
						<button type="button" className="schedule-link" onClick={() => openPage()}>
							See all of this project’s tasks
						</button>
					</p>
				)}
			</ProjectGroup>
			{confirming && api && (
				<ConfirmDialog
					api={api}
					job={schedule.jobs?.jobs.find((job) => job.id === confirming.id) ?? confirming}
					discard
					returnFocus={() => null}
					onClose={(confirmed) => {
						setConfirming(undefined)
						if (confirmed) openPage(confirming.name)
					}}
				/>
			)}
			{creating && api && project && (
				<CreateDialog
					api={api}
					folders={[{ path: project.path, name: project.name, projectId: project.id }]}
					defaultFolder={project.path}
					lockFolder
					returnFocus={() => null}
					onClose={() => setCreating(false)}
					onCreated={(id) => {
						setCreating(false)
						setJustCreated(id)
					}}
				/>
			)}
		</div>
	)
}
