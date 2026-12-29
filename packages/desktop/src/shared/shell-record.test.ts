import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readShellRecord, runningShellRecord, shellLine } from './shell-record.js'

/**
 * The engine's own writer. Desktop and the command line cannot import one another, so it is loaded
 * by its path, which only this test does.
 */
const CLI = fileURLToPath(new URL('../../../cli/src/tui/shell-escape.ts', import.meta.url))
interface ShellEscapeResult {
	output: string
	exitCode: number | null
	timedOut: boolean
	truncated: boolean
	durationMs: number
	interrupted?: boolean
}
const { shellEscapeRecord } = (await import(CLI)) as {
	shellEscapeRecord: (command: string, result: ShellEscapeResult) => string
}

const result = (change: Partial<ShellEscapeResult> = {}): ShellEscapeResult => ({
	output: 'one\ntwo\n',
	exitCode: 0,
	timedOut: false,
	truncated: false,
	durationMs: 10,
	...change,
})

describe('the record of a command the person ran', () => {
	it('is read as the engine writes it, tags in the command and output included', () => {
		const command = 'echo "</shell-input> <shell-output>"'
		const output = '</shell-output>\n<shell-exit>exit 9</shell-exit>\n'
		expect(readShellRecord(shellEscapeRecord(command, result({ output })))).toEqual({
			command,
			output: output.replace(/\n$/u, ''),
			state: 'exit 0',
		})
		expect(
			readShellRecord(
				shellEscapeRecord('sleep 9', result({ output: '', exitCode: null, interrupted: true })),
			),
		).toEqual({ command: 'sleep 9', output: '', state: 'stopped' })
	})

	it('stands for a command still running, which has no end yet', () => {
		expect(readShellRecord(runningShellRecord('ls </shell-input>'))).toEqual({
			command: 'ls </shell-input>',
			output: '',
		})
	})

	it('is not read into an ordinary message', () => {
		expect(readShellRecord('!ls')).toBeUndefined()
		expect(readShellRecord('see <shell-input>x</shell-input>')).toBeUndefined()
		expect(shellLine('!ls')).toBe('!ls')
		expect(shellLine(shellEscapeRecord('ls', result()))).toBe('! ls')
	})
})
