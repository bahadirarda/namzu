import type { ShellRecord } from '../shared/shell-record.js'
import type { ShellCellData } from './shell-cell.js'

/** The person's own command as a command step is drawn: the command, its output and how it ended. */
export function shellRecordCell(record: ShellRecord): ShellCellData {
	const { command, state } = record
	if (state === undefined) return { command, failed: false, note: 'Running…' }
	const [head = '', ...rest] = state.split(' · ')
	const exit = /^exit (\d+)$/u.exec(head)
	const killed = /^killed after (\d+)s$/u.exec(head)
	const code = exit ? Number(exit[1]) : undefined
	const status =
		head === 'stopped'
			? 'Stopped before it finished'
			: head === 'stopped, too much output'
				? 'Stopped: it printed too much'
				: killed
					? `Stopped after ${killed[1]}s`
					: code === undefined
						? 'It did not finish'
						: undefined
	const lines = record.output === '' ? [] : record.output.split('\n')
	return {
		command,
		failed: code !== 0,
		...(lines.length ? { stdout: { head: record.output, omitted: 0, total: lines.length } } : {}),
		...(code !== undefined && code !== 0 ? { exitCode: code } : {}),
		...(status ? { status } : {}),
		...(rest.includes('output cut') ? { clipped: true } : {}),
	}
}
