import { type WorkspaceWindowLayout, workspaceGroups } from '../shared/workspace-layout.js'

/** Names to a starting engine the conversation it tells before anything else. */
export const FIRST_READ_VARIABLE = 'NAMZU_FIRST_READ'
/** Tells it: what `namzu/conversations/history` answers, before the engine answers `initialize`. */
export const FIRST_READ_NOTIFICATION = 'namzu/first-read'

/** The conversation one start of one engine tells first, by the engine's own name for it. */
export interface FirstRead {
	sessionId: string
	/** Hears it once at the most, and only while that start lasts. */
	tell: (history: unknown) => void
}

/** The tabs in front of each pane, those of the focused panes first. */
export function tabsInFront(windows: WorkspaceWindowLayout[]): string[] {
	const panes = windows.flatMap((window) =>
		workspaceGroups(window.root).map((group) => ({
			tab: group.activeTabId,
			focused: group.id === window.focusedGroupId,
		})),
	)
	return [
		...panes.filter((pane) => pane.focused),
		...panes.filter((pane) => !pane.focused),
	].flatMap(({ tab }) => (tab ? [tab] : []))
}

/**
 * What the engines of a start tell of the conversations on screen, one for each folder, between
 * the start that hears it and the window that waits for it. An answer comes when that start
 * is over at the latest, so a window never waits longer than for that.
 */
export class FirstReads<Told> {
	private readonly named = new Map<
		string,
		{ tab: string; started: boolean; told: Promise<Told | undefined>; end: Tell<Told> }
	>()

	/** `tab` is told by the next engine started in `path`; the first one named there stays. */
	name(path: string, tab: string): void {
		if (this.named.has(path)) return
		let end: Tell<Told> = () => {}
		const told = new Promise<Told | undefined>((resolve) => {
			end = resolve
		})
		this.named.set(path, { tab, started: false, told, end })
	}
	/** An engine is started in this folder: the tab it is asked to tell, once. */
	starts(path: string): string | undefined {
		const entry = this.named.get(path)
		if (!entry || entry.started) return undefined
		entry.started = true
		return entry.tab
	}
	/**
	 * What the engine of this folder told, or nothing once its start is over: the first of the two
	 * is what a window is answered with.
	 */
	tell(path: string, told?: Promise<Told | undefined>): void {
		this.named.get(path)?.end(told?.catch(() => undefined))
	}
	/** The folder has its connection, or has failed: nothing of it is of use any more. */
	over(path: string): void {
		this.named.get(path)?.end(undefined)
		this.named.delete(path)
	}
	/** What is told of this tab, as soon as it is; `undefined` when nothing is, or will be. */
	async read(tab: string): Promise<Told | undefined> {
		for (const entry of this.named.values()) if (entry.tab === tab) return entry.told
		return undefined
	}
}
type Tell<Told> = (told: Promise<Told | undefined> | undefined) => void
