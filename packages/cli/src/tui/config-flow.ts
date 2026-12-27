/**
 * `/config`: every daily setting with its value, in tabs, changed where it stands. This file owns
 * the rows, the search over them and the keys; `ConfigScreen.tsx` draws them and the app hands
 * over the terminal's own facts.
 */

import type { ReadSettingsOptions } from '../config/desktop-settings.js'
import {
	type SettingRow,
	findSetting,
	listSettings,
	planSettingChange,
	settingNote,
} from '../config/setting-cli.js'
import type { SettingDescriptor, SettingOption } from '../config/settings-descriptors.js'
import { isTrusted } from '../integrations/trust/store.js'
import { moveChoiceSelection } from './choice-selection.js'
import { appliesAtOnce } from './live-settings.js'
import type { PanelHost } from './panel.js'
import { explainFailure } from './plain-failure.js'
import {
	type PasteTerminal,
	type RightClickPasteSetting,
	rightClickPasteState,
} from './right-click-paste.js'
import type { SelectionMovement } from './selection-window.js'

export const CONFIG_TABS = ['Look', 'Notifications', 'Input', 'Conversation'] as const
export type ConfigTab = (typeof CONFIG_TABS)[number]

export interface ConfigScreenState {
	readonly tab: ConfigTab
	readonly selected: number
	/** What is being searched for; null while the tabs are browsed. */
	readonly query: string | null
}

const UNAVAILABLE = 'Unavailable'

export const CONFIG_START: ConfigScreenState = {
	tab: 'Look',
	selected: 0,
	query: null,
}

/** What the running terminal knows that the files do not. */
export interface ConfigFacts {
	readonly cwd: string
	readonly theme: string
	readonly model: string
	readonly effort: string
	/** Why this model takes no effort level. */
	readonly effortUnavailable?: string
	readonly permissionMode: string
	readonly provider: string
	readonly web: string
	/** What the status line, the terminal title and the reply limits hold now, in words. */
	readonly statusLine: string
	readonly title: string
	readonly limits: string
	/** What decides whether a right click can paste here. */
	readonly pasteTerminal?: PasteTerminal
	/** Values this session holds over the files (a choice made here, or the computer's own). */
	readonly live: Readonly<Record<string, boolean | string>>
}

type ConfigAction =
	| { readonly kind: 'switch'; readonly key: string; readonly on: boolean }
	| {
			readonly kind: 'choose'
			readonly key: string
			readonly current: string | undefined
	  }
	| { readonly kind: 'type'; readonly key: string; readonly current: string }
	| {
			readonly kind: 'events'
			readonly key: string
			readonly held: readonly string[]
	  }
	| {
			readonly kind: 'command'
			readonly command: string
			readonly returns: boolean
	  }
	/** Send a notification a moment from now; the screen stays up. */
	| { readonly kind: 'test-notification' }

export interface ConfigRow {
	readonly tab: ConfigTab
	readonly label: string
	readonly value: string
	readonly description: string
	readonly keywords: readonly string[]
	/** Absent on a row that cannot be changed here. */
	readonly action?: ConfigAction
}

type Spec =
	/** A row that does something where it stands and holds no value of its own. */
	| {
			readonly tab: ConfigTab
			readonly label: string
			readonly value: string
			readonly description: string
			readonly keywords: readonly string[]
			readonly action: ConfigAction
	  }
	| {
			readonly tab: ConfigTab
			readonly key: string
			readonly label: string
	  }
	| {
			readonly tab: ConfigTab
			readonly command: string
			readonly label: string
			readonly description: string | ((facts: ConfigFacts) => string)
			readonly keywords?: readonly string[]
			readonly value: (facts: ConfigFacts) => string
			/** The setting behind the row: its name, words and key find the row in a search. */
			readonly setting?: string
			/** The screen comes back once what the command opened is closed. */
			readonly returns: boolean
	  }

const opens = (value: string): string => `${value} ›`

const ROWS: readonly Spec[] = [
	{
		tab: 'Look',
		command: 'theme',
		setting: 'tui.theme',
		label: 'Theme',
		description: 'Pick the colors, with a preview.',
		keywords: ['colour', 'color', 'dark', 'light', 'colorblind'],
		value: (facts) => opens(facts.theme),
		returns: true,
	},
	{ tab: 'Look', key: 'tui.reducedMotion', label: 'Reduce motion' },
	{ tab: 'Look', key: 'tui.spinnerTips', label: 'Tips' },
	{ tab: 'Look', key: 'tui.showTurnDuration', label: 'Show turn duration' },
	{
		tab: 'Look',
		key: 'tui.terminalProgressBar',
		label: 'Terminal progress bar',
	},
	{
		tab: 'Look',
		command: 'statusline',
		setting: 'statusLine',
		label: 'Status line',
		description: (facts) => `${facts.statusLine} · choose and reorder what shows above the footer.`,
		keywords: ['statusline', 'footer'],
		value: () => opens('Configure'),
		returns: true,
	},
	{
		tab: 'Look',
		command: 'title',
		label: 'Terminal title',
		description: (facts) => `${facts.title} · choose and reorder what the tab is called.`,
		keywords: ['window title', 'tab'],
		value: () => opens('Configure'),
		returns: true,
	},
	{ tab: 'Look', key: 'outputStyle', label: 'Output style' },
	{ tab: 'Look', key: 'language', label: 'Language' },
	{ tab: 'Look', key: 'timeFormat', label: 'Time format' },
	{ tab: 'Notifications', key: 'tui.notifications', label: 'Notifications' },
	{
		tab: 'Notifications',
		key: 'tui.notificationMethod',
		label: 'Notification method',
	},
	{ tab: 'Notifications', key: 'tui.notifyWhen', label: 'When to notify' },
	{
		tab: 'Notifications',
		label: 'Try a notification',
		value: 'In 5 seconds',
		description: 'Waits 5 seconds, so you can switch away and see it arrive.',
		keywords: ['test notification', 'notify test'],
		action: { kind: 'test-notification' },
	},
	{
		tab: 'Input',
		command: 'keybindings',
		label: 'Keyboard shortcuts',
		description: 'Browse actions and remap their keys.',
		keywords: ['keybindings', 'keys', 'shortcuts'],
		value: () => opens('Configure'),
		returns: true,
	},
	{ tab: 'Input', key: 'tui.editorMode', label: 'Editor mode' },
	{ tab: 'Input', key: 'composerTriggers.enabled', label: 'Trigger words' },
	{ tab: 'Input', key: 'promptSuggestions', label: 'Prompt suggestions' },
	{ tab: 'Input', key: 'respectGitignore', label: 'Respect .gitignore' },
	{ tab: 'Input', key: 'tui.copyOnSelect', label: 'Copy on select' },
	{ tab: 'Input', key: 'tui.copyFullResponse', label: 'Always copy the whole reply' },
	{ tab: 'Input', key: 'tui.rightClickPaste', label: 'Right-click paste' },
	{ tab: 'Input', key: 'tui.emojiCompletion', label: 'Emoji suggestions' },
	{ tab: 'Input', key: 'tui.wheelRows', label: 'Wheel scroll distance' },
	{
		tab: 'Input',
		key: 'tui.leftArrowOpensAgents',
		label: 'Left arrow opens agents',
	},
	{
		tab: 'Conversation',
		command: 'model',
		setting: 'model',
		label: 'Model',
		description: (facts) => `${facts.provider} · change model or provider.`,
		keywords: ['provider'],
		value: (facts) => opens(facts.model),
		returns: true,
	},
	{
		tab: 'Conversation',
		command: 'effort',
		setting: 'effort',
		label: 'Reasoning effort',
		description: 'How much the model reasons before it answers.',
		keywords: ['effort', 'thinking', 'reasoning'],
		value: (facts) => opens(facts.effort),
		returns: true,
	},
	{
		tab: 'Conversation',
		command: 'permissions',
		label: 'Permission mode',
		description: 'How Namzu asks before it acts, in this conversation.',
		keywords: ['permissions', 'approval', 'plan', 'auto'],
		value: (facts) => opens(facts.permissionMode),
		returns: true,
	},
	{
		tab: 'Conversation',
		key: 'permissions.defaultMode',
		label: 'Default permission mode',
	},
	{
		tab: 'Conversation',
		command: 'config limits',
		label: 'Reply limits',
		description: (facts) => `For this conversation · ${facts.limits}`,
		keywords: ['iterations', 'tokens', 'time'],
		value: () => opens('Configure'),
		returns: true,
	},
	{ tab: 'Conversation', key: 'tui.continueAtUsageLimit', label: 'Go on after a limit' },
	{ tab: 'Conversation', key: 'fast', label: 'Fast mode' },
	{ tab: 'Conversation', key: 'compaction.autoCompact', label: 'Auto-compact' },
	{
		tab: 'Conversation',
		key: 'compaction.autoCompactWindowTokens',
		label: 'Auto-compact window',
	},
	{
		tab: 'Conversation',
		key: 'compaction.idleCompaction',
		label: 'Compact while away',
	},
	{
		tab: 'Conversation',
		key: 'compaction.precompute',
		label: 'Summary ahead of time',
	},
	{ tab: 'Conversation', key: 'tui.recap', label: 'Recap when you return' },
	{ tab: 'Conversation', key: 'tui.resumeFolder', label: 'Resume folder' },
	{ tab: 'Conversation', key: 'workflow.enabled', label: 'Dynamic workflows' },
	{
		tab: 'Conversation',
		key: 'workflow.sizeGuideline',
		label: 'Workflow size',
	},
	{
		tab: 'Conversation',
		key: 'worktrees.baseRef',
		label: 'Worktree start point',
	},
	{ tab: 'Conversation', key: 'updates.channel', label: 'Release channel' },
	{
		tab: 'Conversation',
		command: 'status',
		label: 'Web & usage',
		description: (facts) => `${facts.web} · view tools, workspace and usage.`,
		keywords: ['web search', 'status'],
		value: () => opens('Configure'),
		returns: false,
	},
	{
		tab: 'Conversation',
		command: 'setup',
		label: 'Provider setup',
		description: 'Check installed CLIs and access; connect or install without leaving Namzu.',
		keywords: ['sign in', 'account'],
		value: () => opens('Configure'),
		returns: false,
	},
	{
		tab: 'Conversation',
		command: 'config sources',
		label: 'Setting sources',
		description: 'Show which configuration files and overrides are in use.',
		keywords: ['files', 'overrides'],
		value: () => '›',
		returns: false,
	},
]

/** A folder's files are read only once it is trusted: before that what they hold is not in force. */
function unread(row: SettingRow, trusted: boolean): boolean {
	return !trusted && (row.layer === 'project' || row.layer === 'local')
}

/** The value in force, leaving the default to the caller. */
function savedInForce(row: SettingRow | undefined, trusted: boolean): unknown {
	if (!row) return undefined
	return unread(row, trusted) ? row.value : (row.effective ?? row.value)
}

function optionLabel(options: readonly SettingOption[], value: unknown): string {
	if (value === undefined) {
		return options.find((option) => option.value === 'auto')?.label ?? 'Default'
	}
	return options.find((option) => option.value === value)?.label ?? String(value)
}

/** The events a notification setting holds: true is the usual ones, false none. */
function eventsHeld(entry: SettingDescriptor, value: unknown): readonly string[] {
	const usual = entry.control.kind === 'toggle-checks' ? entry.control.whenOn : []
	if (value === false) return []
	if (Array.isArray(value)) return value as string[]
	if (value === true) return usual
	return Array.isArray(entry.default) ? (entry.default as string[]) : usual
}

function settingRow(
	spec: {
		readonly tab: ConfigTab
		readonly key: string
		readonly label: string
	},
	facts: ConfigFacts,
	rows: ReadonlyMap<string, SettingRow>,
	trusted: boolean,
): ConfigRow | undefined {
	const entry = findSetting(spec.key)
	const row = rows.get(spec.key)
	if (!entry || !row) return undefined
	const base = {
		tab: spec.tab,
		label: spec.label,
		description: entry.description,
		keywords: settingWords(spec.key),
	}
	const note = unread(row, trusted) ? undefined : settingNote(row)
	const saved = savedInForce(row, trusted)
	const held = note === undefined ? (facts.live[spec.key] ?? saved ?? row.default) : saved
	const inForce = held ?? row.default
	// The value as the file writes it finds the row too, beside the words it is shown in.
	const written = [inForce].flat().filter((one) => typeof one === 'string') as string[]
	base.keywords = [...base.keywords, ...written]
	const unavailable = (reason: string): ConfigRow => ({
		...base,
		value: UNAVAILABLE,
		description: reason,
	})
	const changes = (value: string, action: ConfigAction): ConfigRow =>
		note === undefined ? { ...base, value, action } : { ...base, value, description: note }
	const open = (value: string): string => (note === undefined ? opens(value) : value)
	const effectiveOf = (key: string): unknown => {
		const other = rows.get(key)
		return savedInForce(other, trusted) ?? other?.default
	}

	if (spec.key === 'tui.notificationMethod' || spec.key === 'tui.notifyWhen') {
		const notifications = findSetting('tui.notifications')
		if (notifications && eventsHeld(notifications, effectiveOf('tui.notifications')).length === 0)
			return unavailable(
				spec.key === 'tui.notifyWhen'
					? 'Turn on notifications to choose when they are sent.'
					: 'Turn on notifications to choose how they appear.',
			)
	}
	if (spec.key === 'workflow.sizeGuideline' && effectiveOf('workflow.enabled') === false) {
		return unavailable('Turn on dynamic workflows to choose their size.')
	}
	// The row stays one to choose from, and says what the choice comes to in this terminal.
	if (spec.key === 'tui.rightClickPaste' && facts.pasteTerminal) {
		const setting = (inForce ?? 'auto') as RightClickPasteSetting
		const state = rightClickPasteState(setting, facts.pasteTerminal)
		const comes = state.unavailable ? 'Unavailable' : state.on ? 'On' : 'Off'
		const value =
			setting === 'auto'
				? `Auto · ${comes}`
				: setting === 'on'
					? state.unavailable
						? 'On · Unavailable'
						: 'On'
					: 'Off'
		return {
			...changes(open(value), { kind: 'choose', key: spec.key, current: setting }),
			...(state.unavailable ? { description: state.unavailable } : {}),
		}
	}

	switch (entry.control.kind) {
		case 'toggle': {
			const on = inForce !== false && inForce !== undefined
			return changes(on ? '[x] On' : '[ ] Off', {
				kind: 'switch',
				key: spec.key,
				on,
			})
		}
		case 'select': {
			const current = inForce === undefined ? undefined : String(inForce)
			return changes(open(optionLabel(entry.control.options, current)), {
				kind: 'choose',
				key: spec.key,
				current,
			})
		}
		case 'toggle-checks': {
			const events = eventsHeld(entry, held)
			return changes(open(events.length === 0 ? 'Off' : 'On'), {
				kind: 'events',
				key: spec.key,
				held: events,
			})
		}
		default: {
			const current = saved === undefined ? '' : String(saved)
			const shown = inForce === undefined || inForce === '' ? 'Default' : String(inForce)
			return changes(open(shown.replace(/\s+/g, ' ')), {
				kind: 'type',
				key: spec.key,
				current,
			})
		}
	}
}

/** The name `namzu config` gives a setting, its own words and its key. */
function settingWords(key: string | undefined): readonly string[] {
	const entry = key === undefined ? undefined : findSetting(key)
	return entry ? [entry.label, ...(entry.keywords ?? []), entry.path] : []
}

export function configRows(
	facts: ConfigFacts,
	options: ReadSettingsOptions = {},
): readonly ConfigRow[] {
	const read = { ...options, cwd: facts.cwd }
	const rows = new Map(listSettings(read).rows.map((row) => [row.key, row]))
	const trusted = isTrusted(facts.cwd, options.home)
	const out: ConfigRow[] = []
	for (const spec of ROWS) {
		if ('action' in spec) {
			out.push({ ...spec })
			continue
		}
		if ('key' in spec) {
			const row = settingRow(spec, facts, rows, trusted)
			if (row) out.push(row)
			continue
		}
		const noEffort = spec.command === 'effort' ? facts.effortUnavailable : undefined
		const held = spec.setting === undefined ? undefined : rows.get(spec.setting)
		const counts = held !== undefined && !unread(held, trusted)
		const note = counts ? settingNote(held) : undefined
		const stored = counts ? (held.effective ?? held.value) : undefined
		out.push({
			tab: spec.tab,
			label: spec.label,
			value: noEffort ? UNAVAILABLE : spec.value(facts),
			description:
				noEffort ??
				note ??
				(typeof spec.description === 'function' ? spec.description(facts) : spec.description),
			keywords: [
				...(spec.keywords ?? []),
				...settingWords(spec.setting),
				...(typeof stored === 'string' ? [stored] : []),
			],
			...(noEffort
				? {}
				: {
						action: {
							kind: 'command',
							command: spec.command,
							returns: spec.returns,
						},
					}),
		})
	}
	return out
}

/** The rows on screen: the chosen tab's, or every tab's that holds what is searched for. */
export function visibleConfigRows(
	rows: readonly ConfigRow[],
	screen: ConfigScreenState,
): readonly ConfigRow[] {
	if (screen.query === null) return rows.filter((row) => row.tab === screen.tab)
	const query = screen.query.toLowerCase()
	return rows.filter((row) =>
		`${row.tab} ${row.label} ${row.value} ${row.keywords.join(' ')} ${row.description}`
			.toLowerCase()
			.includes(query),
	)
}

export interface ConfigHost extends PanelHost {
	readonly cwd: () => string
	/** Draw the screen, or close it. */
	readonly draw: (screen: ConfigScreenState | null) => void
	/** A setting was saved: the running terminal takes what it can. */
	readonly applied: (key: string) => void
	readonly testNotification: () => void
	/** The settings of the profile in use, when the launch named one. */
	readonly profile: () => ReadSettingsOptions['resolvedProfile']
	/** Run a slash command; `back` is the screen to return to once what it opens is closed. */
	readonly command: (command: string, back: ConfigScreenState | undefined) => void
}

function save(
	host: ConfigHost,
	key: string,
	text: string | undefined,
	/** Told whether the value was saved. */
	back: (saved: boolean) => void,
	/** False where the running terminal cannot take this particular change. */
	runs = true,
): void {
	let plan: ReturnType<typeof planSettingChange>
	try {
		const resolvedProfile = host.profile()
		plan = planSettingChange(key, text, {
			cwd: host.cwd(),
			...(resolvedProfile ? { resolvedProfile } : {}),
		})
	} catch (error) {
		host.say(explainFailure(error, 'The setting was not changed.'))
		back(false)
		return
	}
	if (!plan.ok) {
		host.say(plan.error)
		back(false)
		return
	}
	const { applyForScreen, confirm, entry } = plan
	const apply = (): void => {
		try {
			host.say(applyForScreen(runs && appliesAtOnce(key)))
		} catch (error) {
			host.say(explainFailure(error, 'The setting was not changed.'))
			back(false)
			return
		}
		host.applied(key)
		back(true)
	}
	if (!confirm) {
		apply()
		return
	}
	host.show({
		title: `Change ${entry.label}?`,
		notice: confirm,
		values: ['cancel', 'change'],
		options: [
			{ label: 'No, leave it', description: 'Keep the setting as it is' },
			{
				label: 'Yes, change it',
				description:
					text === undefined
						? 'Put the default back in your user config'
						: `Save ${key} ${text} in your user config`,
			},
		],
		choose: (value) => {
			if (value === 'change') apply()
			else {
				host.say('Not changed.')
				back(false)
			}
		},
		back: () => back(false),
	})
}

/** The list of events, each switched on its own; it stays until Esc. */
function chooseEvents(
	host: ConfigHost,
	key: string,
	held: readonly string[],
	selected: number,
	back: () => void,
): void {
	const entry = findSetting(key)
	if (!entry || entry.control.kind !== 'toggle-checks') return
	const { options } = entry.control
	host.show(
		{
			title: entry.label,
			values: options.map((option) => option.value),
			options: options.map((option) => ({
				label: `[${held.includes(option.value) ? 'x' : ' '}] ${option.label}`,
				description: option.help ?? '',
			})),
			choose: (value) => {
				const next = options
					.map((option) => option.value)
					.filter((one) => (one === value ? !held.includes(one) : held.includes(one)))
				const index = options.findIndex((option) => option.value === value)
				save(
					host,
					key,
					next.length === 0 ? 'off' : JSON.stringify(next),
					(saved) => chooseEvents(host, key, saved ? next : held, index, back),
					// Namzu's own notification is a tool the session is built with.
					!(next.includes('agent-message') && !held.includes('agent-message')),
				)
			},
			back,
		},
		selected,
	)
}

function activate(host: ConfigHost, row: ConfigRow, screen: ConfigScreenState): void {
	const action = row.action
	if (!action) return
	const back = (): void => host.draw(screen)
	switch (action.kind) {
		case 'switch':
			save(host, action.key, action.on ? 'off' : 'on', back)
			return
		case 'test-notification':
			back()
			host.testNotification()
			return
		case 'command':
			host.draw(null)
			host.command(action.command, action.returns ? screen : undefined)
			return
		case 'events':
			chooseEvents(host, action.key, action.held, 0, back)
			return
		case 'choose': {
			const entry = findSetting(action.key)
			if (!entry || entry.control.kind !== 'select') return
			const { options } = entry.control
			host.show(
				{
					title: row.label,
					values: options.map((option) => option.value),
					options: options.map((option) => ({
						label: option.label,
						description: option.help ?? '',
					})),
					choose: (value) => save(host, action.key, value, back),
					back,
				},
				Math.max(
					0,
					options.findIndex((option) => option.value === action.current),
				),
			)
			return
		}
		case 'type': {
			const entry = findSetting(action.key)
			if (!entry) return
			const placeholder =
				entry.control.kind === 'text' && entry.control.placeholder
					? entry.control.placeholder
					: 'Leave it empty for the default'
			host.ask({
				title: row.label,
				placeholder,
				initial: action.current,
				answer: (text) => {
					const typed = text.trim()
					if (typed === action.current) back()
					else save(host, action.key, typed === '' ? undefined : typed, back)
				},
				cancel: back,
			})
		}
	}
}

/**
 * One key on the screen. `interrupt` is the app's own stop key, which closes it like Esc does a
 * screen with nothing searched.
 */
export function configKey(
	host: ConfigHost,
	rows: readonly ConfigRow[],
	screen: ConfigScreenState,
	input: string,
	key: {
		readonly escape?: boolean
		readonly return?: boolean
		readonly upArrow?: boolean
		readonly downArrow?: boolean
		readonly leftArrow?: boolean
		readonly rightArrow?: boolean
		readonly pageUp?: boolean
		readonly pageDown?: boolean
		readonly home?: boolean
		readonly end?: boolean
		readonly tab?: boolean
		readonly shift?: boolean
		readonly backspace?: boolean
		readonly delete?: boolean
		readonly ctrl?: boolean
		readonly meta?: boolean
	},
	interrupt = false,
): void {
	const shown = visibleConfigRows(rows, screen)
	const selected = Math.max(0, Math.min(screen.selected, shown.length - 1))
	// A row that cannot be used is passed over, as in every other list here.
	const options = shown.map((row) => ({
		label: row.label,
		description: row.description,
		...(row.value === UNAVAILABLE ? { disabledReason: row.description } : {}),
	}))
	const move = (movement: SelectionMovement): void => {
		const to = moveChoiceSelection(options, selected, movement, CONFIG_WINDOW)
		host.draw({ ...screen, selected: Math.max(0, to) })
	}
	if (interrupt) {
		host.draw(null)
		return
	}
	if (key.escape) {
		host.draw(screen.query === null ? null : { ...screen, query: null, selected: 0 })
		return
	}
	if (key.upArrow || (key.ctrl && input === 'p')) {
		move('previous')
		return
	}
	if (key.downArrow || (key.ctrl && input === 'n')) {
		move('next')
		return
	}
	if (key.pageUp) {
		move('previous-page')
		return
	}
	if (key.pageDown) {
		move('next-page')
		return
	}
	if (key.home) {
		move('first')
		return
	}
	if (key.end) {
		move('last')
		return
	}
	const row = shown[selected]
	if (key.return) {
		if (row) activate(host, row, { ...screen, selected })
		return
	}
	if (screen.query !== null) {
		if (key.backspace || key.delete) {
			host.draw({ ...screen, query: screen.query.slice(0, -1), selected: 0 })
			return
		}
		const typed = key.ctrl || key.meta || key.tab ? '' : input.replace(/\p{C}/gu, '')
		if (typed) host.draw({ ...screen, query: screen.query + typed, selected: 0 })
		return
	}
	if (key.leftArrow || key.rightArrow || key.tab) {
		const step = key.leftArrow || (key.tab && key.shift) ? -1 : 1
		const at = CONFIG_TABS.indexOf(screen.tab)
		const tab = CONFIG_TABS[(at + step + CONFIG_TABS.length) % CONFIG_TABS.length] as ConfigTab
		host.draw({ ...screen, tab, selected: 0 })
		return
	}
	if (input === '/') {
		host.draw({ ...screen, query: '', selected: 0 })
		return
	}
	if (input === ' ' && row) activate(host, row, { ...screen, selected })
}

/** Rows drawn at a time. */
export const CONFIG_WINDOW = 8
