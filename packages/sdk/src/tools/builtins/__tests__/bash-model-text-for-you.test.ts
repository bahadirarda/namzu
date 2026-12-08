import { describe, expect, it } from 'vitest'

import { cwdMovedNotice, cwdResetNotice } from '../bash-cwd.js'
import {
	backgroundStartedMessage,
	handedOffMessage,
	movedToBackgroundMessage,
	spillNotice,
} from '../bash.js'
import { unreadEditTooLargeError } from '../content-fingerprint.js'

/**
 * Result texts the model reads are for it alone: each keeps its facts (the job
 * id, the file, the folder) and says they are not for the person's message.
 */
describe('tool results that stay out of the reply', () => {
	it('says a background start, a move to the background and a hand-over are for the model', () => {
		for (const text of [
			backgroundStartedMessage('job1', '/tmp/out.log'),
			backgroundStartedMessage('job1', undefined),
			movedToBackgroundMessage('job1', 30_000),
			handedOffMessage('job1', 'user'),
		]) {
			expect(text).toContain('job1')
			expect(text).toContain('This note is for you: do not repeat its ids, paths or folder names')
		}
		expect(backgroundStartedMessage('job1', '/tmp/out.log')).toContain('/tmp/out.log')
	})

	it('says the shell folder notices are for the model', () => {
		expect(cwdResetNotice('/work', '/etc')).toContain('This note is for you')
		expect(cwdMovedNotice('/work', '/work/src')).toContain('This note is for you')
		expect(cwdResetNotice('/work', '/etc')).toContain('/etc')
	})

	it('names no tool when an unread file must be read first', () => {
		const text = unreadEditTooLargeError('/work/a.txt')
		expect(text).toContain('Read the whole file first')
		expect(text).not.toContain('read tool')
	})

	it('keeps the saved-output path in the notice but marks it for the model', () => {
		const text = spillNotice({ stream: 'stdout', bytes: 200000, path: '/tmp/x/out.txt' } as never)
		expect(text).toContain('/tmp/x/out.txt]')
		expect(text).toContain('This note is for you')
	})
})
