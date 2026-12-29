import { type PressedKey, commandAccelerator } from './shortcuts.js'

type Scope = 'Window' | 'Browser' | 'Composer' | 'Composer menu' | 'Terminal' | 'File'
interface Command {
	label: string
	scope: Scope
	defaults: readonly string[]
	terminal?: boolean
	/** Defaults outside macOS, where the key differs by more than Cmd for Ctrl. */
	otherDefaults?: readonly string[]
	windowAlternates?: readonly string[]
	logicalDefault?: boolean
}

function command(label: string, scope: Scope, defaults: string[], terminal = false): Command {
	return { label, scope, defaults, terminal }
}

export const COMMANDS = {
	'command-palette': {
		...command('Open command palette', 'Window', ['Primary+K']),
		windowAlternates: [
			'Ctrl+K',
			'Super+K',
			'Ctrl+Super+K',
			'Ctrl+Shift+K',
			'Shift+Super+K',
			'Ctrl+Shift+Super+K',
		],
		logicalDefault: true,
	},
	'toggle-sidebar': {
		...command('Toggle sidebar', 'Window', ['Primary+B']),
		windowAlternates: ['Ctrl+B', 'Super+B', 'Ctrl+Super+B'],
		logicalDefault: true,
	},
	'new-conversation': {
		...command('New conversation', 'Window', ['Primary+N']),
		windowAlternates: ['Ctrl+N', 'Super+N', 'Ctrl+Super+N'],
		logicalDefault: true,
	},
	'new-terminal': {
		...command('New terminal', 'Window', ['Primary+Shift+`'], true),
		windowAlternates: ['Ctrl+Shift+`', 'Shift+Super+`', 'Ctrl+Shift+Super+`'],
	},
	'terminal-right': command('New terminal to the right', 'Window', ['Primary+Shift+\\'], true),
	'open-settings': {
		...command('Open Settings', 'Window', ['Primary+,'], true),
		windowAlternates: ['Ctrl+,', 'Super+,', 'Ctrl+Super+,'],
	},
	'open-project': {
		...command('Add project from existing folder', 'Window', ['Primary+O']),
		windowAlternates: ['Ctrl+O', 'Super+O', 'Ctrl+Super+O'],
		logicalDefault: true,
	},
	'shortcuts-sheet': {
		...command('Show keyboard shortcuts', 'Window', ['Primary+/']),
		// Some layouts type the slash with Shift held (Ctrl+Shift+7).
		windowAlternates: [
			'Ctrl+/',
			'Super+/',
			'Ctrl+Super+/',
			'Ctrl+Shift+/',
			'Shift+Super+/',
			'Ctrl+Shift+Super+/',
		],
		logicalDefault: true,
	},
	'open-support-logs': command('Open support logs', 'Window', ['Primary+Shift+L'], true),
	'dismiss-or-cancel': command('Dismiss or stop reply', 'Window', ['Escape']),
	'edit-queued': command('Edit queued message', 'Window', ['Alt+Up']),
	// Through the conversations as the sidebar lists them.
	'next-conversation': command('Next conversation', 'Window', ['Primary+Shift+]'], true),
	'previous-conversation': command('Previous conversation', 'Window', ['Primary+Shift+['], true),
	// The conversations that wait for an answer, then those with a reply not yet read.
	'next-attention': command('Next conversation that needs you', 'Window', ['Primary+Alt+A']),
	// Alt with an arrow is the waiting message's; these step through what the person sent.
	'previous-own-message': command('Previous message you sent', 'Window', ['Primary+Alt+Up']),
	'next-own-message': command('Next message you sent', 'Window', ['Primary+Alt+Down']),
	// Cmd+Shift+M focuses the conversation, so the permissions menu takes Cmd+Alt+M.
	'open-model-menu': command('Open model menu', 'Window', ['Primary+Shift+I']),
	'open-mode-menu': command('Open permissions menu', 'Window', ['Primary+Alt+M']),
	'open-effort-menu': command('Open effort menu', 'Window', ['Primary+Shift+E']),
	// No key of their own until the person gives them one.
	'raise-effort': command('Raise effort', 'Window', []),
	'lower-effort': command('Lower effort', 'Window', []),
	'toggle-plan-mode': command('Toggle plan mode', 'Window', []),
	// Cmd with a bracket on a Mac; elsewhere Alt with an arrow, which a terminal keeps for itself.
	'history-back': { ...command('Go back', 'Window', ['Primary+[']), otherDefaults: ['Alt+Left'] },
	'history-forward': {
		...command('Go forward', 'Window', ['Primary+]']),
		otherDefaults: ['Alt+Right'],
	},
	'rename-conversation': command('Rename conversation', 'Window', ['Primary+Alt+R']),
	'pin-conversation': command('Pin or unpin conversation', 'Window', ['Primary+Alt+P']),
	'archive-conversation': command('Archive conversation', 'Window', ['Primary+Shift+A']),
	'side-chat': command('New side conversation', 'Window', ['Primary+Alt+S', 'Primary+;']),
	// Control+O on a Mac. Elsewhere that chord adds a project folder, so no key is set there.
	'cycle-transcript-view': {
		...command('Transcript view', 'Window', ['Ctrl+O']),
		otherDefaults: [],
	},
	// Outside a Mac, Ctrl+J stays the terminal's own line feed.
	'toggle-terminal': {
		...command('Toggle Terminal pane', 'Window', ['Primary+J', "Primary+'"], true),
		otherDefaults: ["Primary+'"],
	},
	'toggle-changes': command('Toggle Changes pane', 'Window', ['Primary+Shift+D'], true),
	'close-pane': command('Close pane', 'Window', ['Primary+\\'], true),
	'toggle-browser': command('Toggle Browser pane', 'Window', ['Primary+Shift+B'], true),
	'toggle-files': command('Toggle Files pane', 'Window', ['Primary+Shift+F'], true),
	// No key of its own until the person gives it one.
	'toggle-git-blame': command('Toggle Git blame', 'Window', []),
	'reopen-closed-tab': command('Reopen closed tab', 'Window', ['Primary+Shift+T'], true),
	'close-tab': command('Close tab', 'Window', ['Primary+W', 'Ctrl+F4'], true),
	'new-window': command('New window', 'Window', ['Primary+Alt+N'], true),
	'close-window': command('Close window', 'Window', ['Primary+Shift+W'], true),
	'next-tab': command('Next tab', 'Window', ['Ctrl+Tab', 'Ctrl+PageDown'], true),
	'previous-tab': command('Previous tab', 'Window', ['Ctrl+Shift+Tab', 'Ctrl+PageUp'], true),
	'move-tab-left': command('Move tab left', 'Window', ['Ctrl+Shift+PageUp'], true),
	'move-tab-right': command('Move tab right', 'Window', ['Ctrl+Shift+PageDown'], true),
	'select-tab-1': command('Select first tab or conversation', 'Window', ['Primary+1'], true),
	'select-tab-2': command('Select second tab or conversation', 'Window', ['Primary+2'], true),
	'select-tab-3': command('Select third tab or conversation', 'Window', ['Primary+3'], true),
	'select-tab-4': command('Select fourth tab or conversation', 'Window', ['Primary+4'], true),
	'select-tab-5': command('Select fifth tab or conversation', 'Window', ['Primary+5'], true),
	'select-tab-6': command('Select sixth tab or conversation', 'Window', ['Primary+6'], true),
	'select-tab-7': command('Select seventh tab or conversation', 'Window', ['Primary+7'], true),
	'select-tab-8': command('Select eighth tab or conversation', 'Window', ['Primary+8'], true),
	'select-tab-9': command('Select last tab or conversation', 'Window', ['Primary+9'], true),
	// Only while the Browser pane, or its page, has the keyboard. Its tabs take the window's tab keys.
	'browser-address': {
		...command('Focus address bar in browser', 'Browser', ['Primary+L']),
		logicalDefault: true,
	},
	'browser-new-tab': {
		...command('New browser tab', 'Browser', ['Primary+T']),
		logicalDefault: true,
	},
	'browser-reload': {
		...command('Reload page in browser', 'Browser', ['Primary+R']),
		otherDefaults: ['Primary+R', 'F5'],
		logicalDefault: true,
	},
	'browser-hard-reload': {
		...command('Hard reload page in browser', 'Browser', ['Primary+Shift+R']),
		logicalDefault: true,
	},
	'attach-files': { ...command('Attach files', 'Composer', ['Primary+U']), logicalDefault: true },
	'composer-older': command('Recall older message or edit queued message', 'Composer', ['Up']),
	'composer-newer': command('Recall newer message', 'Composer', ['Down']),
	'search-history': {
		...command('Search earlier messages', 'Composer', ['Ctrl+R']),
		logicalDefault: true,
	},
	'queue-message': command('Queue message', 'Composer', [
		'Tab',
		'Ctrl+Enter',
		'Super+Enter',
		'Ctrl+Super+Enter',
	]),
	'send-message': command('Send message', 'Composer', ['Enter']),
	'composer-menu-up': command('Previous suggestion', 'Composer menu', ['Up']),
	'composer-menu-down': command('Next suggestion', 'Composer menu', ['Down']),
	'composer-menu-page-up': command('Previous page of suggestions', 'Composer menu', ['PageUp']),
	'composer-menu-page-down': command('Next page of suggestions', 'Composer menu', ['PageDown']),
	'composer-menu-pick': command('Choose suggestion', 'Composer menu', ['Enter', 'Tab']),
	'composer-menu-close': command('Close suggestions', 'Composer menu', ['Escape']),
	'find-in-conversation': {
		...command('Find in conversation', 'Window', ['Primary+F']),
		logicalDefault: true,
	},
	'find-next': { ...command('Find next', 'Window', ['Primary+G']), logicalDefault: true },
	'find-previous': {
		...command('Find previous', 'Window', ['Primary+Shift+G']),
		logicalDefault: true,
	},
	// Its own scope: with the keyboard in a file it comes before the window's Find next, which
	// uses the same keys outside macOS.
	'go-to-line': command('Go to line', 'File', ['Ctrl+G']),
	'find-in-terminal': {
		...command('Find in terminal', 'Terminal', ['Primary+F']),
		logicalDefault: true,
	},
	'terminal-copy': {
		...command('Copy terminal selection', 'Terminal', ['Primary+C', 'Ctrl+Shift+C']),
		logicalDefault: true,
	},
	'terminal-paste': {
		...command('Paste into terminal', 'Terminal', ['Primary+V', 'Ctrl+Shift+V']),
		logicalDefault: true,
	},
	'terminal-close-ended': command('Close ended terminal', 'Terminal', ['Enter']),
	'terminal-restart': {
		...command('Restart ended terminal', 'Terminal', ['R']),
		logicalDefault: true,
	},
} satisfies Record<string, Command>

export type CommandId = keyof typeof COMMANDS
export type CommandShortcuts = Readonly<Partial<Record<CommandId, string>>>
export const COMMAND_IDS = Object.keys(COMMANDS) as CommandId[]

/** Keys that came after a person could give theirs to another command: where one did, theirs stays. */
const givenLater: ReadonlySet<string> = new Set([
	'next-attention',
	'previous-own-message',
	'next-own-message',
	'open-model-menu',
	'open-mode-menu',
	'open-effort-menu',
])

export function commandBindings(
	id: CommandId,
	mac: boolean,
	overrides?: CommandShortcuts,
	terminal = false,
): readonly string[] {
	const override = overrides?.[id]
	if (override !== undefined) return override ? [override] : []
	// Search took Ctrl+R after a person could give it to another command: where one did, theirs
	// stays, and search has no key until they give it one.
	const given = Object.entries(overrides ?? {}).some(
		([other, binding]) =>
			binding === 'Ctrl+R' && COMMANDS[other as CommandId]?.scope !== 'Terminal',
	)
	if (id === 'search-history' && given) return []
	const { windowAlternates, ...command }: Command = COMMANDS[id]
	const defaults = (!mac && command.otherDefaults) || command.defaults
	const bindings =
		mac && (id === 'terminal-copy' || id === 'terminal-paste') ? defaults.slice(0, 1) : defaults
	const resolved = bindings.map((binding) => {
		if (!binding.startsWith('Primary+')) return binding
		const parts = binding.split('+').slice(1)
		const key = parts.pop()
		return mac ? [...parts, 'Super', key].join('+') : ['Ctrl', ...parts, key].join('+')
	})
	if (givenLater.has(id)) {
		const held = new Set(
			Object.entries(overrides ?? {}).flatMap(([other, binding]) =>
				COMMANDS[other as CommandId]?.scope !== 'Terminal' ? [binding] : [],
			),
		)
		return resolved.filter((binding) => !held.has(binding))
	}
	if (terminal || !windowAlternates) return resolved
	// On a Mac, Control belongs to text editing (Control+N, K, B, O move and edit in a text box), so
	// no extra binding may hold it. The Command ones stay: some layouts type the slash with Shift.
	const alternates = mac
		? windowAlternates.filter((binding) => !binding.split('+').includes('Ctrl'))
		: windowAlternates
	return [...new Set([...resolved, ...alternates])]
}

export type CommandKey = Omit<PressedKey, 'code'> & {
	code?: string
	key?: string
	isComposing?: boolean
	keyCode?: number
	getModifierState?(key: 'AltGraph'): boolean
}

/** A real KeyboardEvent keeps its fields on the prototype, so a spread would lose every one. */
function typedKey(event: CommandKey, key = event.key): Omit<PressedKey, 'code'> & { key?: string } {
	return {
		key,
		ctrlKey: event.ctrlKey,
		altKey: event.altKey,
		shiftKey: event.shiftKey,
		metaKey: event.metaKey,
	}
}

export function commandKeyAllowed(event: CommandKey): boolean {
	return !event.isComposing && event.keyCode !== 229 && !event.getModifierState?.('AltGraph')
}

export function commandPressed(
	id: CommandId,
	event: CommandKey,
	mac: boolean,
	overrides?: CommandShortcuts,
	terminal = false,
): boolean {
	if (!commandKeyAllowed(event)) return false
	const bindings = commandBindings(id, mac, overrides, terminal)
	const logical = overrides?.[id] === undefined && COMMANDS[id].logicalDefault
	const input = logical && event.key !== undefined ? typedKey(event) : event
	if (bindings.includes(commandAccelerator(input) ?? '')) return true
	if (overrides?.[id] !== undefined) return false
	// These defaults also accept the produced character on alternate layouts.
	if (id === 'toggle-terminal' || id === 'new-terminal' || id === 'open-settings') {
		const key = event.key === '~' ? '`' : event.key
		return bindings.includes(commandAccelerator(typedKey(event, key)) ?? '')
	}
	return false
}

export function shortcutConflict(
	id: CommandId,
	overrides: CommandShortcuts,
	mac: boolean,
): CommandId | undefined {
	const source = COMMANDS[id]
	return COMMAND_IDS.find((other) => {
		if (other === id) return false
		const target = COMMANDS[other]
		const terminal = source.scope === 'Terminal' || target.scope === 'Terminal'
		// The Browser pane's keys come before the window's while it has the keyboard.
		const pane =
			(source.scope === 'Browser' && target.scope === 'Window') ||
			(target.scope === 'Browser' && source.scope === 'Window')
		// So do a file's. As they come, Go to line and Find next share their keys on purpose.
		const pair = [id, other]
		const intended =
			pair.includes('go-to-line') &&
			pair.includes('find-next') &&
			overrides[id] === undefined &&
			overrides[other] === undefined
		const file =
			!intended &&
			((source.scope === 'File' && target.scope === 'Window') ||
				(target.scope === 'File' && source.scope === 'Window'))
		const overlaps =
			source.scope === target.scope ||
			pane ||
			file ||
			(source.terminal && target.scope === 'Terminal') ||
			(target.terminal && source.scope === 'Terminal')
		return (
			overlaps &&
			commandBindings(other, mac, overrides, terminal).some((binding) =>
				commandBindings(id, mac, overrides, terminal).includes(binding),
			)
		)
	})
}

export function readCommandShortcuts(value: unknown): CommandShortcuts {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
	return Object.fromEntries(
		COMMAND_IDS.flatMap((id) => {
			const binding = (value as Record<string, unknown>)[id]
			if (binding === '') return [[id, binding]]
			if (typeof binding !== 'string' || binding.length > 40) return []
			const parts = binding.split('+')
			const key = parts.pop()
			const normalized = commandAccelerator({
				key,
				ctrlKey: parts.includes('Ctrl'),
				altKey: parts.includes('Alt'),
				shiftKey: parts.includes('Shift'),
				metaKey: parts.includes('Super'),
			})
			return normalized === binding ? [[id, binding]] : []
		}),
	)
}

export function commandHint(
	id: CommandId,
	mac: boolean,
	overrides?: CommandShortcuts,
): string | undefined {
	const binding = commandBindings(id, mac, overrides)[0]
	return binding ? bindingHint(binding, mac) : binding
}

/** One binding as a hint names it: a Mac says Cmd. */
export function bindingHint(binding: string, mac: boolean): string {
	if (!mac) return binding
	const parts = binding.split('+')
	return parts.includes('Super')
		? ['Cmd', ...parts.filter((part) => part !== 'Super')].join('+')
		: binding
}

export function commandAria(
	id: CommandId,
	mac: boolean,
	overrides?: CommandShortcuts,
): string | undefined {
	const binding = commandBindings(id, mac, overrides)[0]
	if (!binding) return undefined
	const parts = binding
		.split('+')
		.map((part) => (part === 'Super' ? 'Meta' : part === 'Ctrl' ? 'Control' : part))
	if (parts.includes('Meta')) return ['Meta', ...parts.filter((part) => part !== 'Meta')].join('+')
	return parts.join('+')
}

/** Native menus show the same first binding as the renderer and retain the platform token. */
export function menuAccelerator(
	id: CommandId,
	overrides?: CommandShortcuts,
	mac = true,
): string | undefined {
	const { defaults, otherDefaults }: Command = COMMANDS[id]
	const binding = overrides?.[id] ?? ((!mac && otherDefaults) || defaults)[0]
	return binding?.replace('Primary', 'CmdOrCtrl') || undefined
}
