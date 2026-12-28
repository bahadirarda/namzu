/** What a step still opens to after the conversation is opened again from saved history. */
import { describe, expect, it } from 'vitest'
import { toolTranscriptPresentation } from '../renderer/tool-transcript-presentation.js'
import { type HistoryWorkSnapshot, restoreHistoryWork } from './history-work.js'
import { emptyThread } from './projection.js'
import type { ChatMessage } from './protocol.js'
import { publicFacts } from './tool-facts.js'

const messages: ChatMessage[] = [
	{ role: 'user', text: 'Change it.' },
	{ role: 'assistant', text: 'Done.' },
]

type Saved = HistoryWorkSnapshot['tools'][number]

function reopened(tools: Omit<Saved, 'turnId' | 'order' | 'status'>[] & Partial<Saved>[]) {
	const snapshot: HistoryWorkSnapshot = {
		v: 1,
		partial: false,
		messages: [
			{ index: 0, messageId: 'u1', turnId: 't1', order: 1 },
			{ index: 1, messageId: 'a1', turnId: 't1', order: tools.length + 3 },
		],
		turns: [{ turnId: 't1', userMessageId: 'u1', order: 0, status: 'completed' }],
		tools: tools.map(
			(tool, index) => ({ turnId: 't1', order: index + 2, status: 'completed', ...tool }) as Saved,
		),
	}
	const thread = restoreHistoryWork(emptyThread(), messages, snapshot)
	const keys = thread.timeline.flatMap((entry) => (entry.kind === 'tool' ? [entry.id] : []))
	return keys.map((key) => toolTranscriptPresentation(thread, key))
}

const receipt = { kind: 'generic', label: 'Edited note.txt' } as const

/** One large change: as many rows as a record carries, each as long as one may be. */
const large = {
	kind: 'edit',
	path: 'big.txt',
	added: 400,
	removed: 0,
	hunks: [
		{
			oldStart: 1,
			oldLines: 0,
			newStart: 1,
			newLines: 400,
			lines: Array.from({ length: 400 }, () => `+${'x'.repeat(499)}`),
		},
	],
} as const

describe('a reopened conversation', () => {
	it('copies the whole content of a file that was written over', () => {
		const [row] = reopened([
			{
				toolUseId: 'w',
				name: 'write',
				presentation: receipt,
				written: 'keep\nnew\n',
				facts: {
					kind: 'write',
					path: 'held.txt',
					operation: 'updated',
					added: 1,
					removed: 1,
					hunks: [{ oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, lines: ['-old', '+new'] }],
				},
			},
		] as never)
		expect(row?.code).toMatchObject({
			copy: { label: 'Copy new text', text: 'keep\nnew\n' },
		})
	})

	it('keeps the latest writes whole when there is not room for every one', () => {
		const rows = reopened(
			['1', '2', '3', '4', '5'].map((name) => ({
				toolUseId: name,
				name: 'write',
				presentation: receipt,
				written: name.repeat(64 * 1024),
				facts: {
					kind: 'write',
					path: `${name}.txt`,
					operation: 'updated',
					added: 1,
					removed: 1,
					hunks: [{ oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, lines: ['-old', '+new'] }],
				},
			})) as never,
		)
		const offered = rows.map((row) =>
			row?.code && 'copy' in row.code ? row.code.copy?.text[0] : undefined,
		)
		expect(offered).toEqual([undefined, '2', '3', '4', '5'])
	})

	it('still opens an edit to its changed lines, without offering a copy it cannot give', () => {
		const [row] = reopened([
			{
				toolUseId: 'e',
				name: 'edit',
				presentation: receipt,
				facts: {
					kind: 'edit',
					path: 'note.txt',
					added: 1,
					removed: 1,
					hunks: [{ oldStart: 4, oldLines: 1, newStart: 4, newLines: 1, lines: ['-old', '+new'] }],
				},
			},
		] as never)
		expect(row?.code).toEqual({
			kind: 'diff',
			path: 'note.txt',
			numbered: true,
			hunks: [
				[
					{ kind: 'remove', line: 4, text: 'old' },
					{ kind: 'add', line: 4, text: 'new' },
				],
			],
		})
	})

	it('keeps every later row’s own words when large changes use up what is carried', () => {
		const rows = reopened(
			Array.from({ length: 6 }, (_, index) => ({
				toolUseId: `e${index}`,
				name: 'edit',
				presentation: receipt,
				facts: large,
			})) as never,
		)
		expect(rows).toHaveLength(6)
		expect(rows[0]?.code?.kind).toBe('diff')
		// Past the carried size the lines go, and the row still says what was done and how much.
		expect(rows[5]?.code).toBeUndefined()
		expect(rows[5]?.stats).toEqual({ added: 400, removed: 0 })
		expect(rows[5]?.label).toContain('big.txt')
	})

	it('does not pass a part of a large written change off as all of it', () => {
		const rows = reopened([
			...Array.from({ length: 4 }, (_, index) => ({
				toolUseId: `e${index}`,
				name: 'edit',
				presentation: receipt,
				facts: large,
			})),
			{
				toolUseId: 'w',
				name: 'write',
				// The preview the write kept holds only the rows its record carried.
				presentation: { kind: 'diff', path: 'w.txt', before: '', after: 'first\nsecond\n' },
				facts: {
					...large,
					kind: 'write',
					path: 'w.txt',
					operation: 'created',
					hunksTruncated: true,
				},
			},
		] as never)
		expect(rows[4]?.code).toMatchObject({ kind: 'diff', numbered: false, cut: true })
	})

	it('still says why a note was not saved, and shows what it was', () => {
		const [row] = reopened([
			{
				toolUseId: 'm',
				name: 'save_memory',
				status: 'failed',
				presentation: { kind: 'generic', label: 'Error: the model is told more here' },
				facts: {
					kind: 'memory',
					note: 'Use pnpm.',
					error: 'A note with this name already exists.',
				},
			},
		] as never)
		expect(row?.kept).toEqual({
			text: 'Use pnpm.',
			error: 'A note with this name already exists.',
			unsaved: true,
		})
	})
})

describe('what is read back from saved records', () => {
	it('links no address but a web page', () => {
		expect(publicFacts({ kind: 'page', url: 'https://example.test/a' })).toEqual({
			kind: 'page',
			url: 'https://example.test/a',
		})
		for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'https://a b'])
			expect(publicFacts({ kind: 'page', url })).toBeUndefined()
	})

	it('draws no changed lines from rows that are not marked as added, removed or kept', () => {
		const facts = publicFacts({
			kind: 'edit',
			path: 'a.txt',
			hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['no mark'] }],
		})
		expect(facts).toEqual({ kind: 'edit', path: 'a.txt' })
	})
})
