import type { AcpSessionUpdate } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import { outputCardKind } from '../shared/output-files.js'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import {
	type OutputFile,
	opensInBrowser,
	outputFiles,
	outputForLink,
	outputOpensInBrowser,
	outputToOpen,
	previewKind,
	watchOutputs,
} from './outputs-model.js'

function turn(thread: ThreadState, prompt: string): ThreadState {
	return applyEvent(applyEvent(thread, { kind: 'prompt', sessionId: 's', prompt, at: 1000 }), {
		kind: 'state',
		sessionId: 's',
		running: true,
		queued: [],
	})
}
function wrote(
	thread: ThreadState,
	id: string,
	path: string,
	before: string,
	after: string,
): ThreadState {
	const update = (status: 'pending' | 'completed'): AcpSessionUpdate => ({
		kind: 'tool_call',
		toolCallId: id,
		title: 'write',
		status,
		view: { kind: 'diff', path, before, after },
		...(status === 'completed'
			? {
					facts: {
						kind: 'write',
						path,
						operation: before ? 'updated' : 'created',
						added: 3,
						removed: 0,
					},
				}
			: {}),
	})
	let next = applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: update('pending'),
	})
	next = applyEvent(next, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: update('completed'),
	})
	return next
}

describe('what a conversation wrote', () => {
	it('lists each written file once, newest turn first, with a kind', () => {
		let thread = turn(emptyThread(), 'make a page')
		thread = wrote(thread, 'a', 'cafe/index.html', '', '<h1>hi</h1>\n')
		thread = wrote(thread, 'b', 'notes/plan.md', '', '# plan\n')
		thread = turn(thread, 'again')
		thread = wrote(thread, 'c', 'cafe/index.html', '<h1>hi</h1>\n', '<h1>hello</h1>\n')
		const outputs = outputFiles(thread)
		expect(outputs.map((file) => `${file.name}:${file.kind}:${file.turn}`)).toEqual([
			'index.html:html:2',
			'plan.md:markdown:1',
		])
		const page = outputs[0]
		expect(page?.version).toBe(2)
		expect(page?.created).toBe(true)
		expect(page?.folder).toBe('cafe')
	})

	it('classifies by extension', () => {
		expect(previewKind('a/B.HTML')).toBe('html')
		expect(previewKind('x.md')).toBe('markdown')
		expect(previewKind('x.png')).toBe('image')
		expect(previewKind('x.ts')).toBe('code')
		expect(previewKind('Makefile')).toBe('code')
	})

	it('leaves out the files of a turn that was put back', () => {
		let thread = turn(emptyThread(), 'make a page')
		thread = wrote(thread, 'a', 'index.html', '', '<p>x</p>\n')
		expect(outputFiles(thread)).toHaveLength(1)
		const undone = {
			...thread,
			turns: { ...thread.turns, 1: { ...thread.turns[1], turnId: 't1' } },
			undo: { t1: { status: 'undone' } },
		} as unknown as ThreadState
		expect(outputFiles(undone)).toHaveLength(0)
	})
})

describe('what opens by itself', () => {
	const file = (path: string, extra: { version?: number; made?: true; shared?: true } = {}) => ({
		path,
		name: path,
		folder: '',
		kind: previewKind(path),
		turn: 1,
		version: extra.version ?? 1,
		created: true,
		cardKind: outputCardKind(path),
		...(extra.made ? { made: true as const } : {}),
		...(extra.shared ? { shared: true as const } : {}),
	})
	/** A turn that starts with `before` on hand and ends with `after`. */
	const turn = (before: ReturnType<typeof file>[], after: ReturnType<typeof file>[]) => {
		const started = outputToOpen(watchOutputs(before), before, true)
		const during = outputToOpen(started.watch, after, true)
		return { during, ended: outputToOpen(during.watch, after, false) }
	}

	it('waits for the reply to end for a page, picture or PDF the turn wrote', () => {
		for (const path of ['a.html', 'a.png', 'a.svg', 'a.pdf']) {
			const { during, ended } = turn([], [file(path)])
			expect(during.open).toBeUndefined()
			expect(ended.open?.path).toBe(path)
		}
	})

	it('never opens notes, code or a document only written', () => {
		for (const path of ['notes.md', 'a.ts', 'report.docx', 'table.csv'])
			expect(turn([], [file(path)]).ended.open).toBeUndefined()
	})

	it('leaves a file only a command made to be pressed', () => {
		expect(turn([], [file('a.pdf', { made: true })]).ended.open).toBeUndefined()
	})

	it('opens a file handed over as it arrives, whatever its kind, before what was written', () => {
		const { during, ended } = turn([], [file('page.html'), file('report.docx', { shared: true })])
		expect(during.open?.path).toBe('report.docx')
		expect(ended.open?.path).toBe('page.html')
	})

	it('opens a file once, and not again when it is written or handed over again', () => {
		const first = turn([], [file('a.html')])
		const again = outputToOpen(first.ended.watch, [file('a.html', { version: 2 })], true)
		expect(outputToOpen(again.watch, [file('a.html', { version: 2 })], false).open).toBeUndefined()
	})

	it('does not open what a conversation already held, or what arrives with no turn running', () => {
		const held = watchOutputs([file('old.html')])
		expect(outputToOpen(held, [file('old.html')], false).open).toBeUndefined()
		const later = outputToOpen(held, [file('old.html'), file('found.pdf', { made: true })], false)
		expect(later.open).toBeUndefined()
		expect(turn([file('old.html')], [file('old.html')]).ended.open).toBeUndefined()
	})

	it('sends a page and a picture to the Browser pane but a document elsewhere', () => {
		expect(opensInBrowser('html')).toBe(true)
		expect(opensInBrowser('image')).toBe(true)
		expect(opensInBrowser('markdown')).toBe(false)
		expect(opensInBrowser('code')).toBe(false)
	})
})

describe('files a command made', () => {
	it('counts a made file that no receipt names, once, under the turn that made it', () => {
		let thread = turn(emptyThread(), 'make a page and a chart')
		thread = wrote(thread, 'a', 'cafe/index.html', '', '<h1>hi</h1>\n')
		const list = outputFiles(thread, [
			{ path: '/work/cafe/index.html', turn: 0 },
			{ path: '/work/chart.png', turn: 0 },
		])
		expect(list.map((item) => item.name).sort()).toEqual(['chart.png', 'index.html'])
		const chart = list.find((item) => item.name === 'chart.png')
		expect(chart).toMatchObject({ made: true, cardKind: 'image', created: true })
		expect(list.find((item) => item.name === 'index.html')?.made).toBeUndefined()
	})
})

describe('a link in a reply to a document the conversation wrote', () => {
	const entry = (path: string): OutputFile => ({
		path,
		name: path.split('/').pop() ?? path,
		folder: '',
		kind: previewKind(path),
		turn: 1,
		version: 1,
		created: true,
		cardKind: outputCardKind(path),
	})
	const outputs = [
		entry('/work/docs/Kickoff.md'),
		entry('/work/src/a.ts'),
		entry('/work/page.html'),
	]
	it('finds the document from the folder the link is written from', () => {
		expect(outputForLink(outputs, 'docs/Kickoff.md')?.path).toBe('/work/docs/Kickoff.md')
		expect(outputForLink(outputs, './docs/Kickoff.md')?.path).toBe('/work/docs/Kickoff.md')
		expect(outputForLink(outputs, '/work/docs/Kickoff.md')?.path).toBe('/work/docs/Kickoff.md')
		expect(outputForLink(outputs, 'page.html')?.path).toBe('/work/page.html')
	})
	it('does not match a part of a name, source code, or a file nobody wrote', () => {
		expect(outputForLink(outputs, 'Kickoff.md')?.path).toBe('/work/docs/Kickoff.md')
		expect(outputForLink(outputs, 'off.md')).toBeUndefined()
		expect(outputForLink(outputs, 'src/a.ts')).toBeUndefined()
		expect(outputForLink(outputs, 'other.md')).toBeUndefined()
		expect(outputForLink(outputs, '')).toBeUndefined()
	})
})

describe('outputOpensInBrowser', () => {
	it('sends a page and every picture, an SVG included, to the Browser pane and keeps code in Files', () => {
		expect(outputOpensInBrowser({ kind: 'html', cardKind: 'page' })).toBe(true)
		expect(outputOpensInBrowser({ kind: 'code', cardKind: 'image' })).toBe(true)
		expect(outputOpensInBrowser({ kind: 'code', cardKind: 'code' })).toBe(false)
		expect(outputOpensInBrowser({ kind: 'markdown', cardKind: 'document' })).toBe(false)
	})
})

describe('a file the agent handed over or a command made outside the folder', () => {
	const handed = (thread: ThreadState, path: string): ThreadState =>
		applyEvent(thread, {
			kind: 'update',
			sessionId: 's',
			projectId: 'p',
			update: {
				kind: 'tool_call',
				toolCallId: `share-${path}`,
				title: 'present_file',
				status: 'completed',
				view: { kind: 'generic', label: 'Share' },
				facts: { kind: 'shared', files: [{ path }] },
			} as AcpSessionUpdate,
		})
	const scratch = '/tmp/namzu-b43feccee9a1/proj/sess/scratchpad/sample.xlsx'
	it('lists a handed-over file from a temporary folder, with the hint', () => {
		const thread = handed(turn(emptyThread(), 'make me a sample'), scratch)
		expect(outputFiles(thread)).toMatchObject([
			{ path: scratch, name: 'sample.xlsx', made: true, temporary: true, turn: 1 },
		])
	})
	it('lists one from the work folder without the hint, and once when a command also made it', () => {
		const path = '/home/a/work/report.docx'
		const thread = handed(turn(emptyThread(), 'a report'), path)
		const [file] = outputFiles(thread, [{ path, turn: 1 }])
		expect(outputFiles(thread, [{ path, turn: 1 }])).toHaveLength(1)
		expect(file?.temporary).toBeUndefined()
	})
	it('carries the hint a command-made file got from the host', () => {
		const thread = turn(emptyThread(), 'go')
		const out = outputFiles(thread, [{ path: scratch, turn: 1, temporary: true }])
		expect(out[0]).toMatchObject({ path: scratch, temporary: true, made: true })
	})
	it('does not list a handed-over file of a turn that was put back', () => {
		let thread = handed(turn(emptyThread(), 'x'), scratch)
		const turnId = thread.turns[1]?.turnId
		thread = { ...thread, undo: { [turnId as string]: { status: 'undone' } } as never }
		if (turnId) expect(outputFiles(thread)).toHaveLength(0)
	})
})
