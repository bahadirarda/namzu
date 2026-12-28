import { describe, expect, it, vi } from 'vitest'

import { killTree } from '../../../process/kill-tree.js'
import { TerminalCommandChild } from '../terminal-command.js'

/**
 * A command in a terminal is over, after a stop, only once nothing it ran is
 * left. A program that left the group and the terminal is on neither list and
 * may ignore the signals it was found by, so the end forces the tree once more.
 */

vi.mock('../../../process/kill-tree.js', async (actual) => ({
	...(await actual<typeof import('../../../process/kill-tree.js')>()),
	killTree: vi.fn(),
}))

/** A terminal whose shell exits when told to; no process is behind it. */
function terminal() {
	let exit: (event: { exitCode: number; signal?: number }) => void = () => {}
	const child = new TerminalCommandChild(
		{
			spawn: () => ({
				// Above any process number a system hands out, so no signal can reach one.
				pid: 2_000_000_000,
				ptsName: undefined,
				write: () => {},
				kill: () => {},
				onData: () => ({ dispose: () => {} }),
				onExit: (listener: typeof exit) => {
					exit = listener
					return { dispose: () => {} }
				},
			}),
		} as unknown as ConstructorParameters<typeof TerminalCommandChild>[0],
		{ file: 'sh', args: [], env: {}, cwd: process.cwd() },
	)
	return { child, shellExits: () => exit({ exitCode: 0 }) }
}

describe.skipIf(process.platform === 'win32')('the end of a command in a terminal', () => {
	it('forces what is left of a stopped one', async () => {
		vi.mocked(killTree).mockClear()
		const { child, shellExits } = terminal()

		child.signal('SIGTERM')
		shellExits()
		await child.exited

		expect(vi.mocked(killTree).mock.calls.at(-1)).toEqual([child, 'SIGKILL'])
	})

	it('signals nothing when the command ended by itself', async () => {
		vi.mocked(killTree).mockClear()
		const { child, shellExits } = terminal()

		shellExits()
		await child.exited

		expect(killTree).not.toHaveBeenCalled()
	})
})
