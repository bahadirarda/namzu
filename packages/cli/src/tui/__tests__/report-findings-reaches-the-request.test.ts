import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MockLLMProvider, ProviderRegistry, createUserMessage } from '@namzu/sdk'
import { afterEach, expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	type DetectedProvider,
	PROVIDER_REGISTRY,
	type Preferences,
} from '../../integrations/providers/index.js'
import {
	REPORT_FINDINGS_TOOL,
	buildReportFindingsTool,
} from '../../integrations/review/findings-tool.js'
import { createAgentSession } from '../agent.js'

/**
 * A review hands its findings over by name, so the tool is in the request itself also when other
 * tools wait behind a search: there the findings would arrive as prose.
 */

const roots: string[] = []
afterEach(() => {
	vi.restoreAllMocks()
	for (const root of roots.splice(0)) removeTempDir(root)
})

const preferences: Preferences = {
	version: 3,
	providers: [{ id: 'anthropic', model: 'claude-sonnet-5' }],
	subagents: { active: [] },
}
const detected: DetectedProvider[] = [
	{
		entry: PROVIDER_REGISTRY[preferences.providers[0]?.id as keyof typeof PROVIDER_REGISTRY],
		source: { kind: 'env', envName: 'ANTHROPIC_API_KEY' },
		apiKey: 'not-a-real-key',
		alternatives: [],
	},
]

it('offers report_findings to the model without a search first', async () => {
	const cwd = await mkdtemp(join(tmpdir(), 'namzu-findings-request-'))
	roots.push(cwd)
	const provider = new MockLLMProvider({ turns: [{ text: 'Done.' }] })
	vi.spyOn(ProviderRegistry, 'create').mockReturnValue({ provider } as never)
	const session = await createAgentSession(preferences, detected, {
		toolLoading: 'deferred',
		cwd,
		sandbox: { enabled: false },
		memory: { recall: false },
		extraTools: [buildReportFindingsTool()],
	})
	try {
		for await (const _event of session.send([createUserMessage('review it')], {
			permissionMode: 'auto',
		})) {
			// Consume the turn.
		}
		const offered = provider.requests[0]?.tools?.map((tool) => tool.function.name)
		expect(offered).toContain(REPORT_FINDINGS_TOOL)
	} finally {
		await session.close()
	}
})
