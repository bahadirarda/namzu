import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { EngineUpdateItem, EngineUpdatesState } from '../shared/engine-update-protocol.js'
import type { HarnessView } from '../shared/protocol.js'
import type { UpdateState } from '../shared/update-protocol.js'
import {
	availableEngineUpdates,
	engineAnnouncement,
	engineBadge,
	engineCheckNote,
	engineRowView,
	engineToastText,
	engineUpdateNote,
} from './engine-updates-model.js'
import { EngineUpdateRows } from './engine-updates-section.js'
import { EngineChip, EnginePanel } from './harness-picker.js'
import { NavigationRail } from './navigation-rail.js'
import { EngineUpdatesContext, type EngineUpdatesControls } from './use-engine-updates.js'

const codex: EngineUpdateItem = {
	id: 'codex-cli',
	name: 'Codex CLI',
	package: '@openai/codex',
	installed: '0.154.0',
	latest: '0.162.0',
	method: 'npm-global',
	status: 'available',
	checkedAt: 5,
	runnable: true,
	note: 'Installed from the npm package list',
}
const second: EngineUpdateItem = {
	id: 'claude-code',
	name: 'Claude Code',
	package: '@anthropic-ai/claude-code',
	installed: '2.1.295',
	latest: '2.1.295',
	method: 'native',
	status: 'current',
	runnable: true,
	note: 'Installed by its own installer',
}
const namzu: EngineUpdateItem = {
	id: 'namzu-cli',
	name: 'Namzu command line',
	package: '@namzu/cli',
	installed: '35.0.0',
	method: 'bundled',
	status: 'current',
	bundled: true,
	runnable: false,
	note: 'Bundled with Namzu Desktop, so it updates with the app. A copy you install yourself is listed here instead.',
}
const state = (...items: EngineUpdateItem[]): EngineUpdatesState => ({ items, checking: false })

describe('a row of Settings ▸ Updates', () => {
	it('reads installed → latest, offers Update, which runs in a terminal tab the person can watch', () => {
		expect(engineRowView(codex)).toEqual({
			title: 'Codex CLI',
			versions: '0.154.0 → 0.162.0',
			status: 'Update available',
			tone: 'attention',
			note: 'Installed from the npm package list',
			action: 'update',
			busy: false,
		})
	})
	it('tells a separately installed command line from the one bundled with the app', () => {
		expect(engineRowView(namzu).title).toBe('Namzu command line')
		const standalone: EngineUpdateItem = {
			...namzu,
			bundled: false,
			method: 'npm-global',
			note: 'Installed from the npm package list',
		}
		expect(engineRowView(standalone).title).toBe('Namzu command line (installed separately)')
		expect(engineRowView({ ...standalone, missing: true }).title).toBe('Namzu command line')
	})
	it('says which side did not answer when a check could not finish', () => {
		const unknown: EngineUpdateItem = { ...codex, status: 'unknown', latest: undefined }
		expect(engineRowView(unknown)).toMatchObject({
			status: 'Could not check',
			// The server case is said once above the list, not on every row.
			note: '',
			unreachable: true,
		})
		const silent = engineRowView({ ...unknown, installed: undefined })
		expect(silent.status).toBe('Version unknown')
		expect(silent.note).toBe('Codex CLI didn\u2019t answer when asked for its version.')
		expect(JSON.stringify([engineRowView(unknown), silent])).not.toContain('offline')
	})
	it('words a failed check by what went wrong and flags only a network failure as unreachable', () => {
		const unknown: EngineUpdateItem = { ...codex, status: 'unknown', latest: undefined }
		const now = 10_000_000
		const network = engineRowView(unknown, {
			failure: { kind: 'network', at: now },
			checkedAt: now - 2 * 3_600_000,
			now,
		})
		expect(network).toMatchObject({
			status: 'Could not check',
			note: 'Last checked 2 hours ago.',
			unreachable: true,
		})
		expect(network.serverError).toBeUndefined()
		for (const kind of ['http', 'invalid'] as const) {
			const view = engineRowView(unknown, { failure: { kind, at: now }, now })
			expect(view).toMatchObject({ status: 'Could not check', serverError: true })
			expect(view.unreachable).toBeUndefined()
		}
	})
	it('shows an answer older than a week with its date instead of Could not check', () => {
		const now = 20 * 86_400_000
		const view = engineRowView(
			{
				...codex,
				status: 'unknown',
				latest: undefined,
				lastKnown: { version: '0.162.0', checkedAt: now - 9 * 86_400_000 },
			},
			{ failure: { kind: 'network', at: now }, now },
		)
		expect(view).toMatchObject({
			status: 'Newest known: 0.162.0',
			note: 'Last checked 9 days ago.',
		})
		expect(view.unreachable).toBeUndefined()
	})
	it('words the note above the rows by kind and adds the last good time', () => {
		const now = 10_000_000
		const state = (over: Partial<EngineUpdatesState>): EngineUpdatesState => ({
			items: [codex],
			checking: false,
			...over,
		})
		expect(engineCheckNote(state({}), now)).toBeUndefined()
		expect(engineCheckNote(state({ checkFailure: { kind: 'network', at: now } }), now)).toBe(
			'Namzu can\u2019t reach the update server. Check your connection and choose Check for updates.',
		)
		expect(
			engineCheckNote(
				state({
					checkFailure: { kind: 'http', at: now, status: 500 },
					checkedAt: now - 3 * 3_600_000,
				}),
				now,
			),
		).toBe('The update server answered with an error. Try again later. Last checked 3 hours ago.')
		expect(engineCheckNote(state({ checkFailure: { kind: 'invalid', at: now } }), now)).toContain(
			'answered with an error',
		)
	})
	it('shows a signed-out engine as signed out, not offline, and offers its sign-in', () => {
		const unknown: EngineUpdateItem = { ...codex, status: 'unknown', latest: undefined }
		expect(engineRowView(unknown, { signedOut: true })).toMatchObject({
			status: 'Signed out \u2014 sign in to Codex CLI',
			signedOut: true,
			note: '',
		})
		// An engine that can be compared keeps its own state and adds the sentence.
		const current = engineRowView(second, { signedOut: true })
		expect(current.status).toBe('Up to date')
		expect(current.note).toContain('Signed out \u2014 sign in to')
		expect(engineRowView(codex, { signedOut: false }).signedOut).toBeUndefined()
		expect(engineRowView(codex).signedOut).toBeUndefined()
		expect(
			engineRowView({ ...codex, missing: true }, { signedOut: true }).signedOut,
		).toBeUndefined()
	})
	it('says Up to date with no button, and adds the restart note after an update', () => {
		expect(engineRowView(second)).toMatchObject({ status: 'Up to date', versions: '2.1.295' })
		expect(engineRowView(second).action).toBeUndefined()
		expect(engineRowView({ ...second, updated: true }).note).toBe(
			'Installed by its own installer · Open conversations use the new version after they restart.',
		)
	})
	it('shows Updating… as a busy button, and a failure with the reason and Try again', () => {
		expect(engineRowView({ ...codex, status: 'updating' })).toMatchObject({
			status: 'Updating…',
			busy: true,
		})
		expect(engineRowView({ ...codex, status: 'updating' }).action).toBeUndefined()
		// The update runs in the background unless a terminal tab was opened for it.
		expect(engineRowView({ ...codex, status: 'updating' }).note).toBe(
			'The update is running in the background.',
		)
		expect(engineRowView({ ...codex, status: 'updating', tabId: 'tab-7' }).note).toBe(
			'The update is running in its own terminal tab.',
		)
		expect(
			engineRowView({
				...codex,
				status: 'failed',
				error: 'Close other Codex CLI windows and try again.',
			}),
		).toMatchObject({
			status: 'Update failed',
			tone: 'error',
			action: 'retry',
			note: 'Close other Codex CLI windows and try again.',
		})
	})
	it('offers no button and no command for an install Namzu does not know', () => {
		const view = engineRowView({ ...codex, method: 'unknown', runnable: false })
		expect(view.action).toBeUndefined()
		expect(JSON.stringify(view)).not.toContain('install -g')
	})
	it('says Could not check quietly when the registry could not be reached, and Not installed for a missing program', () => {
		expect(engineRowView({ ...codex, status: 'unknown', latest: undefined })).toMatchObject({
			status: 'Could not check',
			versions: '0.154.0',
		})
		expect(
			engineRowView({ ...codex, installed: undefined, missing: true, status: 'unknown' }),
		).toMatchObject({
			status: 'Not installed',
			// Said once: the title line carries no second "Not installed".
			versions: '',
		})
	})
	it('offers an Install button for a missing program, shows progress and a plain failure', () => {
		const missing = { ...codex, installed: undefined, missing: true, status: 'unknown' as const }
		const idle = engineRowView(missing)
		expect(idle.action).toBe('install')
		expect(JSON.stringify(idle)).not.toMatch(/npm|install -g|terminal/iu)
		expect(engineRowView({ ...missing, installing: true, status: 'updating' })).toMatchObject({
			status: 'Installing\u2026',
			busy: true,
		})
		expect(
			engineRowView({ ...missing, status: 'failed', error: 'Codex CLI could not be installed.' }),
		).toMatchObject({ status: 'Install failed', tone: 'error', action: 'install' })
		expect(engineRowView({ ...namzu, missing: true, installed: undefined }).action).toBeUndefined()
	})
	it('says a newer command line arrives by itself when the app keeps its engine current', () => {
		expect(
			engineRowView({
				...namzu,
				installed: '35.0.0',
				newerThanBundled: '36.0.0',
				selfUpdates: true,
			}),
		).toMatchObject({
			note: 'Running 35.0.0. The newest known is 36.0.0. It arrives by itself, or with an update of this app.',
		})
		expect(engineRowView({ ...namzu, newerThanBundled: '36.0.0' }).note).toMatch(
			/arrives with an update of this app/,
		)
	})

	it('explains the bundled command line instead of offering an update', () => {
		expect(engineRowView(namzu)).toMatchObject({
			status: 'Up to date',
			note: 'Bundled with Namzu Desktop, so it updates with the app. A copy you install yourself is listed here instead.',
		})
	})
})

describe('the bundled command line when the registry knows a newer one', () => {
	const behind = { ...namzu, installed: '49.1.1', latest: '51.0.1', newerThanBundled: '51.0.1' }
	it('names the bundled version, the newest known and how it arrives, not "Up to date"', () => {
		const view = engineRowView(behind)
		expect(view).toMatchObject({
			versions: '49.1.1',
			status: 'A newer version is available',
			busy: false,
		})
		expect(view.note).toBe(
			'Bundled with this app: 49.1.1. The newest known is 51.0.1. It arrives with an update of this app.',
		)
	})
	it('offers no button and names no command to run', () => {
		const view = engineRowView(behind)
		expect(view.action).toBeUndefined()
		expect(JSON.stringify(view)).not.toMatch(/npm|install|Update\b/u)
	})
	it('is not an update to announce, badge or count', () => {
		expect(availableEngineUpdates(state(behind))).toEqual([])
		expect(engineBadge(state(behind))).toEqual({ visible: false })
		expect(engineUpdateNote(state(behind), 'namzu-cli')).toBeUndefined()
	})
	it('leaves the bundled row as it was when nothing newer is known', () => {
		expect(engineRowView({ ...namzu, installed: '49.1.1', latest: '49.1.1' })).toMatchObject({
			status: 'Up to date',
		})
	})
	it('renders in the list with no button', () => {
		const markup = renderToStaticMarkup(
			provided(
				controls(state(behind)),
				createElement(EngineUpdateRows, { target: { groupId: 'g1' } }),
			),
		)
		expect(markup).toContain('A newer version is available')
		expect(markup).toContain('The newest known is 51.0.1')
		expect(markup).not.toContain('aria-label="Update Namzu command line"')
		expect(markup).not.toContain('<code>')
	})
})

describe('what is behind', () => {
	it('still counts a program whose update failed while it is behind', () => {
		const failed = { ...codex, status: 'failed' as const }
		expect(availableEngineUpdates(state(failed))).toEqual([failed])
		expect(availableEngineUpdates(state({ ...failed, installed: '0.162.0' }))).toEqual([])
	})
	it('lists only the available ones and words the badge for them', () => {
		const behind = state(codex, second, namzu)
		expect(availableEngineUpdates(behind)).toEqual([codex])
		expect(engineBadge(behind)).toEqual({
			visible: true,
			label: 'Updates available for Codex CLI. Open Settings to update.',
			tooltip: 'Update available for Codex CLI',
		})
		expect(
			engineBadge(state(codex, { ...second, status: 'available', latest: '2.1.296' })),
		).toMatchObject({
			label: 'Updates available for Codex CLI and Claude Code. Open Settings to update.',
		})
		expect(engineBadge(state(second, namzu))).toEqual({ visible: false })
		expect(engineBadge(undefined)).toEqual({ visible: false })
	})
	it('announces a program once when it first falls behind, and again for a newer version', () => {
		expect(engineAnnouncement(state(second), state(codex))).toBe('Update available for Codex CLI.')
		expect(engineAnnouncement(state(codex), state(codex))).toBe('')
		expect(engineAnnouncement(state(codex), state({ ...codex, latest: '0.163.0' }))).toBe(
			'Update available for Codex CLI.',
		)
	})
	it('words the model popup note and the launch toast', () => {
		expect(engineUpdateNote(state(codex), 'codex-cli')).toBe('Update available (0.162.0)')
		expect(engineUpdateNote(state(codex), 'claude-code')).toBeUndefined()
		expect(engineUpdateNote(state(second), 'claude-code')).toBeUndefined()
		expect(engineUpdateNote(undefined, 'codex-cli')).toBeUndefined()
		expect(engineUpdateNote(state(codex), 'namzu')).toBeUndefined()
		expect(engineToastText({ name: 'Codex CLI', version: '0.162.0' })).toBe(
			'Codex CLI 0.162.0 is available',
		)
		expect(
			engineToastText([
				{ name: 'Codex CLI', version: '0.162.0' },
				{ name: 'Claude Code', version: '2.1.295' },
			]),
		).toBe('Updates available for Codex CLI and Claude Code')
	})
})

function controls(
	engines: EngineUpdatesState,
	over: Partial<EngineUpdatesControls> = {},
): EngineUpdatesControls {
	return {
		state: engines,
		check: vi.fn(),
		update: vi.fn(async () => ({ ok: true as const, tabId: 't' })),
		install: vi.fn(async () => ({ ok: true as const })),
		openUpdates: vi.fn(),
		registerOpenUpdates: vi.fn(() => () => undefined),
		...over,
	}
}
const provided = (
	value: EngineUpdatesControls | undefined,
	child: ReturnType<typeof createElement>,
) => createElement(EngineUpdatesContext.Provider, { value }, child)

describe('the rows in Settings', () => {
	const rows = (engines: EngineUpdatesControls | undefined) =>
		renderToStaticMarkup(
			provided(engines, createElement(EngineUpdateRows, { target: { groupId: 'g1' } })),
		)
	it('lists every program with its versions, state and an accessible Update button', () => {
		const markup = rows(controls(state(codex, second, namzu)))
		expect(markup).toContain('Programs Namzu works with')
		expect(markup).toContain('0.154.0 → 0.162.0')
		expect(markup).toContain('aria-label="Update Codex CLI"')
		expect(markup).toContain('The update runs in a terminal tab you can watch.')
		expect(markup).not.toContain('npm install')
		expect(markup).toContain('Up to date')
		expect(markup).toContain('Bundled with Namzu Desktop')
		expect(markup.match(/aria-label="Update /g)).toHaveLength(1)
	})
	it('shows Updating… as a disabled, busy button', () => {
		const markup = rows(controls(state({ ...codex, status: 'updating' })))
		expect(markup).toContain('aria-busy="true"')
		expect(markup).toContain('Updating…')
		expect(markup).not.toContain('aria-label="Update Codex CLI"')
	})
	it('keeps the person in Settings: a running update links to its terminal tab instead of jumping there', () => {
		const show = vi.fn()
		const running = { ...codex, status: 'updating' as const, tabId: 'tab-7' }
		const markup = renderToStaticMarkup(
			provided(
				controls(state(running)),
				createElement(EngineUpdateRows, { target: { groupId: 'g1', onShowOutput: show } }),
			),
		)
		expect(markup).toContain('Show terminal output')
		expect(markup).toContain('Updating…')
		// Without a place to show the output there is no link to nowhere.
		expect(rows(controls(state(running)))).not.toContain('Show terminal output')
	})
	it('offers no Update and no command for an install it does not know', () => {
		const markup = rows(
			controls(
				state({
					...codex,
					method: 'unknown',
					runnable: false,
					note: 'Namzu can’t tell how this was installed, so it won’t run the update. Update it the way you installed it.',
				}),
			),
		)
		expect(markup).not.toContain('Copy')
		expect(markup).not.toContain('aria-label="Update Codex CLI"')
		expect(markup).not.toContain('<code>')
		expect(markup).toContain('Update it the way you installed it')
	})
	it('renders nothing where the window has no engine updates', () => {
		expect(rows(undefined)).toBe('')
		expect(rows(controls(state()))).toBe('')
	})
})

describe('the rail badge for programs that are behind', () => {
	const rail = (
		engines: EngineUpdatesControls | undefined,
		update?: UpdateState,
		withOpen = true,
	) =>
		renderToStaticMarkup(
			provided(
				engines,
				createElement(NavigationRail, {
					section: 'home',
					onHome: () => {},
					onSettings: () => {},
					...(withOpen ? { onOpenUpdates: () => {} } : {}),
					update: update ? { state: update, onOpen: () => {}, onCheck: () => {} } : undefined,
				}),
			),
		)
	it('is a dot on the Settings gear, named in its label, when a program is behind', () => {
		const markup = rail(controls(state(codex)), { status: 'idle' })
		expect(markup).toContain(
			'aria-label="Settings. Updates available for Codex CLI. Open Settings to update."',
		)
		expect(markup).toContain('data-update="true"')
	})
	it('shows without an app updater at all', () => {
		expect(rail(controls(state(codex)))).toContain('data-update')
	})
	it('lets the app’s own restart keep priority', () => {
		const markup = rail(controls(state(codex)), { status: 'ready', version: '0.2.0' })
		expect(markup).toContain('Update ready. Restart Namzu to install version 0.2.0')
		expect(markup).not.toContain('Open Settings to update')
	})
	it('is absent when nothing is behind or there is nowhere to open', () => {
		expect(rail(controls(state(second, namzu)), { status: 'idle' })).not.toContain('data-update')
		expect(rail(controls(state(codex)), { status: 'idle' }, false)).not.toContain('data-update')
		expect(rail(undefined, { status: 'idle' })).not.toContain('data-update')
	})
})

describe('the engine view of the model popup', () => {
	const harness: HarnessView = {
		selected: 'namzu',
		locked: false,
		engines: [
			{ id: 'namzu', label: 'Namzu', available: true },
			{ id: 'codex-cli', label: 'Codex CLI', available: true },
			{ id: 'claude-code', label: 'Claude Code', available: true },
		],
	}
	it('adds a quiet Update available line under the engine that is behind, and only there', () => {
		const markup = renderToStaticMarkup(
			provided(
				controls(state(codex, second)),
				createElement(EnginePanel, {
					view: harness,
					backLabel: 'Models',
					busy: false,
					disabled: false,
					onBack: () => {},
					onSelect: () => {},
				}),
			),
		)
		expect(markup.match(/Update available \(0\.162\.0\)/g)).toHaveLength(1)
		expect(markup.indexOf('Update available')).toBeGreaterThan(markup.indexOf('Codex CLI'))
		expect(markup.indexOf('Update available')).toBeLessThan(markup.indexOf('Claude Code'))
	})
	it('marks the chip of an engine that is behind, for assistive technology too', () => {
		const chip = (engine: 'codex-cli' | 'claude-code') =>
			renderToStaticMarkup(
				provided(
					controls(state(codex, second)),
					createElement(EngineChip, {
						engine,
						label: engine === 'codex-cli' ? 'Codex CLI' : 'Claude Code',
						disabled: false,
						onClick: () => {},
					}),
				),
			)
		expect(chip('codex-cli')).toContain(
			'aria-label="Engine: Codex CLI. Update available (0.162.0)"',
		)
		expect(chip('codex-cli')).toContain('data-update="available"')
		expect(chip('claude-code')).toContain('aria-label="Engine: Claude Code"')
		expect(chip('claude-code')).not.toContain('data-update')
	})
})
