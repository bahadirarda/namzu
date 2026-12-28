import { beforeEach, describe, expect, it, vi } from 'vitest'

import { type SkillConnectorHost, useSkillConnectors } from './use-skill-connectors.js'

const offered = vi.hoisted(() => ({
	missing: vi.fn(() => [{ name: 'issues', target: { command: 'issues-server' } }]),
	offer: vi.fn(async () => undefined),
}))

// The hook holds nothing across renders that one call needs: no renderer is wanted for it.
vi.mock('react', async (importOriginal) => ({
	...(await importOriginal<typeof import('react')>()),
	useCallback: (callback: unknown) => callback,
	useEffect: () => undefined,
	useRef: (current: unknown) => ({ current }),
}))
vi.mock('../integrations/mcp/skill-servers.js', () => ({
	missingSkillServers: offered.missing,
	offerSkillServers: offered.offer,
}))
vi.mock('../skills/store.js', () => ({
	discoverSkills: () => [{ name: 'report', path: '/skills/report/SKILL.md' }],
}))

function host(ctx: Partial<SkillConnectorHost['ctx']> = {}): SkillConnectorHost {
	return {
		session: {} as never,
		ctx: { cwd: '/work', ...ctx },
		hostCommands: [],
		userCommands: [],
		asks: { current: null },
		conversation: { current: 1 },
		say: () => undefined,
	}
}

describe('naming a skill that lists a connector nothing has', () => {
	beforeEach(() => {
		offered.offer.mockClear()
	})

	it('offers it, then goes on with the line', async () => {
		const again = vi.fn()

		expect(useSkillConnectors(host())({ name: 'report' }, again)).toBe(true)

		expect(offered.offer).toHaveBeenCalledOnce()
		await vi.waitFor(() => expect(again).toHaveBeenCalledOnce())
	})

	it.each([
		['a launch that names its own servers', { strictMcpConfig: true }],
		['a Pal', { palId: 'pal-1' }],
	])('offers nothing to %s', (_who, ctx) => {
		expect(useSkillConnectors(host(ctx))({ name: 'report' })).toBe(false)
		expect(offered.offer).not.toHaveBeenCalled()
	})
})
