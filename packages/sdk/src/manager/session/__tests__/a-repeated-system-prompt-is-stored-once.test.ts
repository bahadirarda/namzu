import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { epoch1Reads } from '../../../__fixtures__/epoch-1-session-reader.js'
import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { memorySession, records } from '../../../runtime/query/__tests__/support/session.js'
import { drainQuery } from '../../../runtime/query/index.js'
import {
	DiskSessionLog,
	type SessionLog,
	resolveTurnSystemPrompt,
	systemPromptDigest,
} from '../../../store/session-log/index.js'
import { type Message, createUserMessage } from '../../../types/message/index.js'
import type { SessionRecord } from '../../../types/session/records.js'

/**
 * A session's system prompt used to be written whole in every `turn_started`,
 * a fifth of a long log. The first turn that has a prompt keeps the text; a
 * later turn with the same prompt leaves it out and a `turn_system_prompt_referenced`
 * record names it. The record is `ignorable`, so an older engine skips it and
 * reads a `turn_started` with no prompt, which its schema allows.
 */

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

const PROMPT = `You are the assistant of a long session.\n${'A rule that is repeated.\n'.repeat(200)}`

async function runTurns(
	scope: Omit<ReturnType<typeof memorySession>, 'sessionLog'> & { sessionLog: SessionLog },
	cwd: string,
	prompts: readonly string[],
): Promise<void> {
	let history: readonly Message[] = []
	for (const [index, systemPrompt] of prompts.entries()) {
		const run = await drainQuery({
			provider: new MockLLMProvider({ responseText: `reply ${index + 1}` }),
			toolsets: [],
			systemPrompt,
			messages: [...history, createUserMessage(`message ${index + 1}`)],
			workingDirectory: cwd,
			turnConfig: { model: 'mock', timeoutMs: 20_000, tokenBudget: 100_000, maxIterations: 4 },
			agentId: 'a',
			agentName: 'A',
			...scope,
		})
		history = run.messages
	}
}

const started = (all: readonly SessionRecord[]) =>
	all.filter(
		(r): r is Extract<SessionRecord, { type: 'turn_started' }> => r.type === 'turn_started',
	)

describe('a system prompt the log already holds', () => {
	it('is written once, and every turn still reads its own prompt back', async () => {
		const scope = memorySession()
		const cwd = await mkdtemp(join(tmpdir(), 'namzu-prompt-once-'))
		dirs.push(cwd)
		await runTurns(scope, cwd, [PROMPT, PROMPT, PROMPT])

		const all = await records(scope.sessionLog)
		const turns = started(all)
		expect(turns).toHaveLength(3)
		expect(turns.filter((t) => t.systemPrompt !== undefined)).toHaveLength(1)
		expect(turns[0]?.systemPrompt).toBe(PROMPT)
		const refs = all.filter((r) => r.type === 'turn_system_prompt_referenced')
		expect(refs).toHaveLength(2)
		for (const ref of refs) {
			expect(ref.type === 'turn_system_prompt_referenced' && ref.sha256).toBe(
				systemPromptDigest(PROMPT),
			)
		}
		for (const turn of turns) expect(resolveTurnSystemPrompt(all, turn.turnId)).toBe(PROMPT)
	})

	it('is written again when the prompt changed, and a turn reads the one it ran with', async () => {
		const scope = memorySession()
		const cwd = await mkdtemp(join(tmpdir(), 'namzu-prompt-changed-'))
		dirs.push(cwd)
		const other = `${PROMPT}\nOne more rule.`
		await runTurns(scope, cwd, [PROMPT, other, PROMPT, other])

		const all = await records(scope.sessionLog)
		const turns = started(all)
		expect(turns.filter((t) => t.systemPrompt !== undefined)).toHaveLength(2)
		expect(turns.map((t) => resolveTurnSystemPrompt(all, t.turnId))).toEqual([
			PROMPT,
			other,
			PROMPT,
			other,
		])
	})

	it('reads after a restart, verifies its hash chain, and is skipped by the older engine', async () => {
		const cwd = await mkdtemp(join(tmpdir(), 'namzu-prompt-disk-'))
		dirs.push(cwd)
		const scope = memorySession()
		const open = () =>
			new DiskSessionLog({
				sessionId: scope.sessionId,
				file: join(cwd, 'session.jsonl'),
				sessionDir: join(cwd, 'session'),
			})
		await runTurns({ ...scope, sessionLog: open() }, cwd, [PROMPT, PROMPT])
		// A new process: nothing is remembered, the log is read from its file.
		await runTurns({ ...scope, sessionLog: open() }, cwd, [PROMPT])

		const reopened = open()
		const read = await reopened.readAll({ mode: 'strict' })
		const all = read.entries.map((e) => e.record)
		const turns = started(all)
		expect(turns).toHaveLength(3)
		expect(turns.filter((t) => t.systemPrompt !== undefined)).toHaveLength(1)
		for (const turn of turns) expect(resolveTurnSystemPrompt(all, turn.turnId)).toBe(PROMPT)
		for (const entry of read.entries) {
			expect(await epoch1Reads(JSON.parse(JSON.stringify(entry.record)))).toEqual({ ok: true })
		}
	})
})
