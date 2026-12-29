import {
	COMMANDS,
	COMMAND_IDS,
	type CommandId,
	type CommandShortcuts,
	commandBindings,
} from './commands.js'
import {
	type ComposerEnterBehavior,
	type FollowUpBehavior,
	composerBindings,
	stayChord,
} from './composer-sending.js'
import { PANE_FOCUS_ACTIONS } from './pane-keys.js'

export const SHORTCUT_GROUPS = [
	'General',
	'Conversation',
	'Split view',
	'Composer',
	'Navigation',
	'Panels',
	'Browser',
] as const
export type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number]

/**
 * Where each command appears on the sheet. A `Record` over every command id, so adding a command
 * without choosing its group does not compile.
 */
const GROUP_OF: Readonly<Record<CommandId, ShortcutGroup>> = {
	'command-palette': 'General',
	'shortcuts-sheet': 'General',
	'open-settings': 'General',
	'open-project': 'General',
	'open-support-logs': 'General',
	'dismiss-or-cancel': 'General',
	'new-conversation': 'Conversation',
	'rename-conversation': 'Conversation',
	'pin-conversation': 'Conversation',
	'archive-conversation': 'Conversation',
	'side-chat': 'Conversation',
	'edit-queued': 'Conversation',
	'find-in-conversation': 'Conversation',
	'find-next': 'Conversation',
	'find-previous': 'Conversation',
	'cycle-transcript-view': 'Conversation',
	'next-conversation': 'Navigation',
	'previous-conversation': 'Navigation',
	'next-attention': 'Navigation',
	'previous-own-message': 'Conversation',
	'next-own-message': 'Conversation',
	'open-model-menu': 'Composer',
	'open-mode-menu': 'Composer',
	'open-effort-menu': 'Composer',
	'raise-effort': 'Composer',
	'lower-effort': 'Composer',
	'toggle-plan-mode': 'Composer',
	'history-back': 'Navigation',
	'history-forward': 'Navigation',
	'attach-files': 'Composer',
	'composer-older': 'Composer',
	'composer-newer': 'Composer',
	'search-history': 'Composer',
	'queue-message': 'Composer',
	'send-message': 'Composer',
	'composer-menu-up': 'Composer',
	'composer-menu-down': 'Composer',
	'composer-menu-page-up': 'Composer',
	'composer-menu-page-down': 'Composer',
	'composer-menu-pick': 'Composer',
	'composer-menu-close': 'Composer',
	'toggle-sidebar': 'Navigation',
	'reopen-closed-tab': 'Navigation',
	'close-tab': 'Navigation',
	'new-window': 'Navigation',
	'close-window': 'Navigation',
	'next-tab': 'Navigation',
	'previous-tab': 'Navigation',
	'move-tab-left': 'Navigation',
	'move-tab-right': 'Navigation',
	'select-tab-1': 'Navigation',
	'select-tab-2': 'Navigation',
	'select-tab-3': 'Navigation',
	'select-tab-4': 'Navigation',
	'select-tab-5': 'Navigation',
	'select-tab-6': 'Navigation',
	'select-tab-7': 'Navigation',
	'select-tab-8': 'Navigation',
	'select-tab-9': 'Navigation',
	'browser-address': 'Browser',
	'browser-new-tab': 'Browser',
	'browser-reload': 'Browser',
	'browser-hard-reload': 'Browser',
	'toggle-terminal': 'Panels',
	'toggle-changes': 'Panels',
	'close-pane': 'Panels',
	'toggle-browser': 'Panels',
	'toggle-files': 'Panels',
	'toggle-git-blame': 'Panels',
	'new-terminal': 'Panels',
	'terminal-right': 'Panels',
	'go-to-line': 'Panels',
	'find-in-terminal': 'Panels',
	'terminal-copy': 'Panels',
	'terminal-paste': 'Panels',
	'terminal-close-ended': 'Panels',
	'terminal-restart': 'Panels',
}

export type SheetPlatform = 'darwin' | 'win32' | 'linux'

export interface ShortcutSheetRow {
	id: string
	label: string
	/** Every way to press it; each way is a list of keycaps. Empty when the shortcut is unset. */
	chords: readonly (readonly string[])[]
	/** Words the search also matches: the group, and the keys as written. */
	text: string
}

export interface ShortcutSheetGroup {
	group: ShortcutGroup
	rows: readonly ShortcutSheetRow[]
}

const NAMES: Readonly<Record<string, string>> = {
	Up: '↑',
	Down: '↓',
	Left: '←',
	Right: '→',
	Escape: 'Esc',
	PageUp: 'Page Up',
	PageDown: 'Page Down',
}

const MAC_MODIFIERS: Readonly<Record<string, string>> = {
	Ctrl: '⌃',
	Alt: '⌥',
	Shift: '⇧',
	Super: '⌘',
}

/** One stored chord (`Ctrl+Shift+T`, `Super+K`) as the keycaps this platform prints. */
export function chordKeys(binding: string, platform: SheetPlatform): string[] {
	const parts = binding.split('+')
	const key = parts.pop() ?? ''
	const order = ['Ctrl', 'Alt', 'Shift', 'Super']
	const modifiers = parts.sort((a, b) => order.indexOf(a) - order.indexOf(b))
	const named = platform === 'darwin' && key === 'Enter' ? 'Return' : (NAMES[key] ?? key)
	if (platform === 'darwin') {
		// The system's order: control, option, shift, command.
		return [...modifiers.map((part) => MAC_MODIFIERS[part] ?? part), named]
	}
	const super_ = platform === 'win32' ? 'Windows' : 'Super'
	return [...modifiers.map((part) => (part === 'Super' ? super_ : part)), named]
}

/** What the screen reader says for a chord. */
export function chordSpoken(keys: readonly string[], platform: SheetPlatform): string {
	if (platform !== 'darwin') return keys.join(' plus ')
	const spoken: Readonly<Record<string, string>> = {
		'⌃': 'Control',
		'⌥': 'Option',
		'⇧': 'Shift',
		'⌘': 'Command',
	}
	return keys.map((key) => spoken[key] ?? key).join(' ')
}

function row(
	id: string,
	label: string,
	group: ShortcutGroup,
	bindings: readonly string[],
	platform: SheetPlatform,
): ShortcutSheetRow {
	const chords = bindings.map((binding) => chordKeys(binding, platform))
	return {
		id,
		label,
		chords,
		text: [label, group, ...chords.map((chord) => chord.join(' '))].join(' '),
	}
}

/** Clicks on a conversation's row in the sidebar that open it somewhere else. */
const ROW_CLICKS = [
	{ id: 'split-click', label: 'Open in split view', binding: () => 'Alt+Click' },
	{
		id: 'window-click',
		label: 'Open in new window',
		binding: (mac: boolean) => `${mac ? 'Super' : 'Ctrl'}+Click`,
	},
] as const

/**
 * Every shortcut the window answers to, by group, read from the same table that binds them and
 * with the person's own changes applied, so the sheet cannot say one thing while a key does another.
 */
export function shortcutSheet(
	platform: SheetPlatform,
	overrides?: CommandShortcuts,
	sending: { enter?: ComposerEnterBehavior; followUp?: FollowUpBehavior } = {},
): ShortcutSheetGroup[] {
	const mac = platform === 'darwin'
	// The two keys of the message box follow the choices made about sending.
	const bindings = (id: CommandId) =>
		id === 'send-message' || id === 'queue-message'
			? composerBindings(id, mac, overrides, sending.enter, sending.followUp)
			: commandBindings(id, mac, overrides, true)
	return SHORTCUT_GROUPS.map((group) => {
		const rows = COMMAND_IDS.filter((id) => GROUP_OF[id] === group).map((id) =>
			row(id, COMMANDS[id].label, group, bindings(id), platform),
		)
		if (group === 'Composer') {
			// Not a command of its own: it follows the queue key and the choice for Enter.
			const stay = stayChord(mac, overrides, sending.enter, sending.followUp)
			rows.splice(
				rows.findIndex((item) => item.id === 'send-message') + 1,
				0,
				row(
					'send-and-stay',
					'Send and stay on the new conversation screen',
					group,
					stay ? [stay] : [],
					platform,
				),
			)
		}
		if (group === 'Split view') {
			for (const click of ROW_CLICKS)
				rows.push(row(click.id, click.label, group, [click.binding(mac)], platform))
		}
		if (group === 'Panels') {
			for (const action of PANE_FOCUS_ACTIONS)
				rows.push(
					row(
						action.id,
						action.label,
						group,
						[`${mac ? 'Super' : 'Ctrl'}+Shift+${action.key}`],
						platform,
					),
				)
		}
		return { group, rows }
	})
}

/** The groups with only the rows that match every word typed; groups left empty are dropped. */
export function filterShortcutSheet(
	groups: readonly ShortcutSheetGroup[],
	query: string,
	fold: (text: string) => string,
): ShortcutSheetGroup[] {
	const words = fold(query.trim()).split(/\s+/u).filter(Boolean)
	if (words.length === 0) return [...groups]
	return groups
		.map(({ group, rows }) => ({
			group,
			rows: rows.filter((item) => {
				const text = fold(item.text)
				return words.every((word) => text.includes(word))
			}),
		}))
		.filter(({ rows }) => rows.length > 0)
}
