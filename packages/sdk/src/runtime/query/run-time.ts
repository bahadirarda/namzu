import type { SessionLog } from '../../store/session-log/index.js'
import type { TurnId } from '../../types/ids/index.js'

/**
 * How long processes have run `turnId`, read from its records: time counts
 * from where one began or resumed it to where it paused, or to its last record
 * when the process went away. Time spent paused is not run time.
 */
export async function readRunTime(log: SessionLog, turnId: TurnId): Promise<number> {
	let ran = 0
	let from: number | undefined
	let last = 0
	for await (const { record } of log.read({ mode: 'tolerant' })) {
		if (!('turnId' in record) || record.turnId !== turnId) continue
		const at = Date.parse(record.ts)
		if (!Number.isFinite(at)) continue
		// An answer given to a turn nobody was running says nothing about its time.
		if (record.type === 'decision_resolved' || record.type === 'decision_expired') continue
		if (record.type === 'turn_started' || record.type === 'turn_resuming') {
			if (from !== undefined) ran += last - from
			from = at
		} else if (record.type === 'turn_paused' && from !== undefined) {
			ran += at - from
			from = undefined
		}
		last = at
	}
	return Math.max(0, ran + (from === undefined ? 0 : last - from))
}
