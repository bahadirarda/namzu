import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type LogRecord, type Logger, MockLLMProvider, ProviderRegistry } from '@namzu/sdk'
import { expect, it, vi } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { PROVIDER_REGISTRY } from '../../integrations/providers/index.js'
import { __resetCliLoggerForTests, installCliLogging } from '../../logging.js'
import { createAgentSession } from '../agent.js'

it('hands the Anthropic driver the log, so what it warns of is written there', async () => {
	const cwd = mkdtempSync(join(tmpdir(), 'namzu-driver-log-'))
	const records: LogRecord[] = []
	installCliLogging({ emit: (record) => records.push(record) }, 'warn')
	const create = vi
		.spyOn(ProviderRegistry, 'create')
		.mockReturnValue({ provider: new MockLLMProvider() } as never)
	const session = await createAgentSession(
		{ version: 3, providers: [{ id: 'anthropic' }], subagents: { active: [] } },
		[
			{
				entry: PROVIDER_REGISTRY['anthropic'],
				source: { kind: 'session' },
				apiKey: 'fixture',
				alternatives: [],
			},
		],
		{
			cwd,
			stateRoot: join(cwd, 'state'),
			ephemeral: true,
			deferEffortCatalogue: true,
			sandbox: { enabled: false },
			memory: { recall: false },
		},
	)
	try {
		const config = create.mock.calls.find(([asked]) => asked.type === 'anthropic')?.[0]
		const logger = (config as { logger?: Logger } | undefined)?.logger
		logger?.warn('a driver warning')
		expect(records.map((record) => record.body)).toContain('a driver warning')
	} finally {
		await session.close()
		vi.restoreAllMocks()
		__resetCliLoggerForTests()
		removeTempDir(cwd)
	}
})
