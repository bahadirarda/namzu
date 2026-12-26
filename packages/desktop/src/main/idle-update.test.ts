import { describe, expect, it } from 'vitest'
import { IDLE_UPDATE_SECONDS, IdleUpdate } from './idle-update.js'

function setup() {
	const state = {
		enabled: true,
		ready: true,
		failed: false,
		idle: IDLE_UPDATE_SECONDS,
		blocked: false,
		succeeds: true,
		now: 10_000_000,
	}
	let installs = 0
	const host = {
		enabled: () => state.enabled,
		state: () => ({ ready: state.ready, failed: state.failed }),
		idleSeconds: () => state.idle,
		blocked: async () => state.blocked,
		install: async () => {
			installs++
			return state.succeeds
		},
		now: () => state.now,
	}
	return { update: new IdleUpdate(host), host, state, installs: () => installs }
}

describe('restarting into an update while nobody uses the computer', () => {
	it.each([
		['the setting is off', { enabled: false }],
		['nothing is downloaded', { ready: false }],
		['the person was here within the hour', { idle: IDLE_UPDATE_SECONDS - 1 }],
		['something is in the way', { blocked: true }],
	])('does not restart when %s', async (_name, change) => {
		const { update, state, installs } = setup()
		Object.assign(state, change)
		await update.look()
		expect(installs()).toBe(0)
	})

	it('restarts once when two looks overlap', async () => {
		const { update, installs } = setup()
		await Promise.all([update.look(), update.look()])
		expect(installs()).toBe(1)
	})

	it('does not restart when the person comes back while the blockers are read', async () => {
		const { update, host, state, installs } = setup()
		host.blocked = async () => {
			state.idle = 0
			return false
		}
		await update.look()
		expect(installs()).toBe(0)
	})

	it('does not restart a sleeping computer', async () => {
		const { update, installs } = setup()
		update.suspend()
		await update.look()
		expect(installs()).toBe(0)
		update.resume()
		await update.look()
		expect(installs()).toBe(1)
	})

	it('tries a failed restart again only after the person has used the computer', async () => {
		const { update, state, installs } = setup()
		state.succeeds = false
		await update.look()
		state.now += 60_000
		state.idle += 60
		await update.look()
		expect(installs()).toBe(1)
		// Back, and away again for an hour.
		state.now += (IDLE_UPDATE_SECONDS + 60) * 1000
		state.idle = IDLE_UPDATE_SECONDS
		await update.look()
		expect(installs()).toBe(2)
	})
})
