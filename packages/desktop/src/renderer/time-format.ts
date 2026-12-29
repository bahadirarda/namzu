/**
 * Every time and date the transcript shows comes from here, in the operating system's locale and
 * its own 12- or 24-hour habit. Nothing forces `hour12` or a second locale, so a header, a message
 * footer and a tooltip never disagree about how this person reads the clock.
 */
type Locale = string | string[] | undefined

/**
 * A formatter costs some forty times more to make than to use, and a long conversation asks for
 * hundreds at each draw: one is kept for each form and locale. It takes the time zone it was made
 * in, so a computer that moves to another one gets new ones.
 */
const formatters = new Map<string, Intl.DateTimeFormat>()
function formatted(
	at: number,
	locale: Locale,
	form: string,
	options: Intl.DateTimeFormatOptions,
): string {
	const date = new Date(at)
	const key = `${form}|${new Date().getTimezoneOffset()}|${locale ?? ''}`
	let formatter = formatters.get(key)
	if (!formatter) {
		formatter = new Intl.DateTimeFormat(locale, options)
		formatters.set(key, formatter)
	}
	return formatter.format(date)
}

/** `6:27 AM` or `06:27`, whichever the locale uses. No seconds: the tooltip has them. */
export function clockLabel(at: number, locale?: Locale): string {
	return formatted(at, locale, 'clock', { hour: 'numeric', minute: '2-digit' })
}

/** The date and the time with seconds, for a tooltip or an accessible name. */
export function fullTimeLabel(at: number, locale?: Locale): string {
	return formatted(at, locale, 'full', { dateStyle: 'medium', timeStyle: 'medium' })
}

/** The header between two days of a conversation: weekday, day, month and the clock. */
export function daySeparatorLabel(at: number, locale?: Locale): string {
	return formatted(at, locale, 'day', {
		weekday: 'short',
		day: 'numeric',
		month: 'short',
		hour: 'numeric',
		minute: '2-digit',
	})
}

/** The date and the clock without seconds, as a message time's hover tooltip reads it: `Dec 6, 2026, 1:53 AM`. */
export function messageDateLabel(at: number, locale?: Locale): string {
	return formatted(at, locale, 'message', { dateStyle: 'medium', timeStyle: 'short' })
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
	return formatted(at, locale, 'date', { dateStyle: 'medium' })
}

let ageWords: Intl.RelativeTimeFormat | undefined

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** From this age on a message's time reads as its date and no longer changes. */
export const MESSAGE_DATE_AFTER = 7 * DAY

/**
 * The time under a message: "Just now" for its first minute, then how many minutes, hours or days
 * ago, and from one week on its date (the year only when it is not this one). The words are in
 * English, as the rest of the app; the date is written in the system's locale.
 */
export function messageAgeLabel(at: number, now: number = Date.now(), locale?: Locale): string {
	const age = now - at
	// A clock that is a little ahead of this one is not a time in the future.
	if (age > -MINUTE && age < MINUTE) return 'Just now'
	if (age > 0 && age < MESSAGE_DATE_AFTER) {
		ageWords ??= new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
		const words = ageWords
		const label =
			age < HOUR
				? words.format(-Math.round(age / MINUTE), 'minute')
				: age < DAY
					? words.format(-Math.round(age / HOUR), 'hour')
					: // Days are counted by the calendar, so "yesterday" is the day before this one.
						words.format(-Math.round((dayStart(now) - dayStart(at)) / DAY), 'day')
		return label.charAt(0).toUpperCase() + label.slice(1)
	}
	const thisYear = new Date(at).getFullYear() === new Date(now).getFullYear()
	return formatted(at, locale, thisYear ? 'age' : 'age-year', {
		month: 'short',
		day: 'numeric',
		...(thisYear ? {} : { year: 'numeric' }),
	})
}
