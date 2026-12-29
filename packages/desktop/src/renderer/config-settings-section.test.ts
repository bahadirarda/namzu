import { fileURLToPath } from 'node:url'
import { act, createElement, useEffect } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
	type ConfigSettingDescriptor,
	type ConfigSettingsView,
	readConfigSettingsView,
} from '../shared/config-settings-protocol.js'
import { actsOnlyInTerminal, pageHeadings } from '../shared/settings-placement.js'
import { modelOptionRows } from './config-settings-lists.js'
import {
	type CONFIG_GROUP_SECTIONS,
	OWN_ROW_CONFIG_PATHS,
	configPlacement,
	configRowRuns,
	configSearchEntries,
	configSettingId,
	confirmationCopy,
	defaultToggle,
	numberFromText,
} from './config-settings-model.js'
import { ConfigSettingsGroup } from './config-settings-section.js'
import { searchSettings } from './settings-model.js'
import { type ConfigSettingsControls, readModelChoices } from './use-config-settings.js'

const view: ConfigSettingsView = {
	file: '/x/config.yaml',
	descriptors: [
		{
			path: 'limits.doneGate',
			label: 'Check before finishing',
			description: 'Check once.',
			section: 'agent',
			control: { kind: 'toggle' },
			defaultText: 'on',
		},
		{
			path: 'limits.maxIterations',
			label: 'Most steps per task',
			description: '0 means no limit.',
			section: 'agent',
			control: { kind: 'number', min: 0 },
			defaultText: 'no limit',
		},
		{
			path: 'format',
			label: 'Output format',
			description: 'How results print.',
			section: 'agent',
			control: {
				kind: 'select',
				options: [
					{ value: 'text', label: 'text' },
					{ value: 'json', label: 'json' },
				],
			},
		},
		{
			path: 'answers.shape',
			label: 'Answer shape',
			description: 'How answers are shaped.',
			section: 'agent',
			control: {
				kind: 'select',
				options: [{ value: 'short', label: 'short' }],
			},
		},
		{
			path: 'permissions',
			label: 'Permission rules',
			description: 'Allow or deny.',
			section: 'agent',
			control: { kind: 'json', example: '{}' },
		},
		{
			path: 'mcpServers',
			label: 'Connected servers',
			description: 'Edit in the file.',
			section: 'agent',
			control: { kind: 'file-only' },
		},
		{
			path: 'tui.mouse',
			label: 'Mouse',
			description: 'full or off',
			section: 'terminal',
			control: { kind: 'select', options: [{ value: 'full', label: 'full' }] },
		},
	],
	settings: [
		{ path: 'limits.maxIterations', set: true, value: 7 },
		{ path: 'mcpServers', set: true },
	],
}

const controls = (over: Partial<ConfigSettingsControls> = {}): ConfigSettingsControls => ({
	view,
	loadError: '',
	loading: false,
	reload: () => {},
	resets: {},
	discard: () => {},
	errors: {},
	change: vi.fn(async () => true),
	confirmation: undefined,
	confirm: vi.fn(),
	dismiss: vi.fn(),
	...over,
})
/** Every page the view's rows land on, drawn one after the other: where a row sits is the placement table's business. */
const html = (_page: string, config = controls()) =>
	[...new Set((config.view?.descriptors ?? []).map((d) => configPlacement(d).section))]
		.concat(config.view ? [] : ['your-namzu' as const])
		.map((section) => renderToStaticMarkup(createElement(ConfigSettingsGroup, { section, config })))
		.join('')

/** What the closed drop-down of that name shows: its choices are drawn only once it is open. */
const chosen = (markup: string, label: string) =>
	new RegExp(`<button[^>]*aria-label="${label}"[^>]*><span[^>]*>([^<]*)</span>`).exec(markup)?.[1]

describe('engine settings in the page', () => {
	it('draws each control the engine describes, with a one-line description', () => {
		const out = html('your-namzu')
		expect(out).toContain('role="switch"')
		expect(out).toContain('type="number"')
		expect(out).toContain('value="7"')
		expect(chosen(out, 'Answer shape')).toBe('Default')
		// Owner decision (2026-12-06): a long text is a summary with Edit, never an open box.
		expect(out).not.toContain('<textarea')
		expect(out).toContain('aria-label="Edit Permission rules"')
		expect(out).toContain('Check once.')
		// A switch shows no default line; the page does not repeat it under every row.
		expect(out).not.toContain('Default: on.')
		// A row of another page is not drawn on this one.
		expect(
			renderToStaticMarkup(
				createElement(ConfigSettingsGroup, {
					section: 'plugins',
					config: controls(),
				}),
			),
		).not.toContain('Mouse')
		// .changeset/desktop-settings-show-what-acts.md: nothing that acts only in the terminal app.
		expect(out).not.toContain('Output format')
		expect(out).not.toContain('Mouse')
	})

	it('shows a file-only setting as set or not, never its value', () => {
		const out = html('your-namzu')
		expect(out).toContain('Set in your config file')
		expect(out).not.toContain('<textarea aria-label="Connected servers"')
	})

	it('keeps optional help searchable and leaves permission and unknown warnings visible', () => {
		const toggle: ConfigSettingDescriptor = {
			path: 'statusMarks',
			label: 'Label conversations by status',
			description: 'Shows unread conversations.',
			control: { kind: 'toggle' },
			section: 'appearance',
		}
		const settings: ConfigSettingsView = {
			file: '/x/config.yaml',
			settings: [],
			descriptors: [
				toggle,
				{
					...toggle,
					path: 'computerUse.enabled',
					description: 'Controls your computer.',
				},
				{
					...toggle,
					path: 'future.approval',
					description: 'Needs approval.',
					confirm: 'Allow?',
				},
				{ ...toggle, path: 'future', description: 'A newer engine warning.' },
			],
		}
		const out = html('appearance', controls({ view: settings }))
		// Every sentence stays in view: no help button hides one.
		expect(out).not.toContain('aria-label="About Label conversations by status"')
		expect(out).toContain('<p>Shows unread conversations.</p>')
		expect(out).toContain('<p>Controls your computer.</p>')
		expect(out).toContain('<p>Needs approval.</p>')
		expect(out).toContain('<p>A newer engine warning.</p>')
		expect(searchSettings('unread', configSearchEntries(settings)).map((hit) => hit.id)).toContain(
			configSettingId('statusMarks'),
		)
	})

	it('offers to go back to the default only for a saved value', () => {
		const out = html('your-namzu')
		// A row with nothing saved draws no reset icon; only the saved one has it.
		const live = out.match(/<button[^>]*aria-label="Use the default for[^"]*"/g)
		expect(live?.length).toBe(1)
		expect(live?.[0]).toContain('Use the default for Most steps per task')
		expect(live?.[0]).toContain('settings-reset')
		expect(out).not.toContain('data-idle')
	})

	it('shows the engine error under the field that caused it', () => {
		const out = html(
			'your-namzu',
			controls({
				errors: { 'limits.maxIterations': 'must be a whole number' },
			}),
		)
		expect(out).toContain('role="alert"')
		expect(out).toContain('must be a whole number')
	})

	it('words the confirmation from the engine sentence', () => {
		expect(
			confirmationCopy({ path: 'computer.mouse', value: true, message: 'Mouse changes.' }),
		).toEqual({
			title: 'Change this setting?',
			description: 'Mouse changes.',
			confirm: 'Change it',
			cancel: 'Cancel',
			tone: 'default',
		})
	})

	it('draws nothing before the engine answers', () => {
		expect(html('your-namzu', controls({ view: undefined }))).toBe('')
	})

	it('is found by search', () => {
		const found = searchSettings('steps', configSearchEntries(view))
		expect(found.map((e) => e.id)).toEqual([configSettingId('limits.maxIterations')])
	})
})

describe('a row another layer decides', () => {
	const withState = (state: ConfigSettingsView['settings'][number]) => {
		const rest = view.settings.filter((s) => s.path !== state.path)
		const next = { ...view, settings: [...rest, state] }
		return html('your-namzu', controls({ view: next }))
	}
	const row = (out: string, label: string) => {
		const at = out.indexOf(`aria-label="${label}"`)
		return out.slice(Math.max(0, at - 300), at + 700)
	}

	it('shows the environment value, says so, and turns the control off', () => {
		const out = withState({
			path: 'limits.maxIterations',
			set: true,
			value: 7,
			layer: 'env',
			effective: 99,
			env: { variable: 'NAMZU_MAX_ITERATIONS', value: '99' },
		})
		expect(out).toContain('value="99"')
		expect(out).not.toContain('value="7"')
		expect(out).toContain('Set by an environment variable (NAMZU_MAX_ITERATIONS).')
		expect(out).toContain('<fieldset disabled=""')
		// The saved value stays removable, and the button says it removes it.
		expect(out).toContain('Remove your saved value for Most steps per task')
		expect(out).toContain('Remove my saved value')
		expect(out).not.toContain('Use the default for Most steps per task')
	})

	it('says it is the project or the administrator, with no saved value to go back to', () => {
		const project = withState({
			path: 'limits.maxIterations',
			set: false,
			layer: 'project',
			effective: 4,
		})
		expect(project).toContain('Set by this project, so it cannot be changed here.')
		expect(project).toContain('value="4"')
		const managed = withState({
			path: 'limits.doneGate',
			set: false,
			layer: 'managed',
			effective: false,
		})
		expect(managed).toContain('Set by your administrator, so it cannot be changed here.')
		expect(row(managed, 'Check before finishing')).toContain('aria-checked="false"')
	})

	it('leaves a row alone when the user file decides, and under an engine that does not say', () => {
		const out = html('your-namzu')
		expect(out).not.toContain('<fieldset disabled')
		expect(out).not.toContain('Set by ')
	})

	it('keeps the old environment sentence for an engine that sends only the variable', () => {
		const out = withState({
			path: 'limits.maxIterations',
			set: true,
			value: 7,
			env: { variable: 'NAMZU_X', value: '3' },
		})
		expect(out).toContain('NAMZU_X is set to 3')
		expect(out).not.toContain('<fieldset disabled')
	})
})

describe('helpers', () => {
	it('reads the default of a switch from its words', () => {
		expect(defaultToggle(view.descriptors[0]!)).toBe(true)
		expect(defaultToggle(view.descriptors[1]!)).toBe(false)
	})
	it('checks a number before it is sent', () => {
		expect(numberFromText('', {})).toEqual({ error: 'Enter a number.' })
		expect(numberFromText('x', {})).toEqual({ error: 'Enter a number.' })
		expect(numberFromText('1', { min: 2 })).toEqual({
			error: 'Enter 2 or more.',
		})
		expect(numberFromText('17', { max: 16 })).toEqual({
			error: 'Enter 16 or less.',
		})
		expect(numberFromText(' 8 ', { min: 2, max: 16 })).toEqual({ value: 8 })
	})
})

describe('what every page with engine rows says when the list is not there', () => {
	const failed = controls({
		view: undefined,
		loadError: 'Could not read your settings.',
	})
	it('shows the plain message and a Try again button on every page, not a blank one', () => {
		for (const section of [
			'general',
			'models',
			'your-namzu',
			'capabilities',
			'projects',
			'terminal',
		] as const) {
			const markup = renderToStaticMarkup(
				createElement(ConfigSettingsGroup, { section, config: failed }),
			)
			expect(markup, section).toContain('Could not read your settings.')
			expect(markup, section).toContain('Try again')
		}
	})
	it('says it is reading while the first read is out, and nothing when there is no engine', () => {
		const reading = renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section: 'capabilities',
				config: controls({ view: undefined, loading: true }),
			}),
		)
		expect(reading).toContain('Reading your settings')
		expect(
			renderToStaticMarkup(
				createElement(ConfigSettingsGroup, {
					section: 'capabilities',
					config: controls({ view: undefined }),
				}),
			),
		).toBe('')
	})
})

describe('search offers only rows the page draws', () => {
	const wide: ConfigSettingsView = {
		file: '/x/config.yaml',
		descriptors: [
			...view.descriptors,
			{
				path: 'mcpServers',
				label: 'Connected servers',
				description: 'Servers.',
				section: 'tools',
				control: { kind: 'file-only' },
			},
			{
				path: 'disableHooks',
				label: 'Turn off hooks',
				description: 'Do not run hooks.',
				section: 'tools',
				control: { kind: 'toggle' },
			},
			{
				path: 'hooks',
				label: 'Hooks',
				description: 'Edit them in the config file.',
				section: 'tools',
				control: { kind: 'file-only' },
			},
		],
		settings: [],
	}
	it('leaves out the rows Desktop draws as its own, and points the words at them', () => {
		const ids = configSearchEntries(wide).map((entry) => entry.id)
		expect(ids).not.toContain('cfg-mcpServers')
		expect(ids).not.toContain('cfg-disableHooks')
		expect(ids).not.toContain('cfg-hooks')
		const found = (query: string) => searchSettings(query).map((entry) => entry.id)
		expect(found('connected servers')).toContain('mcpServers')
		expect(found('turn off hooks')).toContain('runHooks')
		expect(found('hooks').filter((id) => id === 'hooks')).toHaveLength(1)
	})
	it('finds the graphics card and the engine switch', () => {
		expect(searchSettings('graphics').map((entry) => entry.id)).toContain('hardware-acceleration')
		expect(searchSettings('keep engine').map((entry) => entry.id)).toContain('keep-engine')
	})
})

describe('headings inside a section', () => {
	const row = (path: string, group?: string, groupLabel?: string) => ({
		path,
		label: path,
		description: path,
		section: 'terminal' as const,
		control: { kind: 'toggle' as const },
		...(group ? { group, groupLabel } : {}),
	})
	const grouped: ConfigSettingsView = {
		file: '/x/config.yaml',
		descriptors: [
			row('fresh.mouse', 'terminal-app', 'Terminal app'),
			row('fresh.sound', 'terminal-app', 'Terminal app'),
			row('fresh.format', 'command-line', 'Command line'),
			row('fresh.quiet', 'command-line', 'Command line'),
		],
		settings: [],
	}
	const markup = (view: ConfigSettingsView | undefined = grouped) =>
		renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section: 'terminal',
				config: controls({ view }),
			}),
		)

	it('draws one heading over each group, in the order the engine lists them (rows the placement table has not met), rows beneath', () => {
		const out = markup()
		const headings = [...out.matchAll(/<h2 class="settings-section-title">([^<]+)<\/h2>/g)].map(
			(match) => match[1],
		)
		expect(headings).toEqual(['Terminal app', 'Command line'])
		expect(out.indexOf('Terminal app')).toBeLessThan(out.indexOf('id="setting-cfg-fresh-mouse"'))
		expect(out.indexOf('id="setting-cfg-fresh-sound"')).toBeLessThan(out.indexOf('Command line'))
		expect(out.indexOf('Command line')).toBeLessThan(out.indexOf('id="setting-cfg-fresh-format"'))
	})

	it('draws a row with no group above the groups and an older engine with no headings at all', () => {
		const runs = configRowRuns([
			row('fresh.mouse', 'terminal-app', 'Terminal app'),
			row('limits.x'),
		] as never)
		expect(runs.map((run) => run.heading)).toEqual([undefined, 'Terminal app'])
		const old = markup({
			...grouped,
			descriptors: grouped.descriptors.map(({ group, groupLabel, ...rest }) => rest),
		})
		expect(old).not.toContain('settings-section-title')
		expect(old).toContain('id="setting-cfg-fresh-format"')
	})

	it('reads a group only when the engine sent its words with it', () => {
		const read = readConfigSettingsView({
			file: '/x',
			settings: [],
			descriptors: [
				{ ...row('a', 'command-line', 'Command line') },
				{ ...row('b'), group: 'command-line' },
			],
		})
		expect(read.descriptors[0]).toMatchObject({
			group: 'command-line',
			groupLabel: 'Command line',
		})
		expect(read.descriptors[1]).not.toHaveProperty('group')
	})
})

/** The engine's own list, read as Desktop reads it from the wire. */
const CLI_DESCRIPTORS = fileURLToPath(
	new URL('../../../cli/src/config/settings-descriptors.ts', import.meta.url),
)
const CLI_SETTINGS = fileURLToPath(
	new URL('../../../cli/src/config/desktop-settings.ts', import.meta.url),
)

// The first import loads the engine's config loader through its source, which is slow I/O on a loaded runner
// (about 20 s when the whole suite runs at once). It is paid once, here, so whichever test would have run first
// does not carry it inside its own limit; every later import is the cached module.
const SLOW_IMPORT_MS = 30_000
beforeAll(async () => {
	await import(/* @vite-ignore */ CLI_DESCRIPTORS)
	await import(/* @vite-ignore */ CLI_SETTINGS)
}, 120_000)

describe('the real engine list, section by section', () => {
	const real = async (): Promise<ConfigSettingsView> => {
		const { SETTING_DESCRIPTORS } = (await import(/* @vite-ignore */ CLI_DESCRIPTORS)) as {
			SETTING_DESCRIPTORS: readonly { path: string }[]
		}
		const { withDefaultText } = (await import(/* @vite-ignore */ CLI_SETTINGS)) as {
			withDefaultText: (entry: unknown) => unknown
		}
		return readConfigSettingsView(
			JSON.parse(
				JSON.stringify({
					file: '/x/config.yaml',
					settings: [],
					descriptors: SETTING_DESCRIPTORS.map(withDefaultText),
				}),
			),
		)
	}
	const draw = (view: ConfigSettingsView, section: (typeof CONFIG_GROUP_SECTIONS)[number]) =>
		renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section,
				config: controls({ view }),
				omit: section === 'plugins' || section === 'projects' ? OWN_ROW_CONFIG_PATHS : undefined,
			}),
		)

	it(
		'lands every search hit on a drawn row in the section the hit names',
		async () => {
			const view = await real()
			const pages = new Map<string, string>()
			const hits = configSearchEntries(view)
			expect(hits.length).toBeGreaterThan(50)
			for (const hit of hits) {
				if (!pages.has(hit.section)) pages.set(hit.section, draw(view, hit.section))
				expect(pages.get(hit.section), `${hit.id} in ${hit.section}`).toContain(
					`id="setting-${hit.id}"`,
				)
			}
		},
		SLOW_IMPORT_MS,
	)

	// .changeset/desktop-settings-show-what-acts.md: the terminal app and the command line keep theirs.
	it(
		'draws no row, and offers no search hit, for what acts only in the terminal',
		async () => {
			const view = await real()
			const terminalOnly = view.descriptors.filter((d) => actsOnlyInTerminal(d.path))
			expect(terminalOnly.map((d) => d.path)).toEqual(
				expect.arrayContaining(['updates.auto', 'format', 'tui.theme', 'statusLine']),
			)
			const pages = [...new Set(view.descriptors.map((d) => configPlacement(d).section))]
				.map((section) => draw(view, section as (typeof CONFIG_GROUP_SECTIONS)[number]))
				.join('')
			const hits = new Set(configSearchEntries(view).map((entry) => entry.id))
			for (const { path } of terminalOnly) {
				expect(pages, path).not.toContain(`id="setting-${configSettingId(path)}"`)
				expect(hits.has(configSettingId(path)), path).toBe(false)
			}
		},
		SLOW_IMPORT_MS,
	)

	it(
		'puts each row on the page and under the heading the placement table gives it',
		async () => {
			const view = await real()
			const where = new Map(view.descriptors.map((d) => [d.path, d]))
			const check = (path: string, section: string, heading: string) => {
				const d = where.get(path)
				expect(d, path).toBeDefined()
				const placed = configPlacement(d as ConfigSettingDescriptor)
				expect(placed.section, path).toBe(section)
				expect(placed.heading, path).toBe(heading)
			}
			check('browser.enabled', 'capabilities', 'Web and browser')
			check('computerUse.deniedApps', 'computer-use', 'App permissions')
			check('computerUse.model', 'computer-use', 'Models and diagnostics')
			check('permissions.allowBypassMode', 'projects', 'Permissions')
			check('codeAnalysis.enabled', 'capabilities', 'Code tools')
			check('plugins.enabled', 'plugins', 'Plugins')
			check('network.enabled', 'capabilities', 'Your Namzu network')
			check('telemetry.otlp.endpoint', 'privacy', 'Traces')
			check('memory.recall', 'your-namzu', 'Memory')
			// The browser switch leads the browser rows.
			const page = draw(view, 'capabilities')
			expect(page.indexOf('id="setting-cfg-browser-enabled"')).toBeLessThan(
				page.indexOf('id="setting-cfg-browser-defaultProfile"'),
			)
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws the app’s own rows right after the engine’s rows of the same heading, the heading said once',
		async () => {
			const view = await real()
			const page = renderToStaticMarkup(
				createElement(ConfigSettingsGroup, {
					section: 'capabilities',
					config: controls({ view }),
					blocks: [
						{
							heading: 'Web and browser',
							after: createElement('div', { id: 'setting-own-browser-row' }),
						},
					],
				}),
			)
			const own = page.indexOf('id="setting-own-browser-row"')
			expect(own).toBeGreaterThan(page.indexOf('id="setting-cfg-browser-signInDetection"'))
			expect(page.match(/>Web and browser</g)).toHaveLength(1)
			// Code tools follows the browser controls on the Capabilities page.
			expect(page.indexOf('>Code tools<')).toBeGreaterThan(own)
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws the headings of each page in the order the placement table lists them',
		async () => {
			const view = await real()
			const headings = (section: (typeof CONFIG_GROUP_SECTIONS)[number]) =>
				[...draw(view, section).matchAll(/<h2 class="settings-section-title">([^<]+)<\/h2>/g)].map(
					(match) => match[1],
				)
			// The Terminal page holds only this app's terminal tabs, drawn outside the engine's list.
			expect(headings('terminal')).toEqual([])
			expect(headings('privacy')).toEqual(['History', 'Saved conversations', 'Traces'])
			expect(headings('desktop')).toEqual([])
			// The floating bar is drawn by the Desktop page, outside the engine's list.
			// The Namzu network is the terminal app's: its rows and so its heading are not drawn here.
			expect(pageHeadings('capabilities')).toContain('Your Namzu network')
			expect(headings('capabilities')).toEqual(
				pageHeadings('capabilities').filter((heading) => heading !== 'Your Namzu network'),
			)
			expect(headings('computer-use')).toEqual(['App permissions', 'Models and diagnostics'])
		},
		SLOW_IMPORT_MS,
	)
})

describe('the typed list and map rows, drawn from the real engine list', () => {
	/**
	 * `unlisted`: a row that acts only in the terminal app, given a path this app has not met, so
	 * that its typed control is still drawn as a newer engine's row of that kind would be.
	 */
	const drawReal = async (
		section: 'terminal' | 'capabilities' | 'computer-use' | 'privacy' | 'notifications',
		unlisted?: string,
	) => {
		const { SETTING_DESCRIPTORS } = (await import(/* @vite-ignore */ CLI_DESCRIPTORS)) as {
			SETTING_DESCRIPTORS: readonly { path: string }[]
		}
		const { withDefaultText } = (await import(/* @vite-ignore */ CLI_SETTINGS)) as {
			withDefaultText: (entry: unknown) => unknown
		}
		const view = readConfigSettingsView(
			JSON.parse(
				JSON.stringify({
					file: '/x/config.yaml',
					settings: [],
					descriptors: SETTING_DESCRIPTORS.map((entry) =>
						withDefaultText(
							entry.path === unlisted ? { ...entry, path: `newer.${entry.path}` } : entry,
						),
					),
				}),
			),
		)
		const renamed = view.descriptors.find((d) => d.path === `newer.${unlisted}`)
		return renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section: renamed ? configPlacement(renamed).section : section,
				config: controls({ view }),
			}),
		)
	}
	const row = (page: string, path: string) => {
		const start = page.indexOf(`id="setting-${configSettingId(path)}"`)
		expect(start, path).toBeGreaterThan(-1)
		const next = page.indexOf('<div id="setting-', start + 10)
		return page.slice(start, next === -1 ? undefined : next)
	}

	it(
		'offers the computer task routing choices only on the model selector',
		async () => {
			const page = await drawReal('computer-use')
			const selector = row(page, 'computerUse.model')
			for (const mode of ['decision', 'auto', 'same']) {
				expect(selector).toContain(`<option value="${mode}">`)
			}
			// The empty box says which model is used until one is named.
			for (const [key, used] of [
				['fastModel', 'the provider&#x27;s fast model'],
				['reasoningModel', 'the conversation model'],
			] as const) {
				const input = row(page, `computerUse.${key}`)
				expect(input).toContain(`placeholder="${used}"`)
				expect(input).not.toContain('<option value="decision">')
			}
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws four event checks and no switch of its own, and says what the idle one is',
		async () => {
			const html = row(
				await drawReal('notifications', 'tui.notifications'),
				'newer.tui.notifications',
			)
			// None ticked is off, so a separate switch would only repeat the checks.
			expect(html).not.toContain('role="switch"')
			expect(html.match(/type="checkbox"/g)?.length).toBe(4)
			expect(html).toContain('Waiting for you')
			expect(html).toContain('minute of quiet')
			expect(html).toContain('Sent by Namzu')
			expect(html).toContain('one-line notice when a long task is done')
			expect(html).not.toContain('<textarea')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws the workspaces key as a pick with the default named and no refused key',
		async () => {
			const html = row(
				await drawReal('terminal', 'tui.workspacesPrefix'),
				'newer.tui.workspacesPrefix',
			)
			expect(chosen(html, 'Workspace shortcut key')).toBe('Ctrl+B')
			const { SETTING_DESCRIPTORS } = (await import(/* @vite-ignore */ CLI_DESCRIPTORS)) as {
				SETTING_DESCRIPTORS: readonly {
					path: string
					control: { options?: readonly { value: string }[] }
				}[]
			}
			const keys = SETTING_DESCRIPTORS.find(
				(d) => d.path === 'tui.workspacesPrefix',
			)?.control.options?.map((option) => option.value)
			expect(keys).toContain('ctrl+space')
			for (const refused of ['ctrl+c', 'ctrl+d', 'ctrl+z', 'ctrl+i', 'ctrl+m'])
				expect(keys).not.toContain(refused)
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws one Arm, Suggest, Off choice per trigger with its default marked',
		async () => {
			const html = row(
				await drawReal('terminal', 'composerTriggers.builtin'),
				'newer.composerTriggers.builtin',
			)
			expect(html.match(/role="combobox"/g)?.length).toBe(5)
			for (const [name, choice] of [
				['Hypermode', 'Arm'],
				['Workflow', 'Arm'],
				['Save as skill', 'Arm'],
				['Schedule', 'Suggest'],
				['Maximum effort', 'Arm'],
			] as const)
				expect(chosen(html, name), name).toBe(choice)
			// The choices show the default; no line under the row says it again.
			expect(html).not.toContain('Default:')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws the screens with the engine default ticked and a place for tools',
		async () => {
			const html = row(await drawReal('capabilities'), 'toolResultScreens')
			expect(html).toContain('Repeats the request')
			expect(html).toContain('Hidden instructions')
			expect(html).toContain('Tools that may repeat the request')
			expect(html.match(/checked=""/g)?.length).toBe(1)
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws every saved event type ticked while the key is absent, and the switch for secrets on',
		async () => {
			const page = await drawReal('privacy')
			const events = row(page, 'telemetry.sessionExport.eventTypes')
			const boxes = events.match(/type="checkbox"/g)?.length ?? 0
			expect(boxes).toBeGreaterThan(40)
			expect(events.match(/checked=""/g)?.length).toBe(boxes)
			expect(events).not.toContain('Default:')
			expect(events).not.toContain('<textarea')
			const secrets = row(page, 'telemetry.sessionExport.redactors')
			expect(secrets).toContain('role="switch"')
			expect(secrets).toContain('checked=""')
		},
		SLOW_IMPORT_MS,
	)
})

describe('the extra folders and the turned-off skills, drawn from the real engine list', () => {
	const drawReal = async (
		section: 'projects' | 'your-namzu' | 'plugins',
		over: Partial<ConfigSettingsControls> = {},
		settings: ConfigSettingsView['settings'] = [],
	) => {
		const { SETTING_DESCRIPTORS } = (await import(/* @vite-ignore */ CLI_DESCRIPTORS)) as {
			SETTING_DESCRIPTORS: readonly { path: string }[]
		}
		const { withDefaultText } = (await import(/* @vite-ignore */ CLI_SETTINGS)) as {
			withDefaultText: (entry: unknown) => unknown
		}
		const real = readConfigSettingsView(
			JSON.parse(
				JSON.stringify({
					file: '/x/config.yaml',
					settings,
					descriptors: SETTING_DESCRIPTORS.map(withDefaultText),
				}),
			),
		)
		return renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section,
				config: controls({ view: real, ...over }),
			}),
		)
	}
	const row = (page: string, path: string) => {
		const start = page.indexOf(`id="setting-${configSettingId(path)}"`)
		expect(start, path).toBeGreaterThan(-1)
		const next = page.indexOf('<div id="setting-', start + 10)
		return page.slice(start, next === -1 ? undefined : next)
	}
	const tools = {
		pickFolder: async () => '/x',
		existingFolders: async (paths: string[]) => paths,
		installedSkills: async () => ({ skills: [] }),
	}

	it(
		'draws the folders as lines with Remove and an Add folder button, never a JSON box',
		async () => {
			const html = row(
				await drawReal('projects', { tools }, [
					{
						path: 'additionalDirectories',
						set: true,
						value: ['/data/a', '/data/b'],
					},
				]),
				'additionalDirectories',
			)
			expect(html).toContain('/data/a')
			expect(html).toContain('/data/b')
			expect(html.match(/>Remove</g)?.length).toBe(2)
			expect(html).toContain('Add folder')
			expect(html).not.toContain('<textarea')
			expect(html).toContain('Use the default for')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws prose a person writes as a summary with Edit, and a short text as one line',
		async () => {
			const style = row(
				await drawReal('your-namzu', {}, [
					{
						path: 'outputStyle',
						set: true,
						value: 'Short, plain sentences.\nNo headings.',
					},
				]),
				'outputStyle',
			)
			// Owner decision (2026-12-06): no text box stays open in the page; the row shows the text
			// shortened to one line with an Edit button, and the box opens in a dialog.
			expect(style).not.toContain('<textarea')
			expect(style).toContain('aria-label="Edit Output style"')
			expect(style).toContain('Short, plain sentences. No headings.')
			const prefix = row(await drawReal('projects', { tools }), 'worktrees.branchPrefix')
			expect(prefix).not.toContain('<textarea')
			expect(prefix).toContain('type="text"')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'says there are none by default, and types a folder only where there is no picker',
		async () => {
			const withPicker = row(await drawReal('projects', { tools }), 'additionalDirectories')
			expect(withPicker).toContain('No extra folders.')
			// The empty list says it is empty; no default line repeats that under it.
			expect(withPicker).not.toContain('Default · None')
			const typed = row(await drawReal('projects', { tools: {} }), 'additionalDirectories')
			// Owner decision (2026-12-06): the add box is a button that opens a dialog.
			expect(typed).toContain('aria-label="Add folder"')
			expect(typed).not.toContain('type="text"')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws the skills row from the engine’s list, and keeps the typed list where it has none',
		async () => {
			const reading = row(await drawReal('plugins', { tools }), 'skills.disabled')
			expect(reading).toContain('Reading the installed skills')
			expect(reading).not.toContain('<textarea')
			const typed = row(await drawReal('plugins', { tools: {} }), 'skills.disabled')
			expect(typed).toContain('aria-label="Add skill name"')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'no longer draws any of the three as a raw JSON box',
		async () => {
			const projects = await drawReal('projects', { tools })
			const agent = await drawReal('plugins', { tools })
			expect(row(projects, 'additionalDirectories')).not.toContain('<textarea')
			expect(row(agent, 'skills.disabled')).not.toContain('<textarea')
			expect(projects).not.toContain('id="setting-cfg-mcpServers"')
		},
		SLOW_IMPORT_MS,
	)
})

describe('the model rows, drawn from the real engine list', () => {
	const drawModels = async (
		settings: ConfigSettingsView['settings'] = [],
		over: Partial<ConfigSettingsControls> = {},
	) => {
		const { SETTING_DESCRIPTORS } = (await import(/* @vite-ignore */ CLI_DESCRIPTORS)) as {
			SETTING_DESCRIPTORS: readonly { path: string }[]
		}
		const { withDefaultText } = (await import(/* @vite-ignore */ CLI_SETTINGS)) as {
			withDefaultText: (entry: unknown) => unknown
		}
		const real = readConfigSettingsView(
			JSON.parse(
				JSON.stringify({
					file: '/x/config.yaml',
					settings,
					descriptors: SETTING_DESCRIPTORS.map(withDefaultText),
				}),
			),
		)
		// The reviewer's rules are Auto mode, on the Projects page; the rest are on Models.
		return (['models', 'projects'] as const)
			.map((section) =>
				renderToStaticMarkup(
					createElement(ConfigSettingsGroup, {
						section,
						config: controls({ view: real, ...over }),
					}),
				),
			)
			.join('')
	}
	const row = (page: string, path: string) => {
		const start = page.indexOf(`id="setting-${configSettingId(path)}"`)
		expect(start, path).toBeGreaterThan(-1)
		const next = page.indexOf('<div id="setting-', start + 10)
		return page.slice(start, next === -1 ? undefined : next)
	}

	it(
		'draws the small model as a text box that offers models, with no JSON box',
		async () => {
			const html = row(await drawModels(), 'smallModel')
			expect(html).toContain('aria-label="Model for quick tasks"')
			expect(html).toContain('list="')
			expect(html).toContain('<datalist')
			expect(html).toContain('placeholder="the cheapest model with a known price"')
			expect(html).not.toContain('<textarea')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'says when NAMZU_SMALL_MODEL replaces the saved model',
		async () => {
			const env = { variable: 'NAMZU_SMALL_MODEL', value: 'acme/small' }
			const page = await drawModels([{ path: 'smallModel', set: true, value: 'other', env }])
			expect(row(page, 'smallModel')).toContain(
				'NAMZU_SMALL_MODEL is set to acme/small, and Namzu uses that instead of what is saved here.',
			)
			expect(row(await drawModels(), 'smallModel')).not.toContain('NAMZU_SMALL_MODEL is set')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws routing as a form of model boxes, a choice and a time, never a JSON box',
		async () => {
			const html = row(await drawModels(), 'routing')
			for (const name of [
				'Default model',
				'Fast model',
				'Large model',
				'How a task is sized',
				'Time to decide in seconds',
			])
				expect(html).toContain(`aria-label="${name}"`)
			expect(html).toContain('Two yes or no questions')
			expect(html).toContain('seconds')
			expect(html).toContain('disabled')
			expect(html).not.toContain('<textarea')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'fills the routing form from the saved table',
		async () => {
			const routing = {
				default: { provider: 'anthropic', model: 'claude-sonnet-4-5' },
				tiers: { big: { provider: 'openai', model: 'gpt-x' } },
				strategy: 'score',
				timeoutMs: 2500,
			}
			const html = row(
				await drawModels([{ path: 'routing', set: true, value: routing }]),
				'routing',
			)
			expect(html).toContain('value="anthropic/claude-sonnet-4-5"')
			expect(html).toContain('value="openai/gpt-x"')
			expect(html).toContain('value="2.5"')
			expect(chosen(html, 'How a task is sized')).toBe('One rating')
			expect(html).toContain('Use the default for Models for automatic choice')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws the reviewer as a model box and four lists that show the built-in rules until changed',
		async () => {
			const html = row(await drawModels(), 'permissions.autoMode')
			expect(html).toContain('aria-label="Reviewer model"')
			expect(html).toContain('<option value="smallModel">')
			for (const name of [
				'Always allowed',
				'Blocked unless you said so',
				'Always blocked',
				'Trusted here',
			])
				expect(html).toContain(name)
			expect(html.match(/>Built-in rules</g)?.length).toBe(4)
			expect(html).not.toContain('Use the built-in rules for')
			expect(html).not.toContain('<textarea')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'shows a saved list as written and offers the built-in rules back only for that list',
		async () => {
			const saved = {
				model: 'anthropic/claude-haiku-4-5',
				allow: ['$defaults', 'Run the test suite'],
				hardDeny: [],
			}
			const html = row(
				await drawModels([{ path: 'permissions.autoMode', set: true, value: saved }]),
				'permissions.autoMode',
			)
			expect(html).toContain('value="anthropic/claude-haiku-4-5"')
			expect(html).toContain('Run the test suite')
			expect(html).toContain('Use built-in rules, Always allowed')
			expect(html).toContain('Use built-in rules, Always blocked')
			expect(html).not.toContain('Use built-in rules, Trusted here')
		},
		SLOW_IMPORT_MS,
	)
})

describe('the models a model field offers', () => {
	it('lists each model as provider/model with the provider named', () => {
		expect(
			modelOptionRows([
				{
					provider: 'anthropic',
					label: 'Anthropic',
					models: [{ id: 'claude-a', label: 'Claude A' }],
				},
				{
					provider: 'openai',
					label: 'OpenAI',
					models: [{ id: 'gpt-x', label: 'GPT X' }],
				},
			]),
		).toEqual([
			{ value: 'anthropic/claude-a', label: 'Anthropic: Claude A' },
			{ value: 'openai/gpt-x', label: 'OpenAI: GPT X' },
		])
	})

	it('reads the providers that can answer and their lists, keeping a provider whose list fails by its default model', async () => {
		const providers = vi.fn(async () => ({
			available: [
				{ id: 'a', label: 'A', defaultModel: 'a-1' },
				{ id: 'b', label: 'B', defaultModel: 'b-1' },
				{ id: 'c', label: 'C', defaultModel: '' },
			],
			selected: null,
		}))
		const models = vi.fn(async (provider: string) => {
			if (provider === 'a') return { models: [{ id: 'a-2', label: 'A two' }], notice: null }
			throw new Error('offline')
		})
		expect(await readModelChoices(providers as never, models as never)).toEqual([
			{ provider: 'a', label: 'A', models: [{ id: 'a-2', label: 'A two' }] },
			{ provider: 'b', label: 'B', models: [{ id: 'b-1', label: 'b-1' }] },
		])
		expect(providers).toHaveBeenCalledTimes(1)
		expect(models).toHaveBeenCalledTimes(3)
	})
})

describe('the permission and browser rows, drawn from the real engine list', () => {
	const drawSection = async (
		section: 'projects' | 'capabilities',
		settings: ConfigSettingsView['settings'] = [],
	) => {
		const { SETTING_DESCRIPTORS } = (await import(/* @vite-ignore */ CLI_DESCRIPTORS)) as {
			SETTING_DESCRIPTORS: readonly { path: string }[]
		}
		const { withDefaultText } = (await import(/* @vite-ignore */ CLI_SETTINGS)) as {
			withDefaultText: (entry: unknown) => unknown
		}
		const real = readConfigSettingsView(
			JSON.parse(
				JSON.stringify({
					file: '/x/config.yaml',
					settings,
					descriptors: SETTING_DESCRIPTORS.map(withDefaultText),
				}),
			),
		)
		return renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section,
				config: controls({ view: real }),
			}),
		)
	}
	const row = (page: string, path: string) => {
		const start = page.indexOf(`id="setting-${configSettingId(path)}"`)
		expect(start, path).toBeGreaterThan(-1)
		const next = page.indexOf('<div id="setting-', start + 10)
		return page.slice(start, next === -1 ? undefined : next)
	}

	it(
		'draws the rules as lines with an answer each and a line to add one, never a JSON box',
		async () => {
			const rules = {
				bash: { 'git status *': 'allow', 'rm *': 'deny' },
				read: 'allow',
			}
			const html = row(
				await drawSection('projects', [{ path: 'permissions', set: true, value: rules }]),
				'permissions',
			)
			expect(html).toContain('bash &quot;git status *&quot;')
			expect(html).toContain('read (every call)')
			expect(html).toContain('aria-label="Answer for bash &quot;rm *&quot;"')
			expect(chosen(html, 'Answer for bash &quot;rm \\*&quot;')).toBe('Deny')
			expect(html).toContain('aria-label="Remove read (every call)"')
			// Owner decision (2026-12-06): Add a rule opens a dialog; no fields sit in the page.
			expect(html).toContain('>Add a rule<')
			expect(html).not.toContain('aria-label="Add a rule: tool"')
			expect(html).toContain('Use the default for Permission rules')
			expect(html).not.toContain('<textarea')
			// The mode keys have rows of their own and are not drawn as rules.
			expect(html).not.toContain('defaultMode')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws no rule lines when none are saved, with the add line only',
		async () => {
			const html = row(await drawSection('projects'), 'permissions')
			expect(html).not.toContain('aria-label="Permission rules"')
			expect(html).toContain('>Add a rule<')
			expect(html).not.toContain('aria-label="Add a rule: answer"')
			expect(html).not.toContain('Use the default for')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws the self-checks as tool, input and expected answer, a command for a shell tool and JSON for any other',
		async () => {
			const checks = [
				{ tool: 'bash', input: { command: 'rm -rf /' }, expect: 'deny' },
				{ tool: 'read', input: { path: 'a.txt' }, expect: 'allow' },
			]
			const html = row(
				await drawSection('projects', [{ path: 'permissionChecks', set: true, value: checks }]),
				'permissionChecks',
			)
			expect(html).toContain('bash: rm -rf /')
			expect(html).toContain('read {&quot;path&quot;:&quot;a.txt&quot;}')
			expect(html).toContain('>Add a check<')
			expect(html).not.toContain('aria-label="Add a check: tool"')
			expect(html).not.toContain('<textarea')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'draws the sites as lines and a fixed line for every other site that shows the default',
		async () => {
			const sites = { 'https://example.com': 'read', '*': 'deny' }
			const saved = row(
				await drawSection('capabilities', [{ path: 'browser.sites', set: true, value: sites }]),
				'browser.sites',
			)
			expect(saved).toContain('https://example.com')
			expect(saved).toContain('aria-label="Level for every other site"')
			expect(chosen(saved, 'Level for every other site')).toBe('Deny')
			expect(saved).not.toContain('<textarea')
			const bare = row(await drawSection('capabilities'), 'browser.sites')
			expect(bare).toContain('Every other site')
			// Not the same as an explicit Ask, so the default has its own words.
			expect(chosen(bare, 'Level for every other site')).toBe('Ask, except in bypass mode')
			expect(bare).toContain('>Add a site<')
			expect(bare).not.toContain('aria-label="Add a site"')
		},
		SLOW_IMPORT_MS,
	)
})

describe("the app's own rows under an engine heading", () => {
	const block = {
		heading: 'Replies',
		before: createElement('p', null, 'LEAD ROW'),
	}
	it('get their own heading when the engine has no row under it', () => {
		const out = renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section: 'your-namzu',
				config: controls(),
				blocks: [block],
			}),
		)
		expect(out.match(/>Replies</g)).toHaveLength(1)
		expect(out).toContain('LEAD ROW')
	})
	it('are drawn at once while the engine list is still being read', () => {
		const out = renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section: 'your-namzu',
				config: controls({ view: undefined, loading: true }),
				blocks: [block],
			}),
		)
		expect(out).toContain('Replies')
		expect(out).toContain('LEAD ROW')
		expect(out).toContain('Reading your settings')
	})
	it('leave the heading out when they say so, and draw nothing for a block with no rows', () => {
		const out = renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section: 'your-namzu',
				config: controls({ view: undefined }),
				blocks: [{ ...block, hideHeading: true }, { heading: 'Memory' }],
			}),
		)
		expect(out).toContain('LEAD ROW')
		expect(out).not.toContain('Replies')
		expect(out).not.toContain('Memory')
	})
	it(
		'join the engine heading of that name, so it is said once, with the app rows first',
		async () => {
			const { SETTING_DESCRIPTORS } = (await import(/* @vite-ignore */ CLI_DESCRIPTORS)) as {
				SETTING_DESCRIPTORS: readonly { path: string }[]
			}
			const { withDefaultText } = (await import(/* @vite-ignore */ CLI_SETTINGS)) as {
				withDefaultText: (entry: unknown) => unknown
			}
			const real = readConfigSettingsView(
				JSON.parse(
					JSON.stringify({
						file: '/x/config.yaml',
						settings: [],
						descriptors: SETTING_DESCRIPTORS.map(withDefaultText),
					}),
				),
			)
			const out = renderToStaticMarkup(
				createElement(ConfigSettingsGroup, {
					section: 'your-namzu',
					config: controls({ view: real }),
					blocks: [block],
				}),
			)
			expect(out.match(/>Replies<\/h2>/g)).toHaveLength(1)
			const heading = out.indexOf('>Replies</h2>')
			expect(out.indexOf('LEAD ROW')).toBeGreaterThan(heading)
			// The engine's own rows of that heading follow the app's row, before the next heading.
			const after = out.slice(out.indexOf('LEAD ROW'))
			const next = after.indexOf('<h2')
			expect(after.indexOf('id="setting-')).toBeGreaterThan(-1)
			expect(after.indexOf('id="setting-')).toBeLessThan(next === -1 ? after.length : next)
		},
		SLOW_IMPORT_MS,
	)
})

describe('a row the placement table has not met', () => {
	it('lands on the page that took over its old section, under the engine’s own heading', () => {
		const stray: ConfigSettingDescriptor = {
			path: 'brandNewSetting',
			label: 'Brand new',
			description: 'From a newer engine.',
			section: 'tools',
			group: 'newer',
			groupLabel: 'Newer things',
			control: { kind: 'toggle' },
		}
		expect(configPlacement(stray)).toMatchObject({
			section: 'capabilities',
			heading: 'Newer things',
		})
		const out = renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section: 'capabilities',
				config: controls({
					view: { file: '/x', descriptors: [stray], settings: [] },
				}),
			}),
		)
		expect(out).toContain('>Newer things</h2>')
		expect(out).toContain('id="setting-cfg-brandNewSetting"')
	})
})

describe('the workflow rows, drawn from the real engine list', () => {
	const drawAgent = async (settings: ConfigSettingsView['settings']) => {
		const { SETTING_DESCRIPTORS } = (await import(/* @vite-ignore */ CLI_DESCRIPTORS)) as {
			SETTING_DESCRIPTORS: readonly { path: string }[]
		}
		const { withDefaultText } = (await import(/* @vite-ignore */ CLI_SETTINGS)) as {
			withDefaultText: (entry: unknown) => unknown
		}
		const view = readConfigSettingsView(
			JSON.parse(
				JSON.stringify({
					file: '/x/config.yaml',
					settings,
					descriptors: SETTING_DESCRIPTORS.map(withDefaultText),
				}),
			),
		)
		return {
			view,
			page: renderToStaticMarkup(
				createElement(ConfigSettingsGroup, {
					section: 'capabilities',
					config: controls({ view }),
				}),
			),
		}
	}
	const id = (path: string) => `id="setting-${configSettingId(path)}"`

	it(
		'draws the capability and then the size, in that order, while workflows are on',
		async () => {
			const { page } = await drawAgent([])
			// The keyword that starts a workflow is read by the terminal app only.
			expect(page).not.toContain(id('workflow.keywordTrigger'))
			const at = ['workflow.enabled', 'workflow.sizeGuideline'].map((path) =>
				page.indexOf(id(path)),
			)
			expect(at.every((n) => n > -1)).toBe(true)
			expect(at).toEqual([...at].sort((a, b) => a - b))
			expect(page).toContain('Dynamic workflow size')
			expect(page).not.toContain('Hypermode')
		},
		SLOW_IMPORT_MS,
	)

	it(
		'leaves the size rows out while workflows are off, and keeps the capability',
		async () => {
			const { page, view } = await drawAgent([
				{ path: 'workflow.enabled', set: true, value: false },
			])
			expect(page).toContain(id('workflow.enabled'))
			for (const path of [
				'workflow.sizeGuideline',
				'workflow.maxConcurrency',
				'workflow.maxAgents',
			])
				expect(page, path).not.toContain(id(path))
			// Search offers no row the page does not draw.
			const ids = configSearchEntries(view).map((entry) => entry.id)
			expect(ids).not.toContain(configSettingId('workflow.sizeGuideline'))
			expect(ids).toContain(configSettingId('workflow.enabled'))
		},
		SLOW_IMPORT_MS,
	)
})

describe('the machine name row', () => {
	const named: ConfigSettingsView = {
		file: '/x/config.yaml',
		descriptors: [
			{
				path: 'network.machineName',
				label: 'This machine’s name',
				description: 'What your other machines call this one in the session list.',
				section: 'terminal',
				control: {
					kind: 'text',
					placeholder: 'Made-up name',
					generate: 'machine-name',
				},
				default: 'quiet-harbor',
			},
		],
		settings: [{ path: 'network.machineName', set: false }],
	}
	const out = (view: ConfigSettingsView) => {
		const section = configPlacement(view.descriptors[0] as ConfigSettingDescriptor).section
		return renderToStaticMarkup(
			createElement(ConfigSettingsGroup, {
				section,
				config: controls({ view }),
			}),
		)
	}

	// This machine's name is the terminal app's here; a newer engine's row of the kind still draws.
	const newer = (view: ConfigSettingsView): ConfigSettingsView => ({
		...view,
		descriptors: view.descriptors.map((d) => ({ ...d, path: `newer.${d.path}` })),
		settings: view.settings.map((s) => ({ ...s, path: `newer.${s.path}` })),
	})

	it('draws nothing for the terminal app’s own machine name', () => {
		expect(out(named)).not.toContain('value="quiet-harbor"')
	})

	it('shows the made-up name in the box while nothing is saved, with a Generate another action', () => {
		const markup = out(newer(named))
		expect(markup).toContain('value="quiet-harbor"')
		expect(markup).toContain('Generate another')
	})

	it('shows the saved name instead once the person has set one', () => {
		const markup = out(
			newer({
				...named,
				settings: [{ path: 'network.machineName', set: true, value: 'studio' }],
			}),
		)
		expect(markup).toContain('value="studio"')
		expect(markup).not.toContain('value="quiet-harbor"')
	})
})

// Only React's DOM mutations are needed to see whether a block is kept or started over.
class MemoryNode {
	namespaceURI = 'http://www.w3.org/1999/xhtml'
	parentNode: MemoryNode | null = null
	childNodes: MemoryNode[] = []
	style = {}
	nodeValue = ''
	nodeName: string
	tagName: string
	constructor(
		readonly tag: string,
		readonly ownerDocument: unknown,
		readonly nodeType = 1,
	) {
		this.tagName = this.nodeName = tag.toUpperCase()
	}
	get firstChild() {
		return this.childNodes[0] ?? null
	}
	get textContent(): string {
		return this.childNodes.length
			? this.childNodes.map((child) => child.textContent).join('')
			: this.nodeValue
	}
	set textContent(value: string) {
		this.childNodes = []
		this.nodeValue = value
	}
	appendChild(child: MemoryNode) {
		child.parentNode?.removeChild(child)
		this.childNodes.push(child)
		child.parentNode = this
		return child
	}
	insertBefore(child: MemoryNode, before: MemoryNode) {
		child.parentNode?.removeChild(child)
		this.childNodes.splice(this.childNodes.indexOf(before), 0, child)
		child.parentNode = this
		return child
	}
	removeChild(child: MemoryNode) {
		this.childNodes.splice(this.childNodes.indexOf(child), 1)
		child.parentNode = null
		return child
	}
	setAttribute() {}
	removeAttribute() {}
	addEventListener() {}
	removeEventListener() {}
}

describe('a page’s own blocks while the engine’s settings are read', () => {
	it('are not started over when the settings arrive or cannot be read', () => {
		const document = {
			nodeType: 9,
			activeElement: null,
			defaultView: { HTMLIFrameElement: class {} },
			addEventListener() {},
			createElement: (tag: string): MemoryNode => new MemoryNode(tag, document),
			createTextNode: (text: string) => {
				const node = new MemoryNode('#text', document, 3)
				node.nodeValue = text
				return node
			},
		}
		vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
		vi.stubGlobal('window', document.defaultView)
		vi.stubGlobal('document', document)
		const container = document.createElement('div')
		const root = createRoot(container as unknown as HTMLElement)
		const started = vi.fn()
		const ended = vi.fn()
		function Block() {
			useEffect(() => {
				started()
				return ended
			}, [])
			return createElement('p', null, 'own block')
		}
		const draw = (state: Partial<ConfigSettingsControls>) =>
			act(() =>
				flushSync(() =>
					root.render(
						createElement(ConfigSettingsGroup, {
							section: 'models',
							config: {
								view: undefined,
								loading: false,
								loadError: '',
								reload: () => {},
								...state,
							} as ConfigSettingsControls,
							blocks: [{ heading: 'Your models', card: false, before: createElement(Block) }],
						}),
					),
				),
			)
		const empty: ConfigSettingsView = { ...view, descriptors: [] }
		try {
			draw({ loading: true })
			expect(container.textContent).toContain('Reading your settings')
			draw({ view: empty })
			expect(container.textContent).not.toContain('Reading your settings')
			draw({ view: empty, loadError: 'Not read.' })
			expect(container.textContent).toContain('Not read.')
			draw({ view: empty })
			expect(container.textContent).toContain('own block')
			expect(started).toHaveBeenCalledTimes(1)
			expect(ended).not.toHaveBeenCalled()
		} finally {
			act(() => flushSync(() => root.unmount()))
			vi.unstubAllGlobals()
		}
	})
})
