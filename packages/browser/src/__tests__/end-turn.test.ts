import type { BrowserContext } from 'playwright-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserPageSignals } from '../classifier.js'
import { LocalProvider, type PaneAccess } from '../context-providers.js'
import type { LocalBrowserPlan } from '../detect.js'
import { PlaywrightBrowserHost } from '../host.js'
import { personUsedPage } from '../page-scripts.js'

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
})

type Listener = (...args: unknown[]) => void

/** A context of as many pages as are asked of it, each with its own debugger session. */
function browser(initial = 0) {
	const pages: FakePage[] = []
	const sent: string[] = []
	let next = 0

	function fakePage() {
		const listeners = new Map<string, Listener[]>()
		let closed = false
		let url = 'about:blank'
		const page = {
			id: `p${next++}`,
			/** What the app answers about this tab when a turn ends. */
			done: { closed: true } as { closed: boolean } | Error,
			/** The document the page is on. */
			document: 'd0',
			/** An input of the person's was seen in it. */
			used: false,
			emit(event: string, ...args: unknown[]) {
				for (const listener of listeners.get(event) ?? []) listener(...args)
			},
			on: (event: string, listener: Listener) => {
				listeners.set(event, [...(listeners.get(event) ?? []), listener])
			},
			url: () => url,
			isClosed: () => closed,
			title: async () => '',
			evaluate: async (script: unknown) => (script === personUsedPage ? page.used : undefined),
			frames: () => [page],
			goto: async (address: string) => {
				url = address
				page.document = `${address}#loaded`
				// A new document has seen no input yet.
				page.used = false
				return null
			},
			waitForLoadState: async () => undefined,
			waitForEvent: () => new Promise(() => undefined),
			bringToFront: async () => undefined,
			mainFrame: () => page,
			close: vi.fn(async () => {
				closed = true
				pages.splice(pages.indexOf(page), 1)
				page.emit('close')
			}),
			context: () => context,
		}
		return page
	}
	type FakePage = ReturnType<typeof fakePage>

	const context = {
		addInitScript: async () => undefined,
		browser: () => undefined,
		on: vi.fn(),
		pages: () => [...pages],
		route: async () => undefined,
		setDefaultTimeout: vi.fn(),
		setDefaultNavigationTimeout: vi.fn(),
		newPage: vi.fn(async () => {
			const page = fakePage()
			pages.push(page)
			return page
		}),
		newCDPSession: async (page: FakePage) => ({
			send: async (method: string) => {
				if (method === 'Page.getFrameTree')
					return { frameTree: { frame: { loaderId: page.document } } }
				if (method === 'Namzu.done') {
					sent.push(page.id)
					if (page.done instanceof Error) throw page.done
					if (page.done.closed) await page.close()
					return page.done
				}
				return {}
			},
			on: vi.fn(),
			detach: async () => undefined,
		}),
	}
	for (let i = 0; i < initial; i++) pages.push(fakePage())
	return { context: context as unknown as BrowserContext, newPage: context.newPage, pages, sent }
}

/** The host's waits on a page are not what is tried here. */
function quiet(host: PlaywrightBrowserHost) {
	const inner = host as unknown as {
		settle(): Promise<unknown>
		checkHuman(): Promise<void>
		checkLanding(): void
		finishDocumentResponseChange(): Promise<void>
	}
	vi.spyOn(inner, 'settle').mockResolvedValue({ quiet: true, waitedMs: 0 })
	vi.spyOn(inner, 'checkHuman').mockResolvedValue(undefined)
	vi.spyOn(inner, 'checkLanding').mockReturnValue(undefined)
	vi.spyOn(inner, 'finishDocumentResponseChange').mockResolvedValue(undefined)
	return host
}

/** Over an app's pane that says what its tabs are. */
function overPane(tabs: Awaited<ReturnType<PaneAccess['list']>>['tabs'] = []) {
	const made = browser()
	const pane: PaneAccess = {
		list: async () => ({ showing: false, tabs }),
		open: async () => {
			throw new Error('no tab of the person’s here')
		},
		tabIdOf: async (page) => (page as unknown as { id: string }).id,
	}
	const host = quiet(
		new PlaywrightBrowserHost({
			sites: { '*': 'act' },
			provider: {
				id: 'pane',
				open: async () => ({ context: made.context, policy: 'external', pane }),
			},
		}),
	)
	return { ...made, host }
}

const headed: LocalBrowserPlan = {
	engine: 'local',
	platform: 'linux',
	browser: 'chromium',
	headless: false,
	display: true,
	warnings: [],
}

/** In a browser of the host's own, which starts with one blank page. */
function ownWindow(plan: LocalBrowserPlan = headed, keepOpen = false) {
	const made = browser(1)
	const launched = vi
		.spyOn(LocalProvider.prototype, 'open')
		.mockResolvedValue({ context: made.context, policy: 'route' })
	const host = quiet(new PlaywrightBrowserHost({ plan, keepOpen, sites: { '*': 'act' } }))
	return { ...made, host, launched }
}

/** A promise the test resolves when it is ready for what waits on it. */
function gate() {
	let resolve = () => {}
	const promise = new Promise<void>((done) => {
		resolve = done
	})
	return { promise, resolve }
}

const turn = (turnId: string) => ({ turnId })
const openTab = (host: PlaywrightBrowserHost, turnId: string) =>
	host.observe({ action: 'tabs', op: 'new' }, turn(turnId))

describe('the pages a turn only read, over an app’s pane', () => {
	it('are closed when the turn ends, and a later call on one says it may have been closed', async () => {
		const pane = overPane()
		for (let i = 0; i < 3; i++) await openTab(pane.host, 'a')
		expect(pane.pages).toHaveLength(3)

		await pane.host.endTurn('a')

		expect(pane.sent).toHaveLength(3)
		expect(pane.pages).toHaveLength(0)
		await expect(pane.host.observe({ action: 'snapshot', tab: 't1' }, turn('b'))).rejects.toThrow(
			'There is no tab t1; it may have been closed',
		)
		await openTab(pane.host, 'b')
		expect(pane.pages).toHaveLength(1)
	})

	it('are left to the turn that opened them', async () => {
		const pane = overPane()
		await openTab(pane.host, 'a')
		await openTab(pane.host, 'b')
		await pane.host.endTurn('b')
		expect(pane.pages.map((page) => page.id)).toEqual(['p0'])
		// A call that named no turn leaves its tab to nobody.
		await pane.host.observe({ action: 'tabs', op: 'new' })
		await pane.host.endTurn('a')
		expect(pane.pages.map((page) => page.id)).toEqual(['p2'])
	})

	it('stay where the agent acted on the page, or asked to show it, or a dialog is open', async () => {
		const pane = overPane()
		await openTab(pane.host, 'a')
		await pane.host.observe({ action: 'navigate', url: 'https://form.test/' }, turn('a'))
		for (let i = 0; i < 3; i++) await openTab(pane.host, 'a')
		// The stand-in page has no keyboard: the act is let through and fails at the press.
		await expect(
			pane.host.act(
				{ action: 'press', key: 'Enter', tab: 't1', origin: 'https://form.test' },
				turn('a'),
			),
		).rejects.toThrow()
		await pane.host.observe({ action: 'tabs', op: 'select', tab: 't2', show: true }, turn('a'))
		pane.pages[2]?.emit('dialog', {
			type: () => 'alert',
			message: () => 'Wait',
			defaultValue: () => '',
			accept: async () => undefined,
			dismiss: async () => undefined,
		})

		await pane.host.endTurn('a')

		expect(pane.sent).toEqual(['p3'])
		expect(pane.pages.map((page) => page.id)).toEqual(['p0', 'p1', 'p2'])
	})

	it('are closed where all that was tried on them was refused for where they are', async () => {
		const pane = overPane()
		await openTab(pane.host, 'a')
		await expect(
			pane.host.act(
				{ action: 'press', key: 'Enter', tab: 't1', origin: 'https://other.test' },
				turn('a'),
			),
		).rejects.toThrow('about:blank')

		await pane.host.endTurn('a')

		expect(pane.pages).toHaveLength(0)
	})

	it('leave a page that was put in front alone when the next address is loaded', async () => {
		const pane = overPane()
		await pane.host.observe({ action: 'navigate', url: 'https://shown.test/' }, turn('a'))
		await pane.host.observe({ action: 'tabs', op: 'select', tab: 't1', show: true }, turn('a'))
		await pane.host.observe({ action: 'tabs', op: 'new', url: 'https://look.test/' }, turn('a'))
		await pane.host.endTurn('a')

		await pane.host.observe({ action: 'navigate', url: 'https://next.test/' }, turn('b'))

		expect(pane.pages.map((page) => page.url())).toEqual([
			'https://shown.test/',
			'https://next.test/',
		])
	})

	it('stay where the app says no, or does not know the question', async () => {
		const pane = overPane()
		for (let i = 0; i < 3; i++) await openTab(pane.host, 'a')
		const [front, older] = pane.pages
		if (!front || !older) throw new Error('no pages')
		front.done = { closed: false }
		older.done = new Error('refused by the browser pane: Namzu.done (method-refused)')

		await pane.host.endTurn('a')

		expect(pane.pages.map((page) => page.id)).toEqual(['p0', 'p1'])
		await expect(
			pane.host.observe({ action: 'tabs', op: 'select', tab: 't2' }, turn('b')),
		).resolves.toBeDefined()
	})

	it('includes a tab opened by a call the turn was stopped in the middle of', async () => {
		const pane = overPane()
		await openTab(pane.host, 'a')
		const open = pane.newPage.getMockImplementation()
		const asked = gate()
		const answered = gate()
		pane.newPage.mockImplementationOnce(async () => {
			asked.resolve()
			await answered.promise
			return open?.() as never
		})
		const stop = new AbortController()
		const late = pane.host.observe(
			{ action: 'tabs', op: 'new' },
			{ turnId: 'a', signal: stop.signal },
		)
		await asked.promise
		stop.abort()
		await expect(late).rejects.toThrow()
		await pane.host.endTurn('a')
		expect(pane.pages).toHaveLength(0)

		answered.resolve()
		await new Promise((resolve) => setImmediate(resolve))
		await pane.host.endTurn('none')

		expect(pane.sent).toHaveLength(2)
		expect(pane.pages).toHaveLength(0)
	})
})

describe('a page a reply is told is open, over an app’s pane with the person’s tab in front', () => {
	/** The person's tab stays in front; taking it up fails, so a call that means it is told apart. */
	function besidePerson() {
		const pane = overPane([
			{ tabId: 'theirs', owner: 'person', origin: 'file://', front: true, loaded: true },
		])
		const inner = pane.host as unknown as {
			read(tab: { page: { url(): string } }): Promise<unknown>
		}
		vi.spyOn(inner, 'read').mockImplementation(async (tab) => ({ message: tab.page.url() }))
		const snapshot = async (turnId: string) =>
			(await pane.host.observe({ action: 'snapshot' }, turn(turnId))).message
		return { ...pane, snapshot }
	}
	const keptFor = (turnId: string) => ({ turnId, keep: true })

	it('stays, in a tab the same turn had opened before it', async () => {
		const pane = overPane()
		await pane.host.observe({ action: 'navigate', url: 'https://look.test/' }, turn('a'))
		await pane.host.observe({ action: 'navigate', url: 'https://told.test/' }, keptFor('a'))

		await pane.host.endTurn('a')

		expect(pane.pages.map((page) => page.url())).toEqual(['https://told.test/'])
	})

	it('stays where it got a new tab, and where its tab was only selected', async () => {
		const pane = overPane()
		await openTab(pane.host, 'a')
		await pane.host.observe({ action: 'tabs', op: 'select', tab: 't1' }, keptFor('a'))
		await pane.host.observe({ action: 'tabs', op: 'new', url: 'https://told.test/' }, keptFor('a'))

		await pane.host.endTurn('a')

		expect(pane.pages).toHaveLength(2)
	})

	it('is still the reply’s own after a call that names no turn', async () => {
		const pane = besidePerson()
		await pane.host.observe({ action: 'navigate', url: 'https://mine.test/' }, turn('a'))

		await pane.host.observe({ action: 'navigate', url: 'https://next.test/' })

		expect(await pane.snapshot('a')).toBe('https://next.test/')
	})

	it('takes no lead from the reply at work when it is opened for one that is over', async () => {
		const pane = besidePerson()
		await openTab(pane.host, 'a')
		await pane.host.endTurn('a')
		await pane.host.observe({ action: 'navigate', url: 'https://mine.test/' }, turn('b'))

		await pane.host.observe({ action: 'tabs', op: 'new', url: 'https://told.test/' }, keptFor('a'))

		expect(await pane.snapshot('b')).toBe('https://told.test/')
	})
})

describe('the pages a turn only read, in a browser of the host’s own', () => {
	const read = (host: PlaywrightBrowserHost, turnId: string, url: string) =>
		host.observe({ action: 'navigate', url }, turn(turnId))

	it('are closed down to the last one, and the next call opens a page again', async () => {
		const own = ownWindow()
		// The blank page the browser started with is the one the first address loads in.
		await read(own.host, 'a', 'https://one.test/')
		await openTab(own.host, 'a')
		expect(own.pages).toHaveLength(2)

		await own.host.endTurn('a')

		expect(own.pages).toHaveLength(0)
		await read(own.host, 'b', 'https://two.test/')
		expect(own.pages.map((page) => page.url())).toEqual(['https://two.test/'])
		expect(own.launched).toHaveBeenCalledOnce()
	})

	it('stay where the person used the page, or took it to another document', async () => {
		const own = ownWindow()
		await read(own.host, 'a', 'https://used.test/')
		await openTab(own.host, 'a')
		await read(own.host, 'a', 'https://moved.test/')
		await openTab(own.host, 'a')
		await read(own.host, 'a', 'https://read.test/')
		const [used, moved] = own.pages
		if (!used || !moved) throw new Error('no pages')
		used.used = true
		moved.document = 'another'

		await own.host.endTurn('a')

		expect(own.pages.map((page) => page.url())).toEqual([
			'https://used.test/',
			'https://moved.test/',
		])
	})

	it('all stay where the person keeps the browser open', async () => {
		const own = ownWindow(headed, true)
		await read(own.host, 'a', 'https://one.test/')
		await openTab(own.host, 'a')

		await own.host.endTurn('a')

		expect(own.pages).toHaveLength(2)
	})

	const addresses = (own: ReturnType<typeof ownWindow>) => own.pages.map((page) => page.url())

	/** A form filled in on one tab, something looked up on another, and the reply over. */
	async function filledThenLookedUp() {
		const own = ownWindow()
		await read(own.host, 'a', 'https://form.test/')
		// The stand-in page has no keyboard: the act is let through and fails at the press.
		await own.host
			.act({ action: 'press', key: 'Enter', origin: 'https://form.test' }, turn('a'))
			.catch(() => undefined)
		await openTab(own.host, 'a')
		await read(own.host, 'a', 'https://look.test/')
		await own.host.endTurn('a')
		expect(addresses(own)).toEqual(['https://form.test/'])
		return own
	}

	it('do not leave the next address to load over the page the close fell back to', async () => {
		const own = await filledThenLookedUp()

		await read(own.host, 'b', 'https://next.test/')
		expect(addresses(own)).toEqual(['https://form.test/', 'https://next.test/'])

		// The tab opened for it closes like any other, so none pile up.
		await own.host.endTurn('b')
		await read(own.host, 'c', 'https://again.test/')
		expect(addresses(own)).toEqual(['https://form.test/', 'https://again.test/'])
	})

	it('let an address load in that page once a call goes to it', async () => {
		const own = await filledThenLookedUp()
		await own.host.observe({ action: 'tabs', op: 'select', tab: 't1' }, turn('b'))
		await read(own.host, 'b', 'https://next.test/')
		expect(addresses(own)).toEqual(['https://next.test/'])
	})

	it('stay where the person used a page the next address replaced', async () => {
		const own = ownWindow()
		await read(own.host, 'a', 'https://signin.test/')
		const [page] = own.pages
		if (!page) throw new Error('no page')
		page.used = true
		await read(own.host, 'a', 'https://next.test/')

		await own.host.endTurn('a')

		expect(addresses(own)).toEqual(['https://next.test/'])
	})

	it('stay where the person had taken the tab elsewhere before the next address', async () => {
		const own = ownWindow()
		await read(own.host, 'a', 'https://one.test/')
		const [page] = own.pages
		if (!page) throw new Error('no page')
		page.document = 'another'
		await read(own.host, 'a', 'https://next.test/')

		await own.host.endTurn('a')

		expect(addresses(own)).toEqual(['https://next.test/'])
	})

	it('are closed where the only page replaced was one of a load that failed', async () => {
		const own = ownWindow()
		await read(own.host, 'a', 'https://one.test/')
		const [page] = own.pages
		if (!page) throw new Error('no page')
		const load = page.goto
		page.goto = async () => {
			page.goto = load
			page.document = 'an error page'
			throw new Error('page.goto: net::ERR_CONNECTION_REFUSED')
		}
		await expect(read(own.host, 'a', 'https://gone.test/')).rejects.toThrow('Could not open')
		await read(own.host, 'a', 'https://next.test/')

		await own.host.endTurn('a')

		expect(own.pages).toHaveLength(0)
	})

	it('are said to be gone to a call that names one, and no blank page is opened for it', async () => {
		const own = ownWindow()
		await read(own.host, 'a', 'https://one.test/')
		await own.host.endTurn('a')

		for (const action of ['snapshot', 'reload'] as const) {
			await expect(own.host.observe({ action, tab: 't1' }, turn('b'))).rejects.toThrow(
				'There is no tab t1; it may have been closed',
			)
		}
		await expect(
			own.host.act({ action: 'press', key: 'Enter', tab: 't1', origin: 'x' }, turn('b')),
		).rejects.toThrow('There is no tab t1; it may have been closed')
		expect(own.pages).toHaveLength(0)
	})

	it('are said to be closed to a call that names none', async () => {
		const own = ownWindow()
		const closed = 'The pages your last reply only read were closed'
		await read(own.host, 'a', 'https://one.test/')
		await own.host.endTurn('a')

		await expect(
			own.host.act({ action: 'press', key: 'Enter', origin: 'https://one.test' }, turn('b')),
		).rejects.toThrow(closed)
		expect(own.pages).toHaveLength(0)

		const listed = await own.host.observe({ action: 'tabs', op: 'list' }, turn('b'))
		expect(listed.message).toContain(closed)
		// Said once, where a page had to be opened in place of them.
		const again = await own.host.observe({ action: 'tabs', op: 'list' }, turn('b'))
		expect(again.message ?? '').not.toContain(closed)
	})

	it('say nothing of it to a call that loads an address', async () => {
		const own = ownWindow()
		await read(own.host, 'a', 'https://one.test/')
		await own.host.endTurn('a')

		const next = await read(own.host, 'b', 'https://two.test/')

		expect(next.message ?? '').not.toContain('were closed')
	})

	it('are not closed by an answer that comes after the wait on them was given up', async () => {
		const own = ownWindow()
		await read(own.host, 'a', 'https://busy.test/')
		const [page] = own.pages
		if (!page) throw new Error('no page')
		const answered = gate()
		page.evaluate = async (script) => {
			if (script !== personUsedPage) return undefined
			await answered.promise
			return false
		}
		vi.useFakeTimers()
		const ended = own.host.endTurn('a')
		await vi.advanceTimersByTimeAsync(5_000)
		await ended

		answered.resolve()
		await vi.advanceTimersByTimeAsync(0)

		expect(page.close).not.toHaveBeenCalled()
	})

	it.each(['new', 'list'] as const)(
		'leave no blank window behind where the first call is tabs %s',
		async (op) => {
			const own = ownWindow()
			await own.host.observe({ action: 'tabs', op }, turn('a'))

			await own.host.endTurn('a')

			expect(own.pages).toHaveLength(0)
		},
	)

	it('stay where the page waits for the person, whether it stops the call or only says so', async () => {
		const own = ownWindow()
		type Judge = (tab: unknown) => Promise<void>
		const inner = own.host as unknown as {
			checkHuman: Judge
			pageSignals(tab: { page: { url(): string } }): Promise<BrowserPageSignals>
		}
		// The real judgement of a page, with what the page shows given here.
		const judge = (PlaywrightBrowserHost.prototype as unknown as { checkHuman: Judge }).checkHuman
		vi.spyOn(inner, 'checkHuman').mockImplementation((tab) => judge.call(own.host, tab))
		vi.spyOn(inner, 'pageSignals').mockImplementation(async (tab) => ({
			url: tab.page.url(),
			title: '',
			passwordFields: /accounts/.test(tab.page.url()) ? 1 : 0,
			oneTimeCodeFields: 0,
			frameUrls: [],
		}))
		await expect(read(own.host, 'a', 'https://accounts.google.com/')).rejects.toMatchObject({
			code: 'browser_human_required',
		})
		await openTab(own.host, 'a')
		await read(own.host, 'a', 'https://two.test/accounts')
		await openTab(own.host, 'a')
		await read(own.host, 'a', 'https://read.test/')

		await own.host.endTurn('a')

		expect(addresses(own)).toEqual(['https://accounts.google.com/', 'https://two.test/accounts'])
	})

	it('are closed without asking where nobody can reach the window', async () => {
		const own = ownWindow({ ...headed, headless: true, display: false })
		await read(own.host, 'a', 'https://one.test/')
		const [page] = own.pages
		if (!page) throw new Error('no page')
		page.used = true

		await own.host.endTurn('a')

		expect(own.pages).toHaveLength(0)
	})
})
