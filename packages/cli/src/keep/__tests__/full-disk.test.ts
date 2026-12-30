/** A record that cannot be written again does not take the list, or stop, down with it. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { listKept } from '../list.js'
import { type KeptRecord, keptRecordPath } from '../records.js'

vi.mock('../../schedule/store/atomic.js', () => ({
	writeJsonAtomic: () => {
		throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
	},
}))

const homes: string[] = []
afterEach(() => {
	for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

describe('the list on a full disk', () => {
	it('is read all the same when a gone holder’s record cannot be rewritten', async () => {
		const home = mkdtempSync(join(tmpdir(), 'nd-'))
		homes.push(home)
		mkdirSync(join(home, 'running'), { mode: 0o700 })
		const record: KeptRecord = {
			v: 1,
			kind: 'kept',
			id: 'aaaa0001',
			cliVersion: '1.0.0',
			conversationId: 'c1',
			folder: home,
			address: join(home, 'run', 'keep-aaaa0001.sock'),
			token: 't',
			holderPid: 1,
			startedAt: new Date(0).toISOString(),
			state: 'working',
		}
		writeFileSync(keptRecordPath(home, record.id), JSON.stringify(record))

		const listed = await listKept(home)

		expect(listed.map((kept) => [kept.record.id, kept.live, kept.record.state])).toEqual([
			['aaaa0001', false, 'done'],
		])
	})
})
