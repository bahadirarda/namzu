import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DevServerView } from '../shared/dev-server-protocol.js'
import { DevServerStart, addRefusalSentence } from './dev-server-start.js'
import type { PaneServers } from './use-dev-servers.js'

const servers: PaneServers = {
	view: { servers: [], jobs: [] },
	run: () => {},
	stop: () => {},
	stopAll: () => {},
	open: () => {},
	ran: undefined,
	putAway: () => false,
	dismiss: () => {},
	asked: () => false,
	noteAsked: () => {},
	output: async () => undefined,
}
const server = (name: string, over: Partial<DevServerView> = {}): DevServerView => ({
	name,
	port: 4173,
	url: 'http://localhost:4173',
	state: 'stopped',
	attempt: 0,
	...over,
})
const page = (list: DevServerView[], more: Partial<PaneServers> = {}) =>
	renderToStaticMarkup(
		createElement(DevServerStart, {
			servers: { ...servers, ...more },
			list,
			from: { tab: undefined, address: undefined },
		}),
	)

describe('the start page with servers written down', () => {
	it('has a row for each, to run it or to stop it', () => {
		const html = page([
			server('web'),
			server('api', { state: 'running', live: true }),
			server('docs', { state: 'starting', live: true }),
		])
		expect(html).toContain('aria-label="Run web"')
		expect(html).toContain('aria-label="Stop api"')
		// A running server's row opens its page; one still starting does not.
		expect(html).toContain('aria-label="Open api"')
		expect(html).not.toContain('aria-label="Open docs"')
		expect(html).not.toContain('aria-label="Open web"')
		expect(html).toContain('Starting…')
		expect(html).toContain('Open a server to see your app here')
		expect(page([server('web')])).toContain('Run a server to see your app here')
	})

	it('offers no Stop for a start that still waits for its question: nothing runs yet', () => {
		const html = page([server('web', { state: 'starting' })])
		expect(html).toContain('Starting…')
		expect(html).not.toContain('aria-label="Stop web"')
		expect(html).not.toContain('aria-label="Run web"')
	})

	it('offers no button for a server that is the person’s own', () => {
		const html = page([server('site', { external: true })])
		expect(html).toContain('aria-label="Open site"')
		expect(html).not.toContain('aria-label="Run site"')
	})

	it('folds a long list, unless a server past the fold runs', () => {
		const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => server(name))
		expect(page(many)).toContain('See all')
		expect(page(many)).not.toContain('aria-label="Run g"')
		const running = many.map((each) =>
			each.name === 'g' ? { ...each, state: 'running' as const, live: true as const } : each,
		)
		expect(page(running)).not.toContain('See all')
		expect(page(running)).toContain('aria-label="Stop g"')
	})
})

describe('the start page with none written down', () => {
	it('offers to look only where it can', () => {
		expect(page([])).not.toContain('Find a dev server')
		const html = page([], { detect: async () => [] })
		expect(html).toContain('Find a dev server')
		// Nothing is said to be missing before the person asked.
		expect(html).not.toContain('No dev server was found')
	})

	it('has a sentence for each way an entry is not saved', () => {
		const each = (['name-exists', 'refused', 'write-failed'] as const).map(addRefusalSentence)
		expect(new Set(each).size).toBe(3)
		for (const sentence of each.slice(0, 2)) expect(sentence).toContain('.namzu/launch.json')
	})
})
