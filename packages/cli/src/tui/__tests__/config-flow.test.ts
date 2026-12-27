import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	deleteUserConfigValue,
	setUserConfigValue,
	userConfigPath,
} from '../../config/user-config.js'
import { trustDir } from '../../integrations/trust/store.js'
import {
	CONFIG_START,
	type ConfigFacts,
	type ConfigHost,
	type ConfigScreenState,
	configKey,
	configRows,
	visibleConfigRows,
} from '../config-flow.js'
import type { Panel } from '../panel.js'

let cwd: string
beforeEach(() => {
	cwd = mkdtempSync(join(tmpdir(), 'namzu-config-screen-'))
})
afterEach(() => {
	for (const path of [['tui', 'spinnerTips'], ['tui', 'notifications'], ['language'], ['fast']])
		deleteUserConfigValue(path)
	removeTempDir(cwd)
})

const facts = (live: ConfigFacts['live'] = {}): ConfigFacts => ({
	cwd,
	theme: 'Dark mode',
	model: 'a-model',
	effort: 'high',
	permissionMode: 'Plan (read-only)',
	provider: 'a-provider',
	web: 'no web search',
	statusLine: 'Default',
	title: 'Default',
	limits: 'Token budget: Unlimited',
	live,
})

function host() {
	const seen = {
		screens: [] as (ConfigScreenState | null)[],
		said: [] as string[],
		panels: [] as Panel[],
		questions: [] as Parameters<ConfigHost['ask']>[0][],
		commands: [] as [string, ConfigScreenState | undefined][],
		applied: [] as string[],
		tests: 0,
	}
	const value: ConfigHost = {
		cwd: () => cwd,
		profile: () => undefined,
		draw: (screen) => seen.screens.push(screen),
		say: (text) => seen.said.push(text),
		show: (panel) => {
			if (panel) seen.panels.push(panel)
		},
		ask: (question) => seen.questions.push(question),
		applied: (key) => seen.applied.push(key),
		testNotification: () => {
			seen.tests += 1
		},
		command: (command, back) => seen.commands.push([command, back]),
	}
	return { host: value, seen }
}

const row = (label: string, rows = configRows(facts())) => {
	const found = rows.find((one) => one.label === label)
	if (!found) throw new Error(`no row ${label}`)
	return found
}

/** Press Enter on the row of this name, on its own tab. */
function enterOn(label: string, to = host()) {
	const rows = configRows(facts())
	const { tab } = row(label, rows)
	const screen = { ...CONFIG_START, tab }
	const selected = visibleConfigRows(rows, screen).findIndex((one) => one.label === label)
	configKey(to.host, rows, { ...screen, selected }, '', { return: true })
	return to
}

const userFile = () => readFileSync(userConfigPath(), 'utf8')

describe('the rows', () => {
	it('show each setting with what it holds now, in tabs', () => {
		const rows = configRows(facts())
		expect([...new Set(rows.map((one) => one.tab))]).toEqual([
			'Look',
			'Notifications',
			'Input',
			'Conversation',
		])
		expect(row('Theme', rows).value).toBe('Dark mode ›')
		expect(row('Tips', rows).value).toBe('[x] On')
		expect(row('Wheel scroll distance', rows).value).toBe('3 ›')
		expect(row('Model', rows)).toMatchObject({
			value: 'a-model ›',
			description: 'a-provider · change model or provider.',
		})
		expect(row('Permission mode', rows).value).toBe('Plan (read-only) ›')
	})

	it('offers a test notification whether or not notifications are on, and saves nothing', () => {
		setUserConfigValue(['tui', 'notifications'], false)
		const rows = configRows(facts())
		expect(row('When to notify', rows)).toMatchObject({ value: 'Unavailable' })
		expect(row('When to notify', rows).action).toBeUndefined()

		const { seen } = enterOn('Try a notification')
		expect(seen.tests).toBe(1)
		expect(seen.screens.at(-1)).toMatchObject({ tab: 'Notifications' })
		expect(seen.applied).toEqual([])
		expect(seen.said).toEqual([])
	})

	it('keeps right-click paste a choice where it cannot paste, and says why', () => {
		const found = row(
			'Right-click paste',
			configRows({
				...facts(),
				pasteTerminal: {
					platform: 'linux',
					env: { SSH_TTY: '/dev/pts/0' },
					wsl: false,
					fullscreen: true,
					reports: true,
				},
			}),
		)
		expect(found.value).toBe('Auto · Unavailable ›')
		expect(found.description).toContain('SSH')
		expect(found.action).toMatchObject({ kind: 'choose', current: 'auto' })
	})

	it('take what the session holds over the file', () => {
		expect(row('Tips', configRows(facts({ 'tui.spinnerTips': false }))).value).toBe('[ ] Off')
	})

	it('say what overrules one, show the value in force and take no change', () => {
		const rows = configRows(facts(), { env: { NAMZU_AUTO_COMPACT_WINDOW: '123456' } })
		const window = row('Auto-compact window', rows)
		expect(window.value).toBe('123456')
		expect(window.description).toContain('NAMZU_AUTO_COMPACT_WINDOW')
		expect(window.action).toBeUndefined()
	})

	it('say what decides a setting that opens a screen of its own', () => {
		const rows = configRows(facts(), { env: { NAMZU_EFFORT_LEVEL: 'low' } })
		expect(row('Reasoning effort', rows).description).toContain('NAMZU_EFFORT_LEVEL')
	})

	it('count a project file only once its folder is trusted', () => {
		writeFileSync(join(cwd, 'namzu.config.json'), '{"tui":{"recap":false}}')
		expect(row('Recap when you return').value).toBe('[x] On')
		trustDir(cwd)
		const trusted = row('Recap when you return')
		expect(trusted.value).toBe('[ ] Off')
		expect(trusted.description).toContain('Set by this project')
	})
})

describe('search', () => {
	const found = (query: string) =>
		visibleConfigRows(configRows(facts()), { ...CONFIG_START, query }).map((one) => one.label)

	it('finds a setting of any tab by name, value or a word of its own', () => {
		expect(found('left arrow')).toEqual(['Left arrow opens agents'])
		expect(found('plan (read')).toEqual(['Permission mode'])
		expect(found('vim')).toContain('Editor mode')
		expect(found('clipboard')).toEqual([
			'Copy on select',
			'Always copy the whole reply',
			'Right-click paste',
		])
		// The name `namzu config` lists it under, and its key.
		expect(found('tips while working')).toEqual(['Tips'])
		expect(found('tui.spinnertips')).toEqual(['Tips'])
		expect(found('zzz')).toEqual([])
		// A row that opens a screen of its own is found by its setting's key too.
		expect(found('statusline')).toContain('Status line')
		expect(found('default reasoning effort')).toContain('Reasoning effort')
	})

	it('opens with /, takes typing and Space as text, and Esc leaves it before closing', () => {
		const rows = configRows(facts())
		const { host: to, seen } = host()
		configKey(to, rows, CONFIG_START, '/', {})
		expect(seen.screens.at(-1)).toMatchObject({ query: '' })
		configKey(to, rows, { ...CONFIG_START, query: 'on' }, ' ', {})
		expect(seen.screens.at(-1)).toMatchObject({ query: 'on ' })
		expect(seen.applied).toEqual([])
		configKey(to, rows, { ...CONFIG_START, query: 'on ' }, '', { backspace: true })
		expect(seen.screens.at(-1)).toMatchObject({ query: 'on' })
		configKey(to, rows, { ...CONFIG_START, query: 'on' }, '', { escape: true })
		expect(seen.screens.at(-1)).toMatchObject({ query: null })
		configKey(to, rows, CONFIG_START, '', { escape: true })
		expect(seen.screens.at(-1)).toBeNull()
	})
})

describe('keys', () => {
	it('move between tabs, both ways and around', () => {
		const rows = configRows(facts())
		const { host: to, seen } = host()
		configKey(to, rows, CONFIG_START, '', { leftArrow: true })
		expect(seen.screens.at(-1)?.tab).toBe('Conversation')
		configKey(to, rows, CONFIG_START, '', { tab: true })
		expect(seen.screens.at(-1)?.tab).toBe('Notifications')
		configKey(to, rows, CONFIG_START, '', { tab: true, shift: true })
		expect(seen.screens.at(-1)?.tab).toBe('Conversation')
	})

	it('Enter flips a switch, saves it and draws the screen again where it was', () => {
		const { seen } = enterOn('Tips')
		expect(userFile()).toContain('spinnerTips: false')
		expect(seen.said.at(-1)).toContain('Tips while working')
		// It takes hold in this terminal, so no restart is spoken of.
		expect(seen.said.at(-1)).not.toContain('next time')
		expect(seen.applied).toEqual(['tui.spinnerTips'])
		expect(seen.screens.at(-1)).toMatchObject({ tab: 'Look', selected: 2 })
	})

	it('asks before a change that needs it, and leaves the file alone on No', () => {
		const { seen } = enterOn('Fast mode')
		const confirm = seen.panels.at(-1)
		expect(confirm?.title).toBe('Change Fast mode?')
		expect(confirm?.values[0]).toBe('cancel')
		confirm?.choose('cancel')
		expect(seen.said.at(-1)).toBe('Not changed.')
		expect(seen.applied).toEqual([])
		confirm?.choose('change')
		expect(userFile()).toContain('fast: true')
	})

	it('asks for text, saves it, and leaves it alone when it is unchanged', () => {
		const { seen } = enterOn('Language')
		const question = seen.questions.at(-1)
		question?.answer('')
		expect(seen.applied).toEqual([])
		question?.answer('Turkish')
		expect(userFile()).toContain('language: Turkish')
		expect(row('Language').value).toBe('Turkish ›')
	})

	it('switches each notification event on its own, and the last one off turns them off', () => {
		const { seen } = enterOn('Notifications')
		expect(seen.panels.at(-1)?.options[0]?.label).toBe('[x] Turn finished')
		seen.panels.at(-1)?.choose('turn-settled')
		expect(seen.panels.at(-1)?.options[0]?.label).toBe('[ ] Turn finished')
		seen.panels.at(-1)?.choose('approval-required')
		seen.panels.at(-1)?.choose('idle-prompt')
		expect(userFile()).toContain('notifications: false')
		expect(row('Notification method')).toMatchObject({ value: 'Unavailable' })
	})

	it('opens the screen behind a row and says whether to come back', () => {
		const theme = enterOn('Theme')
		expect(theme.seen.screens).toEqual([null])
		expect(theme.seen.commands).toEqual([['theme', expect.objectContaining({ tab: 'Look' })]])
		expect(enterOn('Model').seen.commands).toEqual([['model', expect.anything()]])
		expect(enterOn('Setting sources').seen.commands).toEqual([['config sources', undefined]])
	})
})

it('leaves the list of events as it was when a change to it could not be saved', () => {
	const to = enterOn('Notifications')
	writeFileSync(userConfigPath(), 'tui: [\n')
	try {
		const before = to.seen.panels.at(-1)
		if (!before) throw new Error('no list of events')
		const value = before.values[0] as string
		before.choose(value)
		expect(to.seen.panels.at(-1)?.options[0]?.label).toBe(before.options[0]?.label)
	} finally {
		writeFileSync(userConfigPath(), '')
	}
})
