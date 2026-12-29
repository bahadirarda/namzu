/** What closing the tab of a conversation that is gone does, in the pane's own words. */
export type GoneTabSteps = {
	tabId: string
	/** The tab the restore has taken up: it does not judge that one again. */
	taken: { current: string | null }
	/** Takes the conversation's row off the pane's lists. */
	forget: () => void
	/** Moves what its box holds to the box that takes its place. It says its own failure. */
	carry: () => Promise<unknown>
	close: () => Promise<unknown>
	/** Drops the row the host still holds; absent where the host cannot. */
	drop: () => Promise<unknown> | undefined
	/** Whether unsent words or attached files are still kept with it. */
	holds: () => Promise<boolean>
	closeFailed: (failure: unknown) => void
	/** Puts the pane on the project's home. */
	leave: () => void
}

/**
 * The tab closes first and its row is dropped from the host afterwards. The other way round, closing
 * waits for the drop, so a refused drop keeps the tab open under the refusal, and a drop that takes
 * the tab with it leaves the close to be refused. Nobody asked for the drop, so a row that still holds
 * a person's words or files is kept, as is one that cannot say. That is asked after what its box holds
 * has moved on, and before the close: a closed tab takes away the window's right to read them. Nothing
 * waits on the drop.
 *
 * The restore keeps the tab as taken up while it closes: its row is already off the lists, and a tab
 * in front with no row that nothing has taken up reads as a conversation that could not be loaded.
 * The tab left in front may be opening before the close answers, and then it keeps the screen.
 */
export async function closeGoneTab({
	tabId,
	taken,
	forget,
	carry,
	close,
	drop,
	holds,
	closeFailed,
	leave,
}: GoneTabSteps): Promise<void> {
	taken.current = tabId
	forget()
	await carry()
	const held = await holds().catch(() => true)
	try {
		await close()
	} catch (failure) {
		closeFailed(failure)
	}
	if (!held) void drop()?.catch(() => undefined)
	if (taken.current === tabId || taken.current === null) leave()
}
