import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider, registerMock } from '../../../provider/index.js'
import { SessionPaths } from '../../../session/paths.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import { testToolset } from '../../../test-support/toolset.js'
import { EditTool } from '../../../tools/builtins/edit.js'
import { GlobTool } from '../../../tools/builtins/glob.js'
import { GrepTool } from '../../../tools/builtins/grep.js'
import { LsTool } from '../../../tools/builtins/ls.js'
import { NotebookEditTool } from '../../../tools/builtins/notebook-edit.js'
import { ReadFileTool } from '../../../tools/builtins/read-file.js'
import { WriteFileTool } from '../../../tools/builtins/write-file.js'
import { ToolManager } from '../../../toolsets/manager.js'
import type { ProjectId, TenantId, TopicId } from '../../../types/ids/index.js'
import { createUserMessage } from '../../../types/message/index.js'
import { generateSessionId } from '../../../utils/id.js'
import { privateTempRootPath } from '../../../utils/temp.js'
import { type QueryParams, drainQuery } from '../index.js'
import { type ToolReviewPrompt, createReviewHandler } from '../review-policy.js'

/**
 * The file tools do not expand variables. A model told the scratch folder is
 * `$NAMZU_SCRATCH` writes `$NAMZU_SCRATCH/make.py`, and a tool that took that
 * literally made a folder with that name in the project. A path that starts with
 * the scratch variable now names the scratch folder, before any check reads it;
 * a path that starts with another variable is refused with the path to use.
 */

registerMock()

const dirs: string[] = []
beforeEach(async () => {
	const base = await mkdtemp(join(tmpdir(), 'namzu-path-variable-'))
	dirs.push(base)
	vi.stubEnv('NAMZU_TMPDIR', base)
})
afterEach(async () => {
	vi.unstubAllEnvs()
	await removeTempDirs(dirs)
	dirs.length = 0
})

const ids = {
	topicId: '78bd1b88-07a8-43ba-b3c1-cc02468a3781' as TopicId,
	projectId: '38018058-7f48-4a66-8cac-67bc513451f4' as ProjectId,
	tenantId: '56b14123-e653-4cef-ac96-21f2d79d9bbd' as TenantId,
}

async function run(
	tool: string,
	args: (own: string) => Record<string, unknown>,
	seed?: (own: string) => Promise<void>,
) {
	const home = await mkdtemp(join(tmpdir(), 'namzu-home-'))
	dirs.push(home)
	const cwd = join(home, 'project')
	await mkdir(cwd)
	const paths = new SessionPaths({ home, slug: '-project', tempRoot: privateTempRootPath() })
	const sessionId = generateSessionId()
	const own = paths.scratchpadPath(sessionId)
	await mkdir(own, { recursive: true, mode: 0o700 })
	await seed?.(own)
	const tools = testToolset(
		WriteFileTool,
		ReadFileTool,
		EditTool,
		GlobTool,
		GrepTool,
		LsTool,
		NotebookEditTool,
	)
	const registry = new ToolManager({ toolsets: [tools], messages: () => [] })
	const prompt = vi.fn<ToolReviewPrompt>(async () => ({ kind: 'reject', feedback: 'no' }))
	const result = await drainQuery({
		provider: new MockLLMProvider({
			turns: [
				{ toolCalls: [{ id: 'c1', name: tool, args: args(own) }], finishReason: 'tool_calls' },
				{ text: 'done' },
			],
		}),
		toolsets: [tools],
		turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 200_000, maxIterations: 4 },
		agentId: 'a',
		agentName: 'A',
		messages: [createUserMessage('go')],
		workingDirectory: cwd,
		outsideRootAccess: 'review',
		resumeHandler: createReviewHandler({ mode: 'prompt', prompt, registry }),
		sessionId,
		sessionLog: new InMemorySessionLog({ sessionId }),
		paths,
		...ids,
	} as QueryParams)
	const texts = result.messages
		.filter((m) => m.role === 'tool' && typeof m.content === 'string')
		.map((m) => m.content as string)
		.join('\n')
	return { cwd, own, prompt, texts }
}

const spellings = [
	['$NAMZU_SCRATCH', (p: string) => `$NAMZU_SCRATCH/${p}`],
	['${NAMZU_SCRATCH}', (p: string) => `\${NAMZU_SCRATCH}/${p}`],
] as const

describe.each(spellings)('a path that starts with %s', (_label, spell) => {
	it('writes into the scratch folder, creates no folder named after the variable, and asks nothing', async () => {
		const out = await run('write', () => ({ path: spell('make.py'), content: 'print(1)' }))
		expect(await readFile(join(out.own, 'make.py'), 'utf8')).toBe('print(1)')
		expect(await readdir(out.cwd)).toEqual([])
		expect(out.prompt).not.toHaveBeenCalled()
	})

	it('reads from the scratch folder', async () => {
		const out = await run(
			'read',
			() => ({ path: spell('note.txt') }),
			(own) => writeFile(join(own, 'note.txt'), 'SEEDED_TEXT'),
		)
		expect(out.texts).toContain('SEEDED_TEXT')
		expect(out.prompt).not.toHaveBeenCalled()
	})

	it('edits a file in the scratch folder', async () => {
		const out = await run(
			'edit',
			() => ({ path: spell('note.txt'), old_string: 'before', new_string: 'after' }),
			(own) => writeFile(join(own, 'note.txt'), 'before'),
		)
		expect(await readFile(join(out.own, 'note.txt'), 'utf8')).toBe('after')
		expect(await readdir(out.cwd)).toEqual([])
	})

	it('lists, globs and greps the scratch folder', async () => {
		const seed = (own: string) => writeFile(join(own, 'found.txt'), 'NEEDLE_LINE')
		const ls = await run('ls', () => ({ path: spell('') }), seed)
		expect(ls.texts).toContain('found.txt')
		const glob = await run('glob', () => ({ pattern: '*.txt', path: spell('') }), seed)
		expect(glob.texts).toContain('found.txt')
		const grep = await run('grep', () => ({ pattern: 'NEEDLE', path: spell('') }), seed)
		expect(grep.texts).toContain('found.txt')
		for (const out of [ls, glob, grep]) expect(out.prompt).not.toHaveBeenCalled()
	})

	it('shows a reviewer the settled notebook path, not the variable', async () => {
		const out = await run('notebook_edit', () => ({
			notebook_path: spell('missing.ipynb'),
			new_source: 'x',
			edit_mode: 'insert',
		}))
		const reviewed = out.prompt.mock.calls[0]?.[0].toolCalls[0]?.input as { notebook_path: string }
		expect(reviewed.notebook_path).toBe(join(out.own, 'missing.ipynb'))
		expect(await readdir(out.cwd)).toEqual([])
	})
})

describe('a path that starts with any other variable', () => {
	it.each([
		['write', (p: string) => ({ path: p, content: 'x' })],
		['read', (p: string) => ({ path: p })],
		['edit', (p: string) => ({ path: p, old_string: 'a', new_string: 'b' })],
		['glob', (p: string) => ({ pattern: '*', path: p })],
		['grep', (p: string) => ({ pattern: 'a', path: p })],
		['ls', (p: string) => ({ path: p })],
		['notebook_edit', (p: string) => ({ notebook_path: p, new_source: 'x', edit_mode: 'insert' })],
	] as const)(
		'is refused by %s with the absolute path to use, and makes no folder',
		async (tool, shape) => {
			const out = await run(tool, () => shape('$PROJECT_DIR/make.py'))
			expect(out.texts).toContain('do not expand variables')
			expect(out.texts).toContain(join(out.own, 'make.py'))
			expect(await readdir(out.cwd)).toEqual([])
			expect(out.prompt).not.toHaveBeenCalled()
		},
	)

	it('is refused for a longer name that merely starts like the scratch variable', async () => {
		const out = await run('write', () => ({ path: '$NAMZU_SCRATCH_OTHER/a.py', content: 'x' }))
		expect(out.texts).toContain('do not expand variables')
		expect(await readdir(out.cwd)).toEqual([])
	})

	it('leaves a variable that is not at the start of the path alone', async () => {
		const out = await run('write', () => ({ path: 'a/$HOME/x.txt', content: 'x' }))
		expect(out.texts).not.toContain('do not expand variables')
	})
})

describe('a path that climbs out of the scratch folder after the variable', () => {
	it.each(['$NAMZU_SCRATCH', '${NAMZU_SCRATCH}'])(
		'is checked as the folder it really names (%s)',
		async (variable) => {
			const out = await run('write', (own) => ({
				path: `${variable}/${relative(own, join(own, '..', '..', '..', '..', 'outside-the-roots.txt'))}`,
				content: 'x',
			}))
			expect(out.prompt).toHaveBeenCalled()
			await expect(
				readFile(join(out.own, '..', '..', '..', '..', 'outside-the-roots.txt')),
			).rejects.toThrow()
		},
	)
})
