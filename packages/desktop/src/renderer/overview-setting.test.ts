import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ConfigSettingsView } from '../shared/config-settings-protocol.js'
import type { ConversationView } from '../shared/protocol.js'
import { OVERVIEW_PATH, overviewFrom, overviewRowFor } from './overview-setting.js'

const view = (settings: ConfigSettingsView['settings']): ConfigSettingsView => ({
	file: '/x/config.yaml',
	descriptors: [],
	settings,
})
const row = (
	id: string,
	projectId: string,
	extra: Partial<ConversationView> = {},
): ConversationView => ({
	id,
	projectId,
	title: id,
	updatedAt: '2026-12-07T10:00:00.000Z',
	...extra,
})

describe('the project overview setting as the window reads it', () => {
	it('is on unless the setting says off, once the settings have been read', () => {
		expect(overviewFrom(undefined)).toBe(false)
		expect(overviewFrom(view([]))).toBe(true)
		expect(overviewFrom(view([{ path: OVERVIEW_PATH, set: false }]))).toBe(true)
		expect(overviewFrom(view([{ path: OVERVIEW_PATH, set: true, value: false }]))).toBe(false)
		expect(overviewFrom(view([{ path: OVERVIEW_PATH, set: true, value: 'false' }]))).toBe(false)
		expect(overviewFrom(view([{ path: OVERVIEW_PATH, set: true, value: true }]))).toBe(true)
		expect(overviewFrom(view([{ path: OVERVIEW_PATH, set: true, value: 'true' }]))).toBe(true)
	})

	it('follows the value in force when another layer decides it', () => {
		expect(
			overviewFrom(view([{ path: OVERVIEW_PATH, set: true, value: true, effective: false }])),
		).toBe(false)
		expect(
			overviewFrom(view([{ path: OVERVIEW_PATH, set: true, value: false, effective: true }])),
		).toBe(true)
	})

	it('reads the engine setting by its own name', () => {
		expect(OVERVIEW_PATH).toBe('coordinator.enabled')
	})
})

describe('the Overview row of a project', () => {
	it('is the project’s own Overview conversation once it exists', () => {
		const rows = [
			row('a', 'p1'),
			row('o', 'p1', { overview: true }),
			row('o2', 'p2', { overview: true }),
		]
		const found = overviewRowFor('p1', rows)
		expect(found.exists).toBe(true)
		expect(found.view.id).toBe('o')
	})

	it('is a placeholder named Overview before it is made, so the first click can make it', () => {
		const found = overviewRowFor('p1', [row('a', 'p1')])
		expect(found.exists).toBe(false)
		expect(found.view.title).toBe('Overview')
		expect(found.view.projectId).toBe('p1')
	})
})

describe('what the window assumes before the settings are read', () => {
	afterEach(() => {
		vi.doUnmock('./view-state.js')
		vi.resetModules()
	})
	const fresh = async (stored: Record<string, string>) => {
		vi.resetModules()
		vi.doMock('./view-state.js', () => ({
			viewState: {
				getItem: (key: string) => stored[key] ?? null,
				setItem: (key: string, value: string) => {
					stored[key] = value
				},
			},
		}))
		return await import('./overview-setting.js')
	}

	it('is on the first time, so the first frame already has the row the settled sidebar has', async () => {
		const mod = await fresh({})
		expect(mod.overviewKnown()).toBe(false)
		expect(mod.overviewRowIsOn()).toBe(true)
		// Everything else still waits for the settings to be read.
		expect(mod.overviewIsOn()).toBe(false)
	})

	it('starts off when the last read said off, so nothing appears and goes', async () => {
		const mod = await fresh({ 'namzu.overview.on': 'false' })
		expect(mod.overviewRowIsOn()).toBe(false)
	})

	it('remembers an off setting for the next start and an on one too', async () => {
		const stored: Record<string, string> = {}
		const mod = await fresh(stored)
		mod.setOverviewOn(false)
		expect(stored['namzu.overview.on']).toBe('false')
		const next = await fresh(stored)
		expect(next.overviewKnown()).toBe(false)
		next.setOverviewOn(true)
		expect(stored['namzu.overview.on']).toBe('true')
		expect(next.overviewRowIsOn()).toBe(true)
	})
})
