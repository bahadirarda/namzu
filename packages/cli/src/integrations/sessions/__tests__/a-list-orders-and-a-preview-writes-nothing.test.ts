import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createUserMessage } from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { recordTurn } from '../../../__fixtures__/session-log.js'
import {
	listRecent,
	openSessions,
	orderedAt,
	readConversationForPreview,
	startConversation,
} from '../store.js'

/** `/resume`: ordered by last use or by start, and a look at a conversation that changes nothing. */

afterEach(() => {
	vi.useRealTimers()
})

async function project() {
	return openSessions(mkdtempSync(join(tmpdir(), 'namzu-list-')), {
		stateRoot: mkdtempSync(join(tmpdir(), 'namzu-list-home-')),
	})
}

/** Every file under `root` with its contents. */
function files(root: string): Record<string, string> {
	const found: Record<string, string> = {}
	for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
		const path = join(root, name)
		// The list's own cache may be written by a reader; what is kept of a conversation may not.
		if (name.endsWith('.jsonl') && statSync(path).isFile()) found[name] = readFileSync(path, 'utf8')
	}
	return found
}

describe('the list of conversations', () => {
	it('orders by last use, or by start', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		const s = await project()
		const at = async (time: string, id: Awaited<ReturnType<typeof startConversation>>) => {
			vi.setSystemTime(new Date(time))
			await recordTurn(s, id, [createUserMessage('hello')])
		}
		vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
		const older = await startConversation(s)
		vi.setSystemTime(new Date('2026-01-02T00:00:00Z'))
		const newer = await startConversation(s)
		await at('2026-01-03T00:00:00Z', newer)
		await at('2026-01-04T00:00:00Z', older)

		const byUse = await listRecent(s, 20, 'updated')
		const byStart = await listRecent(s, 20, 'created')

		expect(byUse.map((row) => row.id)).toEqual([older, newer])
		expect(byStart.map((row) => row.id)).toEqual([newer, older])
		expect(byStart.map((row) => orderedAt(row, 'created').slice(0, 10))).toEqual([
			'2026-01-02',
			'2026-01-01',
		])
	})
})

describe('a look before resuming', () => {
	it('reads what was said and writes nothing into any conversation', async () => {
		const s = await project()
		const id = await startConversation(s)
		await recordTurn(s, id, [createUserMessage('the billing bug')])
		const before = files(s.root)
		expect(Object.keys(before).length).toBeGreaterThan(0)

		const messages = await readConversationForPreview(s, id)

		expect(JSON.stringify(messages)).toContain('the billing bug')
		expect(files(s.root)).toEqual(before)
	})

	it('says a conversation that is not there was not found', async () => {
		const s = await project()

		await expect(
			readConversationForPreview(s, '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as never),
		).rejects.toThrow()
	})
})
