/**
 * Whether a usage limit is waited out by itself (`tui.continueAtUsageLimit`), and what a wait that
 * is already set becomes when the person switches that off.
 */

import type { TuiConfig } from '../config/schema.js'
import type { HandoffPark } from '../rounds/types.js'

export function waitsOutLimits(tui: TuiConfig | undefined): boolean {
	return tui?.continueAtUsageLimit !== false
}

/** The hint under a reply parked on a limit with no other account and nothing timed. */
export const CONTINUE_BY_HAND = 'enter continue · or type a message · esc stop'

/**
 * The parked reply with its timer for a limit taken off, so Enter is how it goes on; `null` when it
 * waits for no limit. A wait for a lost connection is not a limit's and stays.
 */
export function withoutLimitWait<Trigger extends string>(
	park: HandoffPark<Trigger>,
): HandoffPark<Trigger> | null {
	const spent = park.spentAllowance
	// A limit whose time is still being asked for has no timer yet, and gets none.
	const asking = spent?.waiting !== undefined && !spent.manual
	const timed = park.autoResume?.named === true
	if (!asking && !timed) return null
	const { autoResume: _ended, ...held } = park
	return {
		...(timed ? held : park),
		...(spent ? { spentAllowance: { ...spent, manual: true as const } } : {}),
	}
}
