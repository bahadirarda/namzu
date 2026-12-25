import { expect, it } from 'vitest'

import { CompactionConfigSchema } from '../../../config/runtime.js'
import { MockLLMProvider } from '../../../provider/mock.js'
import { createUserMessage } from '../../../types/message/index.js'
import { drainQuery } from '../index.js'
import { memorySession } from './support/session.js'

/**
 * A stage may move a turn to another model. A size the host keeps for one model is not the
 * other's, so the pass asks for the serving model's settings.
 */
class WideProvider extends MockLLMProvider {
	constructor() {
		super({ turns: [{ text: 'done' }] })
	}
	async resolveContextWindow(): Promise<number> {
		return 1_000_000
	}
}

async function asked(model: string | undefined) {
	const models: string[] = []
	const config = CompactionConfigSchema.parse({ strategy: 'structured', llmVerification: false })
	await drainQuery(
		{
			...memorySession(),
			provider: new WideProvider(),
			agentId: 'a',
			agentName: 'A',
			workingDirectory: process.cwd(),
			messages: [createUserMessage('Say done.')],
			toolsets: [],
			turnConfig: { model: 'the-turn-model', tokenBudget: 0, timeoutMs: 0 },
			compactionConfig: config,
			compactionConfigForModel: (name) => {
				models.push(name)
				return undefined
			},
			...(model ? { prepareStep: () => ({ model }) } : {}),
			retry: false,
		},
		() => {},
	)
	return models
}

it('is asked about the model a stage moved the step to', async () => {
	expect(await asked('the-other-model')).toContain('the-other-model')
})

it('is asked about the member a fallback chain moved to, and the usage says whose settings', async () => {
	const asked: [string, number | undefined][] = []
	const said: (string | undefined)[] = []
	const config = CompactionConfigSchema.parse({ strategy: 'structured', llmVerification: false })
	const session = memorySession()
	await drainQuery(
		{
			...session,
			provider: new MockLLMProvider({ turns: [{ error: { message: 'gone', status: 404 } }] }),
			fallbackProviders: [{ provider: new WideProvider(), model: 'the-second-model' }],
			agentId: 'a',
			agentName: 'A',
			workingDirectory: process.cwd(),
			messages: [createUserMessage('Say done.')],
			toolsets: [],
			turnConfig: { model: 'the-turn-model', tokenBudget: 0, timeoutMs: 0 },
			compactionConfig: config,
			compactionConfigForModel: (name, member) => {
				asked.push([name, member?.index])
				return { ...config, settingsKey: `held/${name}` }
			},
			retry: false,
		},
		(event) => {
			if (event.type === 'token_usage_updated') said.push(event.settingsKey)
		},
	)
	expect(asked[0]).toEqual(['the-turn-model', undefined])
	expect(asked).toContainEqual(['the-second-model', 1])
	expect(said.at(-1)).toBe('held/the-second-model')
	// The log keeps it, for a reader with no turn to ask.
	const logged: unknown[] = []
	for await (const { record } of session.sessionLog.read({ mode: 'tolerant' })) {
		if (record.type === 'token_usage_updated') logged.push(Reflect.get(record, 'settingsKey'))
	}
	expect(logged.at(-1)).toBe('held/the-second-model')
})

it('is asked about the turn model while nothing moves the step', async () => {
	expect(new Set(await asked(undefined))).toEqual(new Set(['the-turn-model']))
})
