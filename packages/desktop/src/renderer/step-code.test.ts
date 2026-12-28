/**
 * What an opened edit or read shows, and what its copy button hands over. The facts and the views
 * come from the engine's own tools run on real files, so a change in what they record is met here.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	EditTool,
	NotebookEditTool,
	ReadFileTool,
	type ToolCallView,
	type ToolContext,
	type ToolFacts,
	type ToolResult,
	WriteFileTool,
	writtenContent,
} from '@namzu/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import { StepBox } from './step-box.js'
import { toolTranscriptPresentation } from './tool-transcript-presentation.js'

let folder = ''
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'namzu-step-code-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const context = (): ToolContext =>
	({
		sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b',
		turnId: '5c7199f4-0953-4c53-9580-a77224d2fe7a',
		workingDirectory: folder,
		abortSignal: new AbortController().signal,
		env: {},
		log: () => undefined,
	}) as unknown as ToolContext

interface Tool {
	execute(input: never, context: ToolContext): Promise<ToolResult>
	presentCall?(input: never): unknown
	presentResult?(input: never, result: ToolResult): unknown
}

/** The row a live conversation would hold after the tool ran: asked first, then answered. */
async function ran(
	name: string,
	tool: unknown,
	input: Record<string, unknown>,
): Promise<ThreadState> {
	const run = tool as Tool
	const asked = (run.presentCall?.(input as never) ?? {
		kind: 'generic',
		label: name,
	}) as ToolCallView
	const result = await run.execute(input as never, context())
	if (!result.success) throw new Error(result.error ?? result.output)
	const answered = (run.presentResult?.(input as never, result) ?? {
		kind: 'terminal',
		output: result.output,
	}) as ToolCallView
	return row(name, asked, 'completed', answered, result.facts, writtenContent(name, input))
}

function row(
	name: string,
	asked: ToolCallView,
	status: 'completed' | 'failed',
	answered: ToolCallView,
	facts?: ToolFacts,
	/** What the engine hands over of a write, on the call's first update. */
	written?: string,
): ThreadState {
	let thread = applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Go' })
	thread = applyEvent(thread, { kind: 'state', sessionId: 's', running: true, queued: [] })
	const send = (update: Record<string, unknown>) => {
		thread = applyEvent(thread, {
			kind: 'update',
			sessionId: 's',
			projectId: 'p',
			update: { kind: 'tool_call', toolCallId: 'c', title: name, ...update },
		} as never)
	}
	send({ status: 'pending', view: asked, ...(written === undefined ? {} : { written }) })
	send({ status, view: answered, ...(facts ? { facts } : {}) })
	return thread
}

/** The same row as an older engine leaves it: the record, without the content the call asked. */
function recordOnly(thread: ThreadState): ThreadState {
	const { written: _written, ...tool } = thread.tools['1:c'] as ThreadState['tools'][string]
	return { ...thread, tools: { ...thread.tools, '1:c': tool } }
}

const opened = (thread: ThreadState) => toolTranscriptPresentation(thread, '1:c')?.code

function diff(thread: ThreadState) {
	const code = opened(thread)
	if (code?.kind !== 'diff') throw new Error(`no changed lines: ${JSON.stringify(code)}`)
	return code
}

const onDisk = (name: string) => readFileSync(join(folder, name), 'utf8')
const put = (name: string, content: string) => writeFileSync(join(folder, name), content)

describe('copy on a newly written file hands over the file as it is', () => {
	it.each([
		['no line end after the last line', 'one\ntwo'],
		['a line end after the last line', 'one\ntwo\n'],
		['Windows line ends', 'one\r\ntwo\r\n'],
		['Windows line ends and none at the end', 'one\r\ntwo'],
		['empty lines at the end', 'one\n\n\n'],
		['letters of more than one byte', 'çğ 漢字 😀\n\tindented  \n'],
		['lines that look like diff marks', '-minus\n+plus\n context\n\\ No newline at end of file\n'],
	])('%s', async (_, content) => {
		const thread = await ran('write', WriteFileTool, { path: 'new.txt', content })
		expect(onDisk('new.txt')).toBe(content)
		expect(diff(thread).copy).toEqual({ label: 'Copy new text', text: content })
	})

	it.each([
		['a line cut for length', `short\n${'x'.repeat(900)}\nlast\n`],
		['a line cut in the middle of a two part letter', `${'a'.repeat(497)}😀bbbb\n`],
		['more lines than a record carries', `${'line\n'.repeat(450)}`],
	])('copies what was asked, and nothing where only the record is left: %s', async (_, content) => {
		const thread = await ran('write', WriteFileTool, { path: 'new.txt', content })
		expect(diff(thread).copy).toEqual({ label: 'Copy new text', text: content })
		expect(diff(recordOnly(thread)).copy).toBeUndefined()
	})

	it('says that not all of a long new file is shown', async () => {
		const thread = await ran('write', WriteFileTool, {
			path: 'new.txt',
			content: 'line\n'.repeat(450),
		})
		const code = diff(thread)
		expect(code.cut).toBe(true)
		expect(renderToStaticMarkup(createElement(StepBox, { code }))).toContain(
			'Not all of it is shown here.',
		)
	})

	it('hands over the whole new content of a file written over', async () => {
		put('held.txt', 'keep\nold\nkeep too\n')
		const thread = await ran('write', WriteFileTool, {
			path: 'held.txt',
			content: 'keep\nnew\nkeep too\n',
		})
		const code = diff(thread)
		expect(code.copy).toEqual({ label: 'Copy new text', text: 'keep\nnew\nkeep too\n' })
		expect(code.hunks.flat().filter((line) => line.kind !== 'context')).toEqual([
			{ kind: 'remove', line: 2, text: 'old' },
			{ kind: 'add', line: 2, text: 'new' },
		])
		expect(renderToStaticMarkup(createElement(StepBox, { code }))).toContain('Copy new text')
	})

	it('offers none for a file written over when the content did not come with the call', async () => {
		put('held.txt', 'keep\nold\n')
		const long = `keep\n${'n'.repeat(70_000)}\n`
		const code = diff(await ran('write', WriteFileTool, { path: 'held.txt', content: long }))
		expect(code.copy).toBeUndefined()
		expect(renderToStaticMarkup(createElement(StepBox, { code }))).not.toContain('Copy')
	})
})

describe('an edit opens to its change at the file’s own line numbers', () => {
	const file = Array.from({ length: 20 }, (_, index) => `row ${index + 1}`).join('\n')

	it('keeps three lines around the change and copies the new text exactly', async () => {
		put('a.txt', file)
		const thread = await ran('edit', EditTool, {
			path: 'a.txt',
			old_string: 'row 10\n',
			new_string: 'ten\n  and a half\n',
		})
		const code = diff(thread)
		expect(code.numbered).toBe(true)
		expect(code.hunks).toHaveLength(1)
		expect(code.hunks[0]?.map((line) => [line.kind, line.line, line.text])).toEqual([
			['context', 7, 'row 7'],
			['context', 8, 'row 8'],
			['context', 9, 'row 9'],
			['remove', 10, 'row 10'],
			['add', 10, 'ten'],
			['add', 11, '  and a half'],
			['context', 12, 'row 11'],
			['context', 13, 'row 12'],
			['context', 14, 'row 13'],
		])
		expect(code.copy).toEqual({ label: 'Copy new text', text: 'ten\n  and a half\n' })
	})

	it('copies the removed text of a removal, and says so', async () => {
		put('a.txt', file)
		const thread = await ran('edit', EditTool, {
			path: 'a.txt',
			old_string: 'row 4\n',
			new_string: '',
		})
		expect(diff(thread).copy).toEqual({ label: 'Copy removed text', text: 'row 4\n' })
	})

	it('draws every change of several edits and offers no copy of one of them', async () => {
		put('a.txt', file)
		const thread = await ran('edit', EditTool, {
			path: 'a.txt',
			edits: [
				{ old_string: 'row 2\n', new_string: 'two\n' },
				{ old_string: 'row 18\n', new_string: 'eighteen\n' },
			],
		})
		const code = diff(thread)
		expect(code.hunks.flat().filter((line) => line.kind === 'add')).toEqual([
			{ kind: 'add', line: 2, text: 'two' },
			{ kind: 'add', line: 18, text: 'eighteen' },
		])
		expect(code.hunks).toHaveLength(2)
		expect(code.copy).toBeUndefined()
	})

	it('shows Windows line ends as lines, with no stray character', async () => {
		put('w.txt', 'one\r\ntwo\r\nthree\r\n')
		const thread = await ran('edit', EditTool, {
			path: 'w.txt',
			old_string: 'two',
			new_string: '2',
		})
		for (const line of diff(thread).hunks.flat()) expect(line.text).not.toContain('\r')
	})

	it('has nothing to open for a change that did not happen, whatever its view still says', () => {
		const asked: ToolCallView = { kind: 'diff', path: 'a.txt', before: 'a', after: 'b' }
		expect(opened(row('edit', asked, 'completed', asked))).toBeDefined()
		expect(opened(row('edit', asked, 'failed', asked))).toBeUndefined()
	})
})

describe('a read opens to the lines that were read', () => {
	it('numbers them as they are in the file, not from one', async () => {
		put('r.txt', 'a\r\nb\r\nc\r\n  d\r\ne\r\nf\r\n')
		const thread = await ran('read', ReadFileTool, { path: 'r.txt', offset: 3, limit: 3 })
		const code = opened(thread)
		if (code?.kind !== 'read') throw new Error('no lines')
		expect(code.rows.map((line) => [line.line, line.text])).toEqual([
			[3, 'c'],
			[4, '  d'],
			[5, 'e'],
		])
	})

	it('has no box for a read that returned no lines of a file', () => {
		const answered: ToolCallView = { kind: 'terminal', output: 'File is unchanged.' }
		const asked: ToolCallView = { kind: 'generic', label: 'r.txt' }
		for (const facts of [
			{ kind: 'read', path: 'r.txt', unchanged: true },
			{ kind: 'read', path: 'r.png', binary: true },
			{ kind: 'read', path: 'r.txt' },
		] satisfies ToolFacts[])
			expect(opened(row('read', asked, 'completed', answered, facts))).toBeUndefined()
	})
})

describe('a notebook change opens to its one cell', () => {
	const notebook = {
		cells: [
			{ cell_type: 'markdown', id: 'intro', metadata: {}, source: ['# Title'] },
			{
				cell_type: 'code',
				id: 'calc',
				metadata: {},
				execution_count: 1,
				outputs: [],
				source: ['print(1)\n', 'print(2)'],
			},
		],
		metadata: {},
		nbformat: 4,
		nbformat_minor: 5,
	}

	async function changed(input: Record<string, unknown>) {
		put('n.ipynb', JSON.stringify(notebook))
		const thread = await ran('notebook_edit', NotebookEditTool, {
			notebook_path: 'n.ipynb',
			...input,
		})
		return toolTranscriptPresentation(thread, '1:c')
	}

	it.each([
		[
			'replaced',
			{ cell_id: 'calc', new_source: 'x = 1' },
			'Edited a cell in',
			'Code cell',
			'x = 1',
		],
		[
			'inserted',
			{ edit_mode: 'insert', cell_id: 'intro', cell_type: 'markdown', new_source: 'More words' },
			'Added a cell to',
			'Markdown cell',
			'More words',
		],
		[
			'deleted',
			{ edit_mode: 'delete', cell_id: 'calc' },
			'Deleted a cell from',
			'Code cell',
			'print(1)\nprint(2)',
		],
	])('%s: says what happened and shows that cell', async (change, input, lead, title, source) => {
		const shown = await changed(input)
		expect(shown?.label).toBe(`${lead} n.ipynb`)
		expect(shown?.code).toMatchObject({ kind: 'cell', title, source, change })
	})

	it('offers no copy of a cell too long to be carried whole', async () => {
		const long = await changed({ cell_id: 'calc', new_source: 'x'.repeat(25_000) })
		const short = await changed({ cell_id: 'calc', new_source: 'x = 1' })
		const draw = (code: NonNullable<typeof long>['code']) =>
			code ? renderToStaticMarkup(createElement(StepBox, { code })) : ''
		expect(draw(short?.code)).toContain('aria-label="Copy cell"')
		expect(long?.code).toMatchObject({ kind: 'cell', cut: true })
		expect(draw(long?.code)).not.toContain('Copy')
		expect(draw(long?.code)).toContain('Not all of it is shown here.')
	})
})
