import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CommandShell } from '../shared/command-marks.js'
import { type CommandRunner, RunCommandContext } from './command-box.js'
import { commandRuns } from './command-runs.js'
import { MessageContent } from './message.js'
import { runnableCommand } from './run-command.js'

const command = (language: string, text: string, shell: CommandShell = 'posix') =>
	runnableCommand(language, text, shell)

describe('which block of code may be run from its box', () => {
	it('is one seen line of shell', () => {
		expect(command('bash', 'pnpm test\n')).toEqual({ command: 'pnpm test' })
		expect(command('ZSH', 'ls -la')).toEqual({ command: 'ls -la' })
		expect(command('shellscript', 'a && b | c')).toEqual({ command: 'a && b | c' })
	})

	it('is also a line of plain text that marks itself or names a program', () => {
		expect(command('text', '! make all && make check')).toEqual({
			command: 'make all && make check',
		})
		expect(command('', 'sudo FOO=1 npm run build')).toEqual({
			command: 'sudo FOO=1 npm run build',
		})
		expect(command('text', './start.sh --port 3')).toEqual({ command: './start.sh --port 3' })
		for (const text of ['Done in 3s', 'npm test && rm -r x', 'git log > out', 'echo $HOME'])
			expect(command('text', text), text).toBeUndefined()
	})

	it('is never something other than the line a person reads', () => {
		for (const [language, text] of [
			['python', 'print(1)'],
			['powershell', 'Get-Item .'],
			['bash', ''],
			['bash', 'cd /tmp\nrm -r x'],
			['bash', 'cd /tmp\rrm -r x'],
			['bash', '# ls'],
			['bash', 'rm -r build \\'],
			['bash', 'ls \u0003'],
			['bash', 'ls \u202e txt'],
			['bash', 'ls\u200b'],
			['bash', 'ls\u2028rm x'],
			['bash', 'echo \u05d0\u05d1 abc'],
			['bash', `ls a${'\u0301'.repeat(9)}`],
		] as const)
			expect(command(language, text), JSON.stringify(text)).toBeUndefined()
	})

	it('reads PowerShell where that is the shell, and says what it would not read', () => {
		expect(command('pwsh', 'Get-Item .', 'powershell')).toEqual({ command: 'Get-Item .' })
		expect(command('bash', 'pnpm test', 'powershell5')).toEqual({ command: 'pnpm test' })
		expect(command('bash', 'echo "a && b"', 'powershell5')).toEqual({ command: 'echo "a && b"' })
		for (const text of ['export A=1', 'rm -rf build', 'ls -la', 'make >/dev/null', 'A=1 npm start'])
			expect(command('bash', text, 'powershell')?.blocked, text).toBe(true)
		for (const text of ['a && b', 'a || b', 'curl -fsSL https://x.test']) {
			expect(command('bash', text, 'powershell')?.blocked, text).toBeUndefined()
			expect(command('bash', text, 'powershell5')?.blocked, text).toBe(true)
		}
	})
})

const runner = (conversation: string): CommandRunner => ({
	conversation,
	shell: 'posix',
	run: () => undefined,
	stop: () => undefined,
	show: () => undefined,
})
const draw = (
	text: string,
	options: { model?: boolean; finished?: boolean; host?: string | null } = {},
) => {
	const content = createElement(MessageContent, {
		markdown: true,
		text,
		commands: (options.model ?? true) ? 'reply' : undefined,
		settled: options.finished ?? true,
		finished: options.finished ?? true,
	})
	const host = options.host === undefined ? 'c' : options.host
	return renderToStaticMarkup(
		createElement(
			RunCommandContext.Provider,
			{ value: host === null ? null : runner(host) },
			content,
		),
	)
}
const RUN = 'aria-label="Run in a new terminal"'
const STOP = 'aria-label="Stop command"'
const OUTPUT = 'class="command-output"'
const block = '```bash\nrm -r build\n```'
/** The block above is the first of the reply `reply`. */
const keyIn = (conversation: string) => `${conversation}\nreply:0`

describe('the Run button of a reply', () => {
	it('stands on a finished block the model wrote, where a terminal can be opened', () => {
		expect(draw(block)).toContain(RUN)
		expect(draw(block)).not.toContain(OUTPUT)
	})

	it('is absent on text that is not the model’s, without a terminal, and on half a line', () => {
		expect(draw(block, { model: false })).not.toContain(RUN)
		expect(draw(block, { host: null })).not.toContain(RUN)
		expect(draw('```bash\nrm -r bui')).not.toContain(RUN)
	})

	it('stops its own running line, and holds the conversation’s other lines until that ends', () => {
		const told = commandRuns.start(keyIn('one'), { conversation: 'one', tabId: 'tab-1' })
		const running = draw(block, { host: 'one' })
		expect(running).toContain(STOP)
		expect(running).not.toContain(OUTPUT)
		const other = draw(`Before it.\n\n${block}`, { host: 'one' })
		expect(other).toContain(`${RUN} disabled=""`)
		told({ output: 'removed 3 files' })
		const printing = draw(block, { host: 'one' })
		expect(printing).toContain(OUTPUT)
		expect(printing).toContain('removed 3 files')
		expect(printing).toContain('aria-label="Show in terminal"')
		told({ running: false })
		expect(draw(`Before it.\n\n${block}`, { host: 'one' })).not.toContain('disabled=""')
		expect(draw(block, { host: 'one' })).toContain(RUN)
	})

	it('says how a line ended that printed nothing, or whose terminal went away', () => {
		const told = commandRuns.start(keyIn('two'), { conversation: 'two', tabId: 'tab-2' })
		told({ running: false })
		expect(draw(block, { host: 'two' })).toContain('No output')
		told({ lost: true, closed: true })
		const gone = draw(block, { host: 'two' })
		expect(gone).toContain('The terminal went away before the command finished.')
		expect(gone).not.toContain('aria-label="Show in terminal"')
	})
})
