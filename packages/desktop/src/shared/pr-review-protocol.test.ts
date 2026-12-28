// What the window may ask to have done on a pull request, and what the app takes of the engine's
// answer about one: other people wrote the words in it, and a press names what the person was shown.
import { describe, expect, it } from 'vitest'
import { readPrAction, readPrActionResult, readPrReview } from './pr-review-protocol.js'
import { readPrWatchChange } from './pr-watch-protocol.js'

const head = 'a'.repeat(40)
const url = 'https://github.com/acme/shop/pull/7'

describe('a press on a pull request', () => {
	it('keeps the address and the commit and branch shown, and nothing else it was given', () => {
		expect(readPrAction({ number: 7, url, action: 'merge', head, base: 'main', force: 1 })).toEqual(
			{
				number: 7,
				url,
				action: 'merge',
				head,
				base: 'main',
			},
		)
		expect(readPrAction({ number: 7, action: 'ready' })).toEqual({ number: 7, action: 'ready' })
	})

	it('is no press without what it acts on', () => {
		for (const asked of [
			{ number: 7, action: 'merge', head },
			{ number: 7, action: 'enqueue', head: 'main', base: 'main' },
			{ number: 7, action: 'reply', threadId: 't', body: '  ' },
			{ number: 7, action: 'resolve', threadId: 'a b' },
			{ number: 7, action: 'review', head, verdict: 'request_changes', body: '' },
			{ number: 7, action: 'delete' },
			{ action: 'ready' },
		])
			expect(readPrAction(asked), JSON.stringify(asked)).toBeNull()
		expect(
			readPrAction({ number: 7, action: 'review', head, verdict: 'approve', body: '' }),
		).toMatchObject({ verdict: 'approve' })
		expect(
			readPrAction({ number: 7, action: 'review', head, verdict: 'comment', body: '' }),
		).toBeNull()
		expect(readPrAction({ number: '7', action: 'ready' })).toBeNull()
		expect(readPrAction(null)).toBeNull()
	})

	it('answers with done, or with why not', () => {
		expect(readPrActionResult({ ok: true })).toEqual({ ok: true })
		expect(readPrActionResult({ ok: false, reason: 'The branch moved.' })).toEqual({
			ok: false,
			reason: 'The branch moved.',
		})
		expect(readPrActionResult({ ok: false })).toBeNull()
	})
})

describe('what GitHub says of a pull request', () => {
	const answer = {
		ok: true,
		number: 7,
		url,
		prefix: 'web/',
		running: 0,
		failing: [{ name: 'test\nfake line', url: 'javascript:alert(1)' }],
		threads: [
			{
				id: 't1',
				path: 'web/src/cart.ts',
				line: 4,
				side: 'old',
				comments: [{ author: 'kim\nroot', body: 'one\r\ntwo\u0007', member: true }],
			},
			{ id: 't2', comments: [] },
		],
		standing: { state: 'open', head, base: 'main', queue: 'elsewhere' },
	}

	it('keeps names on one line, links that are web addresses and no control characters', () => {
		const review = readPrReview(answer)
		expect(review).toMatchObject({ ok: true, url, prefix: 'web/' })
		if (!review?.ok) return
		expect(review.failing).toEqual([{ name: 'test fake line' }])
		expect(review.threads).toEqual([
			{
				id: 't1',
				path: 'web/src/cart.ts',
				line: 4,
				side: 'old',
				comments: [{ author: 'kim root', body: 'one\ntwo', member: true }],
			},
		])
		expect(review.standing).toEqual({ state: 'open', draft: false, head, base: 'main' })
	})

	it('passes on where it stands, the folder asked about and each link as it was', () => {
		const whole = {
			ok: true,
			number: 7,
			url,
			prefix: 'packages/a/',
			elsewhere: true,
			outdated: true,
			running: 0,
			failing: [],
			threads: [
				{
					id: 'T_1',
					side: 'old',
					path: 'src/a.ts',
					line: 4,
					url: `${url}#r1`,
					comments: [{ id: 'C_1', author: 'ann', body: 'Why?', member: true }],
				},
			],
			standing: { state: 'open', draft: false, head, base: 'main', canMerge: true },
		}
		expect(readPrReview({ ...whole, extra: 'x' })).toEqual(whole)
	})

	it('drops a thread’s id and link that are not what they should be, and a half standing', () => {
		const read = readPrReview({
			...answer,
			threads: [
				{ id: 'not an id', path: 'a\n.ts', url: 'javascript:alert(1)', comments: [{ body: 'x' }] },
			],
			standing: { state: 'open', head: 'main' },
		})
		if (!read?.ok) throw new Error('not read')
		expect(read.threads[0]).not.toHaveProperty('id')
		expect(read.threads[0]).not.toHaveProperty('url')
		expect(read.threads[0]?.path).toBe('a .ts')
		expect(read.standing).toBeUndefined()
	})

	it('is nothing without the address of the pull request it is about', () => {
		expect(readPrReview({ ...answer, url: 'http://example.com' })).toBeNull()
		expect(readPrReview({ ok: false, reason: 'Sign in to GitHub.' })).toEqual({
			ok: false,
			reason: 'Sign in to GitHub.',
		})
	})
})

describe('a watch switch', () => {
	it('names a project and a pull request, and switches only with yes or no', () => {
		expect(readPrWatchChange({ projectId: 'p', number: 7, url, autoFix: true })).toEqual({
			projectId: 'p',
			number: 7,
			url,
			autoFix: true,
		})
		expect(readPrWatchChange({ projectId: 'p', number: 7, autoFix: 'yes' })).toBeNull()
		expect(readPrWatchChange({ projectId: 'p', number: 0 })).toBeNull()
		expect(readPrWatchChange({ number: 7 })).toBeNull()
	})
})
