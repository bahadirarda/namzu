import { afterEach, describe, expect, it, vi } from 'vitest'

import { whenGrammarsSettle } from '../code-highlight.js'
import type { FileLink } from '../links.js'
import { theme } from '../theme.js'
import type { TranscriptMessage } from '../types.js'
import { namedFiles } from './named-files.js'
import { PANE_GAP, SPLIT_COLUMNS, paneColumns } from './side-pane.js'
import {
	PANE_TOP,
	endPosition,
	languageOfFile,
	paneText,
	positionOfLine,
	readsAsDocument,
	settlePosition,
	stepRows,
	windowRows,
} from './text.js'

const numbered = (count: number) =>
	`${Array.from({ length: count }, (_, i) => `line ${i + 1}`).join('\n')}\n`
const shown = (text: ReturnType<typeof paneText>, at = PANE_TOP, height = 5) =>
	windowRows(text, at, height).map(({ row }) => row.text)

afterEach(() => vi.unstubAllEnvs())

describe('the text of the side pane', () => {
	it('puts a named line in the middle, and the last line where the file ends above it', () => {
		const text = paneText(numbered(40), '/w/a.ts', 30, false)
		expect(shown(text, positionOfLine(text, 20, 5))).toEqual([
			'line 18',
			'line 19',
			'line 20',
			'line 21',
			'line 22',
		])
		expect(shown(text, positionOfLine(text, 900, 5)).at(-1)).toBe('line 40')
		expect(positionOfLine(text, 1, 5)).toEqual(PANE_TOP)
	})

	it('moves by rows, through the rows of a line that was cut, and stops at both ends', () => {
		const text = paneText('one\naaaabbbbcccc\ntwo', '/w/a.txt', 4, false)
		expect(shown(text)).toEqual(['one', 'aaaa', 'bbbb', 'cccc', 'two'])
		const second = stepRows(text, PANE_TOP, 2)
		expect(second).toEqual({ line: 1, row: 1 })
		expect(stepRows(text, second, -2)).toEqual(PANE_TOP)
		expect(stepRows(text, PANE_TOP, -3)).toEqual(PANE_TOP)
		expect(shown(text, endPosition(text, 2), 2)).toEqual(['cccc', 'two'])
	})

	it('keeps the place in a file that changed, and comes back inside one that became shorter', () => {
		const at = { line: 20, row: 0 }
		expect(settlePosition(paneText(numbered(50), '/w/a', 30, false), at, 5)).toEqual(at)
		expect(settlePosition(paneText(numbered(8), '/w/a', 30, false), at, 5)).toEqual({
			line: 3,
			row: 0,
		})
	})

	it('draws a tab as blanks and a control character as its name, never as itself', () => {
		const text = paneText('\tx\na\tb\n\u001b[2Jgone', '/w/a.txt', 30, false)
		expect(shown(text)).toEqual(['    x', 'a   b', '\\u{001b}[2Jgone'])
	})

	it('reads a Markdown file as a document, unless a line of it was asked for', () => {
		expect(readsAsDocument('/w/README.md', undefined)).toBe(true)
		expect(readsAsDocument('/w/README.md', 3)).toBe(false)
		expect(readsAsDocument('/w/a.ts', undefined)).toBe(false)
		expect(shown(paneText('# Title\n\nSome **bold** words', '/w/a.md', 30, true))).toEqual([
			'Title',
			'',
			'Some bold words',
		])
	})

	it('knows a language by the ending of a file or by its whole name', () => {
		expect(languageOfFile('/w/a.test.ts')).toBe('ts')
		expect(languageOfFile('/w/Dockerfile')).toBe('Dockerfile')
		expect(languageOfFile('/w/notes.txt')).toBeUndefined()
	})

	it('colours a file by its language, and leaves the words of one it does not know plain', async () => {
		vi.stubEnv('FORCE_COLOR', '3')
		await whenGrammarsSettle(['ts'])
		const colours = (path: string) =>
			paneText("const name = 'x' // why", path, 40, false)
				.rows(0)
				.flatMap(({ spans }) => spans.map(({ color }) => color))
		expect(new Set(colours('/w/a.ts')).size).toBeGreaterThan(1)
		expect(new Set(colours('/w/a.txt'))).toEqual(new Set([theme.text.primary]))
	})
})

it('gives the pane a third of the terminal, and its least width where that is less', () => {
	expect(paneColumns(140)).toBe(46)
	expect(paneColumns(SPLIT_COLUMNS)).toBe(36)
	expect(SPLIT_COLUMNS - paneColumns(SPLIT_COLUMNS) - PANE_GAP).toBe(63)
})

it('lists the files of a conversation newest first, each once, without the line it was named at', () => {
	const find = (text: string) =>
		[...text.matchAll(/(\S+\.ts)(?::(\d+))?|https:\S+/gu)].map((found) => ({
			from: found.index,
			to: found.index + found[0].length,
			link: (found[1]
				? { kind: 'path', target: `/w/${found[1]}`, written: found[1], line: Number(found[2]) }
				: { kind: 'url', target: found[0], written: found[0] }) as FileLink,
		}))
	const messages = [
		{ content: 'see a.ts:4 and https://x.test' },
		{ content: 'then b.ts\nand a.ts' },
	] as unknown as TranscriptMessage[]
	expect(namedFiles(messages, find)).toEqual([
		{ kind: 'path', target: '/w/a.ts', written: 'a.ts' },
		{ kind: 'path', target: '/w/b.ts', written: 'b.ts' },
	])
})
