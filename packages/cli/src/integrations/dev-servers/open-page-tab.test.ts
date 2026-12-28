/**
 * Where a development server's page leaves the reply that started it: from the `dev_server` tool
 * down to a real browser host over a stand-in pane. Nothing here listens or runs: the port answers
 * when a test says so, and no test waits for a length of time.
 */

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PlaywrightBrowserHost } from '@namzu/browser'
import type { BrowserHost, ToolDefinition } from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { createDevServerTool } from '../../commands/desktop-dev-server-tool.js'
import { createPageOpener } from './open-page.js'
import { DevServers, hostProbes } from './servers.js'

const ADDRESS = 'http://localhost:3000'
/** As the host names the page it loaded. */
const PAGE = `${ADDRESS}/`
const THEIRS = 'file:///Users/person/notes.html'

const dirs: string[] = []
const running: DevServers[] = []
afterEach(() => {
	for (const servers of running.splice(0)) servers.dispose()
	for (const dir of dirs.splice(0)) removeTempDir(dir)
	vi.restoreAllMocks()
})

type Provider = NonNullable<
	NonNullable<ConstructorParameters<typeof PlaywrightBrowserHost>[0]>['provider']
>

/** A pane with one tab of the person's in front, a local file, and the tabs the agent opens. */
function pane() {
	const pages: ReturnType<typeof page>[] = []
	let next = 0
	function page(first: string) {
		const listeners = new Map<string, ((...args: unknown[]) => void)[]>()
		let url = first
		let closed = false
		const made = {
			id: `p${next++}`,
			on: (event: string, listener: (...args: unknown[]) => void) => {
				listeners.set(event, [...(listeners.get(event) ?? []), listener])
			},
			url: () => url,
			isClosed: () => closed,
			title: async () => '',
			evaluate: async () => undefined,
			frames: () => [made],
			mainFrame: () => made,
			goto: async (address: string) => {
				url = address
				return null
			},
			waitForLoadState: async () => undefined,
			waitForEvent: () => new Promise(() => undefined),
			bringToFront: async () => undefined,
			close: async () => {
				closed = true
				pages.splice(pages.indexOf(made), 1)
				for (const listener of listeners.get('close') ?? []) listener()
			},
			context: () => context,
		}
		return made
	}
	const theirs = page(THEIRS)
	const context = {
		addInitScript: async () => undefined,
		browser: () => undefined,
		on: vi.fn(),
		pages: () => [...pages],
		route: async () => undefined,
		setDefaultTimeout: vi.fn(),
		setDefaultNavigationTimeout: vi.fn(),
		newPage: async () => {
			const opened = page('about:blank')
			pages.push(opened)
			return opened
		},
		newCDPSession: async (of: ReturnType<typeof page>) => ({
			send: async (method: string) => {
				if (method === 'Page.getFrameTree') return { frameTree: { frame: { loaderId: of.url() } } }
				if (method !== 'Namzu.done') return {}
				await of.close()
				return { closed: true }
			},
			on: vi.fn(),
			detach: async () => undefined,
		}),
	}
	const access = {
		list: async () => ({
			showing: true,
			tabs: [
				{
					tabId: theirs.id,
					owner: 'person',
					origin: 'file://',
					front: true,
					loaded: true,
				},
				...pages.map((each) => ({
					tabId: each.id,
					owner: 'agent',
					origin: new URL(each.url()).origin,
					front: false,
					loaded: true,
				})),
			],
		}),
		open: async () => theirs,
		tabIdOf: async (of: unknown) => (of as { id: string }).id,
	}
	const host = new PlaywrightBrowserHost({
		sites: { '*': 'act' },
		provider: {
			id: 'pane',
			open: (async () => ({
				context,
				policy: 'external',
				pane: access,
			})) as unknown as Provider['open'],
		},
	})
	// The host's waits on a page and its reading of one are not what is tried here.
	const inner = host as unknown as {
		settle(): Promise<unknown>
		checkHuman(): Promise<void>
		checkLanding(): void
		finishDocumentResponseChange(): Promise<void>
		takeSnapshot(): Promise<unknown>
		read(tab: { id: string; page: { url(): string } }): Promise<unknown>
	}
	vi.spyOn(inner, 'settle').mockResolvedValue({ quiet: true, waitedMs: 0 })
	vi.spyOn(inner, 'checkHuman').mockResolvedValue(undefined)
	vi.spyOn(inner, 'checkLanding').mockReturnValue(undefined)
	vi.spyOn(inner, 'finishDocumentResponseChange').mockResolvedValue(undefined)
	vi.spyOn(inner, 'takeSnapshot').mockRejectedValue(new Error('not read here'))
	vi.spyOn(inner, 'read').mockImplementation(async (tab) => ({
		page: { origin: '', title: '', tab: tab.id, url: tab.page.url() },
	}))
	return { host, pages }
}

/** A project with one server, whose port answers at once or when `answer` is called. */
async function started(configuration: Record<string, unknown>, up = true) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-server-tab-'))
	dirs.push(root)
	await mkdir(join(root, '.namzu'))
	await writeFile(
		join(root, '.namzu', 'launch.json'),
		JSON.stringify({ configurations: [configuration] }),
	)
	const { host, pages } = pane()
	let answering = up
	let answer = () => {}
	const answered = new Promise<void>((done) => {
		answer = () => {
			answering = true
			done()
		}
	})
	let at = 0
	let slept = 0
	let opened = () => {}
	const shown = new Promise<void>((done) => {
		opened = done
	})
	const open = createPageOpener({
		host: () => host as BrowserHost,
		refusal: () => undefined,
		describe: String,
	})
	const servers = new DevServers({
		conversationId: 'open-page-tab',
		root,
		dialect: () => 'sh',
		jobs: {
			get: () => ({ status: 'running' }),
			read: () => ({ chunk: '' }),
			kill: async () => undefined,
		} as unknown as ConstructorParameters<typeof DevServers>[0]['jobs'],
		openPage: async (...args) => {
			const reason = await open(...args)
			opened()
			return reason
		},
		conversation: async () => undefined,
		probes: {
			...hostProbes,
			taken: async () => false,
			listeners: async () => [],
			answers: async () => answering || configuration.url !== undefined,
			now: () => at,
			deadline: () => new Promise<void>(() => undefined),
			// The first wait is the call's own, which runs out; the next is the watch's after it.
			sleep: async () => {
				if (slept++ === 0) at += 3_600_000
				else await answered
			},
		},
	})
	running.push(servers)
	const tool: ToolDefinition = createDevServerTool({
		trusted: () => true,
		servers: async () => servers,
	})
	const start = async (turnId: string) => {
		const result = await tool.execute({ action: 'start' }, {
			turnId,
			abortSignal: new AbortController().signal,
			dispatchTool: async () => ({
				success: true,
				output: '',
				data: { jobId: 'job' },
			}),
		} as unknown as Parameters<ToolDefinition['execute']>[1])
		expect(result.success, result.error).toBe(true)
	}
	const snapshot = async (turnId: string) =>
		(await host.observe({ action: 'snapshot' }, { turnId })).page?.url
	return { host, pages, start, snapshot, answer, shown }
}

const entry = { name: 'web', program: 'server.js', port: 3000 }

describe('a server’s page, for the reply that started it', () => {
	it('is what a look that names no tab reads, with a tab of the person’s in front', async () => {
		const here = await started(entry)

		await here.start('a')

		expect(await here.snapshot('a')).toBe(PAGE)
	})

	it('is read the same where it opens after the call has returned', async () => {
		const here = await started(entry, false)
		await here.start('a')
		expect(here.pages).toHaveLength(0)

		here.answer()
		await here.shown

		expect(await here.snapshot('a')).toBe(PAGE)
	})

	it('is read where the site was open already, for the reply that asks again', async () => {
		const here = await started(entry)
		await here.start('a')
		await here.host.endTurn('a')

		await here.start('b')

		expect(here.pages).toHaveLength(1)
		expect(await here.snapshot('b')).toBe(PAGE)
	})

	it('is read for a server the person runs', async () => {
		const here = await started({ name: 'theirs', url: ADDRESS })

		await here.start('a')

		expect(await here.snapshot('a')).toBe(PAGE)
	})

	it('stays when the reply ends, in the tab an earlier page of the reply was in', async () => {
		const here = await started(entry)
		await here.host.observe({ action: 'navigate', url: 'https://look.test/' }, { turnId: 'a' })
		await here.start('a')

		await here.host.endTurn('a')

		expect(here.pages.map((page) => page.url())).toEqual([PAGE])
	})

	it('stays when it was there already and the reply that says so ends', async () => {
		const here = await started(entry)
		await here.host.observe({ action: 'navigate', url: PAGE }, { turnId: 'a' })
		await here.start('a')

		await here.host.endTurn('a')

		expect(here.pages.map((page) => page.url())).toEqual([PAGE])
	})
})
