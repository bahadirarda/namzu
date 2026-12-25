/**
 * `schedule/claims/<job-id>/<key>.json`: one per occurrence ever started.
 *
 * Published with `link` when the run is DISPATCHED — not when it is queued —
 * so a daemon that restarts while a run waits for a slot re-derives it and
 * runs it once, and a second daemon (or a backward clock) can never start an
 * occurrence that already started. This file is the final once-only
 * guarantee, independent of the daemon lease.
 */

import { readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { SchedulePaths } from '../paths.js'
import { publishExclusive, readVersioned, writeJsonAtomic } from './atomic.js'

export interface ScheduleClaim {
	readonly v: 1
	readonly kind: 'schedule-claim'
	readonly jobId: string
	readonly key: string
	readonly runId: string
	readonly daemonEpoch: string
	readonly at: string
}

/** `true` when this call started the occurrence; `false` when it was already started. */
export function claimOccurrence(
	paths: SchedulePaths,
	claim: Omit<ScheduleClaim, 'v' | 'kind'>,
): boolean {
	if (!/^(\d{1,16}|manual-[0-9a-f-]{8,64})$/.test(claim.key)) {
		throw new Error(
			`Refusing an occurrence key that is not an instant or a manual run: ${claim.key}`,
		)
	}
	return publishExclusive(paths.claim(claim.jobId, claim.key), {
		v: 1,
		kind: 'schedule-claim',
		...claim,
	})
}

export function readClaim(
	paths: SchedulePaths,
	jobId: string,
	key: string,
): ScheduleClaim | undefined {
	return readVersioned<ScheduleClaim>(paths.claim(jobId, key), 'schedule-claim', 1)
}

export function isClaimed(paths: SchedulePaths, jobId: string, key: string): boolean {
	try {
		statSync(paths.claim(jobId, key))
		return true
	} catch {
		return false
	}
}

/** How long a taken answer keeps others out: long enough for the run to take its session. */
const ANSWER_HOLD_MS = 2 * 60_000

/**
 * Take the one answer a wait can have. The scheduler and a terminal answer the same run from
 * different processes: whoever writes this first answers, and `false` tells the other it lost.
 * `by` may take its own again, and anyone may once the run has had time to go on and did not.
 */
export function claimAnswer(
	paths: SchedulePaths,
	jobId: string,
	wait: string,
	by: string,
	now = Date.now(),
): boolean {
	const path = join(paths.claimsOf(jobId), `answer-${wait}.json`)
	const claim = { v: 1, kind: 'schedule-answer', by, at: new Date(now).toISOString() }
	if (publishExclusive(path, claim)) return true
	const held = readVersioned<typeof claim>(path, 'schedule-answer', 1)
	if (held && held.by !== by && now - Date.parse(held.at) < ANSWER_HOLD_MS) return false
	writeJsonAtomic(path, claim)
	return true
}

/** Remove claims older than `maxAgeMs` (nothing that old can be due again). */
export function pruneClaims(
	paths: SchedulePaths,
	jobId: string,
	maxAgeMs: number,
	now = Date.now(),
): number {
	let removed = 0
	let names: string[]
	try {
		names = readdirSync(paths.claimsOf(jobId))
	} catch {
		return 0
	}
	for (const name of names) {
		const path = join(paths.claimsOf(jobId), name)
		const match = /^(\d{1,16})\.json$/.exec(name)
		let since: number
		if (match) since = Number(match[1])
		else if (name.startsWith('answer-')) {
			try {
				since = statSync(path).mtimeMs
			} catch {
				continue
			}
		} else continue
		if (now - since > maxAgeMs) {
			rmSync(path, { force: true })
			removed++
		}
	}
	return removed
}
