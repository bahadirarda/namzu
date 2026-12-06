import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { documentRuntimeRowView } from './document-runtime-model.js'
import { DocumentRuntimeRow } from './document-runtime-row.js'

const STOP =
	/\b(?:sessions?|ACP|protocol|LLM|credentials?|exit codes?|tokens?|MCP|admitted|mailbox)\b/i
const installed = {
	state: 'installed' as const,
	runtimeVersion: '1.0.0',
	pythonVersion: '3.12.14',
	packageCount: 22,
	addedCount: 0,
	root: '/r',
	source: 'bundled' as const,
}

describe('the Python row', () => {
	it('says installed with the version and library count', () => {
		expect(documentRuntimeRowView(installed)).toMatchObject({
			status: 'Installed · 3.12.14 · 22 libraries',
			tone: 'ok',
			busy: false,
			buttonLabel: 'Check',
		})
	})
	it('adds the count of libraries added with pip install', () => {
		expect(documentRuntimeRowView({ ...installed, addedCount: 3 }).status).toBe(
			'Installed · 3.12.14 · 22 libraries (+3 added)',
		)
	})
	it('says checking only while a check the person asked for runs', () => {
		expect(documentRuntimeRowView({ state: 'checking' })).toMatchObject({
			status: 'Checking…',
			busy: true,
		})
	})
	it('says Missing only when the folder is absent', () => {
		const view = documentRuntimeRowView({ state: 'missing', detail: 'x' })
		expect(view.status).toBe('Missing')
		expect(view.note).toBeTruthy()
	})
	it('never says Not working or Preparing, whatever a check found', () => {
		const all = [
			documentRuntimeRowView(installed),
			documentRuntimeRowView({ state: 'missing', detail: 'x' }),
			...(['missing', 'timeout', 'import', 'start'] as const).map((reason) =>
				documentRuntimeRowView({
					...installed,
					check: { ok: false, reason, detail: 'ImportError', at: 'x' },
				}),
			),
		]
		for (const view of all) {
			expect(`${view.status} ${view.note ?? ''}`).not.toMatch(/not working|preparing/i)
		}
	})
	it('is named Python, with the plain description, and never says documents only', () => {
		const view = documentRuntimeRowView(installed)
		expect(view.title).toBe('Python')
		expect(view.description).toBe(
			"Comes with Namzu. Used for documents, data work and scripts; extra packages you or Namzu add go into Namzu's own folder.",
		)
	})
	it('shows the plain result of an on-demand check, without the raw error', () => {
		expect(documentRuntimeRowView({ ...installed, check: { ok: true, at: 'x' } })).toMatchObject({
			noteTone: 'ok',
			note: 'Checked: Python starts and every library loads.',
		})
		for (const reason of ['missing', 'timeout', 'import', 'start'] as const) {
			const view = documentRuntimeRowView({
				...installed,
				check: { ok: false, reason, detail: 'ImportError', at: 'x' },
			})
			expect(view.noteTone).toBe('error')
			expect(view.note).not.toMatch(STOP)
			expect(view.note).not.toContain('ImportError')
		}
	})
	it('draws a row with a Check button', () => {
		const markup = renderToStaticMarkup(
			createElement(DocumentRuntimeRow, { status: installed, recheck: () => undefined }),
		)
		expect(markup).toContain('Comes with Namzu')
		expect(markup).not.toContain('Python for documents')
		expect(markup).toContain('Installed')
		expect(markup).toContain('>Check<')
	})
})
