/**
 * Reading a provider's usage or rate limit out of how a thread's turn failed, and when it lifts.
 *
 * The error carries words, not a clock: "try again in 2h 5m", "retry after 30 seconds", "resets at
 * 14:00" or a date. Whatever is found becomes a time; when nothing is found the time stays unknown and
 * the caller shows a Continue button instead of guessing (a guess would either hammer a closed door or
 * leave work asleep for hours).
 */

const LIMIT_WORDS =
	/rate[ -]?limit|usage[ -]?limit|limit (?:has been )?(?:reached|exceeded)|quota|too many requests|\b429\b|capacity|overloaded_error|you(?:'|’)ve hit your/iu

/** True when a failure reads as the provider's rate or usage limit rather than something wrong with the work. */
export function isLimitFailure(text: string | undefined): boolean {
	return text !== undefined && LIMIT_WORDS.test(text)
}

const UNIT_MS: Readonly<Record<string, number>> = {
	s: 1000,
	sec: 1000,
	secs: 1000,
	second: 1000,
	seconds: 1000,
	m: 60_000,
	min: 60_000,
	mins: 60_000,
	minute: 60_000,
	minutes: 60_000,
	h: 3_600_000,
	hr: 3_600_000,
	hrs: 3_600_000,
	hour: 3_600_000,
	hours: 3_600_000,
	d: 86_400_000,
	day: 86_400_000,
	days: 86_400_000,
}

/** "2h 5m", "30 seconds", "1 hour 10 minutes": a length of time written out, in milliseconds. */
function durationMs(text: string): number | undefined {
	let total = 0
	let found = false
	for (const match of text.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/giu)) {
		const unit = UNIT_MS[match[2]?.toLowerCase() ?? '']
		if (unit === undefined) continue
		total += Number(match[1]) * unit
		found = true
	}
	return found && total > 0 ? Math.round(total) : undefined
}

/**
 * When the limit lifts, as a time in milliseconds since the epoch, or undefined when the failure does
 * not say. `retryAfterMs` is what the provider's own header said, when the host has it.
 */
export function limitResetAt(
	text: string | undefined,
	now: number,
	retryAfterMs?: number,
): number | undefined {
	if (retryAfterMs !== undefined && retryAfterMs > 0) return now + retryAfterMs
	if (text === undefined) return undefined
	const relative =
		/(?:try again|retry|resets?|available again|wait)[^.\d]{0,20}(?:in|after)\s+((?:\d+(?:\.\d+)?\s*[a-z]+[\s,]*(?:and\s+)?)+)/iu.exec(
			text,
		)
	if (relative?.[1]) {
		const ms = durationMs(relative[1])
		if (ms !== undefined) return now + ms
	}
	const iso = /resets?(?: at)?\s+(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)/iu.exec(text)
	if (iso?.[1]) {
		const at = Date.parse(iso[1])
		if (Number.isFinite(at) && at > now) return at
	}
	const clock = /resets?(?: at)?\s+(\d{1,2}):(\d{2})\s*(am|pm)?/iu.exec(text)
	if (clock?.[1] && clock[2]) {
		let hour = Number(clock[1])
		const minute = Number(clock[2])
		const meridiem = clock[3]?.toLowerCase()
		if (meridiem === 'pm' && hour < 12) hour += 12
		if (meridiem === 'am' && hour === 12) hour = 0
		if (hour > 23 || minute > 59) return undefined
		const at = new Date(now)
		at.setHours(hour, minute, 0, 0)
		if (at.getTime() <= now) at.setDate(at.getDate() + 1)
		return at.getTime()
	}
	return undefined
}

/** "14:05", in the machine's own time, the way a row says when a thread continues. */
export function clockText(at: number): string {
	const date = new Date(at)
	return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
