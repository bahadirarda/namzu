import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type OutputCard, outputGroupView, placeChips } from './output-card-model.js'
import {
	OutputCardView,
	OutputCardsContext,
	type OutputCardsContextValue,
	OutputChip,
	OutputChips,
	OutputGroup,
	chipBadge,
	chipPressTarget,
} from './output-card.js'

const ctx: OutputCardsContextValue = {
	api: {
		readSessionOutput: async () => ({ kind: 'text', text: 'x', size: 1 }) as never,
		openSessionOutput: async () => {},
		describeSessionOutputs: async () => [],
		saveSessionOutput: async () => ({ saved: false }),
	},
	sessionId: 's',
	made: [],
	onOpen: () => {},
	onNotice: () => {},
}
const card = (over: Partial<OutputCard> = {}): OutputCard => ({
	key: 'k',
	path: 'notes/plan.md',
	name: 'plan.md',
	kind: 'document',
	state: 'done',
	kindLine: 'Document · Markdown · 6 KB',
	stateWord: 'Created',
	canOpen: true,
	canOpenInBrowser: false,
	canOpenWithSystem: true,
	canCopy: true,
	canSave: true,
	canShowInFolder: false,
	...over,
})
const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node)

const picture = (over: Partial<OutputCard> = {}) =>
	card({ name: 'fox.png', path: 'fox.png', generated: { prompt: 'a red fox' }, ...over })

describe('a chip', () => {
	it('is a grey type badge, the name and the size in decimal units, in one pressable row', () => {
		const out = html(
			createElement(OutputChip, {
				card: card({ name: 'ornek-dokuman.docx', path: 'ornek-dokuman.docx', size: 10811 }),
				ctx,
			}),
		)
		expect(out).toContain('output-chip-badge')
		expect(out).toContain('>DOCX<')
		expect(out).toContain('>ornek-dokuman.docx<')
		expect(out).toContain('>10.8 kB<')
		expect(out).toContain('data-output-chip="ornek-dokuman.docx"')
		expect(out).toMatch(/<button[^>]*class="output-chip-main"/)
		// Nothing of the old card is left on it.
		expect(out).not.toContain('output-card')
		expect(out).not.toContain('>Created<')
	})
	it('keeps every action behind the more button and the right-click menu, not on the row', () => {
		const out = html(createElement(OutputChip, { card: card({ canShowInFolder: true }), ctx }))
		expect(out).toContain('More actions for plan.md')
		expect(out.match(/<button/g)).toHaveLength(2)
	})
	it('shows a missing, failed or writing file muted with the reason in its tooltip and no way in', () => {
		const failed = html(
			createElement(OutputChip, {
				card: card({
					state: 'failed',
					stateWord: 'Failed',
					kindLine: 'Couldn’t write this file',
					reason: 'Namzu didn’t have permission.',
					canOpen: false,
					canOpenWithSystem: false,
					canSave: false,
					canCopy: false,
				}),
				ctx,
			}),
		)
		expect(failed).toContain('data-state="failed"')
		expect(failed).toContain('title="Couldn’t write this file. Namzu didn’t have permission."')
		expect(failed).not.toContain('<button')
		const gone = html(
			createElement(OutputChip, {
				card: card({
					state: 'gone',
					stateWord: 'Missing',
					kindLine: 'No longer in the folder',
					canOpen: false,
				}),
				ctx,
			}),
		)
		expect(gone).toContain('title="No longer in the folder"')
		expect(gone).toContain('>Missing<')
		const writing = html(
			createElement(OutputChip, {
				card: card({
					state: 'writing',
					stateWord: 'Writing',
					kindLine: 'Writing…',
					canOpen: false,
				}),
				ctx,
			}),
		)
		expect(writing).toContain('>Writing…<')
	})
	it('stacks several, one a line, and draws nothing without the conversation’s context', () => {
		const cards = [
			card({ key: 'a', path: 'a.docx', name: 'a.docx' }),
			card({ key: 'b', path: 'b.pdf', name: 'b.pdf' }),
		]
		const out = html(
			createElement(
				OutputCardsContext.Provider,
				{ value: ctx },
				createElement(OutputChips, { cards }),
			),
		)
		expect(out.match(/data-output-chip=/g)).toHaveLength(2)
		expect(html(createElement(OutputChips, { cards }))).toBe('')
		const css = readFileSync(new URL('./output-card.css', import.meta.url), 'utf8')
		expect(/\.output-chips \{([^}]*)\}/.exec(css)?.[1]).toMatch(/flex-direction:\s*column/)
	})
	it('badges by the extension in capitals', () => {
		expect(chipBadge('report.final.xlsx')).toBe('XLSX')
		expect(chipBadge('notes.md')).toBe('MD')
		expect(chipBadge('Makefile')).toBe('FILE')
		expect(chipBadge('.env')).toBe('FILE')
	})
})

describe('where a chip goes', () => {
	const a = card({ key: 'a', path: '/w/ornek-dokuman.docx', name: 'ornek-dokuman.docx' })
	const b = card({ key: 'b', path: '/w/rapor.pdf', name: 'rapor.pdf' })
	const text =
		'Here is the file ornek-dokuman.docx made as Word.\n\nThe file ornek-dokuman.docx has a scope.\n\nTell me what to change.'
	it('follows the first paragraph that names the file, by name', () => {
		const placed = placeChips([a], [{ index: 4, text }])
		expect([...(placed.byMessage.get(4) ?? [])]).toEqual([[0, [a]]])
		expect(placed.loose).toEqual([])
	})
	it('goes after the last paragraph when none names it, and stacks the files in order', () => {
		const placed = placeChips([a, b], [{ index: 4, text: 'One.\n\nTwo.' }])
		expect([...(placed.byMessage.get(4) ?? [])]).toEqual([[1, [a, b]]])
	})
	it('finds the file in a later message, ignores code blocks, and drops a repeated file', () => {
		const placed = placeChips(
			[a, { ...a, key: 'again' }],
			[
				{ index: 1, text: '```\nornek-dokuman.docx\n```' },
				{ index: 2, text: 'Made `ornek-dokuman.docx` for you.' },
			],
		)
		expect([...placed.byMessage.keys()]).toEqual([2])
		expect(placed.byMessage.get(2)?.get(0)).toEqual([a])
	})
	it('does not take a longer name for the file, and skips a message with no visible text', () => {
		const n = card({ key: 'n', path: '/w/notes.md', name: 'notes.md' })
		const placed = placeChips(
			[n],
			[
				{ index: 1, text: 'See my-notes.md first.\n\nThen notes.md.' },
				{ index: 2, text: '  \n' },
			],
		)
		expect([...(placed.byMessage.get(1) ?? [])]).toEqual([[1, [n]]])
		expect(placed.byMessage.has(2)).toBe(false)
	})
	it('keeps a chip of a reply with no text apart, and leaves pictures to their card', () => {
		expect(placeChips([a], []).loose).toEqual([a])
		const placed = placeChips([picture()], [{ index: 1, text: 'fox.png' }])
		expect(placed.byMessage.size).toBe(0)
		expect(placed.loose).toEqual([])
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

describe('pressing a chip or a card', () => {
	it('opens the preview beside the conversation, never the app for the kind of file', () => {
		expect(chipPressTarget({ ctrlKey: false, metaKey: false })).toBe('beside')
		expect(chipPressTarget({ ctrlKey: true, metaKey: false })).toBe('system')
		expect(chipPressTarget({ ctrlKey: false, metaKey: true })).toBe('system')
	})
	it('treats a handed-over file in a temporary folder like any other: the label says preview, the menu has the app', () => {
		const temp = card({
			path: 'C:\\Users\\a\\AppData\\Local\\Temp\\namzu-b43feccee9a1\\scratchpad\\sample.xlsx',
			name: 'sample.xlsx',
			shared: true,
		})
		const out = html(
			createElement(OutputChip, { card: temp, ctx: { ...ctx, projectPath: 'C:\\work' } }),
		)
		expect(out).toContain('Open the preview.')
		expect(out).not.toContain('Open with the app for this kind of file.')
		const view = html(
			createElement(OutputCardView, {
				card: { ...temp, generated: { prompt: 'p' } },
				ctx: { ...ctx, projectPath: 'C:\\work' },
			}),
		)
		expect(view).not.toContain('Open with the app for this kind of file.')
	})
	it('keeps the app for the kind of file as an explicit menu action', () => {
		expect(readFileSync(new URL('./output-card.tsx', import.meta.url), 'utf8')).toContain(
			"label: 'Open in default app'",
		)
	})
})
