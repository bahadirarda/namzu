/**
 * A held session tells its holder of work that no drawing of its own shows: a session opened from
 * the agents screen starts and ends without this screen being drawn.
 */
import { EventEmitter } from 'node:events'

import { render } from 'ink'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { otherWork, saidOf, setOtherWork, useKeptSession } from '../../tui/kept-session.js'
import type { Said } from '../program.js'

const reports: Said[] = []

vi.mock('../program.js', () => ({
	keptProgram: () => ({
		report: (said: Said) => reports.push(said),
		onViewers: () => () => {},
	}),
}))

afterEach(() => {
	vi.useRealTimers()
	setOtherWork(() => false)
	reports.length = 0
})

function Screen(): null {
	useKeptSession(
		() => ({
			asking: false,
			working: otherWork(),
			name: undefined,
			conversationId: undefined,
			reprints: true,
		}),
		() => {},
	)
	return null
}

describe('a held session beside one opened from its agents screen', () => {
	it('says it is working while that one is, without being drawn again', async () => {
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
		let busy = false
		setOtherWork(() => busy)
		const stdout = Object.assign(new EventEmitter(), {
			columns: 80,
			write: () => true,
		}) as unknown as NodeJS.WriteStream
		const screen = render(createElement(Screen), { stdout, debug: true, patchConsole: false })
		await vi.waitFor(() => expect(reports).toHaveLength(1))
		expect(reports[0]).toEqual(
			saidOf({
				asking: false,
				working: false,
				name: undefined,
				conversationId: undefined,
				reprints: true,
			}),
		)

		busy = true
		await vi.advanceTimersByTimeAsync(1_000)
		expect(reports.at(-1)?.state).toBe('working')
		busy = false
		await vi.advanceTimersByTimeAsync(1_000)
		expect(reports.at(-1)?.state).toBe('idle')
		screen.unmount()
	})
})
