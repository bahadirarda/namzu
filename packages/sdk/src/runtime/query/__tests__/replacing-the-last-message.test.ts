import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { readFoldedHistory } from '../../../manager/session/turn-recorder.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { turnsReplacedByEdits } from '../../../store/session-log/edit.js'
import { InMemorySessionLog } from '../../../store/session-log/index.js'
import { fixtureId } from '../../../test-support/ids.js'
import { createUserMessage } from '../../../types/message/index.js'
import type { SessionRecord } from '../../../types/session/records.js'
import { drainQuery } from '../index.js'

/**
 * A turn can take the place of the last message a person sent: what followed it
 * leaves the conversation and stays in the log. It is refused once newer work
 * follows that message, which would go with it.
 */

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

const scope = {
	projectId: fixtureId.project('replace'),
	sessionId: fixtureId.session('replace'),
	topicId: fixtureId.topic('replace'),
	tenantId: fixtureId.tenant('replace'),
}

async function conversation() {
	const dir = await mkdtemp(join(tmpdir(), 'namzu-replace-'))
	dirs.push(dir)
	const provider = new MockLLMProvider({
		turns: [{ text: 'first answer' }, { text: 'second answer' }, { text: 'third answer' }],
	})
	const sessionLog = new InMemorySessionLog({ sessionId: scope.sessionId })
	const send = (text: string, replaceFrom?: { ordinal: number; content: string }) =>
		drainQuery(
			{
				...scope,
				provider,
				toolsets: [],
				sessionLog,
				agentId: 'replace',
				agentName: 'Replace',
				workingDirectory: dir,
				turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 100_000, maxIterations: 2 },
				messages: [createUserMessage(text)],
				...(replaceFrom ? { replaceFrom } : {}),
			},
			() => {},
		)
	const records = async () => {
		const all: SessionRecord[] = []
		for await (const { record } of sessionLog.read({ mode: 'tolerant' })) all.push(record)
		return all
	}
	const shown = async () =>
		(await readFoldedHistory(sessionLog))
			.map((entry) => entry.message)
			.filter((message) => message.role !== 'system')
			.map((message) => message.content)
	await send('first question')
	await send('second question')
	return { provider, send, records, shown }
}

describe('a turn that replaces the last message', () => {
	it('leaves that exchange out of the conversation and keeps it in the log', async () => {
		const { provider, send, records, shown } = await conversation()
		await send('second, reworded', { ordinal: 1, content: 'second question' })

		const request = JSON.stringify(provider.requests.at(-1)?.messages)
		expect(request).toContain('first answer')
		expect(request).toContain('second, reworded')
		expect(request).not.toContain('second question')
		expect(request).not.toContain('second answer')
		expect(await shown()).toEqual([
			'first question',
			'first answer',
			'second, reworded',
			'third answer',
		])
		const log = await records()
		expect(JSON.stringify(log)).toContain('second answer')
		// A reader that works from records leaves the replaced turn out, and only that one.
		const [first, second] = log.flatMap((r) => (r.type === 'turn_started' ? [r.turnId] : []))
		const replaced = turnsReplacedByEdits(log)
		expect([replaced.has(first as never), replaced.has(second as never)]).toEqual([false, true])
	})

	it.each([
		['a later message follows it', { ordinal: 0, content: 'first question' }, /went on/],
		['it no longer reads as chosen', { ordinal: 1, content: 'other words' }, /no longer/],
	])('is refused when %s, and nothing changes', async (_name, replaceFrom, why) => {
		const { provider, send, shown } = await conversation()
		const before = await shown()
		await expect(send('again', replaceFrom)).rejects.toThrow(why)
		expect(await shown()).toEqual(before)
		expect(provider.requests).toHaveLength(2)
	})
})
