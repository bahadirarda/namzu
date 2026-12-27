import { describe, expect, it, vi } from 'vitest'
import { paneMenuItems } from './pane-menu.js'

const labels = (state: Parameters<typeof paneMenuItems>[1]) =>
	paneMenuItems('darwin', state, undefined, vi.fn()).panes.map((item) => [item.label, item.enabled])

describe('the View menu’s panel rows', () => {
	it('say Show or Hide by how each panel stands, and grey what cannot be shown', () => {
		expect(labels({ session: true, terminal: false, files: true })).toEqual([
			['Hide details', true],
			['Show terminal', true],
			['Show changes', false],
			['Show browser', false],
			['Hide files', true],
			['Show background tasks', false],
			['Close pane', true],
		])
	})

	it('grey Close pane while no panel is open', () => {
		expect(labels({ terminal: false }).at(-1)).toEqual(['Close pane', false])
		expect(labels({}).at(-1)).toEqual(['Close pane', false])
	})

	it('send the command of the row that was chosen', () => {
		const run = vi.fn()
		const menu = paneMenuItems('darwin', { browser: false }, undefined, run)
		menu.search.click()
		for (const item of menu.panes) item.click()
		expect(run.mock.calls.map((call) => call[0])).toEqual([
			'search',
			'toggle-pane-session',
			'toggle-pane-terminal',
			'toggle-pane-changes',
			'toggle-pane-browser',
			'toggle-pane-files',
			'toggle-pane-tasks',
			'close-pane',
		])
	})

	it('name their keys without taking them, the chosen ones over the built-in', () => {
		const menu = paneMenuItems('darwin', {}, { 'toggle-changes': 'Primary+Alt+9' }, vi.fn())
		expect(menu.panes[2]).toMatchObject({
			accelerator: 'CmdOrCtrl+Alt+9',
			registerAccelerator: false,
		})
		expect(menu.search.accelerator).toBeDefined()
		expect(menu.panes.every((item) => item.registerAccelerator === false)).toBe(true)
	})
})
