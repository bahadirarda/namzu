/** What closing the tab of a conversation that is gone does, in the pane's own words. */
export type GoneTabSteps = {
	close: () => Promise<unknown>
	/** Drops the row the host still holds; absent where the host cannot. */
	drop: () => Promise<unknown> | undefined
	closeFailed: (failure: unknown) => void
}

/**
 * The tab closes first and its row is dropped afterwards. The other way round, closing waits for the
 * drop, so a refused drop keeps the tab open under the refusal, and a drop that takes the tab with it
 * leaves the close to be refused. Resolves once the tab has been dealt with; nothing waits on the drop.
 */
export async function closeGoneTab({ close, drop, closeFailed }: GoneTabSteps): Promise<void> {
	try {
		await close()
	} catch (failure) {
		closeFailed(failure)
	}
	void drop()?.catch(() => undefined)
}
