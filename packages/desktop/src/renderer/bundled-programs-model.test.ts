import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { BundledProgramStatus } from '../shared/bundled-programs-protocol.js'
import { bundledProgramRowView } from './bundled-programs-model.js'
import { BundledProgramRows } from './bundled-programs-row.js'

const STOP =
	/\b(?:sessions?|ACP|protocol|LLM|credentials?|exit codes?|tokens?|MCP|admitted|mailbox|sh\.exe|PATH)\b/i
const base = { id: 'shell', title: 'Command shell', purpose: 'Runs the commands the agent writes.' }

describe('a bundled program row', () => {
	it('says Ready', () => {
		expect(bundledProgramRowView({ ...base, state: 'ready' })).toMatchObject({
			status: 'Ready',
			tone: 'ok',
			busy: false,
		})
	})
	it('says Preparing while the app is fetching or checking it', () => {
		expect(bundledProgramRowView({ ...base, state: 'preparing' })).toMatchObject({
			status: 'Preparing…',
			busy: true,
		})
	})
	it('says Not working with the plain reason, and a default one when none came', () => {
		const withReason = bundledProgramRowView({
			...base,
			state: 'unavailable',
			reason: 'Gone. Reinstall Namzu.',
		})
		expect(withReason).toMatchObject({
			status: 'Not working',
			tone: 'error',
			note: 'Gone. Reinstall Namzu.',
		})
		const view = bundledProgramRowView({ ...base, state: 'unavailable' })
		expect(view.note).toMatch(/Reinstall Namzu/)
		expect(view.note).not.toMatch(STOP)
	})
	it('draws one list item per program, named by its own id, with what it is for', () => {
		const programs: BundledProgramStatus[] = [
			{ ...base, state: 'ready' },
			{
				id: 'cua-driver',
				title: 'Computer use driver',
				purpose: 'Clicks and types.',
				state: 'unavailable',
				reason: 'It was not found. Reinstall Namzu.',
			},
		]
		const markup = renderToStaticMarkup(
			createElement('ul', null, createElement(BundledProgramRows, { programs })),
		)
		expect(markup.match(/<li /g)).toHaveLength(2)
		expect(markup).toContain('id="setting-program-shell"')
		expect(markup).toContain('Command shell')
		expect(markup).toContain('Ready')
		expect(markup).toContain('Not working')
		expect(markup).toContain('Runs the commands the agent writes.')
		expect(markup).toContain('Reinstall Namzu')
	})
})
