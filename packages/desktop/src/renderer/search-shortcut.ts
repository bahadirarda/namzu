import { type CommandShortcuts, commandHint } from '../shared/commands.js'
import { acceleratorLabel } from './window-menu-labels.js'

/** The keys that open the search (the command palette), as the menus write them; empty when unbound. */
export function searchShortcutLabel(shortcuts?: CommandShortcuts): string {
	const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
	const hint = commandHint('command-palette', mac, shortcuts)
	return hint ? acceleratorLabel(hint, mac) : ''
}
