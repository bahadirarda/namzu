import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { EXPLORE_AGENT_PROMPT } from '../../../agents/explore.js'
import { PLAN_AGENT_PROMPT } from '../../../agents/plan.js'
import { isReadOnlyCommandLine } from '../../../authorization/readonly-commands.js'
import { createReviewHandler } from '../../../runtime/query/review-policy.js'
import type { ToolContext } from '../../../types/tool/index.js'
import { readOnlyCallRefusal } from '../../trusted-read-only.js'
import { BashTool } from '../bash.js'
import { EditTool } from '../edit.js'
import { commandNotFoundHint } from '../exit-semantics.js'
import { GlobTool } from '../glob.js'
import { ReadFileTool } from '../read-file.js'
import { shellShownFiles } from '../shell-read-credit.js'
import { WriteFileTool } from '../write-file.js'

/** What a tool or a role tells the model is held against what the code then does. */

const made: string[] = []
afterEach(() => {
	for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function folder(): string {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-texts-'))
	made.push(dir)
	return dir
}

const context = (workingDirectory: string) =>
	({ workingDirectory, env: {} }) as unknown as ToolContext

const parameter = (tool: { inputSchema: unknown }, name: string): string =>
	(tool.inputSchema as { shape: Record<string, { description?: string }> }).shape[name]
		?.description ?? ''

describe('a command form named as one that only reads', () => {
	it.each([
		['the explore brief', EXPLORE_AGENT_PROMPT],
		['the plan brief', PLAN_AGENT_PROMPT],
		['the refusal a read-only delegate gets', readOnlyCallRefusal('bash')],
	])('is accepted as one: %s', (_name, text) => {
		const list = /printing a file, (.+?)(?:,| or) (node --version)/.exec(text)
		const named = [...(list?.[1]?.split(', ') ?? []), list?.[2] ?? '']
		expect(named).toEqual(['git status', 'git log', 'git diff', 'node --version'])
		for (const line of named) expect(isReadOnlyCommandLine(line, 'bash'), line).toBe(true)
	})

	it('is what the hint for a missing program says to run', () => {
		const hint = commandNotFoundHint(127, 'bash: line 1: node: command not found') ?? ''
		const line = /Look it up once \(([^,]+),/.exec(hint)?.[1] ?? ''
		expect(line).toContain('node')
		expect(isReadOnlyCommandLine(line, 'bash')).toBe(true)
	})
})

describe('git in another folder', () => {
	it('is told to take the folder as git -C with an absolute path, because workdir asks', () => {
		const dir = folder()
		expect(BashTool.description).toContain('`git -C <absolute path>`')
		expect(parameter(BashTool, 'workdir')).toContain('For git')
		expect(BashTool.isReadOnly?.({ command: 'git status', workdir: dir } as never)).toBe(false)
		expect(BashTool.isReadOnly?.({ command: 'ls', workdir: dir } as never)).toBe(true)
		expect(isReadOnlyCommandLine(`git -C ${dir} status`, 'bash')).toBe(true)
	})
})

describe('leaving the sandbox', () => {
	it('is described as asking except in bypass, which is what the review does', async () => {
		const text = parameter(BashTool, 'dangerously_disable_sandbox')
		expect(text).toContain('bypass mode runs it unasked')
		const call = {
			id: 'c1',
			name: 'bash',
			input: { command: 'make', dangerously_disable_sandbox: true },
			isDestructive: false,
			authorization: { decision: 'review' as const },
			escalation: { sandboxEscape: true },
		}
		const request = {
			type: 'tool_review',
			sessionId: 's',
			turnId: 't',
			checkpointId: 'c',
			toolCalls: [call],
		} as never
		expect(await createReviewHandler({ mode: 'bypass' })(request)).toMatchObject({
			action: 'approve_tools',
		})
		expect(await createReviewHandler({ mode: 'prompt' })(request)).toMatchObject({
			action: 'reject_tools',
		})
	})
})

describe('what a file listing leaves out', () => {
	it('is named by glob: folders and links, which a shell ls shows', async () => {
		const dir = folder()
		mkdirSync(join(dir, 'sub'))
		writeFileSync(join(dir, 'a.txt'), 'x')
		symlinkSync(join(dir, 'a.txt'), join(dir, 'link.txt'))

		const listed = await GlobTool.execute(
			GlobTool.inputSchema.parse({ pattern: '*' }),
			context(dir),
		)

		expect(listed.output).toContain('a.txt')
		expect(listed.output).not.toContain('sub')
		expect(listed.output).not.toContain('link.txt')
		expect(GlobTool.description).toContain('folders and symlinks are neither listed nor followed')
		expect(GlobTool.description).toContain('`ls`')
		expect(isReadOnlyCommandLine('ls -l', 'bash')).toBe(true)
	})

	it('is said by read when it is given a folder', async () => {
		const dir = folder()
		mkdirSync(join(dir, 'sub'))

		const result = await ReadFileTool.execute({ path: 'sub' } as never, context(dir))

		expect(result.success).toBe(false)
		expect(result.error).toContain('list a folder with a shell `ls`')
	})
})

describe('the path a write takes', () => {
	it('is said to be absolute or relative, and both are written', async () => {
		const dir = folder()
		expect(parameter(WriteFileTool, 'path')).toContain('absolute or relative')
		for (const path of ['relative.txt', join(dir, 'absolute.txt')]) {
			const result = await WriteFileTool.execute({ path, content: 'x' } as never, context(dir))
			expect(result.success, path).toBe(true)
		}
	})
})

describe('what edit and write say counts as having read a file', () => {
	it('does not deny a shell read, which the kernel credits', () => {
		expect(shellShownFiles('cat a.ts', false)).toEqual([{ operand: 'a.ts', full: true }])
		for (const tool of [EditTool, WriteFileTool]) {
			expect(tool.description).not.toContain('shell read')
			expect(tool.description).not.toContain('use the `read` tool on it first')
		}
	})
})
