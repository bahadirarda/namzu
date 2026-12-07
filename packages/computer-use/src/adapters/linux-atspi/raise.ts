import type { WindowInfo } from '@namzu/sdk'
import { runCommand } from '../../util/spawn.js'

/**
 * Brings a window to the front by its process and title: keyboard focus
 * moves, the pointer does not. Only a window the window manager lists is
 * found; the answer says whether one was raised.
 */
export async function raiseX11Window(window: WindowInfo): Promise<boolean> {
	const found = await runCommand(
		'xdotool',
		['search', '--onlyvisible', '--pid', String(window.pid)],
		{
			timeoutMs: 3_000,
		},
	).catch(() => undefined)
	const ids = (found?.stdout.toString('utf8') ?? '').split(/\s+/).filter((id) => /^\d+$/.test(id))
	for (const id of ids) {
		const name = await runCommand('xdotool', ['getwindowname', id], { timeoutMs: 3_000 }).catch(
			() => undefined,
		)
		if (name?.stdout.toString('utf8').trim() !== window.title) continue
		const done = await runCommand('xdotool', ['windowactivate', '--sync', id], {
			timeoutMs: 5_000,
		}).catch(() => undefined)
		return done?.exitCode === 0
	}
	return false
}
