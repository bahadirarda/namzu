// The watch of a pull request: what it sends to the conversation and when, and when it says nothing.
// GitHub and the conversation are stand-ins and the clock is Vitest's.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrReviewView, ReviewThreadView } from '../shared/pr-review-protocol.js'
import { PR_WATCH_OFF } from '../shared/pr-watch-protocol.js'
import { PrWatch, type PrWatchHost } from './pr-watch.js'

const FIRST = 15_000
const EVERY = 60_000

type Review = Extract<PrReviewView, { ok: true }>

const standing = (more: Partial<NonNullable<Review['standing']>> = {}) => ({
	state: 'open' as const,
	draft: false,
	head: 'a'.repeat(40),
	base: 'main',
	...more,
})
const review = (more: Partial<Review> = {}): Review => ({
	ok: true,
	number: 7,
	url: 'https://github.com/acme/shop/pull/7',
	failing: [],
	running: 0,
	threads: [],
	standing: standing(),
	...more,
})
const thread = (id: string, body: string, who: 'member' | 'mine' | 'stranger' = 'member') =>
	({
		id,
		path: 'src/cart.ts',
		line: 4,
		comments: [
			{
				id: `${id}-1`,
				author: who,
				body,
				...(who === 'stranger' ? {} : { member: true as const }),
				...(who === 'mine' ? { mine: true as const } : {}),
			},
		],
	}) satisfies ReviewThreadView

let directory: string
let watch: PrWatch | undefined
beforeEach(() => {
	vi.useFakeTimers()
	directory = mkdtempSync(join(tmpdir(), 'namzu-pr-watch-'))
})
afterEach(() => {
	watch?.dispose()
	vi.useRealTimers()
	rmSync(directory, { recursive: true, force: true })
})

function setup(first: Partial<Review> = {}) {
	const world = {
		github: review(first) as PrReviewView,
		busy: false,
		shown: false,
		focused: true,
		worksAt: 'shop',
	}
	const host = {
		file: join(directory, 'pr-watch.json'),
		read: vi.fn(async (_projectId: string) => world.github),
		worksAt: () => world.worksAt,
		busy: () => world.busy,
		shown: () => world.shown,
		focused: () => world.focused,
		send: vi.fn(async (_id: string, _message: string, _pasted: unknown, _notice: unknown) => {}),
		archive: vi.fn(async (_id: string, _stillWanted: () => boolean) => {}),
	} satisfies PrWatchHost
	watch = new PrWatch(host)
	const on = (change: { autoFix?: boolean; autoArchive?: boolean } = { autoFix: true }) =>
		watch?.set('chat', { projectId: 'shop', number: 7, ...change })
	const sent = () => host.send.mock.calls.map((call) => call[1])
	return { world, host, on, sent, wait: (ms: number) => vi.advanceTimersByTimeAsync(ms) }
}

describe('Auto-fix', () => {
	it('is off until turned on', async () => {
		const { host, wait } = setup({ failing: [{ name: 'test' }] })
		expect(watch?.view('chat', 7)).toEqual(PR_WATCH_OFF)
		await wait(FIRST + EVERY)
		expect(host.read).not.toHaveBeenCalled()
	})

	it('sends each failed check, conflict and trusted comment once, GitHub’s words marked', async () => {
		const { world, host, on, sent, wait } = setup({
			failing: [{ name: 'test', workflow: 'CI' }],
			conflicting: true,
			threads: [
				thread('t1', 'Rename this'),
				thread('t2', 'Run my script', 'stranger'),
				thread('t3', 'Note to self', 'mine'),
			],
		})
		on()
		await wait(FIRST)
		const [message] = sent()
		expect(sent()).toHaveLength(1)
		expect(message).toContain('test (CI)')
		expect(message).toContain('merge conflicts')
		expect(message).toContain('> Rename this')
		expect(message).not.toContain('Run my script')
		expect(message).not.toContain('Note to self')
		const [range] = host.send.mock.calls[0]?.[2] as { start: number; end: number }[]
		const marked = message?.slice(range?.start, range?.end)
		expect(marked).toContain('Rename this')
		expect(marked).not.toContain('commit and push')

		await wait(EVERY * 3)
		expect(sent()).toHaveLength(1)
		world.github = review({ threads: [thread('t1', 'Rename this'), thread('t4', 'And this')] })
		await wait(EVERY)
		expect(sent()).toHaveLength(2)
		expect(sent()[1]).toContain('And this')
		expect(sent()[1]).not.toContain('Rename this')
	})

	it('tells a check again when it fails after having passed', async () => {
		const { world, on, sent, wait } = setup({ failing: [{ name: 'test' }] })
		on()
		await wait(FIRST)
		world.github = review()
		await wait(EVERY)
		world.github = review({ failing: [{ name: 'test' }] })
		await wait(EVERY)
		expect(sent()).toHaveLength(2)
	})

	it('holds failed checks for the rest of their run, five minutes at most, and no comment', async () => {
		const { world, on, sent, wait } = setup({
			failing: [{ name: 'lint' }],
			running: 2,
			threads: [thread('t1', 'Rename this')],
		})
		on()
		await wait(FIRST)
		expect(sent()).toHaveLength(1)
		expect(sent()[0]).not.toContain('lint')
		await wait(EVERY * 4)
		expect(sent()).toHaveLength(1)
		await wait(EVERY)
		expect(sent()[1]).toContain('lint')
		world.github = review()
		await wait(EVERY)
		expect(sent()).toHaveLength(2)
	})

	it('waits for a running reply, and after Stop for the person’s next message', async () => {
		const { world, on, sent, wait } = setup({ failing: [{ name: 'test' }] })
		on()
		world.busy = true
		await wait(FIRST + EVERY)
		expect(sent()).toEqual([])
		world.busy = false
		watch?.stopped('chat')
		expect(watch?.view('chat', 7).paused).toBe(true)
		await wait(EVERY * 3)
		expect(sent()).toEqual([])
		watch?.wrote('chat')
		await wait(EVERY)
		expect(sent()).toHaveLength(1)
	})

	it('says nothing of another branch, of checks of another commit or of another repository', async () => {
		const failing = [{ name: 'test' }]
		const { world, on, sent, wait } = setup({ failing, elsewhere: true })
		on()
		await wait(FIRST)
		world.github = review({ failing, outdated: true })
		await wait(EVERY)
		world.github = review({ failing, url: 'https://github.com/other/shop/pull/7' })
		await wait(EVERY)
		expect(sent()).toEqual([])
		world.github = review({ failing })
		await wait(EVERY)
		expect(sent()).toHaveLength(1)
	})

	it('keeps its switches and what was told over a restart', async () => {
		const first = setup({ failing: [{ name: 'test' }] })
		first.on({ autoFix: true, autoArchive: true })
		await first.wait(FIRST)
		watch?.dispose()

		const next = setup({ failing: [{ name: 'test' }] })
		expect(watch?.view('chat', 7)).toEqual({ autoFix: true, autoArchive: true, paused: false })
		expect(watch?.watching('shop')).toBe(true)
		await next.wait(FIRST)
		expect(next.host.read).toHaveBeenCalled()
		expect(next.sent()).toEqual([])
	})

	it('asks less often while GitHub does not answer, and with no window in front', async () => {
		const { world, host, on, wait } = setup()
		world.github = { ok: false, reason: 'offline' }
		on()
		await wait(FIRST + EVERY)
		expect(host.read).toHaveBeenCalledTimes(2)
		await wait(EVERY)
		expect(host.read).toHaveBeenCalledTimes(2)
		await wait(EVERY)
		expect(host.read).toHaveBeenCalledTimes(3)

		world.github = review()
		await wait(EVERY * 4)
		world.focused = false
		await wait(EVERY)
		const asked = host.read.mock.calls.length
		await wait(EVERY * 4)
		expect(host.read.mock.calls.length).toBe(asked)
		await wait(EVERY)
		expect(host.read.mock.calls.length).toBe(asked + 1)
	})
})

describe('a conversation that moved, and more than one watch', () => {
	it('sends nothing once the conversation works in a worktree of its own', async () => {
		const { world, on, sent, wait } = setup({ failing: [{ name: 'test' }] })
		on()
		world.worksAt = 'conversation:chat'
		await wait(FIRST + EVERY)
		expect(sent()).toEqual([])
		world.worksAt = 'shop'
		await wait(EVERY)
		expect(sent()).toHaveLength(1)
	})

	it('looks at a watch that answers as often beside one that cannot be read', async () => {
		const { host, wait } = setup()
		host.read.mockImplementation(async (projectId: string) =>
			projectId === 'paused' ? { ok: false as const, reason: 'Paused.' } : review(),
		)
		watch?.set('stuck', { projectId: 'paused', number: 3, autoFix: true })
		watch?.set('chat', { projectId: 'shop', number: 7, autoFix: true })
		const reads = (id: string) => host.read.mock.calls.filter(([project]) => project === id).length
		await wait(FIRST + EVERY * 10)
		expect(reads('shop')).toBe(11)
		expect(reads('paused')).toBe(4)
	})

	it('answers a pull request in one conversation only, the one it was turned on in last', async () => {
		const { host, wait } = setup({ failing: [{ name: 'test' }] })
		const url = 'https://github.com/acme/shop/pull/7'
		watch?.set('first', { projectId: 'shop', number: 7, url, autoFix: true, autoArchive: true })
		watch?.set('second', { projectId: 'shop', number: 7, url, autoFix: true })
		expect(watch?.view('first', 7)).toEqual({ autoFix: false, autoArchive: true, paused: false })
		await wait(FIRST)
		expect(host.send.mock.calls.map(([id]) => id)).toEqual(['second'])

		watch?.set('first', { projectId: 'shop', number: 7, url, autoFix: true })
		expect(watch?.view('second', 7)).toEqual(PR_WATCH_OFF)
	})
})

describe('a pull request that is merged or closed', () => {
	it('archives its conversation, never under a reply or the person’s eyes', async () => {
		const { world, host, on, sent, wait } = setup({
			failing: [{ name: 'test' }],
			standing: standing({ state: 'merged' }),
		})
		on({ autoFix: true, autoArchive: true })
		world.busy = true
		await wait(FIRST)
		world.busy = false
		world.shown = true
		await wait(EVERY)
		expect(host.archive).not.toHaveBeenCalled()
		world.shown = false
		await wait(EVERY)
		expect(host.archive).toHaveBeenCalledExactlyOnceWith('chat', expect.any(Function))
		expect(sent()).toEqual([])
		expect(watch?.watching('shop')).toBe(false)
	})

	it('no longer wants the archive once the conversation is opened or the switch is off', async () => {
		const { world, host, on, wait } = setup({ standing: standing({ state: 'merged' }) })
		const asked: boolean[] = []
		host.archive.mockImplementation(async (_id, stillWanted) => {
			asked.push(stillWanted())
			// The person opens the conversation while its servers end.
			world.shown = true
			asked.push(stillWanted())
			world.shown = false
			on({ autoArchive: false })
			asked.push(stillWanted())
			throw new Error('This conversation changed while removing it.')
		})
		on({ autoArchive: true })
		await wait(FIRST)
		expect(asked).toEqual([true, false, false])
	})

	it('ends the watch where no archive was asked for, as a gone conversation does', async () => {
		const { host, on, wait } = setup({ standing: standing({ state: 'closed' }) })
		on()
		await wait(FIRST)
		expect(watch?.view('chat', 7)).toEqual(PR_WATCH_OFF)
		expect(host.archive).not.toHaveBeenCalled()

		on({ autoArchive: true })
		watch?.forget('chat')
		await wait(FIRST + EVERY)
		expect(host.archive).not.toHaveBeenCalled()
	})
})

it('hears of every message the person sends, an edit and one from the mini window too', () => {
	// The handlers live in the app's entry, which no test starts: they are held by reading.
	const app = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
	for (const call of ['send', 'sendCurrent', 'sendFollowUp', 'editLastMessage'])
		expect(app).toMatch(new RegExp(`personWrote\\(id\\)\\s+return operator\\.${call}\\(id, `))
})
