import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'

import { WaitingMessageStore } from './waiting-messages.js'

const folder = mkdtempSync(join(tmpdir(), 'namzu-waiting-'))
afterEach(() => rmSync(folder, { recursive: true, force: true }))

it('keeps the pull request watch’s mark with its waiting message over a restart', async () => {
	const notice = { kind: 'pull-request', news: ['Checks failed', 'Review comments'] }
	const row = { id: 'a', prompt: 'The checks failed.', createdAt: 1, files: [], draftRevision: 0 }
	const store = new WaitingMessageStore(folder, () => {})
	await expect(
		store.keep('c1', [
			{ ...row, watched: true, notice },
			{ ...row, id: 'b' },
		]),
	).resolves.toBe(true)
	const [news, own] = new WaitingMessageStore(folder, () => {}).messages('c1')
	expect(news).toMatchObject({ watched: true, notice })
	expect(own?.notice).toBeUndefined()
	expect(own?.watched).toBeUndefined()
})
