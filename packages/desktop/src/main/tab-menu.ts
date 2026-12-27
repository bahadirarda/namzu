import {
	type CommandId,
	type CommandShortcuts,
	commandHint,
	menuAccelerator,
} from '../shared/commands.js'
import type { TabCommand, TabMenuState } from '../shared/protocol.js'

export interface TabMenuItem {
	label: string
	accelerator?: string
	registerAccelerator: false
	click: (item?: unknown, window?: unknown, event?: { triggeredByAccelerator?: boolean }) => void
}

/** The renderer owns key dispatch, including when a settings control records a chord. */
export function commandMenuKeys(
	platform: NodeJS.Platform,
	id: CommandId,
	label: string,
	overrides?: CommandShortcuts,
): Pick<TabMenuItem, 'label' | 'accelerator' | 'registerAccelerator'> {
	const accelerator = menuAccelerator(id, overrides, platform === 'darwin')
	// A Mac cannot show a key without taking it, and one with none of these held would be taken from
	// typing (Quick Entry may be open with no window): such a key is named beside the label.
	if (
		platform === 'darwin' &&
		!/(?:CmdOrCtrl|Ctrl|Super)\+|(?:^|\+)F\d{1,2}$/.test(accelerator ?? '')
	) {
		const hint = commandHint(id, true, overrides)
		return { label: hint ? `${label} (${hint})` : label, registerAccelerator: false }
	}
	return { label, accelerator, registerAccelerator: false }
}

/**
 * On a Mac an item's key is a real one: the page hears it first, and what it leaves reaches the
 * menu. While a window is open the page answers for its keys, so the menu runs only a click.
 */
export function unlessPageKey(run: () => void, hasWindow: () => boolean): TabMenuItem['click'] {
	return (_item, _window, event) => {
		if (event?.triggeredByAccelerator && hasWindow()) return
		run()
	}
}

const CLOSE_LABEL: Record<NonNullable<TabMenuState['close']>, string> = {
	tab: 'Close tab',
	conversation: 'Close conversation',
	terminal: 'Close terminal',
}

/** The File menu's tab entries. Each one asks the focused window to run its own tab action. */
export function tabMenuItems(
	platform: NodeJS.Platform,
	send: (command: TabCommand) => void,
	overrides?: CommandShortcuts,
	state: TabMenuState = { close: 'tab', several: true },
): TabMenuItem[] {
	const item = (label: string, id: CommandId, command: TabCommand): TabMenuItem => ({
		...commandMenuKeys(platform, id, label, overrides),
		click: () => send(command),
	})
	return [
		...(state.close ? [item(CLOSE_LABEL[state.close], 'close-tab', 'close')] : []),
		...(state.several
			? [item('Next tab', 'next-tab', 'next'), item('Previous tab', 'previous-tab', 'previous')]
			: []),
	]
}

/** With nothing else to close, the window takes the key that closes a tab. */
export function closeWindowMenuItem(
	platform: NodeJS.Platform,
	overrides: CommandShortcuts | undefined,
	closesTab: boolean,
	close: () => void,
): TabMenuItem {
	const id = closesTab ? 'close-window' : 'close-tab'
	return { ...commandMenuKeys(platform, id, 'Close window', overrides), click: () => close() }
}

/** The View menu's history rows, greyed out while there is nowhere to go. */
export const HISTORY_BACK_MENU_ID = 'history-back'
export const HISTORY_FORWARD_MENU_ID = 'history-forward'

/** The id of the View menu's tab-strip switch, so a change made in Settings can find it. */
export const SHOW_TABS_MENU_ID = 'show-conversation-tabs'

/** The View menu's switch for the strip of conversation tabs. It keeps what Settings keeps. */
export function showTabsMenuItem(
	checked: boolean,
	change: (show: boolean) => void,
): {
	id: string
	label: string
	type: 'checkbox'
	checked: boolean
	click: (item: { checked: boolean }) => void
} {
	return {
		id: SHOW_TABS_MENU_ID,
		label: 'Show conversation tabs',
		type: 'checkbox',
		checked,
		click: (item) => change(item.checked),
	}
}
