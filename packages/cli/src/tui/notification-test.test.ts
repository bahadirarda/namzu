import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	NOTIFICATION_TEST_DELAY_MS,
	createNotificationTest,
	turnedOff,
} from './notification-test.js'

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
})

function subject(options: { focused?: boolean; isTTY?: boolean; env?: Record<string, string> }) {
	const written: string[] = []
	const said: string[] = []
	const test = createNotificationTest({
		method: () => 'auto',
		output: () => ({
			isTTY: options.isTTY ?? true,
			write: (data) => written.push(data),
			env: options.env ?? { TERM_PROGRAM: 'iTerm.app' },
		}),
		focused: () => options.focused ?? false,
		report: (line) => said.push(line),
	})
	return { test, written, said }
}

describe('the test notification', () => {
	it('goes out five seconds later, focused or not, and says so', () => {
		const { test, written, said } = subject({ focused: true })
		test.start()
		expect(said).toEqual(['Test goes out in 5 seconds · switch to another window'])
		vi.advanceTimersByTime(NOTIFICATION_TEST_DELAY_MS - 1)
		expect(written).toEqual([])
		vi.advanceTimersByTime(1)
		expect(written).toEqual(['\x1b]9;Namzu: test notification\x07'])
		expect(said.at(-1)).toContain('Test sent')
		expect(test.pending()).toBe(false)
	})

	it('sends one however often it is asked while one waits', () => {
		const { test, written, said } = subject({})
		test.start()
		test.start()
		expect(said.at(-1)).toContain('already waiting')
		vi.advanceTimersByTime(NOTIFICATION_TEST_DELAY_MS * 2)
		expect(written).toHaveLength(1)
	})

	it('says why when it cannot be written', () => {
		const { test, said } = subject({ isTTY: false })
		test.start()
		vi.advanceTimersByTime(NOTIFICATION_TEST_DELAY_MS)
		expect(said.at(-1)).toBe(
			'Could not send the test notification: stdout is not an interactive terminal.',
		)
	})

	it('says that Ghostty shows nothing while it has focus', () => {
		const { test, said } = subject({ focused: true, env: { TERM_PROGRAM: 'ghostty' } })
		test.start()
		vi.advanceTimersByTime(NOTIFICATION_TEST_DELAY_MS)
		expect(said.at(-1)).toContain('Ghostty shows no banner')
	})

	it('is not sent once it is cancelled', () => {
		const { test, written } = subject({})
		test.start()
		test.cancel()
		vi.advanceTimersByTime(NOTIFICATION_TEST_DELAY_MS * 2)
		expect(written).toEqual([])
	})

	it('reads a saved value that turns every notice off', () => {
		expect([false, [], true, ['idle-prompt'], undefined].map(turnedOff)).toEqual([
			true,
			true,
			false,
			false,
			false,
		])
	})
})
