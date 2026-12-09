import { describe, expect, it } from 'vitest'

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
