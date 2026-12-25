import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { ContextReport } from '../shared/context-protocol.js'
import { contextPanelModel } from './context-panel-model.js'
import { ContextPanelView, Items } from './context-panel.js'

const report: ContextReport = {
	detail: 'full',
	measuredBy: 'provider',
	windowTokens: 400_000,
	totalTokens: 101_000,
	percentage: 25,
	autoCompact: {
		enabled: true,
		bufferTokens: 33_000,
		thresholdTokens: 367_000,
		setting: {
			choice: 'auto',
			autoTokens: 400_000,
			sizes: [400_000, 300_000],
			provider: 'p',
			model: 'm',
		},
	},
	categories: [{ id: 'messages', name: 'Messages', tokens: 101_000, kind: 'used' }],
	approximate: false,
}

const html = (
	over: Partial<Parameters<typeof ContextPanelView>[0]> = {},
	input: { compacting?: boolean } = {},
) =>
	renderToStaticMarkup(
		createElement(ContextPanelView, {
			model: contextPanelModel({ report, ...input }),
			onPick: () => {},
			...over,
		}),
	)

describe('the context panel', () => {
	it('draws the picker and its help line under the bar', () => {
		const out = html()
		expect(out).toContain('Summarise at')
		expect(out).toContain('Auto (400k)')
		expect(out).toContain(
			'A lower size uses less of your limit. Namzu summarises older messages sooner.',
		)
		expect(out.indexOf('context-panel-bar')).toBeLessThan(out.indexOf('Summarise at'))
		expect(out.indexOf('Summarise at')).toBeLessThan(out.indexOf('>Messages<'))
	})

	it('says a pick made during a reply holds from the next one', () => {
		expect(html({ replying: true })).toContain('Applies from the next reply.')
	})

	it('draws no row where a size cannot be picked or while a summary runs', () => {
		expect(html({ onPick: undefined })).not.toContain('Summarise at')
		const running = html({}, { compacting: true })
		expect(running).not.toContain('Summarise at')
		expect(running).toContain('Namzu is shortening this conversation…')
	})

	it('keeps an item’s whole name on hover and its source outside the part that is cut', () => {
		const name = 'docs/architecture/notes/a-very-long-file-name.md'
		const out = renderToStaticMarkup(
			createElement(Items, { items: [{ name, note: 'project', size: '2k' }] }),
		)
		expect(out).toContain(`<span class="context-panel-name" title="${name}">${name}</span>`)
		expect(out).toContain('</span> <span class="context-panel-note">project</span>')
	})

	it('keeps the heading plain where the panel does not fold', () => {
		expect(html({ foldable: false })).toContain('<h2 class="context-panel-title"')
		expect(html({ foldable: false })).not.toContain('class="context-panel-header"')
		expect(html()).toContain('class="context-panel-header"')
	})

	it('offers to summarise from half the window, and says why it waits during a reply', () => {
		const full = { ...report, totalTokens: 368_000 }
		const view = (replying: boolean, onSummarise?: () => void) =>
			renderToStaticMarkup(
				createElement(ContextPanelView, {
					model: contextPanelModel({ report: full }),
					replying,
					onSummarise,
				}),
			)
		const idle = view(false, () => {})
		expect(idle).toContain('Summarises soon')
		expect(idle).toContain('Summarise now')
		expect(idle).not.toContain('Available when this reply ends')
		const busy = view(true, () => {})
		expect(busy).toContain('aria-disabled="true"')
		expect(busy).toContain('Available when this reply ends')
		// Without the /compact capability there is no row at all.
		expect(view(false)).not.toContain('Summarise')
		expect(html({ onSummarise: () => {} })).not.toContain('Summarise now')
	})

	it('draws the lists closed, under the rows and above the summarise row', () => {
		const listed = {
			...report,
			totalTokens: 368_000,
			categories: [{ id: 'skills', name: 'Skills', tokens: 368_000, kind: 'used' as const }],
			lists: {
				mcpTools: [],
				deferredTools: [],
				skills: [{ name: 'release-notes', source: 'project', tokens: 200 }],
				agents: [],
				memoryFiles: [],
			},
		}
		const out = renderToStaticMarkup(
			createElement(ContextPanelView, {
				model: contextPanelModel({ report: listed }),
				onSummarise: () => {},
			}),
		)
		expect(out).toContain('title="View skills"')
		expect(out).toContain('aria-expanded="false"')
		expect(out).not.toContain('release-notes')
		expect(out.indexOf('context-panel-lists')).toBeGreaterThan(
			out.indexOf('context-panel-row-jump'),
		)
		expect(out.indexOf('context-panel-now')).toBeGreaterThan(out.indexOf('context-panel-lists'))
	})
})
