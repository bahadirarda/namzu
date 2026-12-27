import type { MenuConversation, MenuConversations } from '../shared/menu-conversations.js'
import type { StopMenuItem } from './computer-stop-menu.js'

/** Rows a section shows before the rest go under "More". */
export const MENU_SECTION_ROWS = 5
export const MENU_MORE_ROWS = 15
const TITLE_CHARS = 60
/** Changes come in bursts while replies stream; the menus are made at most this often. */
export const MENU_SETTLE_MS = 500

const SECTIONS: readonly (readonly [keyof MenuConversations, string])[] = [
	['waiting', 'Needs your input'],
	['running', 'Running'],
	['unread', 'Unread'],
	['pinned', 'Pinned'],
	['recent', 'Recent'],
]

function menuTitle(title: string, platform: NodeJS.Platform): string {
	const line = title.replace(/\s+/gu, ' ').trim()
	const cut =
		[...line].length > TITLE_CHARS ? `${[...line].slice(0, TITLE_CHARS - 1).join('')}…` : line
	// Windows reads a single "&" as the mark of an access key and does not draw it.
	return platform === 'win32' ? cut.replaceAll('&', '&&') : cut
}

/** The sections, each under its own greyed heading, and the overflow under "More". */
export function conversationMenuItems(
	lists: MenuConversations,
	platform: NodeJS.Platform,
	open: (conversationId: string) => void,
): StopMenuItem[] {
	const row = (item: MenuConversation): StopMenuItem => ({
		label: menuTitle(item.title, platform),
		click: () => open(item.id),
	})
	const items: StopMenuItem[] = []
	const more: MenuConversation[] = []
	for (const [key, label] of SECTIONS) {
		const rows = lists[key]
		if (rows.length === 0) continue
		if (items.length > 0) items.push({ type: 'separator' })
		items.push({ label, enabled: false }, ...rows.slice(0, MENU_SECTION_ROWS).map(row))
		const rest = rows.slice(MENU_SECTION_ROWS)
		// Every other section is short by its nature and is listed to the end; the recent one is cut.
		more.push(...(key === 'recent' ? rest.slice(0, MENU_MORE_ROWS) : rest))
	}
	if (more.length > 0) items.push({ label: 'More', submenu: more.map(row) })
	return items
}

export interface ConversationMenusHost {
	platform: NodeJS.Platform
	read(): MenuConversations
	open(conversationId: string): void
	/** The tray's and the Dock's menus take the new rows. */
	apply(items: StopMenuItem[]): void
	onError(error: unknown): void
}

/** Keeps the conversation rows of the tray and Dock menus current. */
export class ConversationMenus {
	private timer: ReturnType<typeof setTimeout> | undefined
	private shown = '[]'

	constructor(private readonly host: ConversationMenusHost) {}

	/** Something a row shows may have changed. */
	changed(): void {
		this.timer ??= setTimeout(() => this.apply(), MENU_SETTLE_MS)
	}

	private apply(): void {
		this.timer = undefined
		try {
			const lists = this.host.read()
			const items = conversationMenuItems(lists, this.host.platform, (id) => this.host.open(id))
			// A menu is made again only when it would read differently: an open one closes otherwise.
			const next = items.length > 0 ? JSON.stringify([items, lists]) : '[]'
			if (next === this.shown) return
			this.shown = next
			this.host.apply(items)
		} catch (error) {
			this.host.onError(error)
		}
	}
}
