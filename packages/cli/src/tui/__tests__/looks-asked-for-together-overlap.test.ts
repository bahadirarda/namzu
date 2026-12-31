/**
 * Two shell calls that only look, asked for in one reply, run side by side: a
 * long search does not hold back the listing that came with it. Driven through
 * the real session, so the shell tool is the one the application mounts.
 */

import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createUserMessage } from '@namzu/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { answerModelsListing } from '../../__fixtures__/models-endpoint.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	type DetectedProvider,
	PROVIDER_REGISTRY,
	type Preferences,
} from '../../integrations/providers/index.js'
import { type SendOptions, createAgentSession } from '../agent.js'
import { createTerminalPerCallReview } from '../per-call-review.js'

const preferences: Preferences = {
	version: 3,
	providers: [{ id: 'deepseek' }],
	subagents: { active: [] },
}
const detected: DetectedProvider[] = [
	{
		entry: PROVIDER_REGISTRY.deepseek,
		source: { kind: 'env', envName: 'DEEPSEEK_API_KEY' },
		apiKey: 'not-a-real-key',
		alternatives: [],
	},
]
/** The first one reads a pipe nobody has written to yet, so it lasts until the test writes. */
const COMMANDS = ['cat gate', 'ls .']

let cwd: string

function chunk(delta: Record<string, unknown>, finish: string): Response {
	const body = {
		id: 'chatcmpl-looks',
		object: 'chat.completion.chunk',
		created: 1,
		model: 'deepseek-chat',
		choices: [{ index: 0, delta, finish_reason: finish }],
		usage: { prompt_tokens: 12, completion_tokens: 1, total_tokens: 13 },
	}
	return new Response(`data: ${JSON.stringify(body)}\n\ndata: [DONE]\n\n`, {
		status: 200,
		headers: { 'content-type': 'text/event-stream' },
	})
}

beforeEach(async () => {
	cwd = await mkdtemp(join(tmpdir(), 'namzu-looks-overlap-'))
	let requests = 0
	vi.stubGlobal(
		'fetch',
		answerModelsListing(
			vi.fn<typeof fetch>(async () => {
				requests += 1
				if (requests > 1) return chunk({ content: 'Done.' }, 'stop')
				return chunk(
					{
						tool_calls: COMMANDS.map((command, index) => ({
							index,
							id: `call_${index}`,
							type: 'function',
							function: {
								name: 'bash',
								arguments: JSON.stringify({ command }),
							},
						})),
					},
					'tool_calls',
				)
			}),
		),
	)
})

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
	removeTempDir(cwd)
})

describe.skipIf(process.platform === 'win32')('looks asked for in one reply', () => {
	it.each([
		['with a review of each call', true],
		['without one', false],
	])('overlap, %s', async (_, reviewed) => {
		execFileSync('mkfifo', [join(cwd, 'gate')])
		const session = await createAgentSession(preferences, detected, {
			cwd,
			sandbox: { enabled: false },
			plugins: { enabled: false },
			memory: { recall: false },
			limits: { maxIterations: 3 },
		})
		expect(session.hasProvider, session.errorHint ?? undefined).toBe(true)
		const ended: string[] = []
		const options: SendOptions = {
			onPermission: async () => ({ kind: 'approve' }),
			...(reviewed
				? { perCallReview: createTerminalPerCallReview({ mode: () => 'prompt' }).config }
				: {}),
		}
		try {
			for await (const event of session.send([createUserMessage('go')], options)) {
				if (event.kind !== 'tool-end') continue
				ended.push(event.toolUseId)
				// Only the end of the second call lets the first one end. Held back behind it,
				// the second would never end and neither would this test.
				if (event.toolUseId === 'call_1') await writeFile(join(cwd, 'gate'), 'late\n')
			}
		} finally {
			await session.close()
		}
		expect(ended).toEqual(['call_1', 'call_0'])
	})
})
