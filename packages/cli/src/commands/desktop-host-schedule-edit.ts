/**
 * Changing a scheduled task from the app. A request names only what the person changed, and it is
 * applied as `namzu schedule edit` applies those flags: everything it does not name (rules, script,
 * gate, budget, end date, notices) stays as the task has it. Nothing is written by the review; saving
 * takes the token of exactly what was shown, and confirms the task anew.
 *
 * The same two steps apply a change a run proposed, or one staged while a run was in progress.
 */

import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { NamzuCliConfig } from '../config/schema.js'
import { namzuHomePath } from '../integrations/state/home.js'
import { allowedRules } from '../schedule/allow-later.js'
import { JobRequestError } from '../schedule/build.js'
import {
	ADD_FLAGS,
	type BuiltEdit,
	buildEdit,
	confirmationSections,
	editChanges,
	saveEdit,
} from '../schedule/commands/add.js'
import { parseArgs } from '../schedule/commands/args.js'
import { type SchedulePaths, schedulePaths } from '../schedule/paths.js'
import { editArgvFor, proposalProblem } from '../schedule/self-host.js'
import { computeProjectDigest } from '../schedule/store/digest.js'
import { appendHistory } from '../schedule/store/history.js'
import { confirmationHolds, jobSecurityDigest, readJob } from '../schedule/store/jobs.js'
import { clearPendingEdit, readPendingEdit } from '../schedule/store/pending-edit.js'
import { isOpen, readProposals, removeProposal } from '../schedule/store/proposals.js'
import { TIME_OVER_NOTE, readState } from '../schedule/store/state.js'
import type { ScheduleJob } from '../schedule/types.js'
import { movedWatchPin } from '../schedule/watch/connector.js'
import { type ScheduleActionAnswer, withoutCommands } from './desktop-host-schedule-actions.js'
import { SCHEDULE_JOB_ID, settingsChanges } from './desktop-host-schedule.js'

export const SCHEDULE_EDIT_REVIEW_METHOD = 'namzu/schedule/edit/review'
export const SCHEDULE_EDIT_SAVE_METHOD = 'namzu/schedule/edit/save'
export const SCHEDULE_EDIT_DROP_METHOD = 'namzu/schedule/edit/drop'

/** What the edit form can change. A field left out stays as the task has it. */
export interface ScheduleEditChanges {
	prompt?: string
	/** A cron line, a phrase the schedule parser reads, or `manual`. */
	when?: string
	/** An absolute folder. */
	folder?: string
	/** `provider/model`. */
	model?: string
	/** Replaces the task's own rules with one of the two sets the form offers. */
	access?: 'read-only' | 'edit-in-folder'
	notifyFinished?: boolean
	/** Takes the end date off. */
	noEndDate?: true
	/** Each run a new conversation, or a turn in the one the task was made in. */
	newConversationEachRun?: boolean
}

export interface ScheduleEditReviewAnswer {
	v: 1
	ok: boolean
	/** The reason, when `ok` is false. */
	message: string
	name?: string
	/** What the person reads before saving, as plain text. */
	review?: string
	/** Sent back to save; it covers what was shown and the task's revision. */
	token?: string
	/** When the review was made; sent back to save, so both read a time such as "in 2h" alike. */
	at?: string
}

/** How long a review stays good to save. */
const REVIEW_GOOD_MS = 60 * 60_000
const EDIT_SPEC = [...ADD_FLAGS, 'pending!', 'expect-revision', 'runs-in']

/** Where the change comes from: the form, a run's proposal, or a change staged during a run. */
type Source =
	| { kind: 'changes'; changes: ScheduleEditChanges }
	| { kind: 'proposal'; proposal: string }
	| { kind: 'pending' }

const CHANGE_KEYS = [
	'prompt',
	'when',
	'folder',
	'model',
	'access',
	'notifyFinished',
	'noEndDate',
	'newConversationEachRun',
]

const invalid = (): Error => new Error('Invalid schedule edit request.')

function sourceOf(params: Record<string, unknown>): Source {
	const given = ['changes', 'proposal', 'pending'].filter((key) => params[key] !== undefined)
	if (given.length !== 1) throw invalid()
	if (given[0] === 'pending') {
		if (params.pending !== true) throw invalid()
		return { kind: 'pending' }
	}
	if (given[0] === 'proposal') {
		const id = params.proposal
		if (typeof id !== 'string' || !id || id.length > 100) throw invalid()
		return { kind: 'proposal', proposal: id }
	}
	const raw = params.changes
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid()
	const record = raw as Record<string, unknown>
	const keys = Object.keys(record)
	if (keys.length === 0 || keys.some((key) => !CHANGE_KEYS.includes(key))) throw invalid()
	const text = (key: string, max: number): boolean =>
		record[key] === undefined ||
		(typeof record[key] === 'string' && (record[key] as string).length <= max)
	if (
		!text('prompt', 8_000) ||
		!text('when', 200) ||
		!text('folder', 1_024) ||
		!text('model', 200) ||
		(record.access !== undefined &&
			record.access !== 'read-only' &&
			record.access !== 'edit-in-folder') ||
		(record.notifyFinished !== undefined && typeof record.notifyFinished !== 'boolean') ||
		(record.newConversationEachRun !== undefined &&
			typeof record.newConversationEachRun !== 'boolean') ||
		(record.noEndDate !== undefined && record.noEndDate !== true)
	)
		throw invalid()
	return { kind: 'changes', changes: record as ScheduleEditChanges }
}

/** The flags `schedule edit` takes for what the form changed. */
function argvOfChanges(job: ScheduleJob, changes: ScheduleEditChanges): string[] {
	const argv: string[] = []
	const script = job.runKind === 'script'
	if (changes.prompt !== undefined) {
		if (!changes.prompt.trim()) throw new JobRequestError('Write what the task should do.')
		argv.push(`--prompt=${changes.prompt}`)
	}
	if (changes.when !== undefined) {
		if (!changes.when.trim()) throw new JobRequestError('Choose when it runs.')
		argv.push(`--when=${changes.when}`)
	}
	if (changes.folder !== undefined) {
		if (job.workspace === 'none')
			throw new JobRequestError('This task has no project folder to change.')
		if (!isAbsolute(changes.folder))
			throw new JobRequestError('Choose a folder for the task to work in.')
		argv.push(`--folder=${changes.folder}`)
	}
	if (changes.model !== undefined) argv.push(`--model=${changes.model}`)
	if (changes.access !== undefined) {
		if (script) throw new JobRequestError('A script task’s rules are changed in the terminal.')
		// The choice is about files. Where the task runs stays, and a call no rule covers is never
		// given more room than it has: refused stays refused, and the rest waits for the person.
		argv.push(
			`--permissions=${changes.access}`,
			`--unmatched=${job.permissions.unmatched === 'deny' ? 'deny' : 'park'}`,
			`--execution=${job.permissions.execution}`,
		)
	}
	if (changes.notifyFinished !== undefined) argv.push(`--notify-finished=${changes.notifyFinished}`)
	if (changes.noEndDate) argv.push('--expires=never')
	if (changes.newConversationEachRun !== undefined)
		argv.push(`--runs-in=${changes.newConversationEachRun ? 'new' : 'same'}`)
	return argv
}

interface EditDeps {
	pal: () => boolean
	home?: string
	/** The limits the rebuilt task is read with (the host's settings); absent: the built-in defaults. */
	config?: () => Pick<NamzuCliConfig, 'limits'>
	now?: () => number
}

interface Prepared {
	built: BuiltEdit
	changes: string[]
	review: string
	token: string
}

export function createDesktopScheduleEdit(deps: EditDeps) {
	const now = () => new Date((deps.now ?? Date.now)())
	const target = (params: unknown, allowed: readonly string[]) => {
		if (!params || typeof params !== 'object' || Array.isArray(params)) throw invalid()
		const record = params as Record<string, unknown>
		if (Object.keys(record).some((key) => !allowed.includes(key))) throw invalid()
		const id = record.id
		if (typeof id !== 'string' || !SCHEDULE_JOB_ID.test(id)) throw new Error('Invalid job id.')
		if (deps.pal()) throw new Error('Pals do not change the host schedule.')
		const paths: SchedulePaths = schedulePaths(namzuHomePath(deps.home))
		let job: ReturnType<typeof readJob>
		try {
			job = readJob(paths, id)
		} catch {
			throw new Error('This job cannot be read.')
		}
		if (!job || job.id !== id) throw new Error('No such job.')
		return { paths, job, record }
	}

	const argvFor = (paths: SchedulePaths, job: ScheduleJob, source: Source, at: Date): string[] => {
		if (source.kind === 'changes') return argvOfChanges(job, source.changes)
		if (source.kind === 'proposal') {
			const proposal = readProposals(paths, job.id).find((p) => p.id === source.proposal)
			if (!proposal) throw new JobRequestError('That suggestion is no longer there.')
			if (!isOpen(proposal, job.revision))
				throw new JobRequestError(
					'The task changed after this was suggested, so it no longer applies. Discard it.',
				)
			const problem = proposalProblem(paths, deps.config?.() ?? {}, job, proposal.changes, at)
			if (problem) throw new JobRequestError(`This suggestion cannot be used: ${problem}`)
			return editArgvFor(proposal.changes)
		}
		const staged = readPendingEdit(paths, job.id)
		if (!staged) throw new JobRequestError('There is no waiting change any more.')
		if (staged.baseRevision !== job.revision)
			throw new JobRequestError(
				'The task was changed after this change was written, so it no longer applies. Discard it.',
			)
		if (readState(paths, job.id).activeRun)
			throw new JobRequestError('A run is still going. Review the change when it has ended.')
		if (staged.argv.some((word) => word.startsWith('--allow-unattended-host')))
			throw new JobRequestError(
				'This change lets the task run any call without asking, which only the terminal can confirm. Apply it there.',
			)
		return [...staged.argv]
	}

	const prepare = async (
		paths: SchedulePaths,
		job: ScheduleJob,
		source: Source,
		at: Date,
	): Promise<Prepared> => {
		// A task that no longer matches its confirmation is read and confirmed as it is first: a
		// save would otherwise confirm what was changed elsewhere without showing it as a change.
		if (
			job.confirmation
				? job.state === 'pending-confirmation' || !confirmationHolds(job)
				: job.state === 'active'
		)
			throw new JobRequestError(
				'This task was changed outside Namzu. Review and confirm it first, then edit it.',
			)
		const argv = argvFor(paths, job, source, at)
		const args = parseArgs(argv, EDIT_SPEC)
		if (args.unknown.length > 0)
			throw new JobRequestError('This change uses something this version does not know.')
		const built = await buildEdit(paths, deps.config?.() ?? {}, job, args, at)
		const candidate = built.candidate
		const changes = editChanges(paths, job, candidate, at)
		const shown = confirmationSections(paths, candidate, changes)
		const state = readState(paths, job.id)
		const moved = candidate.folder.canonical !== job.folder.canonical
		const settings = moved ? [] : settingsChanges(job)
		const kept = new Set(allowedRules(candidate).map((rule) => rule.key))
		const dropped = allowedRules(job).filter((rule) => !kept.has(rule.key))
		const review = [
			...(job.state === 'paused' ? ['This task is switched off and stays off.'] : []),
			...(state.activeRun?.status === 'awaiting-approval'
				? [
						moved
							? 'A run is waiting for you. It belongs to the old folder and cannot carry on after this change.'
							: 'A run is waiting for you. If you answer it after saving, it carries on under the changed task.',
					]
				: state.activeRun
					? ['A run is going. It finishes as it started; the change applies from the next run.']
					: []),
			...(movedWatchPin(job)
				? [
						'The tool server this task watches changed since it was confirmed. Saving accepts it as it is now.',
					]
				: []),
			...(settings.length > 0
				? [
						`The folder’s Namzu settings changed since you confirmed this task: ${settings.join(', ')}. Saving accepts them as they are now.`,
					]
				: []),
			...(dropped.length > 0
				? [
						`No longer allowed for later runs:\n${dropped.map((rule) => `  ${rule.words}`).join('\n')}`,
					]
				: []),
			...shown.sections,
			...(shown.warning ? [shown.warning] : []),
		]
			.join('\n\n')
			.replace(/ \(namzu send schedule:[^)]*\)/g, '')
		const token = createHash('sha256')
			.update(
				JSON.stringify([
					job.id,
					job.revision,
					jobSecurityDigest(candidate),
					candidate.notify,
					review,
					computeProjectDigest(candidate.folder.canonical),
				]),
			)
			.digest('hex')
		return { built, changes, review, token }
	}

	const refusal = (error: unknown): string =>
		error instanceof JobRequestError
			? withoutCommands(error.message)
			: `Could not change the task: ${withoutCommands(error instanceof Error ? error.message : String(error))}`

	return {
		methods: {
			[SCHEDULE_EDIT_REVIEW_METHOD]: async (
				params?: Record<string, unknown>,
			): Promise<ScheduleEditReviewAnswer> => {
				const { paths, job, record } = target(params, ['id', 'changes', 'proposal', 'pending'])
				const source = sourceOf(record)
				const at = now()
				try {
					const prepared = await prepare(paths, job, source, at)
					return {
						v: 1,
						ok: true,
						message: '',
						name: job.name,
						review: prepared.review,
						token: prepared.token,
						at: at.toISOString(),
					}
				} catch (error) {
					return { v: 1, ok: false, message: refusal(error), name: job.name }
				}
			},
			[SCHEDULE_EDIT_SAVE_METHOD]: async (
				params?: Record<string, unknown>,
			): Promise<ScheduleActionAnswer> => {
				const { paths, job, record } = target(params, [
					'id',
					'changes',
					'proposal',
					'pending',
					'token',
					'at',
				])
				const source = sourceOf(record)
				const { token } = record
				const reviewed = typeof record.at === 'string' ? Date.parse(record.at) : Number.NaN
				if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token) || Number.isNaN(reviewed))
					throw invalid()
				const saving = now()
				const age = saving.getTime() - reviewed
				if (age < -60_000 || age > REVIEW_GOOD_MS)
					return {
						v: 1,
						ok: false,
						message: 'You looked at this change a while ago. Review it again before saving.',
					}
				try {
					const prepared = await prepare(paths, job, source, new Date(reviewed))
					if (prepared.token !== token)
						return {
							v: 1,
							ok: false,
							message: `${job.name} changed since you looked at it. Review the change again.`,
						}
					const next = saveEdit(paths, job, prepared.built, prepared.changes, 'desktop', saving)
					if (source.kind === 'proposal') {
						removeProposal(paths, job.id, source.proposal)
						appendHistory(paths, job.id, {
							v: 1,
							kind: 'job',
							at: saving.toISOString(),
							action: 'proposal-accepted',
							by: 'desktop',
							detail: `proposal ${source.proposal}`,
						})
					}
					if (source.kind === 'pending') {
						clearPendingEdit(paths, job.id)
						appendHistory(paths, job.id, {
							v: 1,
							kind: 'job',
							at: saving.toISOString(),
							action: 'edit-staged-applied',
							by: 'desktop',
						})
					}
					return {
						v: 1,
						ok: true,
						message:
							next.state === 'expired'
								? `Saved ${next.name}. ${TIME_OVER_NOTE}`
								: next.state === 'paused'
									? `Saved ${next.name}. It is still switched off.`
									: `Saved ${next.name}.`,
						state: next.state,
					}
				} catch (error) {
					return { v: 1, ok: false, message: refusal(error) }
				}
			},
			/** Throws away a proposed or staged change. Nothing about the task changes. */
			[SCHEDULE_EDIT_DROP_METHOD]: async (
				params?: Record<string, unknown>,
			): Promise<ScheduleActionAnswer> => {
				const { paths, job, record } = target(params, ['id', 'proposal', 'pending'])
				const source = sourceOf(record)
				if (source.kind === 'changes') throw invalid()
				try {
					if (source.kind === 'proposal') removeProposal(paths, job.id, source.proposal)
					else clearPendingEdit(paths, job.id)
					appendHistory(paths, job.id, {
						v: 1,
						kind: 'job',
						at: now().toISOString(),
						action: source.kind === 'proposal' ? 'proposal-rejected' : 'edit-staged-dropped',
						by: 'desktop',
						...(source.kind === 'proposal' ? { detail: `proposal ${source.proposal}` } : {}),
					})
					return {
						v: 1,
						ok: true,
						message: `Discarded. ${job.name} stays as it is.`,
					}
				} catch (error) {
					return { v: 1, ok: false, message: refusal(error) }
				}
			},
		},
	}
}
