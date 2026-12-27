/**
 * `schedule/runs/<job-id>/<run-id>.json`: what a fire child leaves behind.
 * Written first when the run starts (so a session id is visible while it
 * runs) and again when it ends. The daemon finalises from this file, never
 * from an exit code alone.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { SchedulePaths } from '../paths.js'
import { readVersioned, writeJsonAtomic } from '../store/atomic.js'
import { SCHEDULE_FORMAT_VERSION_CONVERSATION, type ScheduleRunResult } from '../types.js'

export function writeRunResult(paths: SchedulePaths, result: ScheduleRunResult): void {
	writeJsonAtomic(paths.runResult(result.jobId, result.runId), result)
}

/**
 * The folder a run worked in, from its stored result and the project record that names: for a
 * history line written before the line held it. Undefined when it cannot be told.
 */
export function storedRunFolder(
	paths: SchedulePaths,
	jobId: string,
	runId: string,
): string | undefined {
	try {
		const slug = readRunResult(paths, jobId, runId)?.projectSlug
		if (!slug || !/^[A-Za-z0-9-]+$/.test(slug)) return undefined
		const project = JSON.parse(
			readFileSync(join(paths.home, 'projects', slug, 'project.json'), 'utf8'),
		) as { cwd?: unknown }
		return typeof project.cwd === 'string' ? project.cwd : undefined
	} catch {
		return undefined
	}
}

export function readRunResult(
	paths: SchedulePaths,
	jobId: string,
	runId: string,
): ScheduleRunResult | undefined {
	return readVersioned<ScheduleRunResult>(
		paths.runResult(jobId, runId),
		'schedule-run-result',
		SCHEDULE_FORMAT_VERSION_CONVERSATION,
	)
}

/** Whether a result is final (the child is done with it). */
export function isFinal(result: ScheduleRunResult | undefined): boolean {
	return result !== undefined && result.status !== 'running'
}
