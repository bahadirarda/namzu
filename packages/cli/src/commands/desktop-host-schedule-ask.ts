/**
 * A scheduled run that stopped for a person, over the desktop host: what it
 * waits for, and the person's answer to it.
 *
 * The host does not continue the run itself. The answer goes to the scheduler
 * that owns this home, which carries the run on in a run child of its own, so
 * the task's rules, sandbox, folders, browser grant and model apply however
 * the app is set. Every answer names what the person was shown (`token`); one
 * that no longer matches is refused. No answer carries a terminal command.
 */

import { namzuHomePath } from '../integrations/state/home.js'
import { approvalWaitMs, nextTimeEndsWait } from '../schedule/approval.js'
import { ANSWER_TIMEOUT_MS, callEndpoint, readEndpoint } from '../schedule/daemon/endpoint.js'
import { sessionFacts, sessionLeaseLive } from '../schedule/daemon/sessions.js'
import { parkToken, readScheduledPark } from '../schedule/park.js'
import { type SchedulePaths, schedulePaths } from '../schedule/paths.js'
import { confirmationHolds, readJob } from '../schedule/store/jobs.js'
import { readState } from '../schedule/store/state.js'
import { handoffFacts } from './acp-provider-retry.js'
import { type ScheduleActionAnswer, withoutCommands } from './desktop-host-schedule-actions.js'
import { SCHEDULE_JOB_ID } from './desktop-host-schedule.js'
import { withPreviews } from './permission-preview.js'

export const SCHEDULE_ASK_METHOD = 'namzu/schedule/ask'
export const SCHEDULE_ANSWER_METHOD = 'namzu/schedule/answer'
export const SCHEDULE_ANSWERS = ['approve', 'decline', 'continue', 'abandon'] as const
/** The longest note a person can send with a decline. */
export const SCHEDULE_FEEDBACK_MAX = 1500

export interface ScheduleAsk {
	runId: string
	sessionId: string
	/** The task's name. */
	name: string
	/** `approval`: held calls to approve or decline. `handoff`: something to do, then continue or abandon. */
	kind: 'approval' | 'handoff'
	/** Sent back with the answer. */
	token: string
	/** The held calls, shaped as a live permission request shapes them. Empty for a handoff. */
	calls: Awaited<ReturnType<typeof withPreviews>>
	handoff?: {
		reason: string
		tool?: string
		cause?: string
		origin?: string
		profile?: string
		loginCommand?: string
	}
	/** When the run stopped. */
	since: string
	/** When it stops waiting if nobody answers, and whether that is the task's next time. */
	endsAt?: string
	endsWith?: 'time' | 'next-run'
	/** Why no answer can be given from here right now. */
	blocked?: string
	/** Why the last answer did not go through. */
	note?: string
	/** An answer is taken and about to be carried out. */
	answered?: 'approve' | 'decline' | 'continue' | 'abandon' | 'unanswered'
}

export interface ScheduleAskAnswer {
	v: 1
	ok: boolean
	message: string
	/** Absent when the task has no run waiting for the person. */
	ask?: ScheduleAsk
}

const NOT_WAITING = 'This run is no longer waiting for you.'
const OPEN_ELSEWHERE =
	'This run is open somewhere else, such as a terminal. Answer it there, or close it and look again.'

/** Why the scheduler cannot take an answer now, or `undefined` when it can. */
async function schedulerRefusal(paths: SchedulePaths): Promise<string | undefined> {
	const endpoint = readEndpoint(paths.endpoint)
	const status = endpoint ? await callEndpoint(endpoint, 'status') : undefined
	if (!status)
		return 'Nothing is answering for scheduled tasks right now. Wait a moment, or turn on “Run scheduled tasks in the background” in Settings.'
	if (status.answers !== 1)
		return 'The background service is still running an older Namzu, which cannot take answers. Turn it off and on again in Settings, then answer.'
	return undefined
}

function paramsOf(params: unknown, allowed: readonly string[]): Record<string, unknown> {
	if (!params || typeof params !== 'object' || Array.isArray(params))
		throw new Error('Invalid schedule request.')
	const record = params as Record<string, unknown>
	if (Object.keys(record).some((key) => !allowed.includes(key)))
		throw new Error('Invalid schedule request.')
	if (typeof record.id !== 'string' || !SCHEDULE_JOB_ID.test(record.id))
		throw new Error('Invalid job id.')
	return record
}

export function createDesktopScheduleAsk(deps: { pal: () => boolean; home?: string }) {
	const target = (id: unknown) => {
		if (deps.pal()) throw new Error('Pals do not change the host schedule.')
		const paths = schedulePaths(namzuHomePath(deps.home))
		let job: ReturnType<typeof readJob>
		try {
			job = readJob(paths, id as string)
		} catch {
			throw new Error('This job cannot be read.')
		}
		if (!job || job.id !== id) throw new Error('No such job.')
		return { paths, job, state: readState(paths, job.id) }
	}

	return {
		methods: {
			[SCHEDULE_ASK_METHOD]: async (
				params?: Record<string, unknown>,
			): Promise<ScheduleAskAnswer> => {
				const { paths, job, state } = target(paramsOf(params, ['id']).id)
				const run = state.activeRun
				if (run?.status !== 'awaiting-approval' || !run.sessionId || !run.projectSlug)
					return { v: 1, ok: true, message: '' }
				const park = await readScheduledPark(paths.home, job, run)
				if (!park)
					return {
						v: 1,
						ok: false,
						message: `What ${job.name} is waiting for cannot be read, so it cannot be answered here.`,
					}
				const ref = { home: paths.home, projectSlug: run.projectSlug, sessionId: run.sessionId }
				const wait = approvalWaitMs(job)
				const recorded = (await sessionFacts(ref))?.records.at(-1) as { ts?: string } | undefined
				const lastAt = recorded?.ts ? Date.parse(recorded.ts) : 0
				const counted = run.waitingSince ? Date.parse(run.waitingSince) : Date.now()
				const timeEnds = Math.max(counted, lastAt || 0) + wait
				const next = state.nextFireAt ? Date.parse(state.nextFireAt) : Number.NaN
				const nextEnds =
					job.state === 'active' && nextTimeEndsWait(job) && next < timeEnds && next > Date.now()
				const blocked =
					(await schedulerRefusal(paths)) ??
					((await sessionLeaseLive(ref)) ? OPEN_ELSEWHERE : undefined) ??
					(job.state === 'pending-confirmation' || !confirmationHolds(job)
						? 'This task changed since you confirmed it. Confirm it again first.'
						: undefined)
				const calls = await withPreviews(
					park.toolCalls as Parameters<typeof withPreviews>[0],
					[job.folder.canonical],
					{
						askEveryCall: true,
					},
				)
				return {
					v: 1,
					ok: true,
					message: '',
					ask: {
						runId: run.runId,
						sessionId: run.sessionId,
						name: job.name,
						kind: park.handoff ? 'handoff' : 'approval',
						token: parkToken(park, run),
						calls,
						...(park.handoff ? { handoff: handoffFacts(park.handoff) } : {}),
						since: run.parkedAt ?? run.startedAt,
						endsAt: new Date(nextEnds ? next : timeEnds).toISOString(),
						endsWith: nextEnds ? 'next-run' : 'time',
						...(blocked ? { blocked } : {}),
						...(run.resumeBlocked
							? {
									note: `Your last answer did not go through: ${withoutCommands(run.resumeBlocked)}`,
								}
							: {}),
						...(run.answer ? { answered: run.answer.kind } : {}),
					},
				}
			},
			[SCHEDULE_ANSWER_METHOD]: async (
				params?: Record<string, unknown>,
			): Promise<ScheduleActionAnswer> => {
				const record = paramsOf(params, ['id', 'token', 'answer', 'feedback'])
				const { token, answer, feedback } = record
				if (
					typeof token !== 'string' ||
					!/^[0-9a-f]{64}$/.test(token) ||
					!(SCHEDULE_ANSWERS as readonly unknown[]).includes(answer) ||
					(feedback !== undefined &&
						(typeof feedback !== 'string' || feedback.length > SCHEDULE_FEEDBACK_MAX))
				)
					throw new Error('Invalid schedule request.')
				const { paths, job, state } = target(record.id)
				const refuse = (message: string): ScheduleActionAnswer => ({
					v: 1,
					ok: false,
					message: withoutCommands(message),
				})
				const run = state.activeRun
				if (run?.status !== 'awaiting-approval') return refuse(NOT_WAITING)
				const why = await schedulerRefusal(paths)
				if (why) return refuse(why)
				const endpoint = readEndpoint(paths.endpoint)
				// Control characters other than line breaks and tabs have no place in a note.
				const note =
					typeof feedback === 'string'
						? // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
							feedback
								.replace(/[\u0000-\u0008\u000b-\u001f]/g, '')
								.trim()
						: ''
				const said = endpoint
					? await callEndpoint(
							endpoint,
							'answer',
							{
								jobId: job.id,
								runId: run.runId,
								park: token,
								answer: answer as string,
								...(note && answer === 'decline' ? { feedback: note } : {}),
							},
							ANSWER_TIMEOUT_MS,
						)
					: undefined
				if (!said)
					return refuse('The scheduler did not reply. Look at the run again before you answer.')
				return {
					v: 1,
					ok: said.ok === true,
					message: withoutCommands(String(said.message ?? 'The scheduler refused the answer.')),
				}
			},
		},
	}
}
