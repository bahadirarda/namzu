/**
 * The Scheduled screen's four actions over the desktop host: pause, resume, run now and delete. The
 * rules live in `schedule/commands/lifecycle.ts` (`pauseJob`, `queueRunNow`, `performRemove`), the
 * same functions the terminal commands call, so the claim on a job, the confirmation digest and the
 * permission floor mean what they mean there. This file only validates the request and answers in a
 * fixed shape.
 *
 * Narrow by construction: every method takes exactly `{ id }` (delete also `unconfirmed: true`, which
 * removes only a task still as it was created), the id has to be a UUID and has to name a job file
 * that exists, a Pal host refuses, and nothing here starts a scheduler. A job that
 * has not been confirmed (or changed since) cannot be resumed or run from here; the answer says to
 * confirm it on the page first (see `namzu/schedule/confirm`). Deleting a job with a run in progress, a
 * run waiting for an answer or a result still being delivered is refused until that has finished.
 * No answer carries a terminal command.
 */

import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { NamzuCliConfig } from '../config/schema.js'
import { PROVIDER_REGISTRY } from '../integrations/providers/index.js'
import { namzuHomePath } from '../integrations/state/home.js'
import type { Formatter } from '../output/formatter.js'
import { JobRequestError, buildJob, confirmJob } from '../schedule/build.js'
import { confirmJobFromDesktop, confirmationReview } from '../schedule/commands/add.js'
import { pauseJob, performRemove, queueRunNow } from '../schedule/commands/lifecycle.js'
import { installCommand, uninstallCommand } from '../schedule/commands/service.js'
import { type SchedulePaths, schedulePaths } from '../schedule/paths.js'
import { computeProjectDigest } from '../schedule/store/digest.js'
import { appendHistory } from '../schedule/store/history.js'
import {
	confirmationHolds,
	createJob,
	discardNewJob,
	jobSecurityDigest,
	readJob,
} from '../schedule/store/jobs.js'
import { TIME_OVER_NOTE, readState } from '../schedule/store/state.js'
import { movedWatchPin } from '../schedule/watch/connector.js'
import { daemonCameUp, serviceReason } from './desktop-host-schedule-service.js'
import { SCHEDULE_JOB_ID, settingsChanges } from './desktop-host-schedule.js'
import type { CommandContext } from './types.js'

export interface ScheduleActionAnswer {
	v: 1
	ok: boolean
	/** One plain line for the person: what was done, or why it was not. */
	message: string
	/** The job's state after the step, when it has one. */
	state?: string
}

export const SCHEDULE_ACTION_METHODS = [
	'namzu/schedule/pause',
	'namzu/schedule/resume',
	'namzu/schedule/run',
	'namzu/schedule/delete',
] as const

/** The one switch for the optional schedule service: install it or remove it, through the terminal command's own code. */
export const SCHEDULE_SERVICE_SET_METHOD = 'namzu/schedule/service/set'

/**
 * The "Set up manually" form: one task, built by the same rules as `namzu schedule add` and written
 * waiting for confirmation, so the person reads and confirms what will run (the confirm methods
 * below) before it does anything.
 */
export const SCHEDULE_CREATE_METHOD = 'namzu/schedule/create'
export const SCHEDULE_CREATE_ACCESS = ['read-only', 'edit-in-folder'] as const

export interface ScheduleCreateAnswer {
	v: 1
	ok: boolean
	message: string
	/** The new task, waiting for confirmation; absent when nothing was created. */
	id?: string
	name?: string
}

/**
 * Confirming a held or unconfirmed task is a person's act. The review method answers with exactly what
 * the terminal confirmation shows (the preview, the script as it runs, the prompt, what changed) and a
 * token over it and the job's digest; the confirm method takes that token back and refuses when the job
 * is not what was shown. The desktop app calls the confirm method only from the person's click.
 */
export const SCHEDULE_CONFIRM_REVIEW_METHOD = 'namzu/schedule/confirm/review'
export const SCHEDULE_CONFIRM_METHOD = 'namzu/schedule/confirm'

export interface ScheduleConfirmReviewAnswer {
	v: 1
	ok: boolean
	message: string
	name?: string
	/** What the person reads before confirming, as plain text. */
	review?: string
	/** Sent back to confirm; it covers what was shown and the job's revision. */
	token?: string
}

interface ActionDeps {
	pal: () => boolean
	home?: string
	/** The limits a new task is built with (the host's settings); absent: the built-in defaults. */
	config?: () => Pick<NamzuCliConfig, 'limits'>
	/** Whether the daemon came up after an install (tests); default waits for its heartbeat. */
	daemonCameUp?: (paths: SchedulePaths, since: number) => Promise<boolean>
	/** Why the installed service is not running (tests); default asks the system's task list. */
	reason?: (paths: SchedulePaths) => Promise<string | undefined>
	/**
	 * The model new conversations open on (the host's saved choice, or the service it found on its
	 * own), as `provider/model`. A task made by hand with no model of its own takes this one.
	 */
	defaultModel?: () => Promise<string | undefined>
}

/**
 * The lifecycle code words its refusals for a terminal, with the command to run. Desktop never shows a
 * terminal command, so those clauses become what the person does in the app.
 */
export function withoutCommands(message: string): string {
	return message
		.replace(
			/; confirm it with `namzu schedule confirm [^`]*`/g,
			'; confirm it on the Scheduled tasks page first',
		)
		.replace(
			/; run namzu schedule confirm [\w.-]+ to confirm it again/g,
			'; review and confirm it on the Scheduled tasks page',
		)
		.replace(/; resume it with namzu schedule resume [\w.-]+/g, '; turn it on again')
		.replace(
			/; run namzu schedule confirm [\w.-]+/g,
			'; review and confirm it on the Scheduled tasks page',
		)
		.replace(
			/No schedule service is answering\. Run it from a terminal: namzu schedule run .*$/s,
			'Nothing is running scheduled tasks right now. Try again in a moment; if it stays like this, restart Namzu.',
		)
		.replace(
			/; pass --model <provider>\/<model> or pick one in namzu first/g,
			'. Sign in to a model service in Namzu first, then try again',
		)
		.replace(/ follow it with `namzu schedule history [^`]*`\./g, ' its runs show on this page.')
		.replace(
			/unmatched: allow with execution on the host lets .*$/s,
			'This task may run any call without asking, which only the terminal can confirm. Change it there.',
		)
		.replace(
			/ \(the job's expiry; give a new one with expires, or never to remove it\)/g,
			' (the task’s end date; remove the end date, or change it in the terminal)',
		)
		.replace(
			/; name it again with --deliver-to/g,
			'; this task hands its results to a conversation in its own folder, so keep that folder',
		)
		.replace(/(^|\s)--when:/g, '$1The schedule:')
		.replace(/(^|\s)--watch:/g, '$1The watch:')
		.replace(/(^|\s)--model\b/g, '$1the model')
}

/** The preview as a person in Desktop reads it: the one terminal command it names is dropped, its sentence stays. */
function reviewText(
	shown: ReturnType<typeof confirmationReview>,
	settings: readonly string[],
): string {
	return [
		...(shown.watch
			? [
					`The tool server this task watches changed since it was confirmed. Confirming accepts it as it is now: ${shown.watch.serverSummary}.`,
				]
			: []),
		...(settings.length > 0
			? [
					`The folder’s Namzu settings changed since you confirmed this task: ${settings.join(', ')}. Confirming accepts them as they are now.`,
				]
			: []),
		...shown.sections,
		...(shown.warning ? [shown.warning] : []),
	]
		.join('\n\n')
		.replace(/ \(namzu send schedule:[^)]*\)/g, '')
}

function jobIdOf(params: unknown): string {
	if (!params || typeof params !== 'object' || Array.isArray(params))
		throw new Error('Invalid schedule request.')
	const record = params as Record<string, unknown>
	if (Object.keys(record).some((key) => key !== 'id')) throw new Error('Invalid schedule request.')
	const id = record.id
	if (typeof id !== 'string' || !SCHEDULE_JOB_ID.test(id)) throw new Error('Invalid job id.')
	return id
}

function confirmToken(
	job: NonNullable<ReturnType<typeof readJob>>,
	review: string,
	watch?: { serverDigest: string },
): string {
	// The folder's settings are pinned by confirming, so the token covers them as they were shown.
	const settings = job.workspace === 'none' ? null : computeProjectDigest(job.folder.canonical)
	return createHash('sha256')
		.update(
			JSON.stringify([
				job.id,
				job.revision,
				jobSecurityDigest(job),
				review,
				settings,
				watch?.serverDigest ?? null,
			]),
		)
		.digest('hex')
}

export function createDesktopScheduleActions(deps: ActionDeps) {
	/** The id, checked, with the paths it lives under and the job it names (which must exist). */
	const target = (params: unknown) => {
		const id = jobIdOf(params)
		if (deps.pal()) throw new Error('Pals do not change the host schedule.')
		const paths: SchedulePaths = schedulePaths(namzuHomePath(deps.home))
		let job: ReturnType<typeof readJob>
		try {
			job = readJob(paths, id)
		} catch {
			throw new Error('This job cannot be read.')
		}
		if (!job || job.id !== id) throw new Error('No such job.')
		return { paths, job }
	}
	const answer = (step: {
		ok: boolean
		message: string
		state?: string
	}): ScheduleActionAnswer => ({
		v: 1,
		ok: step.ok,
		message: withoutCommands(step.message),
		...(step.state ? { state: step.state } : {}),
	})
	return {
		methods: {
			/**
			 * Installs or removes the schedule service for this home. It calls the same `installCommand` and
			 * `uninstallCommand` the terminal runs, with a formatter that keeps the lines instead of printing
			 * them, so the service starts this engine's own bundled entry point (never a global namzu) and
			 * the supervisor rules, refusals and the index stay one piece of code. Removing keeps jobs and history.
			 */
			[SCHEDULE_SERVICE_SET_METHOD]: async (
				params?: Record<string, unknown>,
			): Promise<ScheduleActionAnswer> => {
				if (!params || typeof params !== 'object' || Array.isArray(params))
					throw new Error('Invalid schedule service request.')
				if (
					Object.keys(params).some((key) => key !== 'enabled' && key !== 'repair') ||
					typeof params.enabled !== 'boolean' ||
					(params.repair !== undefined && typeof params.repair !== 'boolean') ||
					(params.repair === true && params.enabled !== true)
				)
					throw new Error('Invalid schedule service request.')
				if (deps.pal()) throw new Error('Pals do not change the host schedule.')
				const home = namzuHomePath(deps.home)
				const paths: SchedulePaths = schedulePaths(home)
				const enabled = params.enabled
				const repair = params.repair === true
				const lines: string[] = []
				const errors: string[] = []
				const textOf = (value: unknown): string =>
					value && typeof value === 'object' && 'text' in value
						? String((value as { text: unknown }).text)
						: ''
				const formatter: Formatter = {
					name: 'text',
					print: (data) => {
						const t = textOf(data)
						if (t) lines.push(t)
					},
					info: (message) => void lines.push(message),
					error: (payload) => void errors.push(payload.message),
				}
				const ctx = { formatter, config: {} } as unknown as CommandContext
				const remove = () =>
					uninstallCommand(ctx, ['--home', home, '--keep-data', '--interrupt-runs'])
				let code: number
				const startedAt = Date.now()
				try {
					// Repair starts from nothing: the old task is removed, then made again and checked.
					if (repair) await remove()
					code = enabled ? await installCommand(ctx, ['--home', home]) : await remove()
				} catch (error) {
					return answer({
						ok: false,
						message: `Could not change the schedule service: ${error instanceof Error ? error.message : String(error)}`,
					})
				}
				if (code === 0 && enabled) {
					// An install that made a task is not a service until its daemon answers. A task the
					// system refuses to start is taken out again, so the page never claims what is not so.
					const up = await (
						deps.daemonCameUp ??
						((at, since) => daemonCameUp(at, undefined, undefined, undefined, since))
					)(paths, startedAt)
					if (!up) {
						let reason: string | undefined
						try {
							reason = await (deps.reason ?? ((at) => serviceReason(at)))(paths)
						} catch {
							reason = undefined
						}
						try {
							await remove()
						} catch {}
						return answer({
							ok: false,
							message: `Background runs could not be started: ${reason ?? 'the system did not start the background service in time'}. Tasks still run while Namzu is open.`,
						})
					}
				}
				if (code === 0)
					return answer({
						ok: true,
						message: enabled
							? repair
								? 'Background runs are working again.'
								: 'Tasks will now also run when Namzu is closed.'
							: 'The schedule service is off. Tasks run while Namzu is open.',
					})
				const why = (errors[0] ?? lines[0] ?? '').split('\n')[0] ?? ''
				return answer({
					ok: false,
					message: `Could not ${enabled ? 'turn on' : 'turn off'} the schedule service${why ? `: ${why}` : '.'}`,
				})
			},
			[SCHEDULE_CREATE_METHOD]: async (
				params?: Record<string, unknown>,
			): Promise<ScheduleCreateAnswer> => {
				if (deps.pal()) throw new Error('Pals do not change the host schedule.')
				if (!params || typeof params !== 'object' || Array.isArray(params))
					throw new Error('Invalid schedule request.')
				const allowed = ['name', 'prompt', 'when', 'folder', 'access', 'model']
				if (Object.keys(params).some((key) => !allowed.includes(key)))
					throw new Error('Invalid schedule request.')
				const { name, prompt, when, folder, access } = params
				if (
					typeof name !== 'string' ||
					typeof prompt !== 'string' ||
					typeof when !== 'string' ||
					typeof folder !== 'string' ||
					!(SCHEDULE_CREATE_ACCESS as readonly unknown[]).includes(access)
				)
					throw new Error('Invalid schedule request.')
				const { model } = params
				if (model !== undefined && (typeof model !== 'string' || model.length > 200))
					throw new Error('Invalid schedule request.')
				if (name.length > 64 || when.length > 200 || prompt.length > 8_000)
					throw new Error('Invalid schedule request.')
				const paths: SchedulePaths = schedulePaths(namzuHomePath(deps.home))
				const refuse = (message: string): ScheduleCreateAnswer => ({
					v: 1,
					ok: false,
					message: withoutCommands(message),
				})
				try {
					if (!prompt.trim()) return refuse('Write what the task should do.')
					if (!isAbsolute(folder)) return refuse('Choose a folder for the task to work in.')
					const now = new Date()
					// The task's model: the one chosen on the form, else the one new conversations open on
					// (a subscription sign-in counts), else the saved preferences file.
					let jobModel = typeof model === 'string' && model.trim() ? model.trim() : undefined
					if (!jobModel) {
						try {
							const chosen = await deps.defaultModel?.()
							// A service the schedule cannot pin falls through to the preferences file.
							jobModel =
								chosen && (chosen.split('/')[0] ?? '') in PROVIDER_REGISTRY ? chosen : undefined
						} catch {
							jobModel = undefined
						}
					}
					const built = buildJob(
						{
							name,
							prompt,
							when,
							folder,
							...(jobModel ? { model: jobModel } : {}),
							permissions: { preset: access as 'read-only' | 'edit-in-folder', unmatched: 'park' },
							createdBy: { surface: 'tool' },
						},
						{ paths, config: deps.config?.() ?? {}, now },
					)
					const job = createJob(paths, confirmJob(built, 'cli-noninteractive', now))
					appendHistory(paths, job.id, {
						v: 1,
						kind: 'job',
						at: now.toISOString(),
						action: 'created',
						by: 'desktop',
					})
					return {
						v: 1,
						ok: true,
						message: `Created ${job.name}. Read it and confirm it before it runs.`,
						id: job.id,
						name: job.name,
					}
				} catch (error) {
					if (error instanceof JobRequestError) return refuse(error.message)
					return refuse(
						`Could not create the task: ${error instanceof Error ? error.message : String(error)}`,
					)
				}
			},
			[SCHEDULE_CONFIRM_REVIEW_METHOD]: async (
				params?: Record<string, unknown>,
			): Promise<ScheduleConfirmReviewAnswer> => {
				const { paths, job } = target(params)
				const settings = settingsChanges(job)
				const moved =
					(job.state === 'active' || job.state === 'paused') && movedWatchPin(job) !== undefined
				if (
					job.state !== 'pending-confirmation' &&
					confirmationHolds(job) &&
					!settings.length &&
					!moved
				)
					return { v: 1, ok: false, message: `${job.name} is already confirmed.` }
				try {
					const shown = confirmationReview(paths, job)
					const review = reviewText(shown, settings)
					return {
						v: 1,
						ok: true,
						message: '',
						name: job.name,
						review,
						token: confirmToken(job, review, shown.watch),
					}
				} catch (error) {
					if (error instanceof JobRequestError)
						return { v: 1, ok: false, message: error.message, name: job.name }
					throw error
				}
			},
			[SCHEDULE_CONFIRM_METHOD]: async (
				params?: Record<string, unknown>,
			): Promise<ScheduleActionAnswer> => {
				const token = params && typeof params === 'object' ? params.token : undefined
				if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token))
					throw new Error('Invalid schedule request.')
				const { paths, job } = target(
					Object.fromEntries(Object.entries(params ?? {}).filter(([key]) => key !== 'token')),
				)
				try {
					const shown = confirmationReview(paths, job)
					const review = reviewText(shown, settingsChanges(job))
					if (confirmToken(job, review, shown.watch) !== token)
						return answer({
							ok: false,
							message: `${job.name} changed since you looked at it. Review it again before confirming.`,
						})
					const next = confirmJobFromDesktop(paths, job, shown.watch)
					return answer({
						ok: true,
						message:
							next.state === 'expired'
								? `${next.name} is confirmed. ${TIME_OVER_NOTE}`
								: next.state === 'paused'
									? `${next.name} is confirmed. It is still switched off.`
									: `${next.name} is confirmed.`,
						state: next.state,
					})
				} catch (error) {
					if (error instanceof JobRequestError) return answer({ ok: false, message: error.message })
					return answer({
						ok: false,
						message: `Could not confirm ${job.name}: ${error instanceof Error ? error.message : String(error)}`,
					})
				}
			},
			'namzu/schedule/pause': async (params?: Record<string, unknown>) => {
				const { paths, job } = target(params)
				return answer(pauseJob(paths, job, false))
			},
			'namzu/schedule/resume': async (params?: Record<string, unknown>) => {
				const { paths, job } = target(params)
				return answer(pauseJob(paths, job, true))
			},
			'namzu/schedule/run': async (params?: Record<string, unknown>) => {
				const { paths, job } = target(params)
				return answer(await queueRunNow(paths, job))
			},
			'namzu/schedule/delete': async (params?: Record<string, unknown>) => {
				const { unconfirmed, ...named } = params ?? {}
				if (unconfirmed !== undefined && unconfirmed !== true)
					throw new Error('Invalid schedule request.')
				const { paths, job } = target(named)
				// The person cancelled a task they just made. What was confirmed meanwhile, anywhere, stays.
				if (unconfirmed) {
					if (!discardNewJob(paths, job.id))
						return answer({
							ok: false,
							message: `${job.name} was confirmed or changed after you made it, so it was kept. Delete it on its page if you do not want it.`,
						})
					appendHistory(paths, job.id, {
						v: 1,
						kind: 'job',
						at: new Date().toISOString(),
						action: 'removed',
						by: 'operator',
					})
					return answer({ ok: true, message: `Removed ${job.name}.` })
				}
				let state: ReturnType<typeof readState>
				try {
					state = readState(paths, job.id)
				} catch {
					return answer({
						ok: false,
						message: `${job.name} has a state file that cannot be read, so it cannot be deleted from here.`,
					})
				}
				if (state.activeRun || state.deliveryPending?.length) {
					return answer({
						ok: false,
						message:
							state.activeRun?.status === 'awaiting-approval'
								? `${job.name} has a run waiting for you. Answer or stop it on the task’s page, then delete the task.`
								: state.activeRun
									? `${job.name} is running. Delete it when the run has finished.`
									: `${job.name} still has a result to hand to its conversation. Try again in a moment.`,
					})
				}
				return answer(await performRemove(paths, job, state, false))
			},
		},
	}
}
