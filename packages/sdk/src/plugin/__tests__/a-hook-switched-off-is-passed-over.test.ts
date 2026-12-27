import { describe, expect, it, vi } from 'vitest'

import type { PluginId, SessionId } from '../../types/ids/index.js'
import { PluginLifecycleManager } from '../lifecycle.js'

/** A host turns one hook off and on through `enabled`, asked at every event. */

const OWNER = 'p_owner' as PluginId

function makeManager(): PluginLifecycleManager {
	const logger = {
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		debug: vi.fn(),
		child: () => logger,
	}
	return new PluginLifecycleManager({
		pluginRegistry: {} as never,
		scopeRoots: { project: process.cwd(), user: process.cwd() },
		log: logger as never,
	})
}

describe('a hook switched off', () => {
	it('is passed over while it is off, stays listed as off, and runs when on again', async () => {
		const manager = makeManager()
		const ran: string[] = []
		let on = true
		const hook = (name: string, enabled?: () => boolean) => ({
			event: 'pre_tool_use' as const,
			...(enabled ? { enabled } : {}),
			handler: async () => {
				ran.push(name)
				return { action: 'continue' as const }
			},
		})
		manager.attachHooks(OWNER, [hook('switched', () => on), hook('other')])
		const fire = () =>
			manager.executeHooks('pre_tool_use', {
				sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as SessionId,
				toolName: 'bash',
			})

		on = false
		await fire()
		expect(ran).toEqual(['other'])
		expect(manager.listHooks().map((listed) => listed.off)).toEqual([true, undefined])

		on = true
		await fire()
		expect(ran).toEqual(['other', 'switched', 'other'])
		expect(manager.listHooks().some((listed) => listed.off)).toBe(false)
	})

	// A call may start while its reply streams only where no hook is owed the whole reply.
	it('does not count as registered while it is off', () => {
		const manager = makeManager()
		let on = false
		manager.attachHooks(OWNER, [
			{
				event: 'post_llm_call' as const,
				enabled: () => on,
				handler: async () => ({ action: 'continue' as const }),
			},
		])
		expect(manager.hasHooks('post_llm_call')).toBe(false)
		on = true
		expect(manager.hasHooks('post_llm_call')).toBe(true)
	})
})
