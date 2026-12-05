/**
 * Every time and date the transcript shows comes from here, in the operating system's locale and
 * its own 12- or 24-hour habit. Nothing forces `hour12` or a second locale, so a header, a message
 * footer and a tooltip never disagree about how this person reads the clock.
 */
type Locale = string | string[] | undefined

/** `6:27 AM` or `06:27`, whichever the locale uses. No seconds: the tooltip has them. */
export function clockLabel(at: number, locale?: Locale): string {
	return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(
		new Date(at),
	)
}

/** The date and the time with seconds, for a tooltip or an accessible name. */
export function fullTimeLabel(at: number, locale?: Locale): string {
	return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' }).format(
		new Date(at),
	)
}

/** The header between two days of a conversation: weekday, day, month and the clock. */
export function daySeparatorLabel(at: number, locale?: Locale): string {
	return new Intl.DateTimeFormat(locale, {
		weekday: 'short',
		day: 'numeric',
		month: 'short',
		hour: 'numeric',
		minute: '2-digit',
	}).format(new Date(at))
}

/** The date and the clock without seconds, as a message time's hover tooltip reads it: `Dec 6, 2026, 1:53 AM`. */
export function messageDateLabel(at: number, locale?: Locale): string {
	return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
		new Date(at),
	)
}

const dayStart = (at: number): number => {
	const date = new Date(at)
	date.setHours(0, 0, 0, 0)
	return date.getTime()
}

/**
 * How long ago a message was sent, in the few steps a person reads at a glance: "Just now" under five
 * minutes, "Past hour" under one, then "Today", "Yesterday", "Past week", "Past month" and "Past year".
 * A time further back than a year, or one in the future, reads as its date.
 */
export function relativeTimeLabel(at: number, now: number = Date.now(), locale?: Locale): string {
	const age = now - at
	if (age < 0) return age > -60_000 ? 'Just now' : messageDateLabel(at, locale)
	if (age < 5 * 60_000) return 'Just now'
	if (age < 60 * 60_000) return 'Past hour'
	const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000)
	if (days <= 0) return 'Today'
	if (days === 1) return 'Yesterday'
	if (days < 7) return 'Past week'
	if (days < 31) return 'Past month'
	if (days < 366) return 'Past year'
	return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(at))
}
