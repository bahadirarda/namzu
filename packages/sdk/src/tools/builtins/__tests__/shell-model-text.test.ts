import { describe, expect, it } from 'vitest'

import { broadSearchNote } from '../search-root-note.js'
import {
	collapseCarriageReturns,
	modelShellText,
	stripEscapeSequences,
} from '../shell-model-text.js'

describe('the model text of command output', () => {
	it('shows binary bytes as one line with their size', () => {
		const bytes = `PNG\u0000\u0001\u0002${'x'.repeat(10)}`
		expect(modelShellText(bytes, 4096)).toBe('[binary output, 4096 bytes, not shown]')
		expect(modelShellText(bytes)).toBe(`[binary output, ${bytes.length} bytes, not shown]`)
	})

	it('keeps a line redrawn with a carriage return only as its final text', () => {
		expect(collapseCarriageReturns('10%\r50%\r100%\ndone\n')).toBe('100%\ndone\n')
		expect(collapseCarriageReturns('a\rb\r\nc')).toBe('b\nc')
		expect(collapseCarriageReturns('x\r')).toBe('x')
		expect(collapseCarriageReturns('plain\nlines')).toBe('plain\nlines')
	})

	it('strips colour and OSC sequences', () => {
		expect(
			stripEscapeSequences('\u001b[31mred\u001b[0m and \u001b[1;38;2;1;2;3mmore\u001b[m'),
		).toBe('red and more')
		expect(stripEscapeSequences('\u001b]0;title\u0007text')).toBe('text')
		expect(stripEscapeSequences('\u001b]8;;http://x\u001b\\link\u001b]8;;\u001b\\')).toBe(
			'link (http://x)',
		)
		expect(stripEscapeSequences('no escapes')).toBe('no escapes')
	})

	it('applies all three, in an order that handles an erase-line after a redraw', () => {
		expect(
			modelShellText('\u001b[32mstep 1\u001b[0m\rstep 2\u001b[K\r\u001b[32mstep 3\u001b[0m\n'),
		).toBe('step 3\n')
	})

	it('leaves ordinary text and the empty string alone', () => {
		expect(modelShellText('')).toBe('')
		expect(modelShellText('héllo\twörld\n')).toBe('héllo\twörld\n')
	})
})

describe('a search from the top of a disk', () => {
	it.each([
		'find / -name "*.ts"',
		'find ~ -type f',
		'find $HOME -name x',
		'find /mnt -name x',
		'find /mnt/c -name x',
		'cd /tmp && find / -iname foo | head',
		'du -a /',
		'du -sh ~',
		'ls -R /',
		'ls -lR $HOME',
		'/usr/bin/find / -name x',
		'grep -r foo /',
		'grep -rn --include=*.ts foo ~',
		'grep --recursive -e foo $HOME',
		'egrep -R -m 1 foo /mnt',
		'rg foo /',
		'rg -g "*.ts" foo ~',
		'rg -e foo $HOME',
		'rg --files /',
		// The value glued to the flag, ending on a letter that takes one itself.
		'rg -tmd foo /',
		'rg -g*.md -e foo /',
		'rg -nt md foo /',
		'cd /tmp && grep -rl foo / 2>/dev/null | head',
	])('is pointed at grep and glob: %s', (line) => {
		expect(broadSearchNote(line)).toMatch(/grep and glob/)
	})

	it.each([
		'find . -name x',
		'find packages -name x',
		'find /home/me/project -name x',
		'find /tmp/x -type f',
		'find . -path /mnt -prune',
		'ls -R packages',
		'ls /',
		'du -sh .',
		'echo find /',
		'grep foo /',
		'grep -r / src',
		'grep -rn -e / packages',
		'grep -r foo .',
		'rg / src',
		'rg -A 2 / packages',
		// The `f` and `e` in the type's name are not the `-f` or `-e` that gives the pattern.
		'rg -tfish / src',
		'rg --files-with-matches / src',
		'rg foo',
	])('is left alone: %s', (line) => {
		expect(broadSearchNote(line)).toBeUndefined()
	})
})
