import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { documentRuntimeRowView } from './document-runtime-model.js'
import { DocumentRuntimeRow } from './document-runtime-row.js'

const STOP =
	/\b(?:sessions?|ACP|protocol|LLM|credentials?|exit codes?|tokens?|MCP|admitted|mailbox)\b/i
const ready = {
	state: 'ready' as const,
	runtimeVersion: '1.0.0',
	pythonVersion: '3.12.14',
	packageCount: 22,
	addedCount: 0,
	root: '/r',
	source: 'bundled' as const,
	checkedAt: 'x',
}

describe('the Python for documents row', () => {
	it('says ready with the version and library count', () => {
		expect(documentRuntimeRowView(ready)).toMatchObject({
			status: 'Ready',
			versions: 'Python 3.12.14 · 22 libraries',
			busy: false,
		})
	})
	it('adds the count of libraries added with pip install', () => {
		expect(documentRuntimeRowView({ ...ready, addedCount: 3 }).versions).toBe(
			'Python 3.12.14 · 22 libraries · 3 added',
		)
	})
	it('says checking, with the button busy', () => {
		expect(documentRuntimeRowView({ state: 'checking' })).toMatchObject({
			status: 'Checking…',
			busy: true,
		})
		expect(documentRuntimeRowView(undefined).busy).toBe(true)
	})
	it('says not working with a plain reason for every cause', () => {
		for (const reason of ['missing', 'timeout', 'import', 'start'] as const) {
			const view = documentRuntimeRowView({ state: 'unavailable', reason, detail: 'ImportError' })
			expect(view.status).toBe('Not working')
			expect(view.note).toBeTruthy()
			expect(view.note).not.toMatch(STOP)
			expect(view.note).not.toContain('ImportError')
		}
	})
	it('draws a row with a Check again button', () => {
		const markup = renderToStaticMarkup(
			createElement(DocumentRuntimeRow, { status: ready, recheck: () => undefined }),
		)
		expect(markup).toContain('Python for documents')
		expect(markup).toContain('Ready')
		expect(markup).toContain('Check again')
	})
})
