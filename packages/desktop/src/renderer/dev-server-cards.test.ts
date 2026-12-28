import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DevServerView, DevServersView } from '../shared/dev-server-protocol.js'
import { DevServerCard } from './dev-server-cards.js'
import {
	type ServerCardKind,
	failureLine,
	failureSentence,
	serverBack,
	serverCard,
} from './dev-server-model.js'
import { BrowserBody } from './pane-bodies.js'

const server = (over: Partial<DevServerView> = {}): DevServerView => ({
	name: 'web',
	port: 4173,
	url: 'http://localhost:4173',
	state: 'failed',
	attempt: 1,
	...over,
})
const view = (...servers: DevServerView[]): DevServersView => ({ servers, jobs: [] })
const none = () => false
const tab = (address: string, id = 't') => ({ id, address })
const kind = (...args: Parameters<typeof serverCard>) => {
	const card = serverCard(...args)
	return card && `${card.server.name} ${card.kind}`
}

describe('which card stands in the page’s place', () => {
	it('is, without a page, the last start that did not happen or is under way', () => {
		const old = server({ name: 'api', attempt: 1 })
		const late = server({ state: 'declined', attempt: 2 })
		expect(kind(view(old, late), undefined, undefined, none)).toBe('web declined')
		expect(kind(view(old, late), tab(''), undefined, none)).toBe('web declined')
		expect(
			kind(
				view(late, server({ name: 'api', state: 'starting', attempt: 0 })),
				undefined,
				undefined,
				none,
			),
		).toBe('api starting')
		// A stop is not a failure, and a server never run is only listed.
		expect(
			kind(view(server({ state: 'stopped', ended: true })), undefined, undefined, none),
		).toBeUndefined()
		expect(kind(view(server({ state: 'stopped' })), undefined, undefined, none)).toBeUndefined()
		expect(kind(view(late), undefined, undefined, () => true)).toBeUndefined()
	})

	it('covers a page only for the server that page is of, once it is gone or coming back', () => {
		const page = tab('http://127.0.0.1:4173/about')
		const at = (over: Partial<DevServerView>) => kind(view(server(over)), page, undefined, none)
		expect(at({ state: 'stopped', ended: true })).toBe('web stopped')
		expect(at({ ended: true })).toBe('web failed')
		expect(at({ state: 'starting' })).toBe('web starting')
		expect(at({ state: 'running', live: true })).toBeUndefined()
		// Never ran: whatever the tab shows there is somebody else's.
		expect(at({ state: 'failed' })).toBeUndefined()
		expect(at({ state: 'declined' })).toBeUndefined()
		expect(kind(view(server()), tab('https://example.com/'), undefined, none)).toBeUndefined()
	})

	it('says the page’s server stopped, also where another’s card was put away in that tab', () => {
		const page = tab('http://localhost:4173/')
		const web = server({ state: 'stopped', ended: true, attempt: 1 })
		const api = server({ name: 'api', attempt: 2 })
		const ran = { name: 'api', tab: 't', address: 'http://localhost:4173/' }
		expect(kind(view(web, api), page, ran, none)).toBe('api failed')
		expect(kind(view(web, api), page, ran, (each) => each.name === 'api')).toBe('web stopped')
		// Its own card, put away, stays away.
		expect(kind(view(web, api), page, ran, () => true)).toBeUndefined()
	})

	it('does not cover a page that another server, or somebody else’s program, serves now', () => {
		const page = tab('http://localhost:4173/')
		const gone = server({ state: 'stopped', ended: true, attempt: 1 })
		const next = server({ name: 'api', state: 'running', live: true, attempt: 2 })
		expect(kind(view(gone, next), page, undefined, none)).toBeUndefined()
		// Also where the one that ended was started after the one that runs.
		expect(kind(view({ ...gone, attempt: 3 }, next), page, undefined, none)).toBeUndefined()
		// The person's own program on the port, or another conversation's server.
		expect(kind(view({ ...gone, busy: true }), page, undefined, none)).toBeUndefined()
		expect(kind(view(server({ ended: true, busy: true })), page, undefined, none)).toBeUndefined()
		// What the person ran and did not start is still said, whoever holds the port.
		const ran = { name: 'web', tab: 't', address: 'https://example.com/' }
		expect(kind(view(server({ busy: true })), tab('https://example.com/'), ran, none)).toBe(
			'web failed',
		)
	})

	it('answers what the person ran, until they go elsewhere', () => {
		const other = tab('https://example.com/')
		const ran = { name: 'web', tab: 't', address: 'https://example.com/' }
		expect(kind(view(server()), other, ran, none)).toBe('web failed')
		expect(kind(view(server({ state: 'refused' })), other, ran, none)).toBe('web refused')
		// A start under way does not cover a page of something else.
		expect(kind(view(server({ state: 'starting' })), other, ran, none)).toBeUndefined()
		expect(kind(view(server()), tab('https://example.com/next'), ran, none)).toBeUndefined()
		expect(kind(view(server()), tab('https://example.com/', 'u'), ran, none)).toBeUndefined()
		expect(kind(view(server({ state: 'running' })), other, ran, none)).toBeUndefined()
	})
})

describe('the page under a card', () => {
	it('is loaded again once its server is back, in the tab the card stood in', () => {
		const page = tab('http://localhost:4173/')
		const running = view(server({ state: 'running', live: true }))
		const stoodIn = { tab: 't', name: 'web' }
		expect(serverBack(running, stoodIn, page)).toBe(true)
		expect(serverBack(view(server()), stoodIn, page)).toBe(false)
		expect(serverBack(running, stoodIn, tab('http://localhost:4173/', 'u'))).toBe(false)
		expect(serverBack(running, stoodIn, tab('https://example.com/'))).toBe(false)
		expect(serverBack(running, undefined, page)).toBe(false)
	})

	it('gives way to the card, in place of the pane’s own words', () => {
		const body = (servers: DevServersView) =>
			renderToStaticMarkup(
				createElement(BrowserBody, {
					browser: {
						act: () => undefined,
						state: { sessionId: 'a', tabs: [] },
					},
					servers: {
						view: servers,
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
					},
				}),
			)
		expect(body(view(server()))).toContain('web failed to start')
		expect(body(view(server()))).not.toContain('A page the conversation writes opens here.')
		// A listed server that needs no card stands on the start page instead.
		expect(body(view(server({ state: 'stopped' })))).toContain('aria-label="Run web"')
		expect(body(view())).toContain('A page the conversation writes opens here.')
	})
})

describe('why a start failed', () => {
	const failed = (failure: DevServerView['failure']) => server(failure ? { failure } : {})

	it('says one cause where it is known, and shows a line only where that does not say it', () => {
		for (const cause of ['command_not_found', 'folder_missing', 'permission_denied'] as const) {
			const each = failed({ cause, line: 'sh: nope: command not found' })
			expect(failureSentence(each)).toBeTruthy()
			expect(failureLine(each)).toBeUndefined()
		}
		expect(failureSentence(failed({ cause: 'port_reserved', port: 80 }))).toContain('port 80')
	})

	it('names the program that holds a port, and the server where Namzu runs it', () => {
		const program = failed({ cause: 'port_held', port: 4173, holder: 'node (process 12)' })
		expect(failureSentence(program)).toContain('in use by another program')
		expect(failureLine(program)).toBe('node (process 12)')
		const ours = failed({
			cause: 'port_held',
			port: 4173,
			holder: 'the server “api” of this conversation',
			heldByServer: true,
		})
		expect(failureSentence(ours)).toContain('“api”')
		expect(failureLine(ours)).toBeUndefined()
	})

	it('lets the output of a crash say it, and says so where there was none', () => {
		const crash = failed({ cause: 'exited', exit: 'exit code 3', line: 'Error: no database' })
		expect(failureSentence(crash)).toBeUndefined()
		expect(failureLine(crash)).toBe('Error: no database')
		expect(failureSentence(failed({ cause: 'exited', exit: 'exit code 3' }))).toContain(
			'exit code 3',
		)
		expect(failureLine(failed({ cause: 'not_started', message: 'No.' }))).toBe('No.')
	})
})

describe('the cards', () => {
	const draw = (
		cardKind: ServerCardKind,
		over: Partial<DevServerView> = {},
		props: { onAsk?: () => void; asked?: boolean; onShowStart?: () => void } = {},
	) =>
		renderToStaticMarkup(
			createElement(DevServerCard, {
				card: { kind: cardKind, server: server(over) },
				onRetry: () => {},
				onAsk: () => {},
				asked: false,
				readOutput: async () => undefined,
				...props,
			}),
		)
	const buttons = (html: string) =>
		[...html.matchAll(/<button[^>]*>(?:<svg.*?<\/svg>)?([^<]*)<\/button>/gu)]
			.map((found) => found[1])
			.filter(Boolean)

	it('offer to try again or to hand it over, by what happened', () => {
		const crash = draw('failed', {
			failure: { cause: 'exited', line: '\u001b[31mError: x\u001b[0m' },
		})
		expect(crash).toContain('web failed to start')
		expect(crash).toContain('<code>Error: x</code>')
		expect(crash).toContain('aria-label="Copy the output"')
		expect(buttons(crash)).toEqual(['Try again', 'Ask Namzu'])
		expect(
			buttons(draw('failed', { failure: { cause: 'port_held', heldElsewhere: true } })),
		).toEqual(['Try again'])
		expect(buttons(draw('declined', { state: 'declined' }))).toEqual(['Try again'])
		expect(buttons(draw('refused', { state: 'refused' }))).toEqual(['Ask Namzu'])
		expect(buttons(draw('refused', {}, { onAsk: undefined }))).toEqual([])
		expect(draw('failed', {}, { asked: true })).toMatch(/disabled=""[^>]*>Sent</u)
	})

	it('say a server stopped and offer to restart it, with a way back where there is one', () => {
		const stopped = draw('stopped', { state: 'stopped', ended: true })
		expect(stopped).toContain('Stopped')
		expect(stopped).toContain('aria-label="Restart web"')
		expect(buttons(stopped)).toEqual(['Restart'])
		expect(buttons(draw('stopped', {}, { onShowStart: () => {} }))).toEqual([
			'Restart',
			'Show start page',
		])
		expect(draw('starting', { state: 'starting' })).toContain('<p>Starting web…</p>')
	})
})
