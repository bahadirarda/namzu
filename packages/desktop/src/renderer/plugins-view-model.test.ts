import { describe, expect, it } from 'vitest'
import type { ComposerPlugin } from './composer-plugins.js'
import type { ConnectorRowModel, SkillRowModel } from './customize-model.js'
import {
	KIND_LABEL,
	PLUGIN_FILTERS,
	type PluginRow,
	SECTION_LIMIT,
	YOURS_TITLE,
	badgeOf,
	emptyWords,
	extensionBadge,
	filterRows,
	includedLine,
	limited,
	offerCards,
	pageSections,
	shipsSubtitle,
	splitActive,
	toRows,
} from './plugins-view-model.js'

const plugin = (over: Partial<ComposerPlugin> = {}): ComposerPlugin => ({
	name: 'toolbox',
	version: '1.0.0',
	description: 'Helpers',
	scope: 'user',
	status: 'enabled',
	...over,
})
const skill = (over: Partial<SkillRowModel> = {}): SkillRowModel => ({
	name: 'notes',
	description: 'Take notes',
	tier: 'user',
	place: 'user',
	state: 'on',
	fileCount: 1,
	removable: true,
	...over,
})
const row = (over: Partial<PluginRow> = {}): PluginRow => ({
	key: 'plugin:user:x',
	kind: 'plugin',
	name: 'x',
	description: '',
	ships: [],
	origin: '',
	enabled: true,
	included: [],
	...over,
})

describe('toRows', () => {
	it('puts a plugin, a skill of your own and a connector in one list', () => {
		const rows = toRows({
			plugins: [plugin({ skills: [{ name: 'a', description: '' }], servers: [{ name: 's' }] })],
			live: true,
			skills: [skill(), skill({ name: 'from-plugin', plugin: 'toolbox', tier: 'plugin' })],
			connectors: [
				{
					name: 'docs',
					type: 'Remote',
					source: 'Your own settings',
					status: { kind: 'connected' },
					title: 'docs',
				},
				{
					name: 's',
					type: 'Local',
					source: 'Plugin toolbox',
					status: { kind: 'idle' },
					title: 's',
					plugin: 'toolbox',
				},
			],
		})
		expect(rows.map((r) => r.key)).toEqual(['plugin:user:toolbox', 'skill:notes', 'connector:docs'])
		expect(rows[0]?.included).toEqual([
			{ kind: 'skill', name: 'a' },
			{ kind: 'connector', name: 's' },
		])
	})

	// .changeset/one-saved-plugin-switch.md: the switch is the saved value wherever it is shown.
	it('reads off from the saved value, and from the live status only where none is reported', () => {
		const off = plugin({ status: 'disabled', startupEnabled: true })
		expect(toRows({ plugins: [off], live: true })[0]?.enabled).toBe(true)
		const older = plugin({ status: 'disabled', startupEnabled: undefined })
		expect(toRows({ plugins: [older], live: true })[0]?.enabled).toBe(false)
		expect(toRows({ plugins: [older], live: false })[0]?.enabled).toBe(true)
		expect(toRows({ plugins: [off], live: false })[0]?.enabled).toBe(true)
		expect(toRows({ plugins: [plugin({ startupEnabled: false })], live: false })[0]?.enabled).toBe(
			false,
		)
	})

	it('marks a skill of the engine as built in and an extension by its switch', () => {
		const rows = toRows({
			plugins: [],
			live: true,
			skills: [skill({ name: 'commit', tier: 'system', place: 'built-in' })],
			extensions: [
				{ id: 'e', name: 'Recorder', publisher: 'Acme', enabled: false, chip: 'Off' } as never,
			],
		})
		expect(rows[0]?.badge).toBe('built-in')
		expect(rows[1]).toMatchObject({
			kind: 'extension',
			enabled: false,
			badge: 'disabled',
			author: 'Acme',
		})
	})
})

describe('badgeOf', () => {
	it('lets off win over an update, and an update over where it came from', () => {
		expect(badgeOf({ off: true, update: true, local: true })).toBe('disabled')
		expect(badgeOf({ off: false, update: true, local: true })).toBe('update-available')
		expect(badgeOf({ off: false, update: false, local: true })).toBe('installed-locally')
		expect(badgeOf({ off: false, update: false })).toBeUndefined()
	})
	it('says a plugin from a folder is installed locally and one from a marketplace says nothing', () => {
		const rows = toRows({
			plugins: [plugin(), plugin({ name: 'shared', marketplace: 'team' })],
			live: true,
		})
		expect(rows.map((r) => r.badge)).toEqual(['installed-locally', undefined])
	})
})

describe('filterRows', () => {
	const rows = [
		row({ key: 'a', name: 'both', ships: ['skills', 'connectors'] }),
		row({ key: 'b', name: 'only skills', ships: ['skills'] }),
		row({ key: 'c', name: 'docs', kind: 'connector', ships: ['connectors'] }),
		row({ key: 'd', name: 'my skill', kind: 'skill', ships: ['skills'] }),
		row({ key: 'e', name: 'Recorder', kind: 'extension' }),
	]
	it('shows a plugin that ships both under both chips', () => {
		expect(filterRows(rows, { filter: 'skills', query: '' }).map((r) => r.key)).toEqual([
			'a',
			'b',
			'd',
		])
		expect(filterRows(rows, { filter: 'connectors', query: '' }).map((r) => r.key)).toEqual([
			'a',
			'c',
		])
		expect(filterRows(rows, { filter: 'all', query: '' })).toHaveLength(5)
	})
	it('searches the name, what it ships, where it came from and what it includes', () => {
		const found = [
			row({ name: 'alpha', origin: 'team-market' }),
			row({ name: 'beta', included: [{ kind: 'skill', name: 'deep-research' }] }),
			row({ name: 'gamma', ships: ['connectors'] }),
		]
		expect(filterRows(found, { filter: 'all', query: 'TEAM' }).map((r) => r.name)).toEqual([
			'alpha',
		])
		expect(filterRows(found, { filter: 'all', query: 'research' }).map((r) => r.name)).toEqual([
			'beta',
		])
		expect(filterRows(found, { filter: 'all', query: 'connectors' }).map((r) => r.name)).toEqual([
			'gamma',
		])
	})
	it('keeps one badge when asked', () => {
		const some = [row({ name: 'a', badge: 'disabled' }), row({ name: 'b' })]
		expect(filterRows(some, { filter: 'all', query: '', badge: 'disabled' })).toHaveLength(1)
	})
})

describe('shipsSubtitle', () => {
	it('joins what a plugin ships and ends with its author', () => {
		expect(shipsSubtitle(row({ ships: ['skills'], author: 'Acme' }))).toBe('Skills · By Acme')
		expect(shipsSubtitle(row({ ships: ['skills', 'connectors'], author: 'Acme' }))).toBe(
			'Connectors & skills · By Acme',
		)
		expect(shipsSubtitle(row({ ships: ['skills'], origin: 'team' }))).toBe('Skills · team')
		expect(shipsSubtitle(row({ ships: [], origin: 'team' }))).toBe('Plugin · team')
	})
	it('names a skill, a connector and an extension by their kind', () => {
		expect(shipsSubtitle(row({ kind: 'skill', origin: 'Built in' }))).toBe('Skill · Built in')
		expect(shipsSubtitle(row({ kind: 'connector', origin: 'Your own settings' }))).toBe(
			'Connector · Your own settings',
		)
		expect(shipsSubtitle(row({ kind: 'extension', origin: 'Acme' }))).toBe('Extension · Acme')
	})
	it('leaves the kind word out when the kind chip shows it', () => {
		expect(shipsSubtitle(row({ kind: 'extension', origin: 'Installed locally' }), false)).toBe(
			'Installed locally',
		)
		expect(shipsSubtitle(row({ kind: 'skill', origin: 'Built in' }), false)).toBe('Built in')
		expect(shipsSubtitle(row({ ships: [], origin: 'Installed locally' }), false)).toBe(
			'Installed locally',
		)
		expect(shipsSubtitle(row({ ships: ['skills'], author: 'Acme' }), false)).toBe(
			'Skills · By Acme',
		)
	})
})

describe('includedLine', () => {
	const names = (n: number) =>
		row({
			included: Array.from({ length: n }, (_, i) => ({ kind: 'skill' as const, name: `s${i}` })),
		})
	it('says nothing for none, lists up to three, and counts the rest', () => {
		expect(includedLine(names(0))).toBeUndefined()
		expect(includedLine(names(3))).toBe('Included: s0, s1, s2')
		expect(includedLine(names(4))).toBe('Included: s0, s1, s2 and 1 more')
		expect(includedLine(names(6))).toBe('Included: s0, s1, s2 and 3 more')
	})
})

describe('splitActive and pageSections', () => {
	it('lists what is on first, each by name', () => {
		const out = splitActive([
			row({ name: 'b' }),
			row({ name: 'a', enabled: false }),
			row({ name: 'c' }),
		])
		expect(out.active.map((r) => r.name)).toEqual(['b', 'c'])
		expect(out.inactive.map((r) => r.name)).toEqual(['a'])
	})
	it('shows Most used from local use, and Built in while nothing was used', () => {
		const rows = [
			row({ key: 'k1', name: 'one', kind: 'skill', usage: 2 }),
			row({ key: 'k2', name: 'two', kind: 'skill', usage: 9 }),
			row({ key: 'k3', name: 'commit', kind: 'skill', badge: 'built-in', usage: 0 }),
		]
		const used = pageSections(rows)
		expect(used.mostUsed).toMatchObject({ id: 'most-used' })
		expect(used.mostUsed.rows.map((r) => r.name)).toEqual(['two', 'one'])
		expect(used.yours.map((r) => r.name)).toEqual(['one', 'two'])
		// A built-in skill nobody used yet is still on the page once something else was used.
		expect(used.builtIn.map((r) => r.name)).toEqual(['commit'])
		const fresh = pageSections([rows[2] as PluginRow])
		expect(fresh.mostUsed).toMatchObject({ id: 'built-in' })
		expect(fresh.mostUsed.rows).toHaveLength(1)
		expect(fresh.yours).toHaveLength(0)
	})
})

describe('search by the words used before the page was one list', () => {
	it('finds a connector by MCP, tool server and tools, and an extension by program', () => {
		const rows = [
			row({ key: 'c', kind: 'connector', name: 'docs' }),
			row({ key: 'e', kind: 'extension', name: 'recorder' }),
			row({ key: 's', kind: 'skill', name: 'notes' }),
		]
		const by = (query: string) => filterRows(rows, { filter: 'all', query }).map((r) => r.name)
		expect(by('mcp')).toEqual(['docs'])
		expect(by('tool server')).toEqual(['docs'])
		expect(by('extensions')).toEqual(['recorder'])
		expect(by('customize')).toEqual(['docs', 'notes'])
	})
	it('finds a failed connector by the reason it gave', () => {
		const rows = [row({ key: 'c', kind: 'connector', name: 'docs', note: 'Missing API key' })]
		expect(filterRows(rows, { filter: 'all', query: 'api key' })).toHaveLength(1)
	})
})

describe('connector status', () => {
	const connector = (status: ConnectorRowModel['status']): ConnectorRowModel => ({
		name: 'srv',
		type: 'Local',
		source: 'Your own settings',
		status,
		title: 'srv',
	})
	it('says Failed and Needs setup with the reason, and nothing when it is connected', () => {
		const rowsOf = (status: ConnectorRowModel['status']) =>
			toRows({ plugins: [], live: false, connectors: [connector(status)] })
		expect(rowsOf({ kind: 'connected' })[0]?.badge).toBeUndefined()
		expect(rowsOf({ kind: 'failed', reason: 'No answer.' })[0]).toMatchObject({
			badge: 'failed',
			note: 'No answer.',
		})
		expect(rowsOf({ kind: 'setup', reason: 'Set a token.' })[0]).toMatchObject({
			badge: 'needs-setup',
			note: 'Set a token.',
		})
		expect(rowsOf({ kind: 'approve' })[0]?.badge).toBe('needs-approval')
	})
})

describe('the state word of a connector’s row', () => {
	const connector = (
		status: ConnectorRowModel['status'],
		over: Partial<ConnectorRowModel> = {},
	): ConnectorRowModel => ({
		name: 'srv',
		type: 'Remote',
		source: 'Your own settings',
		status,
		title: 'srv',
		...over,
	})
	const rowOf = (status: ConnectorRowModel['status'], over: Partial<ConnectorRowModel> = {}) =>
		toRows({ plugins: [], live: false, connectors: [connector(status, over)] })[0]

	it('says Connected only for one that is, and Not connected for one not yet tried', () => {
		expect(rowOf({ kind: 'connected' })?.connection).toBe('Connected')
		expect(rowOf({ kind: 'idle' })?.connection).toBe('Not connected')
		expect(rowOf({ kind: 'unused' })?.connection).toBe('Not connected')
		// A badge says these, so no second word does.
		for (const status of [
			{ kind: 'failed' },
			{ kind: 'setup' },
			{ kind: 'approve' },
			{ kind: 'off' },
		] as const)
			expect(rowOf(status)?.connection, status.kind).toBeUndefined()
	})

	it('claims nothing while the project’s connectors could not be read', () => {
		expect(rowOf({ kind: 'idle' }, { unread: true })?.connection).toBeUndefined()
		expect(rowOf({ kind: 'unused' }, { unread: true })?.connection).toBeUndefined()
	})

	it('marks only a failure for want of a sign-in as one to connect', () => {
		expect(rowOf({ kind: 'failed', signIn: true })?.signIn).toBe(true)
		expect(rowOf({ kind: 'failed', reason: 'No answer.' })?.signIn).toBeUndefined()
		expect(rowOf({ kind: 'idle' })?.signIn).toBeUndefined()
	})
})

describe('order and names', () => {
	it('leads with plugins, then programs, skills and connectors, each by name', () => {
		const rows = [
			row({ key: 'c', name: 'aaa-server', kind: 'connector' }),
			row({ key: 's', name: 'bbb-skill', kind: 'skill' }),
			row({ key: 'e', name: 'ccc-program', kind: 'extension' }),
			row({ key: 'p2', name: 'zzz-plugin', kind: 'plugin' }),
			row({ key: 'p1', name: 'ddd-plugin', kind: 'plugin', enabled: false }),
		]
		expect(pageSections(rows).yours.map((r) => r.name)).toEqual([
			'ddd-plugin',
			'zzz-plugin',
			'ccc-program',
			'bbb-skill',
			'aaa-server',
		])
		expect(splitActive(rows).active.map((r) => r.name)).toEqual([
			'zzz-plugin',
			'ccc-program',
			'bbb-skill',
			'aaa-server',
		])
	})
	it('names what a plugin includes without the plugin prefix the engine adds', () => {
		const [out] = toRows({
			plugins: [
				plugin({
					name: 'acme',
					skills: [
						{ name: 'acme__deploy', description: '' },
						{ name: 'plain', description: '' },
					],
				}),
			],
			live: false,
		})
		expect(out?.included.map((item) => item.name)).toEqual(['deploy', 'plain'])
	})
})

describe('offerCards and limited', () => {
	const entry = (name: string, installedAt: ('user' | 'project' | 'local')[] = []) => ({
		name,
		id: `${name}@team`,
		description: `${name} helper`,
		installable: true,
		installedAt,
	})
	it('lists what is not installed yet, matching the search', () => {
		const cards = offerCards(
			{
				team: {
					marketplace: 'team',
					warnings: [],
					plugins: [entry('beta'), entry('alpha'), entry('done', ['user'])],
				},
				bad: { error: 'x' },
			},
			'',
		)
		expect(cards.map((c) => c.plugin.name)).toEqual(['alpha', 'beta'])
		expect(
			offerCards({ team: { marketplace: 'team', warnings: [], plugins: [entry('beta')] } }, 'zzz'),
		).toEqual([])
	})
	it('draws a few of a section until Show all', () => {
		const all = Array.from({ length: SECTION_LIMIT + 3 }, (_, i) => i)
		expect(limited(all, false)).toHaveLength(SECTION_LIMIT)
		expect(limited(all, true)).toHaveLength(all.length)
	})
})

const ext = (over: Record<string, unknown> = {}) =>
	({
		id: 'rec',
		name: 'Recorder',
		publisher: 'Acme',
		enabled: true,
		chip: 'Recording',
		state: 'running',
		...over,
	}) as never

// Owner decision (2026-12-06): one place to manage everything a person adds. The Extensions chip
// lists extensions and the plugins that carry one; an extension still opens its own screen.
describe('one place to manage: the Extensions chip', () => {
	it('lists the chips in the order All, Plugins, Connectors, Skills, Extensions', () => {
		expect(PLUGIN_FILTERS.map((item) => item.label)).toEqual([
			'All',
			'Plugins',
			'Connectors',
			'Skills',
			'Extensions',
		])
	})
	it('keeps an extension and a plugin that carries one under Extensions, and nothing else', () => {
		const rows = toRows({
			plugins: [
				plugin({
					name: 'suite',
					extensions: [{ id: 'rec', name: 'Recorder', version: '1', state: 'added' }],
				}),
				plugin({ name: 'plain' }),
			],
			live: true,
			skills: [skill()],
			extensions: [
				ext({ origins: [{ kind: 'plugin', plugin: 'suite' }] }),
				ext({ id: 'solo', name: 'Solo', origins: [{ kind: 'file' }] }),
			],
		})
		const names = filterRows(rows, { filter: 'extensions', query: '' }).map((r) => r.name)
		// Recorder is carried by suite and listed once, in its Included line.
		expect(names.sort()).toEqual(['Solo', 'suite'])
	})
	it('keeps its own row for a carried extension that a file also added', () => {
		const rows = toRows({
			plugins: [
				plugin({
					name: 'suite',
					extensions: [{ id: 'rec', name: 'Recorder', version: '1', state: 'added' }],
				}),
			],
			live: true,
			extensions: [ext({ origins: [{ kind: 'file' }, { kind: 'plugin', plugin: 'suite' }] })],
		})
		expect(rows.map((r) => r.name).sort()).toEqual(['Recorder', 'suite'])
	})
	it('lists an included extension by the id its own screen opens with, and says it in the subtitle', () => {
		const [suite] = toRows({
			plugins: [
				plugin({
					name: 'suite',
					author: 'Acme',
					skills: [{ name: 'a', description: '' }],
					extensions: [{ id: 'rec', name: 'Recorder', version: '1', state: 'running' }],
				}),
			],
			live: true,
		})
		expect(suite?.ships).toEqual(['skills', 'extensions'])
		expect(suite?.included).toContainEqual({
			kind: 'extension',
			name: 'Recorder',
			extensionId: 'rec',
		})
		expect(shipsSubtitle(suite as PluginRow)).toBe('Skills & extension · By Acme')
	})
	it('marks a plugin whose extension waits for its notice as needing setup', () => {
		const [suite] = toRows({
			plugins: [
				plugin({
					extensions: [{ id: 'rec', name: 'Recorder', version: '1', state: 'needs-notice' }],
				}),
			],
			live: true,
		})
		expect(suite?.badge).toBe('needs-setup')
	})
	it('names the kind of every row', () => {
		expect(KIND_LABEL).toEqual({
			plugin: 'Plugin',
			skill: 'Skill',
			connector: 'Connector',
			extension: 'Extension',
		})
	})
	it('says what an extension needs in its badge', () => {
		const word = (state: string, enabled = true) =>
			extensionBadge({ state, enabled } as never).badge
		expect(word('needs-notice', false)).toBe('needs-approval')
		expect(word('needs-license', false)).toBe('needs-approval')
		expect(word('license-expired')).toBe('needs-approval')
		expect(word('update-waiting')).toBe('needs-approval')
		expect(word('failed')).toBe('failed')
		expect(word('stopped', false)).toBe('disabled')
		expect(word('running')).toBeUndefined()
		// Added and off with its notice unread is what a new extension is.
		expect(
			extensionBadge({ state: 'added', enabled: false, needs: ['notice'] } as never).badge,
		).toBe('needs-approval')
	})
	it('finds an extension by the words people use for it, in Turkish too', () => {
		const rows = [row({ key: 'e', kind: 'extension', name: 'recorder' }), row({ name: 'other' })]
		for (const query of ['eklenti', 'EKLENTİ', 'eklentiler', 'add-on', 'addon', 'manifest', 'nzx'])
			expect(filterRows(rows, { filter: 'all', query }).map((r) => r.name)).toEqual(['recorder'])
	})
	it('asks marketplace offers for the word extension under the chip', () => {
		const available = {
			m: {
				plugins: [
					{ id: 'a', name: 'Browser extension kit', installedAt: [], installable: true },
					{ id: 'b', name: 'Notes', installedAt: [], installable: true },
				],
			},
		} as never
		expect(offerCards(available, '', 'extensions').map((c) => c.plugin.name)).toEqual([
			'Browser extension kit',
		])
	})
})

describe('the Plugins chip and the headings that follow the chip', () => {
	it('keeps only plugin packages under Plugins, not their skills or a skill of your own', () => {
		const rows = toRows({
			plugins: [plugin({ name: 'pack', skills: [{ name: 'pack__a', description: '' }] as never })],
			skills: [skill({ name: 'mine' })],
			live: true,
		} as never)
		expect(filterRows(rows, { filter: 'plugins', query: '' }).map((row) => row.kind)).toEqual([
			'plugin',
		])
	})
	it('names the first section after the chip and gives each chip its own empty text', () => {
		expect(YOURS_TITLE).toEqual({
			all: 'Yours',
			plugins: 'Your plugins',
			connectors: 'Your connectors',
			skills: 'Your skills',
			extensions: 'Your extensions',
		})
		const words = new Set(
			(['all', 'plugins', 'connectors', 'skills', 'extensions'] as const).map((id) =>
				emptyWords(id, false),
			),
		)
		expect(words.size).toBe(5)
		expect(emptyWords('plugins', true)).toBe('No plugins match your filters.')
	})
})
