/**
 * What a scheduled run that stopped for a person is waiting for, read from its
 * job state and its session log. The terminal's `/resume`, the scheduler and
 * the app's answer card all read a park through here.
 */

import { createHash } from 'node:crypto'
import { DiskSessionLog, SessionPaths, asSessionId, findPendingCheckpoint } from '@namzu/sdk'
import type { readPermissionLayers } from '../config/load.js'
import { readRunResult } from './fire/result.js'
import { schedulePaths } from './paths.js'
import { listJobs } from './store/jobs.js'
import { readState } from './store/state.js'
import type { ActiveRun, ScheduleJob } from './types.js'

export interface ScheduledPark {
	readonly job: ScheduleJob
	readonly runId: string
	readonly turnId: string
	/** The open decision's checkpoint; absent for a handoff park. */
	readonly checkpointId?: string
	/**
	 * The provider and model the job's run uses: the job's pin, with the
	 * model its turn recorded when the job names only a provider.
	 */
	readonly model: {
		readonly provider: string
		readonly model?: string
		readonly effort?: string
	}
	/** The parked batch; empty for a handoff park, which has none. */
	readonly toolCalls: Extract<
		NonNullable<Awaited<ReturnType<typeof findPendingCheckpoint>>>['pending']['request'],
		{ type: 'tool_review' }
	>['toolCalls']
	/** Present when a tool asked for a person instead of a batch waiting for approval. */
	readonly handoff?: ScheduledHandoff
}

export interface ScheduledHandoff {
	readonly reason: string
	readonly detail?: Readonly<Record<string, string>>
}

/**
 * What the run `run` of `job` waits for, or `undefined` when the log records nothing open.
 * `anyPause` also gives a turn paused with nothing to answer (a lost connection after the
 * answer): it is still the job's, and goes on as the job runs.
 */
export async function readScheduledPark(
	home: string,
	job: ScheduleJob,
	run: ActiveRun,
	options: { readonly anyPause?: boolean } = {},
): Promise<ScheduledPark | undefined> {
	if (!run.sessionId || !run.projectSlug) return undefined
	// Pure scripts have no session or parked turn. A malformed agent job
	// without a model cannot safely resume on an arbitrary model.
	if (job.runKind === 'script' || !job.model) return undefined
	const log = DiskSessionLog.at(new SessionPaths({ home, slug: run.projectSlug }), {
		sessionId: asSessionId(run.sessionId),
	})
	const park = await findPendingCheckpoint(log)
	const paused = park ? undefined : await latestPause(log, run.turnId)
	const handoff = paused?.handoff
	if (park && park.pending.request.type !== 'tool_review') return undefined
	const turnId =
		park?.pending.request.turnId ?? (handoff || options.anyPause ? paused?.turnId : undefined)
	if (!turnId) return undefined
	const recorded = await recordedTurnModel(log, turnId)
	const model = job.model.model ?? recorded.model
	const effort = job.model.effort ?? recorded.effort
	return {
		job,
		runId: run.runId,
		turnId,
		...(park ? { checkpointId: park.checkpointId } : {}),
		model: {
			provider: job.model.provider,
			...(model ? { model } : {}),
			...(effort ? { effort } : {}),
		},
		toolCalls: park?.pending.request.type === 'tool_review' ? park.pending.request.toolCalls : [],
		...(handoff ? { handoff } : {}),
	}
}

/** The job whose run waits in this session, and that run. */
export function waitingRunOf(
	home: string,
	sessionId: string,
): { job: ScheduleJob; run: ActiveRun } | undefined {
	const found = activeRunOf(home, sessionId)
	return found?.run.status === 'awaiting-approval' ? found : undefined
}

/** The scheduled run that works or waits in this session, if one does. */
export function activeRunOf(
	home: string,
	sessionId: string,
): { job: ScheduleJob; run: ActiveRun } | undefined {
	const paths = schedulePaths(home)
	for (const job of listJobs(paths).jobs) {
		let run: ActiveRun | undefined
		let named: string | undefined
		try {
			run = readState(paths, job.id).activeRun
			named = run?.sessionId
			// The state learns a run's conversation late; until then the run's own result names it.
			if (run?.status === 'running' && !named) {
				const result = readRunResult(paths, job.id, run.runId)
				// Before its turn is recorded there, a run in a person's conversation holds nothing of it.
				named = result?.inConversation && !result.turnId ? undefined : result?.sessionId
			}
		} catch {
			continue
		}
		if (run && named === sessionId) return { job, run }
	}
	return undefined
}

/** The job whose run is parked in this session, and the batch it waits on. */
export async function findScheduledPark(
	home: string,
	sessionId: string,
): Promise<ScheduledPark | undefined> {
	const waiting = waitingRunOf(home, sessionId)
	return waiting ? readScheduledPark(home, waiting.job, waiting.run) : undefined
}

/**
 * Names exactly what a person was shown, so an answer is applied to that and
 * nothing else: a later park, a changed batch or an edited job has another.
 */
export function parkToken(park: ScheduledPark, run: ActiveRun): string {
	return createHash('sha256')
		.update(
			JSON.stringify([
				park.job.id,
				park.job.revision,
				run.runId,
				park.turnId,
				park.checkpointId ?? null,
				run.parkedAt ?? null,
				park.toolCalls.map((call) => [call.id, call.name, call.input]),
				park.handoff ?? null,
			]),
		)
		.digest('hex')
}

/**
 * Names one wait of a run, whatever is changed about its task meanwhile: the thing only one answer
 * is taken for (`claimAnswer`).
 */
export function waitKey(park: ScheduledPark, run: ActiveRun): string {
	return createHash('sha256')
		.update(
			JSON.stringify([
				run.runId,
				park.turnId,
				park.checkpointId ?? null,
				run.parkedAt ?? null,
				park.toolCalls.map((call) => call.id),
			]),
		)
		.digest('hex')
		.slice(0, 32)
}

/** The sites a resumed run's browser is held to: the job's grant and what config files deny. */
export function jobBrowserSites(
	grant: NonNullable<ScheduleJob['permissions']['browser']>,
	layers: ReturnType<typeof readPermissionLayers>,
): Readonly<Record<string, 'deny' | 'read' | 'ask' | 'act'>> {
	return {
		...grant.sites,
		...Object.fromEntries(
			layers.flatMap((layer) => layer.browserDenies ?? []).map((site) => [site, 'deny' as const]),
		),
		'*': 'deny' as const,
	}
}

/**
 * The turn whose latest segment ended with `turn_paused`, and the handoff of that pause,
 * carrying one: a tool asked for a person and nothing has resumed the turn
 * since. `turnId` narrows it to the run's turn when the run recorded one.
 */
async function latestPause(
	log: Pick<DiskSessionLog, 'read'>,
	turnId: string | undefined,
): Promise<{ turnId: string; handoff?: ScheduledHandoff } | undefined> {
	let latest: { turnId: string; handoff?: ScheduledHandoff } | undefined
	try {
		for await (const { record } of log.read({ mode: 'strict' })) {
			if (!('turnId' in record) || typeof record.turnId !== 'string') continue
			if (turnId !== undefined && record.turnId !== turnId) continue
			if (record.type === 'turn_paused') {
				latest = {
					turnId: record.turnId,
					...(record.handoff
						? {
								handoff: {
									reason: record.handoff.reason,
									...(record.handoff.detail ? { detail: record.handoff.detail } : {}),
								},
							}
						: {}),
				}
			} else if (
				record.type === 'turn_resuming' ||
				record.type === 'turn_completed' ||
				record.type === 'turn_failed'
			) {
				latest = undefined
			}
		}
	} catch {
		return undefined
	}
	return latest
}

/** The model and effort a turn's `turn_started` recorded, when it recorded them. */
async function recordedTurnModel(
	log: Pick<DiskSessionLog, 'read'>,
	turnId: string,
): Promise<{ model?: string; effort?: string }> {
	try {
		for await (const { record } of log.read({ mode: 'strict' })) {
			if (record.type !== 'turn_started' || record.turnId !== turnId) continue
			const config: Record<string, unknown> = { ...record.config }
			return {
				...(typeof config.model === 'string' ? { model: config.model } : {}),
				...(typeof config.effort === 'string' ? { effort: config.effort } : {}),
			}
		}
	} catch {
		// An unreadable log leaves the job's own pin; the provider default fills the rest.
	}
	return {}
}
