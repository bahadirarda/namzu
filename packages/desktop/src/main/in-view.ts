/**
 * Which conversations each window has on screen, as its panes say. A window's focus says the person
 * is in Namzu, not which conversation they are reading: a page, Settings or a terminal may cover the
 * chat, and another conversation may be waiting behind it. Pure: the windows are asked elsewhere.
 */
export class ConversationsInView {
	private readonly windows = new Map<string, Map<string, string>>()

	/** A pane says what it shows; `null` for none. Returns whether anything changed. */
	report(windowId: string, paneId: string, conversationId: string | null): boolean {
		const panes = this.windows.get(windowId) ?? new Map<string, string>()
		if ((panes.get(paneId) ?? null) === conversationId) return false
		if (conversationId === null) panes.delete(paneId)
		else panes.set(paneId, conversationId)
		this.windows.set(windowId, panes)
		return true
	}

	/** The window closed, or its page was replaced: it shows nothing until it says again. */
	forget(windowId: string): void {
		this.windows.delete(windowId)
	}

	/** Every conversation any window says it has on screen. */
	all(): string[] {
		return [...this.windows.values()].flatMap((panes) => [...panes.values()])
	}

	shows(windowId: string, conversationId: string): boolean {
		for (const shown of this.windows.get(windowId)?.values() ?? [])
			if (shown === conversationId) return true
		return false
	}
}
