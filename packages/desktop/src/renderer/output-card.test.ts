import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type OutputCard, outputGroupView } from './output-card-model.js'
import {
	OutputCardView,
	type OutputCardsContextValue,
	OutputFileCard,
	OutputFiles,
	OutputGroup,
	chipPressTarget,
	describeAll,
	fileTone,
	saveEach,
} from './output-card.js'

const ctx: OutputCardsContextValue = {
	api: {
		readSessionOutput: async () => ({ kind: 'text', text: 'x', size: 1 }) as never,
		openSessionOutput: async () => {},
		describeSessionOutputs: async () => [],
		saveSessionOutput: async () => ({ saved: false }),
	},
	sessionId: 's',
	outputs: [],
	keyOf: (path) => path,
	turnAt: () => undefined,
	onOpen: () => {},
	onNotice: () => {},
}
const card = (over: Partial<OutputCard> = {}): OutputCard => ({
	key: 'k',
	path: 'out/CGT-ARC-01.pdf',
	name: 'CGT-ARC-01.pdf',
	title: 'CGT ARC 01',
	kind: 'document',
	state: 'done',
	kindLine: 'Document · PDF',
	canOpen: true,
	canOpenInBrowser: false,
	canOpenWithSystem: true,
	canCopy: false,
	canSave: true,
	canShowInFolder: true,
	...over,
})
const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)

const picture = (over: Partial<OutputCard> = {}) =>
	card({
		name: 'fox.png',
		path: 'fox.png',
		title: 'Fox',
		kind: 'image',
		generated: { prompt: 'a red fox' },
		...over,
	})

describe('a file card', () => {
	it('is the file’s mark, its title and what it is, pressable as one, with no path and no size', () => {
		const out = html(createElement(OutputFileCard, { card: card(), ctx }))
		expect(out).toContain('data-tone="red"')
		expect(out).toContain('>CGT ARC 01<')
		expect(out).toContain('>Document · PDF<')
		expect(out).not.toContain('>out/')
		expect(out).toMatch(/<button[^>]*class="output-chip-main output-file-main"/)
	})
	it('offers to open the file in its own app, and the rest in a menu beside that', () => {
		const out = html(createElement(OutputFileCard, { card: card(), ctx }))
		expect(out).toContain('>Open</button>')
		expect(out).toContain('More actions for CGT-ARC-01.pdf')
		expect(out.match(/<button/g)).toHaveLength(3)
	})
	it('shows a file the system may not start in its folder instead', () => {
		const out = html(
			createElement(OutputFileCard, { card: card({ canOpenWithSystem: false }), ctx }),
		)
		expect(out).not.toContain('>Open</button>')
		expect(out).toContain('>Show in folder</button>')
	})
	it('keeps a quiet card for a file that is gone, with the reason and no way in', () => {
		const out = html(
			createElement(OutputFileCard, {
				card: card({
					state: 'gone',
					kindLine: 'No longer in the folder',
					canOpen: false,
					canOpenWithSystem: false,
					canSave: false,
					canShowInFolder: false,
				}),
				ctx,
			}),
		)
		expect(out).toContain('data-state="gone"')
		expect(out).toContain('>No longer in the folder<')
		expect(out).toContain('Unavailable')
		expect(out).not.toContain('<button')
	})
	it('colours each kind of file', () => {
		expect(
			['a.pdf', 'a.docx', 'a.md', 'a.xlsx', 'a.csv', 'a.pptx', 'a.py', 'a.png', 'a.html'].map(
				fileTone,
			),
		).toEqual(['red', 'blue', 'blue', 'green', 'green', 'orange', 'gray', 'red', 'yellow'])
	})
})

describe('the files of a reply', () => {
	const cards = [
		card({ key: 'a', path: 'a.pdf', name: 'a.pdf' }),
		card({ key: 'b', path: 'b.png', name: 'b.png', kind: 'image' }),
		card({ key: 'c', path: 'c.docx', name: 'c.docx' }),
	]
	it('puts pictures first as pictures, then a card a line, all of them', () => {
		const out = html(createElement(OutputFiles, { cards, ctx }))
		expect(out).toContain('aria-label="3 files"')
		expect(out.indexOf('output-tile')).toBeLessThan(out.indexOf('data-output-chip="a.pdf"'))
		expect(out.match(/data-output-chip=/g)).toHaveLength(3)
		const css = readFileSync(new URL('./output-card.css', import.meta.url), 'utf8')
		expect(/\.output-files \{([^}]*)\}/.exec(css)?.[1]).toMatch(/flex-direction:\s*column/)
	})
	it('offers to save them all, from two files on', () => {
		expect(html(createElement(OutputFiles, { cards, ctx }))).toContain('Save all</button>')
		expect(html(createElement(OutputFiles, { cards: cards.slice(0, 1), ctx }))).not.toContain(
			'Save all',
		)
	})
	it('saves each file in turn and stops at a dialog that is dismissed', async () => {
		const asked: string[] = []
		await saveEach(
			async (path) => {
				asked.push(path)
				return { saved: path !== 'b' }
			},
			['a', 'b', 'c'],
		)
		expect(asked).toEqual(['a', 'b'])
	})
	it('asks the host about every file, forty at a time', async () => {
		const batches: number[] = []
		const paths = Array.from({ length: 81 }, (_, index) => `f${index}.pdf`)
		const rows = await describeAll(async (batch) => {
			batches.push(batch.length)
			return batch.map((path) => ({ path, missing: true as const }))
		}, paths)
		expect(batches).toEqual([40, 40, 1])
		expect(rows).toHaveLength(81)
	})
	it('draws nothing without files', () => {
		expect(html(createElement(OutputFiles, { cards: [], ctx }))).toBe('')
	})
	it('hides the actions at rest and keeps them where nothing can hover', () => {
		const css = readFileSync(new URL('./output-card.css', import.meta.url), 'utf8')
		expect(/\.output-file-actions \{([^}]*)\}/.exec(css)?.[1]).toMatch(/opacity:\s*0/)
		expect(css).toMatch(/@media \(hover: none\), \(pointer: coarse\)/)
	})
})

describe('a picture card', () => {
	it('keeps the icon, the name and the actions of the old card, for a generated picture only', () => {
		const out = html(createElement(OutputCardView, { card: picture(), ctx }))
		expect(out).toContain('data-generated')
		expect(out).toContain('lucide-image')
		expect(out).toContain('>fox.png<')
		expect(out).toContain('Save a copy of fox.png')
	})
})

describe('a group', () => {
	it('folds past three', () => {
		const many = Array.from({ length: 5 }, (_, index) =>
			picture({ key: `k${index}`, name: `f${index}.png` }),
		)
		const out = html(
			createElement(OutputGroup, { view: outputGroupView(many, false), ctx, onExpand: () => {} }),
		)
		expect(out).toContain('aria-label="5 outputs"')
		expect(out).toContain('Show 2 more')
		expect(out.match(/data-output-card=/g)).toHaveLength(3)
	})
})

describe('pressing a file or a card', () => {
	it('opens the preview beside the conversation, never the app for the kind of file', () => {
		expect(chipPressTarget({ ctrlKey: false, metaKey: false })).toBe('beside')
		expect(chipPressTarget({ ctrlKey: true, metaKey: false })).toBe('system')
		expect(chipPressTarget({ ctrlKey: false, metaKey: true })).toBe('system')
	})
	it('keeps the app for the kind of file as an explicit action of a generated picture', () => {
		const out = html(createElement(OutputCardView, { card: picture(), ctx }))
		expect(out).toContain('aria-label="Open fox.png with the app for this kind of file"')
	})
})
