import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import type { DevServerView, DevServersView } from '../shared/dev-server-protocol.js'
import { lineTone, logHeight, logShown, loggedServer } from './dev-server-model.js'
import { BrowserBody } from './pane-bodies.js'
import { outputLines } from './tool-output.js'
import type { PaneServers } from './use-dev-servers.js'
import { viewState } from './view-state.js'

const server = (over: Partial<DevServerView> = {}): DevServerView => ({
	name: 'web',
	port: 4173,
	url: 'http://localhost:4173',
	state: 'running',
	attempt: 1,
	...over,
})
const view = (...servers: DevServerView[]): DevServersView => ({ servers, jobs: [] })

const body = (servers: DevServersView) =>
	renderToStaticMarkup(
		createElement(BrowserBody, {
			browser: { act: () => undefined, state: { sessionId: 'a', tabs: [] } },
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
			} satisfies PaneServers,
		}),
	)

afterEach(() => {
	viewState.removeItem('namzu.server-log.open')
	viewState.removeItem('namzu.server-log.height')
})

describe('the server’s log in the pane', () => {
	it('is off at first, and shown once chosen, with its name and address', () => {
		const logged = view(server({ log: true, live: true }))
		expect(body(logged)).not.toContain('aria-label="Server log"')

		viewState.setItem('namzu.server-log.open', 'true')
		const shown = body(logged)
		expect(shown).toContain('aria-label="Server log"')
		expect(shown).toContain('web · localhost:4173')
		expect(shown).toContain('aria-label="Hide server log"')
		expect(shown).toContain('No output yet.')
		expect(shown).toContain('style="height:200px"')

		viewState.setItem('namzu.server-log.height', '260')
		expect(body(logged)).toContain('style="height:260px"')
	})

	it('is not there, and neither is its menu button’s reason to be, without output', () => {
		viewState.setItem('namzu.server-log.open', 'true')
		const silent = body(view(server({ state: 'stopped', attempt: 0 })))
		expect(silent).not.toContain('aria-label="Server log"')
		expect(silent).toMatch(/aria-label="Page options"[^>]*disabled=""/u)
		// With output there is something the menu can do though no page is open.
		expect(body(view(server({ log: true })))).not.toMatch(
			/aria-label="Page options"[^>]*disabled=""/u,
		)
	})

	it('is that of the page’s own server, else of the newest one with output', () => {
		const web = server({ log: true })
		const api = server({ name: 'api', url: 'http://localhost:4111', attempt: 2, log: true })
		const servers = view(web, api, server({ name: 'new', attempt: 3 }))
		expect(loggedServer(servers, 'http://127.0.0.1:4173/about')?.name).toBe('web')
		expect(loggedServer(servers, 'https://example.com/')?.name).toBe('api')
		expect(loggedServer(servers, undefined)?.name).toBe('api')
		expect(loggedServer(view(server()), undefined)).toBeUndefined()
	})

	it('stands between 80 pixels and three fifths of the pane', () => {
		expect(logHeight(10, 500)).toBe(80)
		expect(logHeight(250.4, 500)).toBe(250)
		expect(logHeight(900, 500)).toBe(300)
		expect(logHeight(900, 100)).toBe(80)
	})

	it('tints errors and warnings, and not a count of none', () => {
		expect(lineTone('TypeError: x is not a function')).toBe('error')
		expect(lineTone('npm ERR! missing script')).toBe('error')
		expect(lineTone('warning: unused import')).toBe('warning')
		expect(lineTone('Found 0 errors. Watching for file changes.')).toBeUndefined()
		expect(lineTone('compiled with no warnings')).toBeUndefined()
		expect(lineTone('listening on 4173')).toBeUndefined()
	})

	it('keeps a reader’s lines while older ones are dropped, and adds below them', () => {
		expect(logShown('a\nb\n', 'a\nb\nc\n', false)).toBe('a\nb\nc\n')
		expect(logShown('a\nb\n', 'b\nc\n', false)).toBe('a\nb\n')
		expect(logShown('a\nb\n', 'b\nc\n', true)).toBe('b\nc\n')
		expect(logShown('', 'a\n', false)).toBe('a\n')
	})

	it('draws colours line by line, one carried over a line’s end', () => {
		const lines = outputLines('\u001b[31mone\ntwo\u001b[0m\n\nthree\n')
		expect(lines.map((line) => line.map((span) => span.text).join(''))).toEqual([
			'one',
			'two',
			'',
			'three',
		])
		expect(lines[1]?.[0]?.fg).toBe('ansi-red')
		expect(lines[3]?.[0]?.fg).toBeUndefined()
	})
})
