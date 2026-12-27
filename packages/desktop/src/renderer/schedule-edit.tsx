import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useRef, useState } from 'react'
import type { DesktopApi } from '../shared/protocol.js'
import type {
	ScheduleEditChanges,
	ScheduleEditSource,
	ScheduleJobDetailAnswer,
	ScheduleJobSummaryAnswer,
} from '../shared/schedule-protocol.js'
import { TriangleAlertIcon } from './icons.js'
import { notify } from './notify.js'
import { plainErrorText } from './plain-error.js'
import { FREQUENCIES, type Frequency, WEEKDAYS, cronFor, formOfWhen } from './schedule-model.js'
import { type EditReview, reviewScheduleEdit, saveScheduleEdit } from './schedule-store.js'
import { FieldSelect } from './ui/field-select.js'

type Bridge = Partial<
	Pick<
		DesktopApi,
		| 'scheduleJob'
		| 'scheduleJobs'
		| 'scheduleService'
		| 'scheduleEditReview'
		| 'scheduleEditSave'
		| 'scheduleEditDrop'
		| 'providers'
		| 'pickFolder'
	>
>

/** A folder the form can offer: a project of this window. */
interface EditFolder {
	path: string
	name: string
	projectId?: string
}

const FOLDER_OTHER = '__other__'
/** The schedule of a task that runs when something it watches changes: not one of the form's times. */
const WATCHING = 'watching'

const lastPart = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path

function todayLocal(): string {
	const now = new Date()
	const two = (n: number) => String(n).padStart(2, '0')
	return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}

/** What the controls start as for one task. */
function startOf(job: ScheduleJobDetailAnswer) {
	const when = job.when ? formOfWhen(job.when, todayLocal()) : undefined
	const preset = job.permissions.preset
	return {
		prompt: job.prompt,
		frequency: (when?.frequency ?? WATCHING) as Frequency | typeof WATCHING,
		time: when?.time ?? '09:00',
		weekday: when?.weekday ?? 1,
		date: when?.date ?? todayLocal(),
		custom: when && when.frequency === 'custom' ? when.custom : '',
		folder: job.folder ?? '',
		model: job.model?.model ? `${job.model.provider}/${job.model.model}` : '',
		access: preset === 'read-only' || preset === 'edit-in-folder' ? preset : ('' as const),
		notifyFinished: job.notify.finished,
		newChat: job.runsIn !== 'same',
		noEndDate: false,
	}
}
type Fields = ReturnType<typeof startOf>

/** Only what differs from how the form opened; the engine keeps everything else as the task has it. */
function changesOf(start: Fields, now: Fields): ScheduleEditChanges | 'no-time' | undefined {
	const changes: ScheduleEditChanges = {}
	if (now.prompt !== start.prompt) changes.prompt = now.prompt
	const timeMoved =
		now.frequency !== start.frequency ||
		(now.frequency === 'custom' && now.custom !== start.custom) ||
		(now.frequency === 'weekly' && now.weekday !== start.weekday) ||
		(now.frequency === 'once' && now.date !== start.date) ||
		(!['custom', 'manual', 'hourly'].includes(now.frequency) && now.time !== start.time)
	if (timeMoved && now.frequency !== WATCHING) {
		const when = cronFor({ ...now, frequency: now.frequency })
		if (!when) return 'no-time'
		changes.when = when
	}
	if (now.folder !== start.folder) changes.folder = now.folder
	if (now.model !== start.model && now.model) changes.model = now.model
	if (now.access !== start.access && now.access) changes.access = now.access
	if (now.notifyFinished !== start.notifyFinished) changes.notifyFinished = now.notifyFinished
	if (now.newChat !== start.newChat) changes.newConversationEachRun = now.newChat
	if (now.noEndDate) changes.noEndDate = true
	return Object.keys(changes).length > 0 ? changes : undefined
}

/**
 * Changing a task: the form filled in with what it does now, then what saving would confirm, then
 * Save. With `source` (a change a run suggested, or one held during a run) it starts at the second
 * step, since there is nothing to fill in.
 */
export function EditDialog({
	api,
	job,
	source,
	folders,
	onClose,
	onAskNamzu,
	returnFocus,
}: {
	api: Bridge
	job: ScheduleJobSummaryAnswer
	source?: Exclude<ScheduleEditSource, { changes: ScheduleEditChanges }>
	folders: readonly EditFolder[]
	onClose: () => void
	/** Change it by talking it over instead, in a new conversation. */
	onAskNamzu: () => void
	returnFocus: () => HTMLElement | null
}) {
	const [detail, setDetail] = useState<ScheduleJobDetailAnswer>()
	const [unread, setUnread] = useState<string>()
	const [start, setStart] = useState<Fields>()
	const [fields, setFields] = useState<Fields>()
	const [services, setServices] = useState<readonly { value: string; label: string }[]>([])
	const [picked, setPicked] = useState<string>()
	const [asked, setAsked] = useState<ScheduleEditSource | undefined>(source)
	const [shown, setShown] = useState<EditReview>()
	const [working, setWorking] = useState(false)
	const [refusal, setRefusal] = useState<string>()
	const first = useRef<HTMLElement | null>(null)
	const back = useRef<HTMLButtonElement>(null)

	useEffect(() => {
		if (source) return
		let current = true
		void (api.scheduleJob?.(job.id) ?? Promise.resolve(null)).then(
			(answer) => {
				if (!current) return
				if (!answer) return setUnread('This version of Namzu cannot read the task here.')
				setDetail(answer.job)
				setStart(startOf(answer.job))
				setFields(startOf(answer.job))
			},
			(error) => current && setUnread(plainErrorText(error, 'read this task')),
		)
		return () => {
			current = false
		}
	}, [api, job.id, source])

	const projectId = folders.find((item) => item.path === fields?.folder)?.projectId
	const asksModel = job.kind !== 'script'
	useEffect(() => {
		if (!projectId || !asksModel) return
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
	}, [api, projectId, asksModel])

	useEffect(() => {
		if (!asked) return
		let current = true
		setShown(undefined)
		setRefusal(undefined)
		void reviewScheduleEdit(api, job.id, asked).then((answer) => {
			if (current) setShown(answer)
		})
		return () => {
			current = false
		}
	}, [api, job.id, asked])
	// The review takes the keyboard on its way out, never on Save: a stray Enter changes nothing.
	useEffect(() => {
		if (asked && shown) back.current?.focus()
	}, [asked, shown])

	const changes = start && fields ? changesOf(start, fields) : undefined
	const problem =
		!fields || !start
			? 'Reading the task…'
			: changes === 'no-time'
				? 'Choose when it runs.'
				: fields.prompt !== start.prompt && !fields.prompt.trim()
					? 'Write what the task should do.'
					: changes
						? undefined
						: 'Change something first.'
	const next = () => {
		if (problem || !changes || changes === 'no-time') return
		setAsked({ changes })
	}
	const save = async () => {
		if (!asked || !shown?.ok || working) return
		setWorking(true)
		setRefusal(undefined)
		const result = await saveScheduleEdit(api, job.id, asked, shown.token, shown.at)
		setWorking(false)
		if (!result.ok) return setRefusal(result.message)
		notify(result.message || `Saved ${job.name}.`, { tone: 'success' })
		onClose()
	}
	const backToForm = () => {
		if (source) return onClose()
		setAsked(undefined)
		setShown(undefined)
		setRefusal(undefined)
	}
	const set = (change: Partial<Fields>) =>
		setFields((current) => (current ? { ...current, ...change } : current))
	const chooseFolder = async (value: string) => {
		if (value !== FOLDER_OTHER) return set({ folder: value })
		const chosen = await api.pickFolder?.().catch(() => null)
		if (!chosen) return
		setPicked(chosen)
		set({ folder: chosen })
	}

	const options = [...folders]
	for (const path of [start?.folder, picked])
		if (path && !options.some((item) => item.path === path))
			options.push({ path, name: lastPart(path) })
	const models = [...services]
	if (start?.model && !models.some((item) => item.value === start.model))
		models.unshift({ value: start.model, label: start.model })

	const unsupported = shown && !shown.ok && shown.unsupported
	return (
		<Dialog.Root open onOpenChange={(open) => !open && !working && onClose()}>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className={`dialog-popup schedule-howto ${asked ? 'schedule-review' : 'schedule-create'}`}
						initialFocus={source ? back : undefined}
						finalFocus={returnFocus}
					>
						<Dialog.Title className="dialog-title">
							{asked ? `Save the change to “${job.name}”?` : `Edit “${job.name}”`}
						</Dialog.Title>
						<Dialog.Description className="dialog-body">
							{asked
								? 'This is what the task will be. Saving confirms it.'
								: 'What you leave alone stays as it is, the task’s rules and limits included.'}
						</Dialog.Description>
						{asked ? (
							<>
								{!shown ? (
									<p className="schedule-quiet">Reading the change…</p>
								) : shown.ok ? (
									<pre
										className="schedule-review-text"
										data-schedule-review
										// A long text scrolls in its box, so it must be reachable by keyboard.
										// biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll region takes focus to scroll
										tabIndex={0}
									>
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
									{unsupported && (
										<button type="button" className="schedule-secondary" onClick={onAskNamzu}>
											Ask Namzu to change it
										</button>
									)}
									{refusal && !source && (
										<button
											type="button"
											className="schedule-secondary"
											disabled={working}
											// The same change, looked at again as the task is now.
											onClick={() => setAsked({ ...asked })}
										>
											Review again
										</button>
									)}
									<button
										ref={back}
										type="button"
										className="schedule-secondary"
										disabled={working}
										onClick={backToForm}
									>
										{source ? 'Cancel' : 'Back'}
									</button>
									<button
										type="button"
										className="schedule-primary"
										disabled={!shown?.ok || working}
										onClick={() => void save()}
									>
										{working ? 'Saving…' : 'Save'}
									</button>
								</div>
							</>
						) : !fields || !start || !detail ? (
							<>
								{unread ? (
									<p className="schedule-problem" role="alert">
										<TriangleAlertIcon aria-hidden="true" />
										{unread}
									</p>
								) : (
									<p className="schedule-quiet">Reading the task…</p>
								)}
								<div className="dialog-actions">
									{unread && (
										<button type="button" className="schedule-secondary" onClick={onAskNamzu}>
											Ask Namzu to change it
										</button>
									)}
									<button type="button" className="schedule-secondary" onClick={onClose}>
										Cancel
									</button>
								</div>
							</>
						) : (
							<form
								className="schedule-form"
								onSubmit={(event) => {
									event.preventDefault()
									next()
								}}
							>
								{asksModel &&
									(detail.promptTruncated ? (
										<p className="schedule-quiet">
											The instructions are too long to edit here. Ask Namzu to change them.
										</p>
									) : (
										<label className="schedule-field">
											<span>Instructions</span>
											<textarea
												ref={(node) => {
													first.current = node
												}}
												rows={6}
												value={fields.prompt}
												maxLength={8000}
												onChange={(event) => set({ prompt: event.target.value })}
											/>
										</label>
									))}
								<div className="schedule-field-row">
									<div className="schedule-field">
										<span>Frequency</span>
										<FieldSelect
											label="Frequency"
											value={fields.frequency}
											onChange={(next) => set({ frequency: next as Fields['frequency'] })}
										>
											{start.frequency === WATCHING && (
												<option value={WATCHING}>When what it watches changes</option>
											)}
											{FREQUENCIES.map((item) => (
												<option key={item.id} value={item.id}>
													{item.label}
												</option>
											))}
										</FieldSelect>
									</div>
									{fields.frequency === 'once' && (
										<label className="schedule-field">
											<span>Date</span>
											<input
												type="date"
												value={fields.date}
												onChange={(event) => set({ date: event.target.value })}
											/>
										</label>
									)}
									{fields.frequency === 'weekly' && (
										<div className="schedule-field">
											<span>Day</span>
											<FieldSelect
												label="Day"
												value={fields.weekday}
												onChange={(next) => set({ weekday: Number(next) })}
											>
												{WEEKDAYS.map((day, index) => (
													<option key={day} value={index}>
														{day}
													</option>
												))}
											</FieldSelect>
										</div>
									)}
									{!['hourly', 'custom', 'manual', WATCHING].includes(fields.frequency) && (
										<label className="schedule-field">
											<span>Time</span>
											<input
												type="time"
												value={fields.time}
												onChange={(event) => set({ time: event.target.value })}
											/>
										</label>
									)}
								</div>
								{fields.frequency === 'custom' && (
									<label className="schedule-field">
										<span>Schedule</span>
										<input
											type="text"
											value={fields.custom}
											placeholder="0 9 * * 1"
											onChange={(event) => set({ custom: event.target.value })}
										/>
										<small>
											A cron line (minute, hour, day, month, weekday) or a phrase such as every 30m.
										</small>
									</label>
								)}
								{job.workspace !== 'none' && (
									<div className="schedule-field">
										<span>Folder</span>
										<FieldSelect
											label="Folder"
											value={fields.folder}
											onChange={(next) => void chooseFolder(next)}
										>
											{options.map((item) => (
												<option key={item.path} value={item.path}>
													{item.name}
												</option>
											))}
											{api.pickFolder && (
												<option value={FOLDER_OTHER}>Choose another folder…</option>
											)}
										</FieldSelect>
									</div>
								)}
								{asksModel && models.length > 0 && (
									<div className="schedule-field">
										<span>Model</span>
										<FieldSelect
											label="Model"
											value={fields.model}
											onChange={(next) => set({ model: next })}
										>
											{!start.model && <option value="">As it is</option>}
											{models.map((item) => (
												<option key={item.value} value={item.value}>
													{item.label}
												</option>
											))}
										</FieldSelect>
									</div>
								)}
								{asksModel && (
									<div className="schedule-field">
										<span>Files</span>
										<FieldSelect
											label="Files"
											value={fields.access}
											onChange={(next) => set({ access: next as Fields['access'] })}
										>
											{!start.access && <option value="">Its own rules (unchanged)</option>}
											<option value="read-only">Read only</option>
											<option value="edit-in-folder">Can change files in the folder</option>
										</FieldSelect>
										{!start.access && fields.access && (
											<small>This replaces the task’s own rules.</small>
										)}
									</div>
								)}
								<label className="schedule-check">
									<input
										type="checkbox"
										checked={fields.notifyFinished}
										onChange={(event) => set({ notifyFinished: event.target.checked })}
									/>
									<span>Tell me when a run finishes</span>
								</label>
								{detail.runsIn && (
									<label className="schedule-check">
										<input
											type="checkbox"
											checked={fields.newChat}
											onChange={(event) => set({ newChat: event.target.checked })}
										/>
										<span>Start each run in a new conversation</span>
									</label>
								)}
								{detail.expiresAt && (
									<label className="schedule-check">
										<input
											type="checkbox"
											checked={fields.noEndDate}
											onChange={(event) => set({ noEndDate: event.target.checked })}
										/>
										<span>
											Remove the end date (
											{new Date(detail.expiresAt).toLocaleDateString(undefined, {
												dateStyle: 'medium',
											})}
											)
										</span>
									</label>
								)}
								<div className="dialog-actions">
									<button
										type="button"
										className="schedule-link schedule-edit-ask"
										onClick={onAskNamzu}
									>
										Ask Namzu to change it
									</button>
									<button type="button" className="schedule-secondary" onClick={onClose}>
										Cancel
									</button>
									<button
										type="submit"
										className="schedule-primary"
										disabled={!!problem}
										title={problem}
									>
										Review change
									</button>
								</div>
							</form>
						)}
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
