import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PullRequestAnswer, PullRequestMarks } from '../shared/pull-request-marks.js'
import {
	ConversationPullRequests,
	PULL_REQUEST_OPEN_MS,
	PULL_REQUEST_UNAVAILABLE_MS,
} from './conversation-pull-requests.js'

const url = (number: number) => `https://github.com/acme/app/pull/${number}`
const directories: string[] = []
afterEach(() => {
	for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true })
})

function store(options: { file?: string; ask?: (urls: string[]) => PullRequestAnswer } = {}) {
	let file = options.file
	if (!file) {
		const directory = mkdtempSync(join(tmpdir(), 'namzu-desktop-pr-'))
		directories.push(directory)
		file = join(directory, 'conversation-pull-requests.json')
	}
	let time = 1_000_000
	const told: PullRequestMarks[] = []
	const asked: string[][] = []
	let answer =
		options.ask ??
		((urls: string[]): PullRequestAnswer => ({
			results: urls.map((item) => ({ url: item, state: 'open' as const })),
		}))
	/** Set while a case holds an answer back; released by the case itself. */
	let hold: Promise<void> | undefined
	const requests = new ConversationPullRequests(file, {
		ask: async (urls) => {
			asked.push(urls)
			const said = answer(urls)
			await hold
			return said
		},
		changed: (marks) => told.push(marks),
		watched: () => true,
		now: () => time,
	})
	/** Lets every pass asked for so far finish. */
	const settled = async () => {
		for (let turn = 0; turn < 3; turn += 1) await requests.refresh()
	}
	return {
		file,
		requests,
		told,
		asked,
		settled,
		answers: (next: (urls: string[]) => PullRequestAnswer) => {
			answer = next
		},
		holdAnswers: () => {
			let release!: () => void
			hold = new Promise<void>((resolve) => {
				release = resolve
			})
			return () => {
				hold = undefined
				release()
			}
		},
		later: (ms: number) => {
			time += ms
		},
	}
}

describe('whose pull request a row shows', () => {
	it('follows a conversation to its new id and leaves the others where they were', async () => {
		const h = store()
		h.requests.link('one', url(1))
		h.requests.link('two', url(2))
		await h.settled()
		h.requests.move('one', 'moved')
		h.requests.move('unlinked', 'two')
		expect(h.requests.marks()).toEqual({
			moved: { number: 1, state: 'open' },
			two: { number: 2, state: 'open' },
		})
		expect(h.told.at(-1)).toEqual(h.requests.marks())
		// Kept across a restart, under the new id.
		expect(store({ file: h.file }).requests.marks()).toEqual(h.requests.marks())
	})

	it('drops only the conversations that are gone, and asks no more about theirs', async () => {
		const h = store()
		h.requests.link('one', url(1))
		h.requests.link('two', url(2))
		await h.settled()
		h.requests.forget(['one', 'never-linked'])
		expect(Object.keys(h.requests.marks())).toEqual(['two'])
		h.asked.length = 0
		h.later(PULL_REQUEST_OPEN_MS)
		await h.settled()
		expect(h.asked).toEqual([[url(2)]])
		expect(Object.keys(store({ file: h.file }).requests.marks())).toEqual(['two'])
	})

	it('keeps a request made in the app over the older one the list still names', async () => {
		const h = store()
		h.requests.listed([{ id: 'one', url: url(1) }])
		h.requests.link('one', url(2))
		h.requests.listed([{ id: 'one', url: url(1) }])
		await h.settled()
		expect(h.requests.marks()).toEqual({ one: { number: 2, state: 'open' } })
		// A newer address in the list is news.
		h.requests.listed([{ id: 'one', url: url(3) }])
		await h.settled()
		expect(h.requests.marks()).toEqual({ one: { number: 3, state: 'open' } })
	})

	it('lets the oldest go first when there are too many, the newest of a list staying', async () => {
		const h = store()
		// As the engine lists them: newest first.
		h.requests.listed(Array.from({ length: 501 }, (_, at) => ({ id: `c${at}`, url: url(at + 1) })))
		await h.settled()
		const marks = h.requests.marks()
		expect(Object.keys(marks)).toHaveLength(500)
		expect(marks.c0).toEqual({ number: 1, state: 'open' })
		expect(marks.c500).toBeUndefined()
	})

	it('asks again after a change the conversation made while an answer was on its way', async () => {
		const h = store()
		h.requests.link('one', url(1))
		await h.settled()
		h.later(PULL_REQUEST_OPEN_MS)
		const release = h.holdAnswers()
		const pass = h.requests.refresh()
		// The reply merges the request after the question left.
		h.answers((urls) => ({
			results: urls.map((item) => ({ url: item, state: 'merged' as const })),
		}))
		h.requests.link('one', url(1))
		release()
		await pass
		await h.settled()
		expect(h.requests.marks().one).toEqual({ number: 1, state: 'merged' })
	})
})

describe('what is claimed when the answer is not there', () => {
	it('removes every mark without gh, waits, then looks again', async () => {
		const h = store()
		h.requests.link('one', url(1))
		await h.settled()
		h.answers(() => ({ results: [], unavailable: true }))
		h.later(PULL_REQUEST_OPEN_MS)
		await h.settled()
		expect(h.requests.marks()).toEqual({})
		expect(h.told.at(-1)).toEqual({})
		h.asked.length = 0
		h.answers((urls) => ({
			results: urls.map((item) => ({ url: item, state: 'draft' as const })),
		}))
		h.later(PULL_REQUEST_UNAVAILABLE_MS - 1)
		await h.settled()
		expect(h.asked).toEqual([])
		h.later(1)
		await h.settled()
		expect(h.requests.marks().one).toEqual({ number: 1, state: 'draft' })
	})

	it('removes the mark of a signed-out host only, and keeps what one unread said', async () => {
		const h = store()
		const elsewhere = 'https://git.example.com/team/app/pull/7'
		h.requests.link('one', url(1))
		h.requests.link('two', elsewhere)
		h.requests.link('three', url(3))
		await h.settled()
		expect(Object.keys(h.requests.marks())).toHaveLength(3)
		h.answers(() => ({ results: [], signedOut: [elsewhere] }))
		h.later(PULL_REQUEST_OPEN_MS)
		await h.settled()
		expect(h.requests.marks()).toEqual({
			one: { number: 1, state: 'open' },
			three: { number: 3, state: 'open' },
		})
	})

	it('takes an address that is no pull request for nothing', () => {
		const h = store()
		h.requests.link('one', 'https://github.com/acme/app/issues/1')
		h.requests.listed([{ id: 'two', url: 'file:///etc/pull/1' }])
		expect(h.requests.marks()).toEqual({})
		expect(h.asked).toEqual([])
	})
})
