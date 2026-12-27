/**
 * The test row of `/config`'s Notifications tab: a notification sent five seconds later, so the
 * person can switch away first, with the method in the settings, whether or not the terminal has
 * focus and whichever events are on. It says whether the request was written, which is as much as
 * a terminal ever tells.
 */

import { useEffect, useMemo, useRef } from 'react'

import type { TerminalNotificationMethod } from '../config/schema.js'
import { detectNotificationTerminal } from '../integrations/notifications/method.js'
import {
	type TerminalNotificationOutput,
	writeAgentTerminalNotification,
} from '../integrations/notifications/terminal.js'

export const NOTIFICATION_TEST_DELAY_MS = 5_000

/** Whether a saved `tui.notifications` value is none at all. */
export function turnedOff(value: unknown): boolean {
	return value === false || (Array.isArray(value) && value.length === 0)
}

export interface NotificationTestHost {
	readonly method: () => TerminalNotificationMethod
	readonly output: () => TerminalNotificationOutput
	/** Whether the terminal has said it has focus. */
	readonly focused: () => boolean
	/** Show a line about the test where the person is looking. */
	readonly report: (line: string) => void
}

export interface NotificationTest {
	/** Send one after the delay; a second ask while one waits only says so. */
	start(): void
	/** Drop the one that is waiting. */
	cancel(): void
	pending(): boolean
}

export function createNotificationTest(host: NotificationTestHost): NotificationTest {
	let timer: ReturnType<typeof setTimeout> | undefined
	const send = (): void => {
		timer = undefined
		const output = host.output()
		const result = writeAgentTerminalNotification('test notification', host.method(), output)
		if (result.kind !== 'request-sent') {
			host.report(`Could not send the test notification: ${result.detail}.`)
			return
		}
		host.report(
			host.focused() && detectNotificationTerminal(output.env ?? process.env) === 'ghostty'
				? 'Test sent · Ghostty shows no banner while its window has focus'
				: 'Test sent · nothing seen? Check the notification settings of the terminal and the system',
		)
	}
	return {
		start: () => {
			if (timer !== undefined) {
				host.report('A test is already waiting · switch to another window')
				return
			}
			timer = setTimeout(send, NOTIFICATION_TEST_DELAY_MS)
			host.report('Test goes out in 5 seconds · switch to another window')
		},
		cancel: () => {
			if (timer !== undefined) clearTimeout(timer)
			timer = undefined
		},
		pending: () => timer !== undefined,
	}
}

/** One test for the screen it is on: the newest facts are asked, and nothing outlives it. */
export function useNotificationTest(host: NotificationTestHost): NotificationTest {
	const latest = useRef(host)
	latest.current = host
	const test = useMemo(
		() =>
			createNotificationTest({
				method: () => latest.current.method(),
				output: () => latest.current.output(),
				focused: () => latest.current.focused(),
				report: (line) => latest.current.report(line),
			}),
		[],
	)
	useEffect(() => test.cancel, [test])
	return test
}
