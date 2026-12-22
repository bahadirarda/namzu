import { useEffect, useSyncExternalStore } from 'react'
import type { DesktopApi } from '../shared/protocol.js'
import type {
	ScheduleActionName,
	ScheduleCreateRequest,
	ScheduleEditSource,
	ScheduleJobsView,
	ScheduleServiceAnswer,
} from '../shared/schedule-protocol.js'
import { plainErrorText } from './plain-error.js'
import { railMark } from './schedule-model.js'
import { viewState } from './view-state.js'

/**
 * The renderer's one view of the schedule: the job list and the service state. The sidebar's mark and
 * the Scheduled page read the same snapshot, so a pause on the page clears the mark at once. It reads
 * only (`scheduleJobs`, `scheduleService`); the actions go through `runScheduleAction`, which asks the
 * engine and then reads again. Nothing here starts a scheduler.
 */

type Bridge = Pick<
	DesktopApi,
	| 'scheduleJobs'
	| 'scheduleService'
	| 'scheduleAction'
	| 'scheduleServiceSet'
	| 'scheduleCreate'
	| 'scheduleConfirmReview'
	| 'scheduleConfirm'
	| 'scheduleAsk'
	| 'scheduleAnswer'
	| 'scheduleEditReview'
	| 'scheduleEditSave'
	| 'scheduleEditDrop'
	| 'scheduleBackgroundAnswer'
>

export interface ScheduleSnapshot {
	/** Undefined until the first answer; false when the engine cannot say (no screen, no mark). */
	supported: boolean | undefined
	jobs: ScheduleJobsView | undefined
	service: ScheduleServiceAnswer | null | undefined
	error: string | undefined
	loaded: boolean
}

/**
 * Whether the engine answered last time, kept for the next start. The sidebar draws its Scheduled row on the
 * first frame from this, so the rows under it do not move down when the first answer arrives.
 */
const REMEMBERED_KEY = 'namzu.schedule-supported'
function rememberedSupport(): boolean | undefined {
	try {
		const value = viewState.getItem(REMEMBERED_KEY)
		return value === 'true' ? true : value === 'false' ? false : undefined
	} catch {
		return undefined
	}
}
function remember(supported: boolean | undefined): void {
	if (supported === undefined) return
	try {
		viewState.setItem(REMEMBERED_KEY, String(supported))
	} catch {}
}

let snapshot: ScheduleSnapshot = {
	supported: rememberedSupport(),
	jobs: undefined,
	service: undefined,
	error: undefined,
	loaded: false,
}
const listeners = new Set<() => void>()
const set = (next: Partial<ScheduleSnapshot>) => {
	snapshot = { ...snapshot, ...next }
	if ('supported' in next) remember(next.supported)
	for (const l of listeners) l()
}

let latest = 0
/** The read on its way for each engine bridge, so a poll that falls due meanwhile joins it. */
const reading = new WeakMap<object, Promise<void>>()

/** Reads the list and the service again; only the newest read may answer. */
export function refreshSchedule(bridge: Partial<Bridge> | undefined): Promise<void> {
	const read = readSchedule(bridge)
	const key = bridge?.scheduleJobs
	if (!key) return read
	reading.set(key, read)
	void read.finally(() => {
		if (reading.get(key) === read) reading.delete(key)
	})
	return read
}

async function readSchedule(bridge: Partial<Bridge> | undefined): Promise<void> {
	if (!bridge?.scheduleJobs) return set({ supported: false, loaded: true })
	const mine = ++latest
	try {
		const [jobs, service] = await Promise.all([
			bridge.scheduleJobs(),
			bridge.scheduleService ? bridge.scheduleService().catch(() => null) : Promise.resolve(null),
		])
		if (mine !== latest) return
		if (jobs === null)
			return set({ supported: false, jobs: undefined, loaded: true, error: undefined })
		set({ supported: true, jobs, service, loaded: true, error: undefined })
	} catch (failure) {
		if (mine !== latest) return
		// An answer that fails keeps what was shown; the page says why it could not be refreshed.
		set({
			supported: snapshot.supported ?? true,
			loaded: true,
			error: plainErrorText(failure, 'read the scheduled tasks'),
		})
	}
}

/** The sidebar's mark: a run waits for the person, or a task failed. Drawn only where the engine answers. */
export const scheduleMark = (s: ScheduleSnapshot): boolean =>
	s.supported === true && railMark(s.jobs?.jobs)

export interface ActionResult {
	ok: boolean
	message: string
}

/** One action on one job through the engine's own rules, then a fresh read. A refusal is a result, not a throw. */
export async function runScheduleAction(
	bridge: Partial<Bridge> | undefined,
	action: ScheduleActionName,
	id: string,
): Promise<ActionResult> {
	if (!bridge?.scheduleAction)
		return { ok: false, message: 'This version of Namzu cannot change scheduled tasks from here.' }
	try {
		const answer = await bridge.scheduleAction(action, id)
		if (!answer)
			return {
				ok: false,
				message: 'This version of Namzu cannot change scheduled tasks from here.',
			}
		await refreshSchedule(bridge)
		return { ok: answer.ok, message: answer.message }
	} catch (failure) {
		return { ok: false, message: plainErrorText(failure, 'change the scheduled task') }
	}
}

/**
 * Turns the optional schedule service on or off through the engine, then reads again. `repair` makes it
 * again from nothing and checks that it came up. A refusal is a result.
 */
export async function setScheduleService(
	bridge: Partial<Bridge> | undefined,
	enabled: boolean,
	repair = false,
): Promise<ActionResult> {
	const unsupported = {
		ok: false,
		message: 'This version of Namzu cannot change the schedule service from here.',
	}
	if (!bridge?.scheduleServiceSet) return unsupported
	try {
		const answer = await bridge.scheduleServiceSet(enabled, repair || undefined)
		if (!answer) return unsupported
		await refreshSchedule(bridge)
		return { ok: answer.ok, message: answer.message }
	} catch (failure) {
		return { ok: false, message: plainErrorText(failure, 'change the schedule service') }
	}
}

export type CreateResult =
	| { ok: true; id: string; name: string; message: string }
	| { ok: false; message: string }

/** Makes one task from the Set up manually form; it waits for the person's confirmation. A refusal is a result. */
export async function createScheduleJob(
	bridge: Partial<Bridge> | undefined,
	request: ScheduleCreateRequest,
): Promise<CreateResult> {
	const unsupported = {
		ok: false as const,
		message: 'This version of Namzu cannot set up a task from here.',
	}
	if (!bridge?.scheduleCreate) return unsupported
	try {
		const answer = await bridge.scheduleCreate(request)
		if (!answer) return unsupported
		await refreshSchedule(bridge)
		if (!answer.ok || !answer.id) return { ok: false, message: answer.message }
		return { ok: true, id: answer.id, name: answer.name ?? request.name, message: answer.message }
	} catch (failure) {
		return { ok: false, message: plainErrorText(failure, 'set up the task') }
	}
}

export type ConfirmReview =
	| { ok: true; name?: string; review: string; token: string }
	| { ok: false; message: string }

/** What the engine will show the person before a confirmation: the task as it will run, and a token for it. */
export async function reviewScheduleConfirm(
	bridge: Partial<Bridge> | undefined,
	id: string,
): Promise<ConfirmReview> {
	const unsupported = {
		ok: false as const,
		message: 'This version of Namzu cannot confirm a task from here.',
	}
	if (!bridge?.scheduleConfirmReview) return unsupported
	try {
		const answer = await bridge.scheduleConfirmReview(id)
		if (!answer) return unsupported
		if (!answer.ok || !answer.review || !answer.token)
			return { ok: false, message: answer.message || 'This task cannot be confirmed now.' }
		return {
			ok: true,
			...(answer.name ? { name: answer.name } : {}),
			review: answer.review,
			token: answer.token,
		}
	} catch (failure) {
		return { ok: false, message: plainErrorText(failure, 'read this task') }
	}
}

/** Confirms the task the review described, then reads again. A refusal is a result. */
export async function confirmScheduleJob(
	bridge: Partial<Bridge> | undefined,
	id: string,
	token: string,
): Promise<ActionResult> {
	if (!bridge?.scheduleConfirm)
		return { ok: false, message: 'This version of Namzu cannot confirm a task from here.' }
	try {
		const answer = await bridge.scheduleConfirm(id, token)
		if (!answer)
			return { ok: false, message: 'This version of Namzu cannot confirm a task from here.' }
		await refreshSchedule(bridge)
		return { ok: answer.ok, message: answer.message }
	} catch (failure) {
		return { ok: false, message: plainErrorText(failure, 'confirm this task') }
	}
}

export type EditReview =
	| { ok: true; review: string; token: string; at: string }
	/** `unsupported`: this engine cannot change a task from here at all. */
	| { ok: false; message: string; unsupported?: true }

const CANNOT_EDIT = 'This version of Namzu cannot change a task from here.'

/** What saving a change would confirm. Nothing is written. */
export async function reviewScheduleEdit(
	bridge: Partial<Bridge> | undefined,
	id: string,
	source: ScheduleEditSource,
): Promise<EditReview> {
	const unsupported = { ok: false as const, message: CANNOT_EDIT, unsupported: true as const }
	if (!bridge?.scheduleEditReview) return unsupported
	try {
		const answer = await bridge.scheduleEditReview(id, source)
		if (!answer) return unsupported
		if (!answer.ok || !answer.review || !answer.token || !answer.at)
			return { ok: false, message: answer.message || 'This change cannot be saved.' }
		return { ok: true, review: answer.review, token: answer.token, at: answer.at }
	} catch (failure) {
		return { ok: false, message: plainErrorText(failure, 'read this change') }
	}
}

/** Saves the reviewed change, then reads again. A refusal is a result. */
export async function saveScheduleEdit(
	bridge: Partial<Bridge> | undefined,
	id: string,
	source: ScheduleEditSource,
	token: string,
	at: string,
): Promise<ActionResult> {
	if (!bridge?.scheduleEditSave) return { ok: false, message: CANNOT_EDIT }
	try {
		const answer = await bridge.scheduleEditSave(id, source, token, at)
		if (!answer) return { ok: false, message: CANNOT_EDIT }
		await refreshSchedule(bridge)
		return { ok: answer.ok, message: answer.message }
	} catch (failure) {
		return { ok: false, message: plainErrorText(failure, 'save this change') }
	}
}

/** Discards a suggested or waiting change. The task itself stays as it is. */
export async function dropScheduleEdit(
	bridge: Partial<Bridge> | undefined,
	id: string,
	source: ScheduleEditSource,
): Promise<ActionResult> {
	if (!bridge?.scheduleEditDrop) return { ok: false, message: CANNOT_EDIT }
	try {
		const answer = await bridge.scheduleEditDrop(id, source)
		if (!answer) return { ok: false, message: CANNOT_EDIT }
		await refreshSchedule(bridge)
		return { ok: answer.ok, message: answer.message }
	} catch (failure) {
		return { ok: false, message: plainErrorText(failure, 'discard this change') }
	}
}

const subscribe = (l: () => void) => {
	listeners.add(l)
	return () => listeners.delete(l)
}
const read = () => snapshot

/** Slow while only the sidebar's mark needs it, quick while the page is open. */
const IDLE_MS = 30_000
const OPEN_MS = 5_000

/** One timer and one focus listener for everything that shows the schedule of one bridge. */
interface Poller {
	bridge: Partial<Bridge>
	/** How often each user needs it read. */
	users: Map<symbol, number>
	every?: number
	timer?: ReturnType<typeof setInterval>
	focus: () => void
}
const pollers = new Map<object, Poller>()

function poll(bridge: Partial<Bridge> | undefined): void {
	const key = bridge?.scheduleJobs
	if (!key || !reading.has(key)) void refreshSchedule(bridge)
}

/** Sets the timer to the quickest pace any user asks for. */
function pace(poller: Poller): void {
	const every = Math.min(...poller.users.values())
	if (every === poller.every) return
	clearInterval(poller.timer)
	poller.every = every
	poller.timer = setInterval(() => poll(poller.bridge), every)
}

function watchSchedule(bridge: Partial<Bridge> | undefined, every: number): () => void {
	const key = bridge?.scheduleJobs
	poll(bridge)
	if (!bridge || !key) return () => undefined
	let poller = pollers.get(key)
	if (!poller) {
		const made: Poller = { bridge, users: new Map(), focus: () => poll(made.bridge) }
		poller = made
		pollers.set(key, made)
		window.addEventListener('focus', made.focus)
	}
	const mine = poller
	const user = Symbol('schedule user')
	mine.users.set(user, every)
	pace(mine)
	return () => {
		mine.users.delete(user)
		if (mine.users.size > 0) return pace(mine)
		clearInterval(mine.timer)
		window.removeEventListener('focus', mine.focus)
		pollers.delete(key)
	}
}

/**
 * The snapshot, kept fresh while a component uses it. A new user reads at once, and the window
 * coming back into focus reads again.
 */
export function useSchedule(bridge: Partial<Bridge> | undefined, open = false): ScheduleSnapshot {
	const value = useSyncExternalStore(subscribe, read, read)
	useEffect(() => watchSchedule(bridge, open ? OPEN_MS : IDLE_MS), [bridge, open])
	return value
}

/** For tests: forget everything read. */
export function resetScheduleStore(): void {
	latest++
	snapshot = {
		supported: undefined,
		jobs: undefined,
		service: undefined,
		error: undefined,
		loaded: false,
	}
	for (const l of listeners) l()
}
