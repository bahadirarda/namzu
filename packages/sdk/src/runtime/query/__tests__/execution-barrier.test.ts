import { describe, expect, it } from 'vitest'

import { BashTool } from '../../../tools/builtins/bash.js'
import { EditTool } from '../../../tools/builtins/edit.js'
import { PowerShellTool } from '../../../tools/builtins/powershell.js'
import { SkillTool } from '../../../tools/builtins/skill.js'
import type { ToolDefinition } from '../../../types/tool/index.js'
import { isExecutionBarrier } from '../execution-barrier.js'
import { startsBeforeReplyEnds } from '../streaming-starts.js'

const marked = (tool: unknown): ToolDefinition => ({
	...(tool as ToolDefinition),
	executionBarrier: true,
})
const bash = marked(BashTool)
const powershell = marked(PowerShellTool)

describe('a shell marked as an ordering boundary', () => {
	it.each([
		'ls',
		'grep -rn foo .',
		'grep -rIl -w "foo" a b 2>/dev/null | head -20',
		'find . -name "*.ts"',
		'grep -rn export src',
		'grep -n "cd foo" notes.md',
	])('is none for a line that only looks: %s', (command) => {
		expect(isExecutionBarrier(bash, { command })).toBe(false)
		expect(startsBeforeReplyEnds('bash', bash, { command }, undefined)).toBe(true)
	})

	it.each([
		'cd src',
		'cd src && ls',
		'ls; cd ..',
		'LC_ALL=C cd src',
		'>/dev/null cd src',
		'export A=1',
		'A=1',
		'source env.sh',
		'touch x',
		'ls > list.txt',
		'npm test',
	])('is one for a line that changes something, or the folder: %s', (command) => {
		expect(isExecutionBarrier(bash, { command })).toBe(true)
		expect(startsBeforeReplyEnds('bash', bash, { command }, undefined)).toBe(false)
	})

	it('is one for a call that starts a job, and for input that is not a command', () => {
		expect(isExecutionBarrier(bash, { command: 'ls', run_in_background: true })).toBe(true)
		expect(isExecutionBarrier(bash, {})).toBe(true)
		expect(isExecutionBarrier(bash, null)).toBe(true)
	})

	it('reads PowerShell as PowerShell', () => {
		const barrier = (command: string) => isExecutionBarrier(powershell, { command })
		expect(barrier('Get-ChildItem src')).toBe(false)
		expect(barrier('Set-Location src')).toBe(true)
		expect(barrier('Get-ChildItem src; Set-Location src')).toBe(true)
		expect(barrier('Remove-Item x')).toBe(true)
	})
})

describe('any other tool', () => {
	it('is a boundary exactly when it is marked as one', () => {
		expect(isExecutionBarrier(SkillTool as unknown as ToolDefinition, { name: 'x' })).toBe(true)
		expect(isExecutionBarrier(marked(EditTool), {})).toBe(true)
		expect(isExecutionBarrier(BashTool as unknown as ToolDefinition, { command: 'touch x' })).toBe(
			false,
		)
		expect(isExecutionBarrier(undefined, {})).toBe(false)
	})
})
