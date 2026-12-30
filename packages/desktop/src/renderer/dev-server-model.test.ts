import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { BrowserTabView } from '../shared/browser-pane.js'
import type { DevServerView, DevServersView } from '../shared/dev-server-protocol.js'
import type { JobView } from '../shared/protocol.js'
import { taskCaption } from './background-tasks-model.js'
import {
	LOG_LINES,
	lastLines,
	offersStopAll,
	onServer,
	ranOutcome,
	serverRuns,
	serverTab,
	shownServer,
	stateWords,
	stoppableCommands,
	withServers,
} from './dev-server-model.js'
import { JobRow, jobLabel } from './job-row.js'
import { BrowserBody } from './pane-bodies.js'
import type { PaneServers } from './use-dev-servers.js'

const server = (over: Partial<DevServerView> = {}): DevServerView => ({
	name: 'web',
	port: 4173,
	url: 'http://localhost:4173',
	state: 'stopped',
	attempt: 0,
	...over,
})
const tab = (id: string, address: string, owner: 'person' | 'agent' = 'person') =>
	({ id, address, owner }) as BrowserTabView

const paneServers = (
	view: DevServersView | 'loading' | undefined,
	over: Partial<PaneServers> = {},
): PaneServers => ({
	view,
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
	...over,
})

describe('a server’s page', () => {
	it('is the same port on this machine under any of its names', () => {
		expect(onServer('http://127.0.0.1:4173/about', 'http://localhost:4173')).toBe(true)
		expect(onServer('http://localhost:4174/', 'http://localhost:4173')).toBe(false)
		expect(onServer('https://localhost:4173/', 'http://localhost:4173')).toBe(false)
		expect(onServer('http://example.com:4173/', 'http://localhost:4173')).toBe(false)
		expect(onServer(undefined, 'http://localhost:4173')).toBe(false)
	})

	it('is looked for in the person’s tabs before Namzu’s', () => {
		const tabs = [tab('a', 'http://localhost:4173/', 'agent'), tab('b', 'http://127.0.0.1:4173/x')]
		expect(serverTab(tabs, 'http://localhost:4173')?.id).toBe('b')
		expect(serverTab(tabs.slice(0, 1), 'http://localhost:4173')?.id).toBe('a')
		expect(serverTab([], 'http://localhost:4173')).toBeUndefined()
	})

	it('is opened once a server the person ran answers, and not where it did not get there', () => {
		const view = (over: Partial<DevServerView>): DevServersView => ({
			servers: [server(over)],
			jobs: [],
		})
		expect(ranOutcome(view({ state: 'starting' }), 'web')).toEqual({ wait: true })
		expect(ranOutcome(view({ state: 'running' }), 'web')).toEqual({
			wait: false,
			page: 'http://localhost:4173',
		})
		for (const state of ['failed', 'declined', 'refused', 'stopped'] as const)
			expect(ranOutcome(view({ state }), 'web')).toEqual({ wait: false })
	})
})

describe('the menu’s rows', () => {
	it('say where each server stands', () => {
		expect(
			(['stopped', 'starting', 'running', 'failed', 'declined'] as const).map((state) =>
				stateWords(server({ state })),
			),
		).toEqual(['Stopped', 'Starting', 'Running', 'Failed to start', 'Stopped'])
		expect(serverRuns(server({ state: 'failed', live: true }))).toBe(true)
		expect(serverRuns(server({ state: 'failed' }))).toBe(false)
	})

	it('mark one server as the page being looked at: the one that runs there', () => {
		const web = server()
		const api = server({ name: 'api', state: 'running', live: true })
		const own = server({ name: 'own', external: true, url: 'http://localhost:5000' })
		expect(shownServer([web, api], 'http://localhost:4173/x')).toBe(api)
		expect(shownServer([web, own], 'http://localhost:4173/')).toBeUndefined()
		expect(shownServer([web, own], 'http://localhost:5000/')).toBe(own)
		expect(shownServer([api], undefined)).toBeUndefined()
	})

	it('offer to stop all only where there are several and one runs', () => {
		const running = server({ state: 'running', live: true })
		expect(offersStopAll([running])).toBe(false)
		expect(offersStopAll([running, server({ name: 'api' })])).toBe(true)
		expect(offersStopAll([server(), server({ name: 'api' })])).toBe(false)
	})

	it('are reached from the bar, once there is something to show', () => {
		const body = (view: DevServersView | 'loading' | undefined) =>
			renderToStaticMarkup(
				createElement(BrowserBody, {
					browser: undefined,
					servers: paneServers(view),
				}),
			)
		expect(body(undefined)).not.toContain('Dev servers')
		expect(body('loading')).toContain('data-dev-servers="true" disabled=""')
		expect(body({ servers: [], jobs: [] })).toContain('data-dev-servers="true" tabindex="0"')
	})
})

describe('a server’s output under its page', () => {
	it('is drawn as its last lines only', () => {
		expect(lastLines('a\nb\nc\n', 2)).toBe('b\nc\n')
		expect(lastLines('a\nb\nc', 2)).toBe('b\nc')
		expect(lastLines('a\nb', 2)).toBe('a\nb')
		expect(lastLines('', 2)).toBe('')
		const long = Array.from({ length: LOG_LINES * 5 }, (_, at) => `line ${at}`).join('\n')
		const drawn = lastLines(long).split('\n')
		expect(drawn).toHaveLength(LOG_LINES)
		expect(drawn.at(-1)).toBe(`line ${LOG_LINES * 5 - 1}`)
	})
})

describe('a server in the task list', () => {
	const job = { id: 'j1', command: 'PORT=4173 npm run dev', status: 'running', startedAt: 0 }
	const view = (over: Partial<DevServerView> = {}): DevServersView => ({
		servers: [server({ state: 'running', live: true, jobId: 'j1', ...over })],
		jobs: [{ jobId: 'j1', name: 'web', url: 'http://localhost:4173' }],
	})

	it('is named for the server, with its address and its page', () => {
		const [row] = withServers([job as JobView], view())
		expect(jobLabel(row as JobView)).toBe('web')
		const html = renderToStaticMarkup(
			createElement(JobRow, {
				job: row as JobView,
				now: 1_000,
				onRead: async () => undefined,
				onStop: async () => {},
				onOpenPage: () => {},
			}),
		)
		expect(html).toContain('localhost:4173')
		expect(html).toContain('aria-label="Open the page of web"')
		expect(html).toContain('aria-label="Stop web"')
	})

	it('says it is starting, or that it failed to start', () => {
		const [starting] = withServers([job as JobView], view({ state: 'starting' }))
		expect(taskCaption(starting as JobView, 1_000).words).toBe('Starting…')
		const [failed] = withServers([job as JobView], view({ state: 'failed' }))
		expect(taskCaption(failed as JobView, 1_000)).toMatchObject({
			words: 'Failed to start',
			tone: 'danger',
		})
	})

	it('leaves any other job as it is', () => {
		const other = { ...job, id: 'j2' } as JobView
		expect(withServers([other], view())[0]).toBe(other)
		expect(withServers([other], undefined)[0]).toBe(other)
	})
})

describe('the commands stopped all at once', () => {
	const row = (id: string, over: Partial<JobView> = {}) =>
		({ id, command: id, status: 'running', ...over }) as JobView

	it('offers none until the development servers are known, then every one that is no server', () => {
		const running = [
			row('build'),
			row('serve'),
			row('watch', { kind: 'monitor' } as Partial<JobView>),
		]
		expect(stoppableCommands(running, 'loading', new Set())).toEqual([])
		const view: DevServersView = {
			servers: [server({ live: true, state: 'running' })],
			jobs: [{ jobId: 'serve', name: 'web', url: 'http://localhost:4173' }],
		}
		const known = withServers(running, view)
		expect(stoppableCommands(known, view, new Set()).map((job) => job.id)).toEqual(['build'])
		expect(stoppableCommands(known, view, new Set(['build']))).toEqual([])
		// An engine that tells of no servers has only commands.
		expect(stoppableCommands([row('build')], undefined, new Set())).toHaveLength(1)
	})
})
