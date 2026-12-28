import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { personBlocks, personSpans } from './person-format.js'
import { PersonText } from './person-text.js'

const text = (value: string) => ({ kind: 'text', text: value })
const item = (value: string, children: unknown[] = []) => ({ text: value, children })
const list = (ordered: boolean, start: number, items: unknown[]) => ({
	kind: 'list',
	list: { ordered, start, items },
})

describe('what a sent message is drawn as', () => {
	it('leaves headings, bold and tables as they were typed, in one run', () => {
		for (const typed of [
			'# not a heading\n**bold** and _this_\n\n| a | b |\n|---|---|\n| 1 | 2 |',
			'    indented code stays\n\tand a tab',
			'Two\n\n\nempty lines',
		])
			expect(personBlocks(typed)).toEqual([text(typed)])
	})

	it('takes a closed fence as code, and leaves an open one as typed', () => {
		expect(personBlocks('See:\n\n```ts\nconst a = 1\n\n// - not a list\n```\n\nDone.')).toEqual([
			text('See:'),
			{ kind: 'code', language: 'ts', body: 'const a = 1\n\n// - not a list' },
			text('Done.'),
		])
		expect(personBlocks('````\n```\ninside\n```\n````')).toEqual([
			{ kind: 'code', language: '', body: '```\ninside\n```' },
		])
		const open = '```ts\nconst a = 1'
		expect(personBlocks(open)).toEqual([text(open)])
	})

	it('takes bulleted and numbered lines as lists, nested by their indent', () => {
		expect(personBlocks('Check:\n- one\n  more of one\n- two\n  - under two\n\nThen.')).toEqual([
			text('Check:'),
			list(false, 1, [
				item('one\nmore of one'),
				item('two', [{ ordered: false, start: 1, items: [item('under two')] }]),
			]),
			text('Then.'),
		])
		expect(personBlocks('3. three\n4. four')).toEqual([
			list(true, 3, [item('three'), item('four')]),
		])
	})

	it('does not take a sentence that begins with a number for a list', () => {
		for (const typed of ['It was built in\n1999. It still works.', 'a - b\n-5 degrees', '-'])
			expect(personBlocks(typed)).toEqual([text(typed)])
		// A number that does not follow is not the next item.
		expect(personBlocks('1. one\n7. seven')).toEqual([list(true, 1, [item('one\n7. seven')])])
	})

	it('takes "> " lines as a quote, unless they are part of a paste', () => {
		expect(personBlocks('As said:\n> the limit\n> is 40\nStill?')).toEqual([
			text('As said:'),
			{ kind: 'quote', lines: ['> the limit', '> is 40'] },
			text('Still?'),
		])
		for (const typed of [
			'12c12\n< old\n---\n> new',
			'> 12 |   const a = b\n     |         ^',
			'> demo@1.0.0 test\n> vitest run',
			'> quoted\n~~~\nx\n~~~',
			`> one\n${'line\n'.repeat(200)}`,
			'>no space',
		])
			expect(personBlocks(typed)).toEqual([text(typed)])
	})

	it('cuts a line at its inline code, its web links and the files it names', () => {
		expect(
			personSpans(
				'Run `a @b.ts` on https://example.com/x_(y). See [the spec](https://example.com/s), @src/limits.ts, @"my notes.md" and @notes.md.',
			),
		).toEqual([
			text('Run '),
			{ kind: 'code', text: 'a @b.ts' },
			text(' on '),
			{ kind: 'link', href: 'https://example.com/x_(y)', label: 'https://example.com/x_(y)' },
			text('. See '),
			{ kind: 'link', href: 'https://example.com/s', label: 'the spec' },
			text(', '),
			{ kind: 'file', text: '@src/limits.ts', path: 'src/limits.ts' },
			text(', '),
			{ kind: 'file', text: '@"my notes.md"', path: 'my notes.md' },
			text(' and '),
			{ kind: 'file', text: '@notes.md', path: 'notes.md' },
			text('.'),
		])
	})

	it('leaves an "@" that names no file as typed', () => {
		for (const typed of ['mail me@example.com', 'javascript:alert(1)'])
			expect(personSpans(typed)).toEqual([text(typed)])
	})

	it('leaves a name with no sign of being a file for the host to decide', () => {
		for (const name of ['alex', 'param', 'Makefile', 'src/Dockerfile'])
			expect(personSpans(`ask @${name}.`)).toEqual([
				text('ask '),
				{ kind: 'file', text: `@${name}`, path: name, unsure: true },
				text('.'),
			])
	})

	it('does not take a picked conversation or agent whose name reads like a path for a file', () => {
		for (const name of ['notes/plan.md (conversation)', 'src/review.ts (agent)'])
			expect(personSpans(`see @"${name}"`)).toEqual([
				text('see '),
				{ kind: 'file', text: `@"${name}"`, path: name, unsure: true },
			])
	})

	it('keeps a bracket that belongs to the address in a written link', () => {
		expect(personSpans('[wiki](https://example.com/Foo_(bar)).')).toEqual([
			{ kind: 'link', href: 'https://example.com/Foo_(bar)', label: 'wiki' },
			text('.'),
		])
	})

	it('ends a list where a quote begins', () => {
		expect(personBlocks('- step\n> quoted')).toMatchObject([
			{ kind: 'list', list: { items: [{ text: 'step' }] } },
			{ kind: 'quote', lines: ['> quoted'] },
		])
	})
})

describe('the sent message as it is drawn', () => {
	const draw = (value: string, plain = false) =>
		renderToStaticMarkup(createElement(PersonText, { text: value, plain }))

	it('shows a code box, bullets and a link', () => {
		const html = draw('Try:\n\n- one\n- two\n\n```sh\nls\n```\nhttps://example.com')
		expect(html).toContain('<ul class="person-list"><li>one</li><li>two</li></ul>')
		expect(html).toContain('<pre class="person-code"><code>ls</code></pre>')
		expect(html).toContain('class="message-link"')
		expect(html).not.toContain('```')
	})

	it('keeps a quote’s mark in the text and never makes markup of typed HTML', () => {
		const html = draw('> <b>40</b>')
		expect(html).toContain('<span class="person-quote-mark">&gt;</span> &lt;b&gt;40&lt;/b&gt;')
		expect(html).not.toContain('<b>')
	})

	it('keeps plain words exactly as they are where asked to', () => {
		expect(draw('- 3 rows', true)).toContain('>- 3 rows</div>')
	})
})

describe('a fence and its closing fence', () => {
	it('closes on a bare fence at least as long, never on a shorter one', () => {
		expect(personBlocks('```\nx\n````')).toEqual([{ kind: 'code', language: '', body: 'x' }])
		expect(personBlocks('````\n```\nx\n```')).toEqual([{ kind: 'text', text: '````\n```\nx\n```' }])
	})
})
