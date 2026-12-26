import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MessageContent, RunCommandContext } from './message.js'
import { runnableCommand } from './run-command.js'

describe('which block of code may be run from its box', () => {
	it('is one seen line of shell', () => {
		expect(runnableCommand('bash', 'pnpm test\n')).toBe('pnpm test')
		expect(runnableCommand('ZSH', 'ls -la')).toBe('ls -la')
	})

	it('is never something other than the line a person reads', () => {
		for (const [language, text] of [
			['python', 'print(1)'],
			['', 'ls'],
			['bash', ''],
			['bash', 'cd /tmp\nrm -r x'],
			['bash', 'cd /tmp\rrm -r x'],
			['bash', '# ls'],
			['bash', 'rm -r build \\'],
			['bash', 'ls \u0003'],
			['bash', 'ls \u202e txt'],
			['bash', 'ls\u200b'],
			['bash', 'ls\u2028rm x'],
		] as const)
			expect(runnableCommand(language, text), JSON.stringify(text)).toBeUndefined()
	})
})

const draw = (
	text: string,
	options: { commands?: boolean; finished?: boolean; host?: boolean } = {},
) => {
	const content = createElement(MessageContent, {
		markdown: true,
		text,
		commands: options.commands ?? true,
		settled: options.finished ?? true,
		finished: options.finished ?? true,
	})
	return renderToStaticMarkup(
		createElement(
			RunCommandContext.Provider,
			{ value: (options.host ?? true) ? () => undefined : null },
			content,
		),
	)
}
const RUN = 'aria-label="Run in a new terminal"'
const block = '```bash\nrm -r build\n```'

describe('the Run button of a reply', () => {
	it('stands on a finished block the model wrote, where a terminal can be opened', () => {
		expect(draw(block)).toContain(RUN)
	})

	it('is absent on text that is not the model’s, without a terminal, and on half a line', () => {
		expect(draw(block, { commands: false })).not.toContain(RUN)
		expect(draw(block, { host: false })).not.toContain(RUN)
		expect(draw('```bash\nrm -r bui')).not.toContain(RUN)
	})
})
