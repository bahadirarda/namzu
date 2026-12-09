import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { memorySession } from '../../../runtime/query/__tests__/support/session.js'
import { drainQuery } from '../../../runtime/query/index.js'
import {
	DiskSessionLog,
	type SessionLog,
	resolveTurnSystemPrompt,
} from '../../../store/session-log/index.js'
import { type Message, createUserMessage } from '../../../types/message/index.js'
import type { SessionRecord } from '../../../types/session/records.js'

/**
 * A prompt whose first segment is followed by a rule (the hand-back guidance
 * comes first) used to defeat the pointer, because only the first rule was
 * compared, so every envelope stored the whole prompt. The envelope now points
 * at the turn, through prompts that change and come back, and after a restart.
 */

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

const A = `Hand the task back when you cannot go on.\n\n---\n\nYou are assistant A.\n${'Rule A.\n'.repeat(100)}`
const B = `${A}\nOne more rule.`

async function runTurns(
	sessionLog: SessionLog,
	base: ReturnType<typeof memorySession>,
	cwd: string,
	prompts: readonly string[],
): Promise<void> {
	let history: readonly Message[] = []
	for (const [index, systemPrompt] of prompts.entries()) {
		const run = await drainQuery({
			provider: new MockLLMProvider({ responseText: `reply ${index + 1}` }),
			toolsets: [],
			systemPrompt,
			runtimeContext: { label: 'test' },
			messages: [...history, createUserMessage(`message ${index + 1}`)],
			workingDirectory: cwd,
			turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 100_000, maxIterations: 4 },
			agentId: 'a',
			agentName: 'A',
			...base,
			sessionLog,
		})
		history = run.messages
	}
}

function envelopes(all: readonly SessionRecord[]) {
	return all.filter((r) => r.type === 'request_envelope') as unknown as Array<
		Record<string, unknown> & { turnId: string }
	>
}

describe('an envelope points at the turn prompt', () => {
	it('stores no text for prompts that change and come back, and reads the same after a restart', async () => {
		const cwd = await mkdtemp(join(tmpdir(), 'namzu-envelope-ptr-'))
		dirs.push(cwd)
		const base = memorySession()
		const open = () =>
			new DiskSessionLog({
				sessionId: base.sessionId,
				file: join(cwd, 'session.jsonl'),
				sessionDir: join(cwd, 'session'),
			})
		await runTurns(open(), base, cwd, [A, B])
		// A new process: nothing is remembered but the file.
		await runTurns(open(), base, cwd, [A])

		const read = await open().readAll({ mode: 'strict' })
		const all = read.entries.map((e) => e.record)
		const found = envelopes(all)
		expect(found.length).toBeGreaterThanOrEqual(3)
		for (const envelope of found) {
			expect(envelope.systemPrompt).toBeUndefined()
			expect(envelope.systemPromptFrom).toBe('turn_started')
		}
		const turns = all.filter((r) => r.type === 'turn_started')
		// Each turn's prompt is its own text and the runtime context after a rule, and A comes back.
		const [first, second, third] = turns.map((t) => resolveTurnSystemPrompt(all, t.turnId))
		expect(first?.startsWith(`${A}\n\n---\n\n<env>`)).toBe(true)
		expect(second?.startsWith(`${B}\n\n---\n\n<env>`)).toBe(true)
		expect(third).toBe(first)
	})
})
