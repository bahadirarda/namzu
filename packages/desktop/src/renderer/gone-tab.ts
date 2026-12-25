/** What closing the tab of a conversation that is gone does, in the pane's own words. */
export type GoneTabSteps = {
	close: () => Promise<unknown>
	/** Drops the row the host still holds; absent where the host cannot. */
	drop: () => Promise<unknown> | undefined
	/** Whether unsent words or attached files are still kept with it. */
	holds: () => Promise<boolean>
	closeFailed: (failure: unknown) => void
}

/**
 * The tab closes first and its row is dropped afterwards. The other way round, closing waits for the
 * drop, so a refused drop keeps the tab open under the refusal, and a drop that takes the tab with it
 * leaves the close to be refused. Nobody asked for the drop, so a row that still holds a person's words
 * or files is kept, as is one that cannot say. Resolves once the tab has been dealt with; nothing waits
 * on the drop.
 */
export async function closeGoneTab(steps: GoneTabSteps): Promise<void> {
	const { close, drop, holds, closeFailed } = steps
	try {
		await close()
	} catch (failure) {
		closeFailed(failure)
	}
	if (await holds().catch(() => true)) return
	void drop()?.catch(() => undefined)
}
