import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { type OutputCard, outputGroupView } from './output-card-model.js'
import {
	OutputCardView,
	type OutputCardsContextValue,
	OutputGroup,
	textNamesFile,
	visibleCards,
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

describe('a card', () => {
	it('keeps Open and Save a copy in view at rest, on touch too, and the rest for hover', () => {
		const out = html(createElement(OutputCardView, { card: card({ canShowInFolder: true }), ctx }))
		expect(out).toContain('data-actions')
		expect(out).toMatch(/<button[^>]*aria-label="Save a copy of plan.md"(?![^>]*data-extra)/)
		expect(out).toMatch(
			/<button[^>]*aria-label="Open plan.md with the app for this kind of file"(?![^>]*data-extra)/,
		)
		expect(out).toMatch(/data-extra=""[^>]*aria-label="Show plan.md in its folder"/)
		const css = readFileSync(new URL('./output-card.css', import.meta.url), 'utf8')
		// Nothing hides the actions at rest, and no touch rule removes them.
		expect(css).not.toMatch(/\.output-card-actions\s*\{[^}]*opacity:\s*0/)
		expect(css).not.toMatch(/\.output-card-actions\s*\{[^}]*display:\s*none/)
	})

	it('is one compact row: icon, title, a state word and a chevron, with the kind in the tooltip', () => {
		const out = html(createElement(OutputCardView, { card: card(), ctx }))
		expect(out).toContain('output-card-icon')
		expect(out).toContain('>plan.md<')
		expect(out).toContain('>Created<')
		expect(out).toContain('output-card-chevron')
		expect(out).toContain('title="Document · Markdown · 6 KB"')
		// No kind line, no preview line, no badge.
		expect(out).not.toContain('output-card-kind')
		expect(out).not.toContain('output-card-preview')
		expect(out).not.toContain('output-card-badge')
		expect(out).toContain(
			'aria-label="plan.md, Document · Markdown · 6 KB. Open beside the conversation."',
		)
		expect(out).toContain('Save a copy of plan.md')
		expect(out).toContain('Copy the text of plan.md')
		// The actions sit beside the main button, never inside it.
		expect(out.match(/<button/g)).toHaveLength(4)
		expect(out).not.toMatch(/<button[^>]*output-card-main[^>]*>(?:(?!<\/button>).)*<button/)
	})
	it('draws a handed-over file with a folder action, a caption, and a chevron only inside the project', () => {
		const shared = card({
			path: '/work/app/out/report.md',
			name: 'report.md',
			stateWord: 'Shared',
			shared: true,
			canShowInFolder: true,
			caption: 'The report',
		})
		const inside = html(
			createElement(OutputCardView, { card: shared, ctx: { ...ctx, projectPath: '/work/app' } }),
		)
		expect(inside).toContain('output-card-chevron')
		expect(inside).toContain('Show report.md in its folder')
		expect(inside).toContain('>The report<')
		const outside = html(
			createElement(OutputCardView, { card: shared, ctx: { ...ctx, projectPath: '/work/other' } }),
		)
		expect(outside).not.toContain('output-card-chevron')
		expect(outside).toContain('Open with the app for this kind of file.')
	})
	it('shows a writing card with a progress line and no actions', () => {
		const out = html(
			createElement(OutputCardView, {
				card: card({
					state: 'writing',
					stateWord: 'Writing',
					kindLine: 'Writing…',
					canOpen: false,
				}),
				ctx,
			}),
		)
		expect(out).toContain('>Writing<')
		expect(out).toContain('output-card-progress')
		expect(out).not.toContain('<button')
	})
	it('keeps a failed document write as a compact red row with its reason', () => {
		const out = html(
			createElement(OutputCardView, {
				card: card({
					state: 'failed',
					stateWord: 'Failed',
					kindLine: 'Couldn’t write this file',
					reason: 'Namzu didn’t have permission.',
					canOpen: false,
				}),
				ctx,
			}),
		)
		expect(out).toContain('data-state="failed"')
		expect(out).toContain('>Failed<')
		expect(out).toContain('output-card-reason')
		expect(out).toContain('Namzu didn’t have permission.')
		expect(out).not.toContain('output-card-chevron')
	})
})

describe('a group', () => {
	it('has no caption for a few cards, and folds past three', () => {
		const few = html(
			createElement(OutputGroup, {
				view: outputGroupView([card()], false),
				ctx,
				onExpand: () => {},
			}),
		)
		expect(few).not.toContain('Made in this reply')
		const many = Array.from({ length: 5 }, (_, index) =>
			card({ key: `k${index}`, name: `f${index}.md` }),
		)
		const out = html(
			createElement(OutputGroup, { view: outputGroupView(many, false), ctx, onExpand: () => {} }),
		)
		expect(out).toContain('aria-label="5 outputs"')
		// Owner decision (2026-12-06): no caption over the cards, however many there are.
		expect(out).not.toContain('Made in this reply')
		expect(out).toContain('Show 2 more')
		expect(out.match(/data-output-card=/g)).toHaveLength(3)
	})
})

describe('the card’s measured shape', () => {
	const css = async () => {
		const { readFileSync } = await import('node:fs')
		return readFileSync(new URL('./output-card.css', import.meta.url), 'utf8')
	}
	it('is 384 wide and 48 tall, flat, with a 16 px icon', async () => {
		const text = await css()
		const card = /\.output-card \{([^}]*)\}/.exec(text)?.[1] ?? ''
		// Owner decision (2026-12-06): the card is taller and wider than before.
		expect(card).toMatch(/width:\s*min\(100%,\s*24rem\)/)
		expect(card).toMatch(/min-height:\s*48px/)
		expect(text).not.toMatch(/translateY\(-2px\)/)
		expect(/\.output-card-icon \{([^}]*)\}/.exec(text)?.[1]).toMatch(/width:\s*16px/)
	})
	it('lays the actions over the state word’s slot, so the row never changes size', async () => {
		const actions = /\.output-card-actions \{([^}]*)\}/.exec(await css())?.[1] ?? ''
		expect(actions).toMatch(/position:\s*absolute/)
		expect(actions).toMatch(/right:/)
	})
})

describe('a generated image card', () => {
	it('uses the picture icon and marks itself so the card can be wider than a file row', () => {
		const picture = html(
			createElement(OutputCardView, {
				card: card({ name: 'fox.png', generated: { prompt: 'a red fox' } }),
				ctx,
			}),
		)
		const file = html(createElement(OutputCardView, { card: card(), ctx }))
		expect(picture).toContain('data-generated')
		expect(picture).toContain('lucide-image')
		expect(file).not.toContain('data-generated')
		expect(file).not.toContain('lucide-image')
	})
})

describe('a file the reply names', () => {
	it('has no card when the reply text already links it', () => {
		const file = { name: 'notes.docx', path: '/p/notes.docx' }
		expect(textNamesFile('Done: [Notes](notes.docx) is ready.', file)).toBe(true)
		expect(textNamesFile('I made the notes for you.', file)).toBe(false)
		// A name in plain words opens nothing, so the card stays.
		expect(textNamesFile('I saved notes.docx for you.', file)).toBe(false)
		expect(textNamesFile('Open `notes.docx` now.', file)).toBe(true)
		expect(textNamesFile('See [other](other.docx).', file)).toBe(false)
		expect(textNamesFile('', file)).toBe(false)
	})
})

describe('which cards stay under a reply', () => {
	it('keeps a handed-over file even when the reply names it, and hides a plain made one that is linked', () => {
		const text = 'Open `plan.md` now.'
		const shared = card({ shared: true })
		const made = card({ key: 'm' })
		expect(visibleCards([shared, made], text)).toEqual([shared])
		expect(visibleCards([shared, made], 'Done.')).toEqual([shared, made])
	})
})
