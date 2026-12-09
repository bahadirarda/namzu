import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { removeTempDirs } from '../../../__fixtures__/temp-dir.js'
import { MockLLMProvider, registerMock } from '../../../provider/index.js'
import { SessionPaths } from '../../../session/paths.js'
import { testToolset } from '../../../test-support/toolset.js'
import {
	generateProjectId,
	generateSessionId,
	generateTenantId,
	generateTopicId,
} from '../../../utils/id.js'
import { drainQuery } from '../index.js'

/**
 * A turn that ended completed leaves no checkpoints and no ledger when the
 * host asks (`pruneKeepLastWhenCompleted: 0`), and a turn of a host that did
 * not ask keeps what it always kept. Both are measured on disk, over several
 * turns of one session, because the files left behind are what the setting is
 * for.
 */

registerMock()

const dirs: string[] = []
afterEach(async () => {
	await removeTempDirs(dirs)
	dirs.length = 0
})

async function filesIn(dir: string): Promise<string[]> {
	try {
		return (await readdir(dir)).filter((name) => name.endsWith('.json'))
	} catch {
		return []
	}
}

async function runTurns(turnConfigExtra: Record<string, unknown>, turns: number) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-completed-retention-'))
	dirs.push(root)
	const home = join(root, 'home')
	const paths = new SessionPaths({ home, slug: '-work-completed-retention' })
	const sessionId = generateSessionId()
	const projectId = generateProjectId()
	const tenantId = generateTenantId()
	const topicId = generateTopicId()
	for (let t = 0; t < turns; t++) {
		const result = await drainQuery({
			provider: new MockLLMProvider({
				turns: [
					{ toolCalls: [{ id: `a${t}`, name: 'probe', args: { n: 1 } }] },
					{ toolCalls: [{ id: `b${t}`, name: 'probe', args: { n: 2 } }] },
					{ text: 'done' },
				],
			}),
			toolsets: [
				testToolset({
					name: 'probe',
					description: 'probe',
					inputSchema: z.object({ n: z.number() }),
					isReadOnly: () => true,
					execute: async ({ n }) => ({ success: true, output: `probed ${n}` }),
				}),
			],
			agentId: 'a',
			agentName: 'A',
			messages: [{ role: 'user', content: `turn ${t}` }],
			workingDirectory: root,
			paths,
			turnConfig: {
				model: 'mock',
				timeoutMs: 20_000,
				tokenBudget: 200_000,
				maxIterations: 8,
				pruneKeepLast: 10,
				...turnConfigExtra,
			},
			projectId,
			sessionId,
			topicId,
			tenantId,
		})
		expect(result.status).toBe('completed')
	}
	const log = (await readFile(paths.sessionLog({ sessionId }), 'utf8'))
		.split('\n')
		.filter((line) => line !== '')
		.map((line) => JSON.parse(line) as { type: string; turnId?: string })
	return {
		pruneRecords: log.filter((record) => record.type === 'checkpoint_pruned'),
		completed: log.filter((record) => record.type === 'turn_completed').length,
		checkpoints: await filesIn(paths.checkpoints({ sessionId })),
		budgets: await filesIn(paths.budgets({ sessionId })),
	}
}

describe('what a completed turn leaves on disk', () => {
	it('keeps every turn newest checkpoints and its ledger when the host did not ask', async () => {
		const left = await runTurns({}, 3)
		expect(left.checkpoints.length).toBeGreaterThanOrEqual(9)
		expect(left.budgets).toHaveLength(3)
	})

	it('keeps none of either when the host asks for 0', async () => {
		const left = await runTurns({ pruneKeepLastWhenCompleted: 0 }, 3)
		expect(left.checkpoints).toHaveLength(0)
		expect(left.budgets).toHaveLength(0)
		// The log still says what went, on a record that names no closed turn.
		expect(left.completed).toBe(3)
		expect(left.pruneRecords.length).toBeGreaterThanOrEqual(3)
		expect(left.pruneRecords.every((record) => record.turnId === undefined)).toBe(true)
	})

	it('keeps the newest N checkpoints of a completed turn when the host asks for N', async () => {
		const left = await runTurns({ pruneKeepLastWhenCompleted: 1 }, 3)
		expect(left.checkpoints).toHaveLength(3)
		// A turn that still has a checkpoint to fork from keeps the ledger that checkpoint names.
		expect(left.budgets).toHaveLength(3)
	})
})
