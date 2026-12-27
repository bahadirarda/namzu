import type { BrowserChord } from './browser-pane.js'
import {
	COMMAND_IDS,
	type CommandId,
	type CommandKey,
	type CommandShortcuts,
	commandPressed,
} from './commands.js'

export type PaneKeyEvent = CommandKey & { key: string; code: string }

const PANE_COMMANDS = [
	['terminal', 'toggle-terminal'],
	['browser', 'toggle-browser'],
	['files', 'toggle-files'],
	['changes', 'toggle-changes'],
] as const

/** The panes a toggle chord can name; a subset of the renderer's grid kinds. */
export type PaneChordKind = (typeof PANE_COMMANDS)[number][0]

export function paneChord(
	event: PaneKeyEvent,
	mac: boolean,
	overrides?: CommandShortcuts,
): PaneChordKind | undefined {
	return PANE_COMMANDS.find(([, id]) => commandPressed(id, event, mac, overrides))?.[0]
}

export const PANE_FOCUS_ACTIONS = [
	{ id: 'next-pane', label: 'Next pane', key: 'J' },
	{ id: 'previous-pane', label: 'Previous pane', key: 'H' },
	{ id: 'focus-conversation', label: 'Focus conversation', key: 'M' },
] as const

export type PaneFocusAction = (typeof PANE_FOCUS_ACTIONS)[number]['id']
export const BROWSER_PANE_FOCUS_EVENT = 'namzu-browser-pane-focus'
/** Find in the Browser pane's page: open the bar, or move to the next or previous place. */
export const BROWSER_PANE_FIND_EVENT = 'namzu-browser-pane-find'
/** Put the keyboard in the Browser pane's address bar. */
export const BROWSER_PANE_ADDRESS_EVENT = 'namzu-browser-pane-address'
export type BrowserFindCommand = 'open' | 'next' | 'previous'

const FIND_COMMANDS = [
	['open', 'find-in-conversation'],
	['next', 'find-next'],
	['previous', 'find-previous'],
] as const

/**
 * Whether a key types or edits, so a field or a page keeps it whatever command was put on it:
 * anything with no Ctrl, Cmd or Alt held that is not a function key.
 */
export function keyIsForTyping(event: CommandKey & { key: string }): boolean {
	return !(event.ctrlKey || event.metaKey || event.altKey || /^F\d{1,2}$/.test(event.key))
}

/** A find or zoom chord pressed while a page of the Browser pane has the keyboard. */
export function pageChord(
	event: PaneKeyEvent,
	mac: boolean,
	overrides?: CommandShortcuts,
): { find: BrowserFindCommand } | { zoom: 'in' | 'out' | 'reset' } | undefined {
	const find = FIND_COMMANDS.find(([, id]) => commandPressed(id, event, mac, overrides))?.[0]
	if (find) return keyIsForTyping(event) ? undefined : { find }
	const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
	if (!primary || event.altKey || event.getModifierState?.('AltGraph')) return undefined
	// The character the layout types, so it works wherever these keys sit.
	if (event.key === '+' || event.key === '=') return { zoom: 'in' }
	if (event.key === '-') return { zoom: 'out' }
	if (event.key === '0') return { zoom: 'reset' }
	return undefined
}

export function paneFocusChord(event: PaneKeyEvent, mac: boolean): PaneFocusAction | undefined {
	const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
	if (!primary || !event.shiftKey || event.altKey || event.getModifierState?.('AltGraph'))
		return undefined
	return PANE_FOCUS_ACTIONS.find(({ key }) => event.code === `Key${key}`)?.id
}

/** Pick an element of the Browser pane's page, or draw on a picture of it. */
export function pagePointChord(
	event: PaneKeyEvent,
	mac: boolean,
	overrides?: CommandShortcuts,
): 'pick' | 'draw' | undefined {
	// A key the person has put on a command of their own stays that command's.
	const taken = COMMAND_IDS.some(
		(id) => overrides?.[id] !== undefined && commandPressed(id, event, mac, overrides),
	)
	if (taken) return undefined
	const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
	if (!primary || !event.shiftKey || event.altKey || event.getModifierState?.('AltGraph'))
		return undefined
	return event.code === 'KeyS' ? 'pick' : event.code === 'KeyX' ? 'draw' : undefined
}

const BROWSER_COMMANDS: readonly (readonly [CommandId, BrowserChord])[] = [
	['browser-address', { do: 'address' }],
	['browser-new-tab', { do: 'new-tab' }],
	['browser-hard-reload', { do: 'hard-reload' }],
	['browser-reload', { do: 'reload' }],
	['close-tab', { do: 'close' }],
	['reopen-closed-tab', { do: 'reopen' }],
	['next-tab', { do: 'next' }],
	['previous-tab', { do: 'previous' }],
	...([1, 2, 3, 4, 5, 6, 7, 8, 9] as const).map(
		(number) => [`select-tab-${number}`, { do: 'select', number }] as const,
	),
]

/** A browser key pressed while the Browser pane, or a page in it, has the keyboard. */
export function browserChord(
	event: PaneKeyEvent,
	mac: boolean,
	overrides?: CommandShortcuts,
): BrowserChord | undefined {
	return BROWSER_COMMANDS.find(([id]) => commandPressed(id, event, mac, overrides))?.[1]
}
