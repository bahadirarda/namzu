import { describe, expect, it, vi } from 'vitest'
import {
	clockLabel,
	daySeparatorLabel,
	fullTimeLabel,
	messageAgeLabel,
	messageDateLabel,
	relativeTimeLabel,
} from './time-format.js'

const at = Date.UTC(2026, 9, 9, 6, 27, 50)

describe('one time convention for the transcript', () => {
	it('follows the locale’s own 12- or 24-hour habit in the header, the footer and the tooltip alike', () => {
		const us = { header: daySeparatorLabel(at, 'en-US'), footer: clockLabel(at, 'en-US') }
		const gb = { header: daySeparatorLabel(at, 'en-GB'), footer: clockLabel(at, 'en-GB') }
		const usHas12 = (value: string) => /\b(AM|PM)\b/u.test(value)
		expect([us.header, us.footer, fullTimeLabel(at, 'en-US')].every(usHas12)).toBe(true)
		expect([gb.header, gb.footer, fullTimeLabel(at, 'en-GB')].some(usHas12)).toBe(false)
	})

	it('shows hours and minutes in a footer, never seconds', () => {
		expect(clockLabel(at, 'en-GB')).toMatch(/^\d{1,2}:\d{2}$/u)
		expect(fullTimeLabel(at, 'en-GB')).toMatch(/\d{1,2}:\d{2}:\d{2}/u)
	})

	it('writes the day in the same locale as the clock', () => {
		expect(daySeparatorLabel(at, 'tr-TR')).toContain('Eki')
		expect(clockLabel(at, 'tr-TR')).toMatch(/^\d{1,2}:\d{2}$/u)
	})
})

describe('a message time read as how long ago', () => {
	// Owner decision (2026-12-06): a message's time reads "Just now", "Past hour", "Today", "Yesterday"...
	const now = new Date(2026, 11, 6, 15, 0, 0).getTime()
	const ago = (ms: number) => relativeTimeLabel(now - ms, now, 'en-US')
	const minute = 60_000
	const day = 24 * 60 * minute
	it('steps through the labels', () => {
		expect(ago(30_000)).toBe('Just now')
		expect(ago(4 * minute)).toBe('Just now')
		expect(ago(20 * minute)).toBe('Past hour')
		expect(ago(2 * 60 * minute)).toBe('Today')
		expect(relativeTimeLabel(new Date(2026, 11, 5, 23, 0).getTime(), now, 'en-US')).toBe(
			'Yesterday',
		)
		expect(ago(3 * day)).toBe('Past week')
		expect(ago(15 * day)).toBe('Past month')
		expect(ago(100 * day)).toBe('Past year')
		expect(ago(500 * day)).toMatch(/2025/u)
	})
	it('writes the hover date with minutes and no seconds', () => {
		expect(messageDateLabel(new Date(2026, 11, 6, 1, 53).getTime(), 'en-US')).toBe(
			'Dec 6, 2026, 1:53 AM',
		)
	})
})

describe('the time under a message', () => {
	const now = new Date(2026, 11, 6, 15, 0, 0).getTime()
	const ago = (ms: number) => messageAgeLabel(now - ms, now, 'en-US')
	const minute = 60_000
	const hour = 60 * minute
	const day = 24 * hour

	it('says just now for the first minute only', () => {
		expect(ago(0)).toBe('Just now')
		expect(ago(59_000)).toBe('Just now')
		expect(ago(minute)).toBe('1 minute ago')
		expect(ago(-5_000)).toBe('Just now')
	})

	it('counts minutes, hours and days', () => {
		expect(ago(4 * minute)).toBe('4 minutes ago')
		expect(ago(hour)).toBe('1 hour ago')
		expect(ago(5 * hour)).toBe('5 hours ago')
		expect(relativeTimeLabel(now - 30 * hour, now, 'en-US')).toBe('Yesterday')
		expect(ago(30 * hour)).toBe('Yesterday')
		expect(ago(3 * day)).toBe('3 days ago')
		expect(ago(6 * day + 23 * hour)).toBe('7 days ago')
	})

	it('reads as a date from one week on, with the year only when it is another one', () => {
		expect(ago(7 * day)).toBe('Nov 29')
		expect(ago(100 * day)).toBe('Aug 28')
		expect(ago(500 * day)).toBe('Jul 24, 2025')
		// A time in the future has no "ago" either.
		expect(ago(-2 * day)).toBe('Dec 8')
	})
})

describe('the cost of a time label', () => {
	it('makes one formatter for each form, however many messages ask', () => {
		const Real = Intl.DateTimeFormat
		// biome-ignore lint/complexity/useArrowFunction: it is called with `new`, which an arrow refuses.
		const made = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale, options) {
			return new Real(locale, options)
		} as typeof Intl.DateTimeFormat)
		try {
			// A locale no other test here asks in, so nothing is kept for it yet.
			for (let message = 0; message < 40; message++) {
				clockLabel(at + message, 'fr-CA')
				fullTimeLabel(at + message, 'fr-CA')
				messageDateLabel(at + message, 'fr-CA')
			}
			expect(made).toHaveBeenCalledTimes(3)
		} finally {
			made.mockRestore()
		}
	})
})
