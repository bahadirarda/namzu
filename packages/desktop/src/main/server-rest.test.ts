/** The clock a conversation is unlooked at by, and what is shown of a server stopped for it. */

import { describe, expect, it } from 'vitest'

import type { DevServerView, DevServersView } from '../shared/dev-server-protocol.js'
import { SERVER_REST_AFTER_MS, ServerRest } from './server-rest.js'

const row = (over: Partial<DevServerView> = {}): DevServerView => ({
	name: 'web',
	port: 4173,
	url: 'http://localhost:4173',
	state: 'stopped',
	attempt: 0,
	...over,
})
const view = (...servers: DevServerView[]): DevServersView => ({ servers, jobs: [] })
const moved = { name: 'web', port: 4174, digest: 'd', url: 'http://localhost:4174' }

describe('how long nobody has looked', () => {
	it('is counted from the last use, or from when a conversation is first seen', () => {
		const rest = new ServerRest()
		expect(rest.due('a', 0)).toBe(false)
		expect(rest.due('a', SERVER_REST_AFTER_MS - 1)).toBe(false)
		expect(rest.due('a', SERVER_REST_AFTER_MS)).toBe(true)
		// Looked into once, and not again until it is used.
		rest.settle('a')
		expect(rest.due('a', SERVER_REST_AFTER_MS * 3)).toBe(false)
		rest.use('a', 100)
		expect(rest.due('a', 100 + SERVER_REST_AFTER_MS - 1)).toBe(false)
		expect(rest.due('a', 100 + SERVER_REST_AFTER_MS)).toBe(true)
		// Only one somebody used counts as using its folder's servers.
		expect(rest.recent('a', 100 + SERVER_REST_AFTER_MS - 1)).toBe(true)
		expect(rest.recent('a', 100 + SERVER_REST_AFTER_MS)).toBe(false)
		rest.due('b', 0)
		expect(rest.recent('b', 1)).toBe(false)
	})

	it('forgets a conversation that is gone', () => {
		const rest = new ServerRest()
		rest.use('a', 0)
		rest.keep('a', [moved])
		rest.prune(new Set())
		expect(rest.recent('a', 1)).toBe(false)
		expect(rest.wake('a')).toEqual([])
	})
})

describe('a server stopped because nobody was looking', () => {
	it('stands stopped at the address it had, wakes once, and is forgotten once it runs', () => {
		const rest = new ServerRest()
		rest.keep('a', [moved])
		// An engine started since lists the entry as one that never ran.
		expect(rest.show('a', view(row()), true).servers[0]).toEqual(
			row({ port: 4174, url: moved.url, ended: true, rested: true }),
		)
		expect(rest.wake('a')).toEqual([moved])
		expect(rest.wake('a')).toEqual([])
		expect(rest.show('a', view(row()), true).servers[0]).toEqual(
			row({ port: 4174, url: moved.url, ended: true, state: 'starting' }),
		)
		const running = row({ port: 4174, url: moved.url, state: 'running', live: true })
		expect(rest.show('a', view(running), true).servers[0]).toEqual(running)
		rest.woke('a', 'web', true)
		expect(rest.show('a', view(row()), true).servers[0]).toEqual(row())
	})

	it('says nothing of who answers on the file’s port where its own port had moved', () => {
		const rest = new ServerRest()
		rest.keep('a', [moved])
		expect(rest.show('a', view(row({ busy: true })), true).servers[0]).not.toHaveProperty('busy')
		rest.keep('a', [{ ...moved, port: 4173, url: 'http://localhost:4173' }])
		expect(rest.show('a', view(row({ busy: true })), true).servers[0]).toMatchObject({
			busy: true,
		})
	})

	it('stays stopped, to be restarted by hand, where it may not start again', () => {
		const rest = new ServerRest()
		rest.keep('a', [moved])
		rest.wake('a')
		rest.woke('a', 'web', false)
		const [shown] = rest.show('a', view(row()), true).servers
		expect(shown).toMatchObject({ state: 'stopped', ended: true })
		expect(shown).not.toHaveProperty('rested')
		expect(rest.wake('a')).toEqual([])
	})

	it('is let go of where it runs or failed by other hands, or its entry went', () => {
		for (const other of [
			row({ state: 'running', live: true }),
			row({ state: 'failed', ended: true }),
			undefined,
		]) {
			const rest = new ServerRest()
			rest.keep('a', [moved])
			rest.show('a', view(...(other ? [other] : [])), true)
			expect(rest.wake('a')).toEqual([])
		}
		// What a sleeping engine last told proves nothing of it.
		const rest = new ServerRest()
		rest.keep('a', [moved])
		rest.show('a', view(), false)
		expect(rest.wake('a')).toEqual([moved])
	})
})
