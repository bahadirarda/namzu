/** A conversation as the tray and Dock menus list it. */
export interface MenuConversation {
	id: string
	title: string
}

/** The conversations of the tray and Dock menus; each appears in the first list it belongs to. */
export interface MenuConversations {
	/** Waiting for the person's answer. */
	waiting: MenuConversation[]
	running: MenuConversation[]
	/** A reply finished that nobody has looked at. */
	unread: MenuConversation[]
	pinned: MenuConversation[]
	/** The rest, newest first. */
	recent: MenuConversation[]
}
