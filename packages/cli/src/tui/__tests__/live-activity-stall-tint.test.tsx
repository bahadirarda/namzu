/**
 * The Working label stays in its own colour however long the model is silent:
 * many models send nothing for minutes while they think. Rendered with motion
 * on and a fake clock, in the terminal that could show a tint.
 */

import { createRequire } from 'node:module'

import { render } from 'ink-testing-library'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

import type { ActiveTool } from '../LiveActivity.js'

vi.mock('ink', async (importOriginal) => {
	const actual = await importOriginal<typeof import('ink')>()
	return {
		...actual,
		// The test stdout is not a terminal; the label only moves on one.
		useStdout: () => {
			const real = actual.useStdout()
			return { ...real, stdout: Object.assign(Object.create(real.stdout), { isTTY: true }) }
		},
	}
})

const { LiveActivity } = await import('../LiveActivity.js')

const inkRequire = createRequire(createRequire(import.meta.url).resolve('ink'))
const chalk = (await import(inkRequire.resolve('chalk'))).default as { level: number }
const originalLevel = chalk.level

/** The stall red as chalk writes it, 24-bit foreground. */
const RED = '38;2;171;43;63'

beforeAll(() => {
	chalk.level = 3
})
afterAll(() => {
	chalk.level = originalLevel
})
beforeEach(() => {
	vi.stubEnv('NO_COLOR', undefined)
	vi.stubEnv('FORCE_COLOR', '3')
	vi.stubEnv('TERM', 'xterm-256color')
	vi.useFakeTimers({
		toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'],
	})
	vi.setSystemTime(new Date('2026-10-24T09:00:00Z'))
})
afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllEnvs()
})

const tool: ActiveTool = { id: 't1', label: 'Run tests', startedAt: Date.now() }

/** The label's animation tick: the shortest advance that is sure to render a frame. */
const FRAME_MS = 240

/**
 * `ms` of silence. The tint is computed from the clock at each frame, so moving
 * the clock and then rendering a frame or two lands on exactly the state that
 * many seconds of frames would; stepping through every 120 ms frame instead
 * makes the test's run time follow the machine's speed.
 */
async function quietFor(ms: number): Promise<void> {
	vi.setSystemTime(Date.now() + ms - FRAME_MS)
	await vi.advanceTimersByTimeAsync(FRAME_MS)
}

it('stays Working and plain through minutes of silence', async () => {
	const view = render(<LiveActivity activeTools={[]} working tokens={5} />)
	try {
		for (const ms of [8_000, 22_000, 210_000]) {
			await quietFor(ms)
			const frame = view.lastFrame() ?? ''
			// The fill moves through the word, so read it without the colour codes.
			// biome-ignore lint/suspicious/noControlCharactersInRegex: escape codes are what is taken out.
			expect(frame.replace(/\u001b\[[0-9;]*m/gu, '')).toContain('Working')
			expect(frame).not.toContain(RED)
			expect(frame).not.toContain('no reply')
		}
	} finally {
		view.unmount()
	}
})

it('never reddens while a tool runs, the model thinks, or a compaction runs', async () => {
	const cases = [
		<LiveActivity key="tool" activeTools={[tool]} working />,
		<LiveActivity key="think" activeTools={[]} working thinking="weighing options" />,
		<LiveActivity key="compact" activeTools={[]} working compacting />,
	]
	for (const element of cases) {
		const view = render(element)
		try {
			await quietFor(40_000)
			expect(view.lastFrame() ?? '', `${element.key} should stay un-tinted`).not.toContain(RED)
		} finally {
			view.unmount()
		}
	}
})

it('does not count the time spent waiting for the person', async () => {
	const view = render(<LiveActivity activeTools={[]} working tokens={5} />)
	try {
		await quietFor(8_000)
		view.rerender(<LiveActivity activeTools={[]} working tokens={5} waitingForYou />)
		await quietFor(60_000)
		view.rerender(<LiveActivity activeTools={[]} working tokens={5} />)
		await vi.advanceTimersByTimeAsync(FRAME_MS)
		expect(view.lastFrame() ?? '', 'a one-minute approval is not a stalled model').not.toContain(
			RED,
		)
	} finally {
		view.unmount()
	}
})
