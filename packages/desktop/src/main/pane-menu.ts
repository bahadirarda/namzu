import type { CommandId, CommandShortcuts } from '../shared/commands.js'
import { MENU_PANES, type MenuPane, type PaneMenuState } from '../shared/pane-menu.js'
import type { MenuCommand } from '../shared/protocol.js'
import { commandMenuKeys } from './tab-menu.js'

const PANES: Record<MenuPane, { word: string; key?: CommandId }> = {
	session: { word: 'details' },
	terminal: { word: 'terminal', key: 'toggle-terminal' },
	changes: { word: 'changes', key: 'toggle-changes' },
	browser: { word: 'browser', key: 'toggle-browser' },
	files: { word: 'files', key: 'toggle-files' },
	tasks: { word: 'background tasks' },
}

export interface PaneMenuItem {
	label: string
	enabled?: boolean
	accelerator?: string
	registerAccelerator: false
	click: () => void
}

/**
 * The View menu's search and panel rows. A panel reads "Show" or "Hide" by how it stands; one the
 * window cannot show now is greyed out.
 */
export function paneMenuItems(
	platform: NodeJS.Platform,
	state: PaneMenuState,
	overrides: CommandShortcuts | undefined,
	run: (command: MenuCommand) => void,
): { search: PaneMenuItem; panes: PaneMenuItem[] } {
	const keys = (key: CommandId | undefined, label: string) =>
		key
			? commandMenuKeys(platform, key, label, overrides)
			: { label, registerAccelerator: false as const }
	return {
		search: { ...keys('command-palette', 'Search…'), click: () => run('search') },
		panes: [
			...MENU_PANES.map((pane) => ({
				...keys(PANES[pane].key, `${state[pane] ? 'Hide' : 'Show'} ${PANES[pane].word}`),
				enabled: state[pane] !== undefined,
				click: () => run(`toggle-pane-${pane}`),
			})),
			{
				...keys('close-pane', 'Close pane'),
				enabled: Object.values(state).some(Boolean),
				click: () => run('close-pane'),
			},
		],
	}
}
