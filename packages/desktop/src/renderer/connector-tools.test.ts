import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { connectorToolChoice, readConnectorTools } from '../main/connector-tools.js'
import type { ConnectorToolView, ConnectorToolsView } from '../shared/connector-tools-protocol.js'
import { ConnectorToolList, groupEffect } from './connector-tools.js'

const tool = (name: string, extra: Partial<ConnectorToolView> = {}): ConnectorToolView => ({
	name,
	title: name,
	group: 'read',
	effect: 'ask',
	hash: 'abcdef0123',
	...extra,
})

type View = Extract<ConnectorToolsView, { state: 'ok' }>

const drawn = (view: Partial<View>) =>
	renderToStaticMarkup(
		createElement(ConnectorToolList, {
			view: { state: 'ok', tools: [], ...view },
			onChoose: () => undefined,
			onSkills: () => undefined,
		}),
	)

const sections = (markup: string) =>
	[...markup.matchAll(/<section[^>]*aria-label="([^"]+)"/g)].map((found) => found[1])

describe('a connector’s page', () => {
	it('lists the tools by what the server says they do, leaving out an empty group', () => {
		const markup = drawn({
			tools: [
				tool('delete', { group: 'write' }),
				tool('list'),
				tool('mystery', { group: 'other' }),
			],
		})

		expect(sections(markup)).toEqual(['Read-only tools', 'Write/delete tools', 'Other tools'])
		expect(sections(drawn({ tools: [tool('list')] }))).toEqual(['Read-only tools'])
	})

	it('offers no always allow for a connector asked about before every use', () => {
		expect(drawn({ tools: [tool('list')] })).toContain('aria-label="Always allow"')
		expect(drawn({ tools: [tool('list')], asksAlways: true })).not.toContain('Always allow')
	})

	it('offers to say why only for a tool that changed', () => {
		const why = 'Why this tool needs approval again'

		expect(drawn({ tools: [tool('list')] })).not.toContain(why)
		expect(drawn({ tools: [tool('list', { changed: true })] })).toContain(why)
	})

	it('has one choice for a group only when its tools agree', () => {
		expect(groupEffect([tool('a'), tool('b')])).toBe('ask')
		expect(groupEffect([tool('a'), tool('b', { effect: 'deny' })])).toBe('custom')
	})
})

describe('what the window takes from the engine, and sends back', () => {
	it('keeps the server’s words on one plain line and drops rows it cannot act on', () => {
		const view = readConnectorTools({
			state: 'ok',
			asksAlways: true,
			skills: { on: false },
			tools: [
				{ ...tool('list'), title: 'List\u202E\nfiles' },
				{ ...tool('bad'), hash: 'not a hash' },
				{ ...tool('odd'), effect: 'always' },
				null,
			],
		})

		expect(view).toEqual({
			state: 'ok',
			asksAlways: true,
			skills: { on: false },
			tools: [tool('list', { title: 'List files' })],
		})
		expect(readConnectorTools({ state: 'failed', reason: 'no answer' })).toEqual({
			state: 'failed',
			reason: 'no answer',
		})
	})

	it('passes on only a whole, well formed choice', () => {
		const tools = [{ name: 'list', hash: 'abcdef0123' }]

		expect(connectorToolChoice('allow', tools)).toEqual({ effect: 'allow', tools })
		expect(connectorToolChoice('always', tools)).toBeUndefined()
		expect(connectorToolChoice('allow', [])).toBeUndefined()
		expect(connectorToolChoice('allow', [...tools, { name: 'x' }])).toBeUndefined()
	})
})
