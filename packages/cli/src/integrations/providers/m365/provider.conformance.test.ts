import { defineProviderDriverConformance } from '@namzu/sdk/testing'
import { describe, expect, it } from 'vitest'

import { M365Provider } from './provider.js'

/** The driver contract, run against this driver with no sign-in and no service: it asserts declared shape only. */
defineProviderDriverConformance({
	describe,
	it,
	expect,
	label: 'm365copilot',
	registryType: 'm365copilot',
	retryDefaults: undefined,
	attribution: {
		kind: 'unsupported',
		reason:
			'the chat service is reached over one socket per turn as Microsoft’s web client, which carries no attribution header of its own',
	},
	makeProvider: () => new M365Provider(),
})

describe('the model menu', () => {
	it('is static data, and says which models run tools', async () => {
		const models = await new M365Provider().listModels()
		expect(models.find((m) => m.id === 'quick')?.supportsToolUse).toBe(false)
		expect(models.find((m) => m.id === 'claude-sonnet')?.supportsToolUse).toBe(true)
		expect(models.find((m) => m.id === 'claude-opus')?.name).toContain('Premium')
	})
})
